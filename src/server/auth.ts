import { Router, type Request, type Response, type NextFunction } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import {sessionUser,createSession,extendSession,deleteSession} from './db-local.js';
import {trackHandler} from './lifecycle.js';

export type User={id:string;username:string;must_change:boolean};
declare global { namespace Express { interface Request { user?:User; tokenHash?:string; } } }

// Application locale sans mot de passe : la session dure un an et se prolonge
// à chaque ouverture, pour ne pas redemander le blaze.
const SESSION_DAYS=365;
const DAY_MS=86_400_000;
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const cookie=(token:string)=>`next_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS*86400}`;

export const identify=trackHandler(async(req:Request,res:Response,next:NextFunction)=>{
  const token=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith('next_session='))?.slice(13);
  if(token){
    req.tokenHash=digest(token);
    const now=Date.now();
    req.user=sessionUser(req.tokenHash,now)??undefined;
    if(req.user&&req.path==='/auth/me'){
      await extendSession(req.tokenHash,now+SESSION_DAYS*DAY_MS);
      res.setHeader('Set-Cookie',cookie(token));
    }
  }
  next();
});

export function requireUser(req:Request,res:Response,next:NextFunction){
  if(!req.user)return res.status(401).json({error:'Entre ton blaze pour continuer.'});
  next();
}

const attempts=new Map<string,{count:number;until:number}>();
export const auth=Router();

auth.get('/me',(req,res)=>res.json({user:req.user??null}));

auth.post('/login',trackHandler(async(req,res)=>{
  const key=req.ip??'local';
  let limit=attempts.get(key);
  if(!limit||limit.until<Date.now()){
    limit={count:0,until:Date.now()+60_000};
    attempts.set(key,limit);
  }
  if(++limit.count>30)return res.status(429).json({error:'Trop d’essais. Patiente une minute.'});

  const raw=typeof req.body.username==='string'?req.body.username:'';
  const username=raw.trim().replace(/\s+/g,' ');
  if(username.length<1||username.length>32||/[\x00-\x1f\x7f]/.test(username)){
    return res.status(400).json({error:'Choisis un blaze de 1 à 32 caractères.'});
  }

  const token=randomBytes(32).toString('hex');
  const user=await createSession(username,digest(token),Date.now()+SESSION_DAYS*DAY_MS,()=> 'user-'+randomBytes(12).toString('hex'));
  res.setHeader('Set-Cookie',cookie(token));
  res.json({user});
}));

auth.post('/logout',trackHandler(async(req,res)=>{
  if(req.tokenHash)await deleteSession(req.tokenHash);
  res.setHeader('Set-Cookie','next_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ok:true});
}));
