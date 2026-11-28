# Couverture publique d'entraînement

Cette cartographie sert à éviter les angles morts. Elle n'est **pas** une liste officielle des sujets du final.

Le rapport de recherche utilisé pour Ft_Next recense une banque publique communautaire de **72 exercices distincts**. Un simulateur communautaire maintenu en 2026 annonce séparément **45 exercices uniques répartis dans 106 placements validés**. Ces deux chiffres décrivent des corpus d'entraînement publics, pas le contenu privé garanti d'un examen.

## Niveau 1 — socle

`aff_a`, `ft_countdown`, `ft_print_numbers`, `hello`, `maff_alpha`, `aff_first_param`, `aff_last_param`, `maff_revalpha`, `only_a`, `only_z`, `aff_z`.

## Niveau 2 — automatisation des bases

`ft_strcpy`, `ft_strlen`, `repeat_alpha`, `search_and_replace`, `ulstr`, `rot_13`, `first_word`, `fizzbuzz`, `ft_putstr`, `ft_swap`, `rev_print`, `rotone`.
## Niveau 3 — combinaisons stratégiques

`ft_atoi`, `ft_strdup`, `inter`, `last_word`, `reverse_bits`, `swap_bits`, `union`, `alpha_mirror`, `max`, `wdmatch`, `do_op`, `print_bits`, `ft_strcmp`, `ft_strrev`, `is_power_of_2`.

## Niveau 4 — intermédiaire supérieur

`add_prime_sum`, `epur_str`, `ft_list_size`, `ft_rrange`, `hidenp`, `pgcd`, `print_hex`, `rstr_capitalizer`, `expand_str`, `lcm`, `tab_mult`, `ft_atoi_base`, `ft_range`, `paramsum`, `str_capitalizer`.

## Niveau 5 — avancé

`ft_list_remove_if`, `sort_list`, `ft_itoa`, `check_mate`, `ft_itoa_base`, `brainfuck`, `flood_fill`, `fprime`, `ft_list_foreach`, `ft_split`, `rev_wstr`, `rostring`, `sort_int_tab`.
## Extension avancée

`print_memory`, `brackets`, `rpn_calc`, `options`, `biggest_pal`, `cycle_detector`.

## Règle d'intégration dans Ft_Next

Les 72 références sont présentes, implémentées et activées dans le Content Registry. Chaque entrée possède :

- un énoncé rédigé proprement ;
- un starter adapté ;
- les fonctions autorisées ;
- des cas de test visibles ;
- des cas limites/cachés locaux ;
- une solution de référence vérifiée ;
- un passage réussi du runner.

Les énoncés, tests, starters, indices et solutions sont des adaptations pédagogiques originales Ft_Next. Les noms et familles restent rattachés à la cartographie publique ; les prototypes couverts par les PDF fournis suivent ces références fonctionnelles.

Le test `tests/content-solutions.test.ts` compile chaque solution avec `-Wall -Wextra -Werror`, vérifie les symboles externes autorisés et exécute tous les cas déclarés.
