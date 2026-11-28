import { Router, type Request, type Response, type NextFunction } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import {pool} from './db.js';
import {trackHandler} from './lifecycle.js';

export type User={id:string;username:string;must_change:boolean};
declare global { namespace Express { interface Request { user?:User; tokenHash?:string; } } }

// Application locale sans mot de passe : la session dure un an et se prolonge
// à chaque ouverture, pour ne pas redemander le blaze.
const SESSION_DAYS=365;
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const cookie=(token:string)=>`next_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS*86400}`;

export const identify=trackHandler(async(req:Request,res:Response,next:NextFunction)=>{
  const token=req.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith('next_session='))?.slice(13);
  if(token){
    req.tokenHash=digest(token);
    const r=await pool.query(
      'SELECT u.id,u.username,u.must_change FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=$1 AND expires_at>now()',
      [req.tokenHash]
    );
    req.user=r.rows[0];
    if(req.user&&req.path==='/auth/me'){
      await pool.query(`UPDATE auth_sessions SET expires_at=now()+interval '${SESSION_DAYS} days' WHERE token_hash=$1`,[req.tokenHash]);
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

  let r=await pool.query('SELECT id,username,must_change FROM users WHERE username=$1',[username]);
  let user:User|undefined=r.rows[0];
  if(!user){
    const id='user-'+randomBytes(12).toString('hex');
    r=await pool.query(
      'INSERT INTO users(id,username,password_hash,must_change) VALUES($1,$2,$3,false) RETURNING id,username,must_change',
      [id,username,'']
    );
    user=r.rows[0];
  }

  const token=randomBytes(32).toString('hex');
  await pool.query(`INSERT INTO auth_sessions VALUES ($1,$2,now()+interval '${SESSION_DAYS} days')`,[digest(token),user!.id]);
  res.setHeader('Set-Cookie',cookie(token));
  res.json({user});
}));

auth.post('/logout',trackHandler(async(req,res)=>{
  if(req.tokenHash)await pool.query('DELETE FROM auth_sessions WHERE token_hash=$1',[req.tokenHash]);
  res.setHeader('Set-Cookie','next_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ok:true});
}));
