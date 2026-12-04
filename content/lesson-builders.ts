import type {Lesson} from '../src/core/types.js';
export function section(title:string,rows:[string,string][],steps:{state:string;explanation:string}[]=[]){return {title,code:rows.map(r=>r[0]).join('\n'),explanation:rows.map(r=>r[1]).join(' '),lineExplanations:rows.map((r,i)=>({line:i+1,text:r[1]})),steps};}
// exerciseIds : liste explicite optionnelle des exercices praticables de la
// leçon ; exerciseId reste l'entrée canonique et est gardée en tête.
export function lesson(id:string,title:string,skillIds:string[],exerciseId:string,summary:string,sections:Lesson['sections'],prerequisites:string[]=[],exerciseIds?:string[]):Lesson{return {id,slug:id,title,skillIds,exerciseId,...(exerciseIds?.length?{exerciseIds:[exerciseId,...exerciseIds.filter(x=>x!==exerciseId)]}:{}),summary,sections,prerequisites,version:1};}
