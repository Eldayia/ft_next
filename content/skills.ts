import type {Skill} from '../src/core/types.js';
import {publicExamBank} from './public-exam-bank.js';
import {packSpecs} from './packs/index.js';
export const skills:Skill[]=[
 ['basics.write','write',[],true],['basics.chars','Caractères et ASCII',[],true],['basics.loops','Boucles et indices',[],true],['strings','Chaînes et terminaison',['basics.chars','basics.loops'],true],['pointers','Pointeurs simples',[],true],
 ['putchar','ft_putchar',['basics.write','basics.chars'],true],['print_numbers','Afficher les chiffres',['basics.loops','putchar'],true],['putstr','ft_putstr',['strings','basics.write'],true],['strlen','ft_strlen',['strings'],true],['swap','ft_swap',['pointers'],true],['strcpy','ft_strcpy',['strings','pointers'],true],['first_word','first_word',['strings','basics.write'],true],
 ['numbers','Division et modulo',[],true,true],['putnbr','ft_putnbr',['numbers','putchar'],true,true],['fizzbuzz','FizzBuzz',['putnbr','basics.loops'],true,true],['argv','argc / argv',['strings','pointers'],true,true],['atoi','Conversion en entier',['strings','numbers'],false],['inter','Intersection de caractères',['strings','basics.loops'],false],['union','Union de caractères',['inter'],false],['malloc','Allocation dynamique',['pointers','strlen'],false],['split','ft_split',['malloc','strcpy','argv'],false]
].map(([id,title,prerequisites,seen,fragile])=>({id:id as string,title:title as string,prerequisites:prerequisites as string[],importance:['putnbr','argv','numbers'].includes(id as string)?1:.7,seen:seen as boolean,fragile:fragile as boolean|undefined}));
for(const spec of [...publicExamBank,...packSpecs]){if(!skills.some(s=>s.id===spec.skillId))skills.push({id:spec.skillId,title:spec.title,prerequisites:[...spec.prerequisites],importance:spec.importance,seen:false});}
