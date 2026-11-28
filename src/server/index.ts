import express from 'express';
import path from 'node:path';
import {migrate,root} from './db.js';
import {auth,identify} from './auth.js';
import {routes} from './routes.js';
import {pool} from './db.js';
import {mutate} from './store.js';
await migrate();
for(const row of (await pool.query('SELECT user_id FROM learner_state')).rows){await mutate(row.user_id,s=>{for(const a of s.attempts)a.running=false;});}
const port=Number(process.env.FT_NEXT_PORT??process.env.NEXT_PORT??4318);
const app=express();
app.disable('x-powered-by');
app.use((req,res,next)=>{
 if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host??''))return res.status(403).send('Hôte refusé');
 const origin=req.headers.origin;if(origin&&![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(origin))return res.status(403).send('Origine refusée');
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
 if(req.path.startsWith('/api'))res.setHeader('Cache-Control','no-store');
 if(req.method==='POST'&&!req.is('application/json'))return res.status(415).json({error:'JSON requis.'});next();
});
const json=express.json({limit:'128kb'}),importJson=express.json({limit:'20mb'});
app.use((req,res,next)=>(req.path==='/api/import'?importJson:json)(req,res,next));
app.get('/api/health',(_req,res)=>res.json({app:'Ft_Next',status:'ok',version:1}));
app.use('/api',identify);
app.use('/api/auth',auth);
app.use('/api',routes);
app.use(express.static(path.join(root,'dist')));
app.get('/{*path}',(_req,res)=>res.sendFile(path.join(root,'dist/index.html')));
app.use((err:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{console.error(err.message);res.status(err.status??400).json({error:err.message||'Une erreur est survenue. Ton travail enregistré est conservé.'});});
app.listen(port,'127.0.0.1',()=>console.log(`Ft_Next prêt sur http://127.0.0.1:${port}`));
