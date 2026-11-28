export type PublicExamSpec={
  id:string;
  title:string;
  category:string;
  difficulty:number;
  prerequisites:string[];
  skillId:string;
  importance:number;
};

const s=(id:string,title:string,category:string,difficulty:number,prerequisites:string[]=[],skillId='exam.'+id,importance?:number):PublicExamSpec=>({
  id,title,category,difficulty,prerequisites,skillId,
  importance:importance??({1:.7,2:.85,3:.8,4:.55,5:.3}[difficulty]??.4)
});

export const publicExamBank:PublicExamSpec[]=[
  s('aff_a','aff_a','Bases',1,['basics.write','basics.chars']),
  s('ft_countdown','ft_countdown','Bases',1,['basics.write','basics.loops','basics.chars']),
  s('ft_print_numbers','ft_print_numbers','Bases',1,['basics.loops','putchar'],'print_numbers',.8),
  s('hello','hello','Bases',1,['basics.write']),
  s('maff_alpha','maff_alpha','Bases',1,['basics.loops','basics.chars']),
  s('aff_first_param','aff_first_param','Arguments',1,['argv']),
  s('aff_last_param','aff_last_param','Arguments',1,['argv']),
  s('maff_revalpha','maff_revalpha','Bases',1,['basics.loops','basics.chars']),
  s('only_a','only_a','Bases',1,['basics.write']),
  s('only_z','only_z','Bases',1,['basics.write']),
  s('aff_z','aff_z','Bases',1,['basics.write']),

  s('ft_strcpy','ft_strcpy','Strings',2,['strings','pointers'],'strcpy',.85),
  s('ft_strlen','ft_strlen','Strings',2,['strings'],'strlen',.9),
  s('repeat_alpha','repeat_alpha','Strings',2,['strings','basics.chars']),
  s('search_and_replace','search_and_replace','Strings',2,['argv','strings','basics.chars']),
  s('ulstr','ulstr','Strings',2,['argv','strings','basics.chars']),
  s('rot_13','rot_13','Strings',2,['argv','strings','basics.chars']),
  s('first_word','first_word','Strings',2,['strings','basics.write'],'first_word',.95),
  s('fizzbuzz','FizzBuzz','Nombres',2,['putnbr','basics.loops'],'fizzbuzz',1),
  s('ft_putstr','ft_putstr','Strings',2,['strings','basics.write'],'putstr',.9),
  s('ft_swap','ft_swap','Pointeurs',2,['pointers'],'swap',.85),
  s('rev_print','rev_print','Strings',2,['argv','strings']),
  s('rotone','rotone','Strings',2,['argv','strings','basics.chars']),

  s('ft_atoi','ft_atoi','Nombres',3,['strings','numbers'],'atoi',.95),
  s('ft_strdup','ft_strdup','Mémoire',3,['malloc','strcpy']),
  s('inter','inter','Strings',3,['strings','basics.loops'],'inter',.9),
  s('last_word','last_word','Strings',3,['strings','argv']),
  s('reverse_bits','reverse_bits','Bits',3,['numbers']),
  s('swap_bits','swap_bits','Bits',3,['numbers']),
  s('union','union','Strings',3,['inter'],'union',.9),
  s('alpha_mirror','alpha_mirror','Strings',3,['strings','basics.chars']),
  s('max','max','Nombres',3,['numbers','pointers']),
  s('wdmatch','wdmatch','Strings',3,['strings','argv']),
  s('do_op','do_op','Arguments',3,['argv','atoi','putnbr'],undefined,.95),
  s('print_bits','print_bits','Bits',3,['numbers']),
  s('ft_strcmp','ft_strcmp','Strings',3,['strings']),
  s('ft_strrev','ft_strrev','Strings',3,['strings','pointers']),
  s('is_power_of_2','is_power_of_2','Nombres',3,['numbers']),

  s('add_prime_sum','add_prime_sum','Nombres',4,['atoi','putnbr']),
  s('epur_str','epur_str','Parsing',4,['strings','argv']),
  s('ft_list_size','ft_list_size','Listes',4,['pointers']),
  s('ft_rrange','ft_rrange','Mémoire',4,['malloc','numbers']),
  s('hidenp','hidenp','Strings',4,['strings','argv']),
  s('pgcd','pgcd','Nombres',4,['atoi','numbers']),
  s('print_hex','print_hex','Nombres',4,['atoi','putnbr']),
  s('rstr_capitalizer','rstr_capitalizer','Parsing',4,['strings','argv','basics.chars']),
  s('expand_str','expand_str','Parsing',4,['strings','argv']),
  s('lcm','lcm','Nombres',4,['numbers']),
  s('tab_mult','tab_mult','Nombres',4,['atoi','putnbr']),
  s('ft_atoi_base','ft_atoi_base','Nombres',4,['atoi','strings']),
  s('ft_range','ft_range','Mémoire',4,['malloc','numbers']),
  s('paramsum','paramsum','Arguments',4,['argv','putnbr']),
  s('str_capitalizer','str_capitalizer','Parsing',4,['strings','argv','basics.chars']),

  s('ft_list_remove_if','ft_list_remove_if','Listes',5,['pointers','exam.ft_list_size']),
  s('sort_list','sort_list','Listes',5,['pointers','exam.ft_list_size']),
  s('ft_itoa','ft_itoa','Mémoire',5,['malloc','putnbr']),
  s('check_mate','check_mate','Algorithmes',5,['strings','pointers']),
  s('ft_itoa_base','ft_itoa_base','Mémoire',5,['malloc','numbers','strings']),
  s('brainfuck','brainfuck','Algorithmes',5,['strings','pointers','basics.loops']),
  s('flood_fill','flood_fill','Algorithmes',5,['pointers','basics.loops']),
  s('fprime','fprime','Nombres',5,['atoi','numbers']),
  s('ft_list_foreach','ft_list_foreach','Listes',5,['pointers','exam.ft_list_size']),
  s('ft_split','ft_split','Mémoire',5,['malloc','strcpy','argv'],'split',.75),
  s('rev_wstr','rev_wstr','Parsing',5,['strings','argv']),
  s('rostring','rostring','Parsing',5,['strings','argv']),
  s('sort_int_tab','sort_int_tab','Algorithmes',5,['pointers','numbers']),

  s('print_memory','print_memory','Mémoire',5,['pointers','basics.chars']),
  s('brackets','brackets','Algorithmes',5,['strings','pointers']),
  s('rpn_calc','rpn_calc','Algorithmes',5,['atoi','pointers']),
  s('options','options','Bits',5,['argv','numbers']),
  s('biggest_pal','biggest_pal','Nombres',5,['strings','numbers']),
  s('cycle_detector','cycle_detector','Listes',5,['pointers','exam.ft_list_size'])
];

export const PUBLIC_EXAM_BANK_COUNT=72;
