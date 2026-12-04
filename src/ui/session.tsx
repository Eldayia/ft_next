import React,{useEffect,useState,useRef} from 'react';
import {api} from './api';
import {duration} from './workspace';

export const errorInfo:Record<string,[string,string]>={
  compile_error:['Erreur de compilation','Lis la première erreur du compilateur : les suivantes en découlent souvent.'],
  prototype_error:['Prototype différent','Recopie exactement le prototype de l\'énoncé : type de retour, nom et paramètres.'],
  wrong_output:['Sortie incorrecte','Compare caractère par caractère la sortie attendue et la tienne, retour à la ligne compris.'],
  formatting_error:['Mise en forme','Le contenu est bon, mais un espace ou un retour à la ligne diffère.'],
  edge_case:['Cas limite','Avant de soumettre, teste la chaîne vide, zéro, les négatifs et les bornes.'],
  timeout:['Temps dépassé','Vérifie que chaque boucle fait progresser son indice et possède une condition d\'arrêt.'],
  segfault:['Segfault','Une lecture hors limites ou un pointeur nul : vérifie argc, les indices et les retours de malloc.'],
  runtime_error:['Erreur à l\'exécution','Le programme s\'est arrêté anormalement ou a écrit sur la sortie d\'erreur.'],
  forbidden_function:['Fonction interdite','N\'utilise que les fonctions autorisées listées dans l\'énoncé.'],
  memory_error:['Erreur mémoire','Vérifie chaque allocation, sa taille et sa libération.'],
  logical_error:['Erreur de logique','Déroule ton code à la main sur un petit exemple.'],
  test_failure:['Tentative non réussie','Compile et teste jusqu\'à ce que les tests passent avant de terminer.'],
};
const errorName=(type:string)=>errorInfo[type]?.[0]??type.replaceAll('_',' ');

export function SessionIntro({kind,data,busy,action,onStart,onReview}:any){
  const [profileId,setProfileId]=useState<string>(data.examProfile.id);
  const sim=kind==='simulation',
    profile=sim?(data.examProfiles??[data.examProfile]).find((p:any)=>p.id===profileId)??data.examProfile:data.examProfile,
    isDefault=profile.id===data.examProfile.id,
    previous=[...data.sessions].filter((s:any)=>s.kind===kind&&s.finishedAt).reverse(),
    // Vrai bassin de tirage par niveau, celui de pickSimulation : placements
    // « current » du rang pour un profil de rang, sinon catalogue disponible du
    // niveau hors sujets rank03/rank04. Le Sprint, lui, choisit dynamiquement
    // parmi les meilleurs candidats : aucun compte fixe à afficher.
    poolCount=(level:number)=>(profile.track
      ?data.catalog.filter((e:any)=>e.available&&e.exam?.some((p:any)=>p.track===profile.track&&p.level===level&&p.pool==='current'))
      :data.catalog.filter((e:any)=>e.available&&e.difficulty===level&&!e.exam?.some((p:any)=>p.track==='rank03'||p.track==='rank04'))).length;
  return <>
    <p className="eyebrow">{sim?'VÉRIFIER SOUS PRESSION':'RENDRE LES BASES PLUS FLUIDES'}</p>
    <h1>{sim?'Simuler l\'examen.':'Sprint'}</h1>
    <p className="intro">
      {sim?'Un cadre fixe. Le bilan vient après.':'Une courte séquence de trois à six exercices, environ vingt minutes, choisie selon ton niveau.'}
    </p>
    {sim&&(data.examProfiles?.length??0)>1&&<div className="filters profile-picker" role="group" aria-label="Profil de simulation">
        {data.examProfiles.map((p:any)=><button key={p.id} type="button" aria-pressed={p.id===profile.id} className={p.id===profile.id?'active':''} onClick={()=>setProfileId(p.id)}>{p.title}</button>)}
      </div>}
    <div className="recommendation">
      <span className="pill">
        {sim
          ? `${Math.round(profile.durationSeconds/3600)}h · ${profile.levels.length} niveaux · sans aide`
          : 'Mode Normal · avec aide'}
      </span>
      <h2>
        {sim
          ? profile.title
          : 'Un effort court, des bases plus sûres.'}
      </h2>
      <p>
        {sim
          ? profile.description
          : 'Les bases fragiles, les révisions dues et les automatismes à renforcer guident la sélection.'}
      </p>
      {sim && !isDefault && (
        <ul className="rules">
          {profile.rules.map((r:string)=><li key={r}>{r}</li>)}
          <li>Exercices actuels par niveau : {profile.levels.map((l:number)=>`N${l} (${poolCount(l)})`).join(', ')}</li>
          <li><strong>Périmètre C uniquement</strong> (pas de C++)</li>
          <li>{profile.scoring}</li>
        </ul>
      )}
      {sim && isDefault && (
        <ul className="rules">
          <li>3 heures, sans pause</li>
          <li>Un exercice par niveau (1 à 5), tiré au hasard</li>
          <li>Les sujets des deux dernières simulations sont évités</li>
          <li>Exercices disponibles par niveau : {profile.levels.map((l:number)=>`N${l} (${poolCount(l)})`).join(', ')}</li>
          <li><strong>Périmètre C uniquement</strong> (pas de C++)</li>
          <li>Profil d’entraînement original en C, indépendant de l’examen officiel 42</li>
          <li>Barème interne : 10, 15, 20, 25 puis 30 points ; tous les tests du niveau doivent réussir</li>
          <li>Résultats dévoilés à la fin de la simulation</li>
        </ul>
      )}
      <p>
        {sim
          ? 'À chaque exercice, tu écris, testes et soumets sans aide ; les résultats restent masqués jusqu’au bilan. Un dépassement de temps n’efface pas ton travail.'
          : 'À chaque exercice, tu écris, testes et termines ta tentative, avec aide si besoin ; le bilan pointe tout de suite ce qui est fluide et ce qui reste à consolider.'}
      </p>
      <button className="primary" disabled={busy||data.attempts.some((a:any)=>a.status==='active')}
        onClick={()=>action(async()=>{const d=await api('/sessions',sim&&!isDefault?{kind,profileId:profile.id}:{kind});onStart(d.session.id);})}>
        {sim?'Commencer la simulation':'Lancer le Sprint'} →
      </button>
      {data.attempts.some((a:any)=>a.status==='active')&&<p className="footnote">Termine d’abord ta tentative en cours.</p>}
    </div>
    {previous.length>0&&<>
      <h2>Sessions précédentes</h2>
      <div className="history">
        {previous.map((s:any)=><button key={s.id} onClick={()=>onReview(s.id)}><span>{new Date(s.startedAt).toLocaleString('fr-FR')}</span><span>{sim?s.score+' / 100':'Voir le bilan'} →</span></button>)}
      </div>
    </>}
  </>;
}

