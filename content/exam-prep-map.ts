import type {Exercise} from '../src/core/types.js';

export type ExamPrepAxis={
  id:string;
  title:string;
  description:string;
  skillIds:string[];
};

// Groupes pédagogiques Ft_Next construits à partir des identifiants de
// compétences existants. Ils ne décrivent pas un référentiel d’examen officiel.
export const examPrepAxes:ExamPrepAxis[]=[
  {
    id:'text-parsing',
    title:'Chaînes, arguments et parsing',
    description:'Parcourir et transformer du texte, traiter argc/argv et les séparateurs.',
    skillIds:['strings','argv','first_word','inter','union','exam.epur_str','exam.rstr_capitalizer','exam.expand_str','exam.str_capitalizer','exam.rev_wstr','exam.rostring','exam.last_word','exam.hidenp','exam.search_and_replace','exam.ulstr','exam.rot_13','exam.rotone','exam.rev_print','exam.ft_strcmp','exam.ft_strrev','exam.alpha_mirror','exam.ft_strcspn','exam.ft_strspn','exam.ft_strpbrk','exam.camel_to_snake','exam.snake_to_camel','exam.count_alpha','exam.ord_alphlong','exam.str_maxlenoc'],
  },
  {
    id:'allocation-memory',
    title:'Allocation et mémoire',
    description:'Allouer des zones, construire des résultats et manipuler leur contenu.',
    skillIds:['malloc','split','exam.ft_strdup','exam.ft_rrange','exam.ft_range','exam.ft_itoa','exam.ft_itoa_base','exam.print_memory'],
  },
  {
    id:'pointers-lists',
    title:'Pointeurs et listes',
    description:'Suivre des adresses, parcourir et modifier des structures chaînées.',
    skillIds:['pointers','swap','exam.ft_list_size','exam.ft_list_remove_if','exam.sort_list','exam.ft_list_foreach','exam.cycle_detector'],
  },
  {
    id:'numbers-bits',
    title:'Nombres et bits',
    description:'Raisonner sur les entiers, les conversions et les représentations binaires.',
    skillIds:['numbers','putnbr','atoi','fizzbuzz','exam.max','exam.is_power_of_2','exam.add_prime_sum','exam.pgcd','exam.print_hex','exam.lcm','exam.tab_mult','exam.ft_atoi_base','exam.fprime','exam.biggest_pal','exam.do_op','exam.reverse_bits','exam.swap_bits','exam.print_bits','exam.options'],
  },
  {
    id:'stdin-io',
    title:'Entrées et tampons',
    description:'Lire stdin ou un descripteur par morceaux, garder un reste et gérer la fin d’entrée.',
    skillIds:['exam.broken_gnl','exam.ft_scanf','exam.filter'],
  },
  {
    id:'backtracking',
    title:'Récursivité et retour arrière',
    description:'Construire des solutions par choix, exploration et annulation.',
    skillIds:['exam.permutations','exam.n_queens','exam.powerset','exam.rip','exam.tsp'],
  },
  {
    id:'rank04-process',
    title:'Processus, tubes et analyseurs',
    description:'Créer des processus, relier des tubes, attendre les fils et écrire de petits analyseurs récursifs.',
    skillIds:['exam.ft_popen','exam.picoshell','exam.sandbox','exam.argo','exam.vbc','exam.microshell'],
  },
];

export type ExamPrepGroup={
  axis:ExamPrepAxis;
  exercises:Exercise[];
  skillIds:string[];
  practicedSkillCount:number;
};

export function examPrepGroups(catalog:Exercise[],skills:{id:string;attemptCount?:number}[]=[]):ExamPrepGroup[]{
  return examPrepAxes.map(axis=>{
    const skillIds=axis.skillIds.filter(id=>catalog.some(exercise=>exercise.available&&exercise.skills.includes(id)));
    const exercises=catalog.filter(exercise=>exercise.available&&exercise.skills.some(id=>skillIds.includes(id)));
    const practiced=new Set(skills.filter(skill=>typeof skill.attemptCount==='number'&&skill.attemptCount>0).map(skill=>skill.id));
    return {axis,exercises,skillIds,practicedSkillCount:skillIds.filter(id=>practiced.has(id)).length};
  }).filter(group=>group.exercises.length>0);
}
