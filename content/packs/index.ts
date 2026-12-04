import type {Exercise,Lesson,ExamPlacement} from '../../src/core/types.js';
import type {PublicExamSpec} from '../public-exam-bank.js';
import {rank02Extra} from './rank02-extra.js';
import {rank03Core} from './rank03-core.js';
import {rank03Io} from './rank03-io.js';
import {rank04} from './rank04.js';
import {piscine} from './piscine.js';
import {variants} from './variants.js';

// Un pack apporte des exercices sans toucher aux fichiers de base.
// - specs : entrées PublicExamSpec (compétence `exam.<id>` créée si absente) ;
// - placements : id d'exercice -> placements d'examen ;
// - lessonSkillLinks : id de leçon existante -> compétences à ajouter à ses skillIds.
export type ContentPack={
  specs:PublicExamSpec[];
  exercises:Exercise[];
  placements:Record<string,ExamPlacement[]>;
  lessons:Lesson[];
  lessonSkillLinks:Record<string,string[]>;
};

export const contentPacks:ContentPack[]=[rank02Extra,rank03Core,rank03Io,rank04,piscine,variants];
export const packSpecs:PublicExamSpec[]=contentPacks.flatMap(p=>p.specs);
export const packExercises:Exercise[]=contentPacks.flatMap(p=>p.exercises);
export const packLessons:Lesson[]=contentPacks.flatMap(p=>p.lessons);
export const packPlacements:Record<string,ExamPlacement[]>=Object.fromEntries(contentPacks.flatMap(p=>Object.entries(p.placements)));
export const packLessonSkillLinks:Record<string,string[]>=contentPacks.reduce<Record<string,string[]>>((acc,p)=>{for(const [id,ids] of Object.entries(p.lessonSkillLinks))acc[id]=[...(acc[id]??[]),...ids];return acc;},{});