export function SessionView({session:s,data,busy,action,refresh,Editor,onBack,onRecommendation,onLesson}:any){
  const flushRef=useRef<()=>Promise<void>>(async()=>{});
  const [tick,setTick]=useState(Date.now()),[confirmEnd,setConfirmEnd]=useState(false),[replay,setReplay]=useState<string|null>(null);const [offset]=useState(data.serverNow-Date.now());
  useEffect(()=>{if(s.finishedAt)return;const t=setInterval(()=>setTick(Date.now()),1000);return()=>clearInterval(t);},[s.finishedAt]);
  const sim=s.kind==='simulation',left=Math.max(0,Math.floor((Date.parse(s.startedAt)+s.timeTargetSeconds*1000-tick-offset)/1000));
  useEffect(()=>{if(sim&&!s.finishedAt&&left===0&&!busy)refresh().catch(()=>{});},[sim,s.finishedAt,left,busy]);
  const attempts=data.attempts.filter((a:any)=>a.sessionId===s.id),current=attempts.at(-1),report=data.postMortems.find((r:any)=>r.session.id===s.id);
  if(s.finishedAt&&report)return (
    <>
      <button className="text-button back" onClick={onBack}>← Retour aux sessions</button>
      <p className="eyebrow">{sim?'LE CHRONO EST TERMINÉ':'UNE SÉQUENCE DE PLUS'}</p>
      <h1>{sim?'Bilan de simulation':'Bilan du Sprint'}</h1>
      {sim&&<p className="pill session-profile">{(data.examProfiles??[]).find((p:any)=>p.id===(s.profileId??data.examProfile.id))?.title??s.profileId??data.examProfile.title}</p>}
      <div className="progress-summary">
        <div>
          <small>{sim?'Score du profil local':'Bases automatisées dans cette session'}</small>
          <h2>{sim?s.score+' / 100':report.automated}</h2>
          <p>{sim
            ? 'Une mesure sur ces exercices, sans équivalence officielle avec le final.'
            : report.toConsolidate+' à consolider · '+report.unattempted.length+' non tentés'}</p>
        </div>
        <button className="primary" onClick={onRecommendation}>Mon prochain effort →</button>
      </div>
      <div className="history">
        {report.attempts.map((a:any)=>(
          <button key={a.attemptId} onClick={()=>setReplay(replay===a.attemptId?null:a.attemptId)}>
            <span>{data.catalog.find((e:any)=>e.id===a.exerciseId)?.title}</span>
            <small>{duration(a.durationSeconds)} · {a.errors.map(errorName).join(', ')||'aucune erreur enregistrée'}</small>
            <span className={a.correct?'positive':'negative'}>{a.correct?'Réussi':'À reprendre'} · Revoir →</span>
          </button>
        ))}
      </div>
      {report.recurring?.length>0&&(
        <div className="notice recurring">
          <strong>Ce qui revient</strong>
          {report.recurring.map((m:any)=>(
            <div key={m.type} className="row between">
              <p>
                <span>{errorName(m.type)} · {data.skills.find((x:any)=>x.id===m.skillId)?.title??m.skillId} · {m.count} fois</span>
                <small>{errorInfo[m.type]?.[1]}</small>
              </p>
              {m.lessonId&&onLesson&&<button className="text-button" onClick={()=>onLesson(m.lessonId)}>Revoir la leçon →</button>}
            </div>
          ))}
        </div>
      )}
      {report.unattempted.length>0&&(
        <p>Non tentés : {report.unattempted.map((id:string)=>data.catalog.find((e:any)=>e.id===id)?.title).join(', ')}.</p>
      )}
      {sim&&report.pressureFailures.length>0&&(
        <div className="notice recurring">
          <strong>À reprendre hors pression</strong>
          {(report.pressureFailureLessons??[...new Set(report.pressureFailures)].map((id:any)=>({skillId:id,lessonId:null}))).map((f:any)=>(
            <div key={f.skillId} className="row between">
              <p><span>{data.skills.find((x:any)=>x.id===f.skillId)?.title??f.skillId}</span></p>
              {f.lessonId&&onLesson&&<button className="text-button" onClick={()=>onLesson(f.lessonId)}>Revoir la leçon →</button>}
            </div>
          ))}
          <p>Ces résultats sont réinjectés dans le même modèle de compétences et dans les prochaines recommandations.</p>
        </div>
      )}
      {replay&&(()=>{
        const replayAttempt=data.attempts.find((a:any)=>a.id===replay);
        if(!replayAttempt)return null;
        const replayExercise=data.catalog.find((e:any)=>e.id===replayAttempt.exerciseId);
        return <Editor
          key={replay}
          attempt={replayAttempt}
          exercise={replayExercise}
          serverNow={data.serverNow}
          busy={busy}
          action={action}
          refresh={refresh}
          onBack={()=>setReplay(null)}
          onNext={onRecommendation}
        />;
      })()}
    </>
  );
  return <><div className="session-top"><div><span className="pill">{sim?'SIMULATION':'SPRINT'} · {Math.min(s.attemptIds.length,s.exerciseIds.length)} / {s.exerciseIds.length}</span><p>{sim?'Les résultats restent masqués jusqu\'au bilan final.':'Chaque tentative alimente ton parcours.'}</p></div>{sim&&<div className="timer"><strong>{duration(left)}</strong><small>temps restant · aucune pause</small></div>}<button onClick={()=>setConfirmEnd(true)}>Terminer {sim?'la simulation':'le Sprint'}</button></div>{confirmEnd&&<div className="notice"><p>Terminer maintenant clôturera la tentative en cours et conservera les soumissions. Les exercices non tentés seront indiqués dans le bilan.</p><div className="row"><button className="primary" disabled={busy} onClick={()=>action(async()=>{await flushRef.current();await api('/sessions/'+s.id+'/finish',{});setConfirmEnd(false);})}>Clôturer et voir le bilan</button><button onClick={()=>setConfirmEnd(false)}>Continuer</button></div></div>}{current&&<Editor key={current.id} attempt={current} exercise={data.catalog.find((e:any)=>e.id===current.exerciseId)} serverNow={data.serverNow} busy={busy} refresh={refresh} action={action} onBack={()=>{}} onNext={()=>{}} flushRef={flushRef} inSession/>}{current?.status==='finished'&&<div className="session-next"><button className="primary" disabled={busy} onClick={()=>action(async()=>{await api('/sessions/'+s.id+'/next',{});})}>{s.attemptIds.length===s.exerciseIds.length?'Voir le bilan':'Exercice suivant'} →</button></div>}</>;
}
