export async function api(path:string,body?:unknown){
  let r:Response;
  try{
    r=await fetch('/api'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  }catch{
    throw new Error('Next est momentanément injoignable. Vérifie que le service fonctionne puis réessaie.');
  }
  let data:any;
  try{data=await r.json();}
  catch{
    throw new Error(r.ok?'Réponse invalide du service Next.':`Le service Next a répondu avec une erreur (${r.status}).`);
  }
  if(!r.ok)throw new Error(data.error??`Le service Next a répondu avec une erreur (${r.status}).`);
  return data;
}
