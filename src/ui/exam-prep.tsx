import React from 'react';
import {examPrepGroups} from '../../content/exam-prep-map';

export function ExamPrepMap({data,onOpenExercise,axis,onAxis}:any){
  const groups=examPrepGroups(data.catalog,data.skills);
  const selected:string|null=axis??null,setSelected=onAxis;
  const active=groups.find(group=>group.axis.id===selected);
  const included=new Set(groups.flatMap(group=>group.exercises.map((exercise:any)=>exercise.id)));
  const otherExercises=data.catalog.filter((exercise:any)=>exercise.available&&!included.has(exercise.id));
  const activeExercises=selected==='other'?otherExercises:active?.exercises??[];
  const systemTagged=data.catalog.some((exercise:any)=>exercise.skills.some((id:string)=>/system|syscall|file.?descriptor/i.test(id)));

  return <>
    <p className="intro">Choisis un axe ou un exercice directement. Ces regroupements utilisent les compétences déjà présentes dans le catalogue Ft_Next ; ils n’imposent aucun ordre.</p>
    <p className="footnote">Préparation C originale. Les axes et niveaux sont internes à Ft_Next, sans correspondance officielle garantie.</p>
    <div className="lesson-grid">
      {groups.map(group=><button key={group.axis.id} className="lesson-card" aria-pressed={selected===group.axis.id} onClick={()=>setSelected(selected===group.axis.id?null:group.axis.id)}>
        <small>{group.exercises.length} exercices · {group.practicedSkillCount}/{group.skillIds.length} compétences avec tentative</small>
        <h2>{group.axis.title}</h2><p>{group.axis.description}</p><span>{selected===group.axis.id?'Masquer les exercices ↑':'Voir les exercices →'}</span>
      </button>)}
      {otherExercises.length>0&&<button className="lesson-card" aria-pressed={selected==='other'} onClick={()=>setSelected(selected==='other'?null:'other')}>
        <small>{otherExercises.length} exercices disponibles</small>
        <h2>Autres exercices</h2><p>Leurs tags actuels ne suffisent pas à les rattacher à un axe ci-dessus.</p><span>{selected==='other'?'Masquer les exercices ↑':'Voir les exercices →'}</span>
      </button>}
    </div>
    {activeExercises.length>0&&<section aria-label={'Exercices : '+(active?.axis.title??'autres exercices')} className="history">
      {activeExercises.map((exercise:any)=><button key={exercise.id} onClick={()=>onOpenExercise(exercise.id)}>
        <span>{exercise.title}</span><small>{exercise.category} · niveau interne {exercise.difficulty} · {exercise.estimatedMinutes} min</small><span>Ouvrir la fiche →</span>
      </button>)}
    </section>}
    {!systemTagged&&<p className="notice">Le catalogue ne porte pas de compétence transversale « système » identifiable par ses tags ; aucun axe système distinct n’est affiché.</p>}
  </>;
}
