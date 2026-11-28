import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import {api} from './api';
import {Workspace} from './workspace';
import {UpdateNotice} from './update-notice';

function App(){
  const [user,setUser]=useState<any>(undefined);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    api('/auth/me').then(d=>setUser(d.user)).catch(e=>setError(e.message));
  },[]);

  async function retrySession(){
    setError('');
    setUser(undefined);
    try{const d=await api('/auth/me');setUser(d.user);}
    catch(e:any){setError(e.message);}
  }

  async function logout(){
    try{await api('/auth/logout',{});setError('');setUser(null);}
    catch(e:any){setError(e.message);window.alert(e.message);}
  }

  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    setError('');
    setBusy(true);
    const body=Object.fromEntries(new FormData(e.currentTarget));
    try{
      const d=await api('/auth/login',body);
      setUser(d.user);
    }catch(e:any){
      setError(e.message);
    }finally{
      setBusy(false);
    }
  }

  if(user===undefined)return <><UpdateNotice/><main className="auth"><img src="/ft_next.svg" width="48"/><p>{error||'Ouverture de Ft_Next…'}</p>{error&&<button className="primary" onClick={retrySession}>Réessayer</button>}</main></>;

  if(!user)return <><UpdateNotice/><main className="auth"><div className="auth-card">
    <div className="brand"><img src="/ft_next.svg"/>Ft_Next</div>
    <p className="eyebrow">UN EFFORT À LA FOIS</p>
    <h1>Bienvenue.</h1>
    <p>Entre simplement ton blaze. Ton parcours restera enregistré localement sur cet ordinateur.</p>
    <form onSubmit={submit}>
      <label>Ton blaze
        <input name="username" autoComplete="nickname" autoFocus maxLength={32} placeholder="Ex. Nova" required/>
      </label>
      {error&&<p role="alert" className="error">{error}</p>}
      <button className="primary" disabled={busy}>{busy?'Un instant…':'Entrer →'}</button>
    </form>
    <p className="footnote">Pas de mot de passe. Pas de compte en ligne.<br/>Les données restent sur cet ordinateur.</p>
  </div></main></>;

  return (
    <>
      <UpdateNotice />
      <Workspace user={user} onLogout={logout}/>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<App/>);
