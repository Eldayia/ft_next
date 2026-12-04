import type {Exercise,ExamPlacement} from '../src/core/types.js';
import {packPlacements} from './packs/index.js';

export type ExamTrack=ExamPlacement['track'];
export type {ExamPlacement};

// Placement explicite des exercices de base (pas de formule : le niveau d'examen
// ne se déduit pas de `difficulty`). Les packs fournissent leurs propres placements.
// Un sujet à la fois Piscine et Rank 02 porte ses deux placements, Rank 02 d'abord :
// hors parcours, le badge du catalogue montre le premier placement.
export const baseExamPlacements:Record<string,ExamPlacement[]>={
  first_word:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  fizzbuzz:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  ft_putstr:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  ft_strcpy:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  ft_strlen:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  ft_swap:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  repeat_alpha:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  rev_print:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  rot_13:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  rotone:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  search_and_replace:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  ulstr:[{track:'rank02',level:1,pool:'current'},{track:'piscine',level:2,pool:'current'}],
  alpha_mirror:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  do_op:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  ft_atoi:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  ft_strcmp:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  ft_strdup:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  ft_strrev:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  inter:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  is_power_of_2:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  last_word:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  max:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  print_bits:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  reverse_bits:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  swap_bits:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  union:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  wdmatch:[{track:'rank02',level:2,pool:'current'},{track:'piscine',level:3,pool:'current'}],
  add_prime_sum:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  epur_str:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  expand_str:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  ft_atoi_base:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  ft_list_size:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  ft_range:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  ft_rrange:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  hidenp:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  lcm:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  paramsum:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  pgcd:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  print_hex:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  rstr_capitalizer:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  str_capitalizer:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  tab_mult:[{track:'rank02',level:3,pool:'current'},{track:'piscine',level:4,pool:'current'}],
  flood_fill:[{track:'rank02',level:4,pool:'current'}],
  fprime:[{track:'rank02',level:4,pool:'current'}],
  ft_itoa:[{track:'rank02',level:4,pool:'current'}],
  ft_list_foreach:[{track:'rank02',level:4,pool:'current'}],
  ft_list_remove_if:[{track:'rank02',level:4,pool:'current'}],
  ft_split:[{track:'rank02',level:4,pool:'current'}],
  rev_wstr:[{track:'rank02',level:4,pool:'current'}],
  rostring:[{track:'rank02',level:4,pool:'current'}],
  sort_int_tab:[{track:'rank02',level:4,pool:'current'}],
  sort_list:[{track:'rank02',level:4,pool:'current'}],
  aff_a:[{track:'piscine',level:1,pool:'current'}],
  ft_countdown:[{track:'piscine',level:1,pool:'current'}],
  hello:[{track:'piscine',level:1,pool:'current'}],
  maff_alpha:[{track:'piscine',level:1,pool:'current'}],
  aff_first_param:[{track:'piscine',level:1,pool:'current'}],
  aff_last_param:[{track:'piscine',level:1,pool:'current'}],
  maff_revalpha:[{track:'piscine',level:1,pool:'current'}],
  only_a:[{track:'piscine',level:1,pool:'current'}],
  only_z:[{track:'piscine',level:1,pool:'current'}],
  aff_z:[{track:'piscine',level:1,pool:'current'}],
  ft_print_numbers:[{track:'piscine',level:1,pool:'current'}],
  ft_itoa_base:[{track:'rank02',level:5,pool:'legacy'}],
  cycle_detector:[{track:'rank02',level:5,pool:'legacy'}],
  check_mate:[{track:'rank02',level:5,pool:'legacy'}],
  brainfuck:[{track:'rank02',level:5,pool:'legacy'}],
  print_memory:[{track:'rank02',level:5,pool:'legacy'}],
  brackets:[{track:'rank02',level:5,pool:'legacy'}],
  rpn_calc:[{track:'rank02',level:5,pool:'legacy'}],
  options:[{track:'rank02',level:5,pool:'legacy'}],
  biggest_pal:[{track:'rank02',level:5,pool:'legacy'}],
  ft_putchar:[{track:'fundamentals',level:1,pool:'current'}],
  ft_putnbr:[{track:'fundamentals',level:1,pool:'current'}],
  args:[{track:'fundamentals',level:1,pool:'current'}],
  malloc:[{track:'fundamentals',level:1,pool:'current'}],
};

export function placementsFor(id:string):ExamPlacement[]{
  return [...(baseExamPlacements[id]??[]),...(packPlacements[id]??[])];
}
export function exerciseKind(e:Pick<Exercise,'prototype'|'kind'>):'function'|'program'{
  return e.kind??(e.prototype.includes('main(')?'program':'function');
}
