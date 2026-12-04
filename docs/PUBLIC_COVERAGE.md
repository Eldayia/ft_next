# Couverture publique d'entraînement

Cette cartographie sert à éviter les angles morts. Elle n'est **pas** une liste officielle des sujets du final.

Le rapport de recherche utilisé pour Ft_Next recense une banque publique communautaire de **72 exercices distincts**. Un simulateur communautaire maintenu en 2026 annonce séparément **45 exercices uniques répartis dans 106 placements validés**. Ces deux chiffres décrivent des corpus d'entraînement publics, pas le contenu privé garanti d'un examen.

## Exam Rank 02 — pool actuel, niveaux 1 à 4 (57 sujets)

Le rangement suit les niveaux du pool d'examen public et non `difficulty` (table explicite dans `content/exam-placements.ts` et les packs). Liste recoupée avec testeur_des_fous (Splatch, licence MIT), par courtoisie ; aucun énoncé, test ou solution n'en est copié : tout le contenu Ft_Next est original, CC0.

### Niveau 1 (12)

`first_word`, `fizzbuzz`, `ft_putstr`, `ft_strcpy`, `ft_strlen`, `ft_swap`, `repeat_alpha`, `rev_print`, `rot_13`, `rotone`, `search_and_replace`, `ulstr`.

### Niveau 2 (20)

`alpha_mirror`, `camel_to_snake`, `do_op`, `ft_atoi`, `ft_strcmp`, `ft_strcspn`, `ft_strdup`, `ft_strpbrk`, `ft_strrev`, `ft_strspn`, `inter`, `is_power_of_2`, `last_word`, `max`, `print_bits`, `reverse_bits`, `snake_to_camel`, `swap_bits`, `union`, `wdmatch`.

### Niveau 3 (15)

`add_prime_sum`, `epur_str`, `expand_str`, `ft_atoi_base`, `ft_list_size`, `ft_range`, `ft_rrange`, `hidenp`, `lcm`, `paramsum`, `pgcd`, `print_hex`, `rstr_capitalizer`, `str_capitalizer`, `tab_mult`.

### Niveau 4 (10)

`flood_fill`, `fprime`, `ft_itoa`, `ft_list_foreach`, `ft_list_remove_if`, `ft_split`, `rev_wstr`, `rostring`, `sort_int_tab`, `sort_list`.

Les prototypes de `ft_atoi`, `ft_range`, `ft_rrange`, `ft_split`, `ft_list_remove_if` et `sort_int_tab` suivent ceux de l'examen (version 2).

## Exam Rank 03 — pool actuel, niveaux 1 et 2 (8 sujets)

Même principe que pour le Rank 02 : placements explicites dans `content/packs/rank03-*.ts`, énoncés, tests et solutions originaux (CC0). Les recoupements viennent de plusieurs dépôts publics d'entraînement ; ils décrivent des corpus communautaires, pas le contenu garanti d'un examen.

- **Niveau 1 (3)** : `broken_gnl`, `ft_scanf`, `filter`.
- **Niveau 2 (5)** : `n_queens`, `permutations`, `powerset`, `rip`, `tsp`.

Choix : `ft_printf` et `get_next_line` (projets du tronc commun) ne sont pas proposés comme exercices ; `broken_gnl` (corriger un `get_next_line` fourni) et `ft_scanf` couvrent la même matière en examen.

## Exam Rank 04 — pool actuel, niveaux 1 et 2 (5 sujets) et historique

- **Niveau 1 (3)** : `ft_popen`, `picoshell`, `sandbox`.
- **Niveau 2 (2)** : `argo`, `vbc`.
- **Historique** : `microshell` (ancienne version du Rank 04, `main(argc, argv, envp)`).

Les trois profils de simulation (Rank 02, 03, 04) tirent un sujet par niveau parmi les placements `current` du rang ; `microshell` et les sujets `legacy` n'y sont jamais tirés mais restent accessibles dans le catalogue (parcours « Historique », groupes « Rank 04 · Niveau 1 »).

## Compte réel

Le catalogue compte **104 exercices disponibles** : le catalogue historique (76) et 28 exercices de packs (5 de complément Rank 02, 8 Rank 03 dont `broken_gnl` et `ft_scanf`, 6 Rank 04 dont `microshell`, 3 propres à la Piscine, 6 variantes d’entraînement).

Les 6 variantes d’entraînement du pack `content/packs/variants.ts` (`rot_n`, `fizzbuzz_mod`, `ft_atoi_clamp`, `inter_all`, `first_word_n`, `ft_split_charset`) reprennent un sujet du catalogue avec un contrat voisin et ses compétences ; placées en fondamentaux niveau 2, ce sont des exercices d’entraînement, pas des sujets d’examen.

## Piscine — pool actuel, niveaux 1 à 4 (56 sujets)

Même principe que pour le Rank 02 : placements explicites dans `content/exam-placements.ts` et dans `content/packs/piscine.ts`, jamais déduits de `difficulty`. Liste recoupée avec des dépôts publics de l'« Exam C — Beginner » de la Piscine (gcamerli/examshell, dom0ng/42-Examshell) puis, pour les trois sujets de l'ancien examen final, avec des dépôts publics d'entraînement à l'« Intermediate Exam » (evandjohnston/ft_alone_in_the_dark, motaylormo/42-Intermediate-Exam), par courtoisie ; aucun énoncé, test ou solution n'en est copié. Ces listes décrivent un corpus d'entraînement public, pas le contenu garanti d'un examen.

- **Niveau 1 (11)** : `aff_a`, `aff_first_param`, `aff_last_param`, `aff_z`, `ft_countdown`, `ft_print_numbers`, `hello`, `maff_alpha`, `maff_revalpha`, `only_a`, `only_z`.
- **Niveau 2 (12)** : `first_word`, `fizzbuzz`, `ft_putstr`, `ft_strcpy`, `ft_strlen`, `ft_swap`, `repeat_alpha`, `rev_print`, `rot_13`, `rotone`, `search_and_replace`, `ulstr`.
- **Niveau 3 (18)** : `alpha_mirror`, `count_alpha`, `do_op`, `ft_atoi`, `ft_strcmp`, `ft_strdup`, `ft_strrev`, `inter`, `is_power_of_2`, `last_word`, `max`, `ord_alphlong`, `print_bits`, `reverse_bits`, `str_maxlenoc`, `swap_bits`, `union`, `wdmatch`.
- **Niveau 4 (15)** : `add_prime_sum`, `epur_str`, `expand_str`, `ft_atoi_base`, `ft_list_size`, `ft_range`, `ft_rrange`, `hidenp`, `lcm`, `paramsum`, `pgcd`, `print_hex`, `rstr_capitalizer`, `str_capitalizer`, `tab_mult`.

Le niveau 1 réunit les programmes de découverte propres à la Piscine. Les 42 sujets des niveaux 2 à 4 issus du Rank 02 (ses niveaux 1 à 3) gardent un seul énoncé, un seul starter et une seule solution, et reçoivent un second placement `piscine`, un cran au-dessus de leur niveau Rank 02. Les trois autres sujets propres à la Piscine, `count_alpha`, `ord_alphlong` et `str_maxlenoc` (niveau 3), viennent de l'ancien examen final : absents du pool Rank 02, ils vivent dans le pack `content/packs/piscine.ts` et n'ont qu'un placement `piscine`. Ft_Next numérote à partir de 1 et arrête le parcours au niveau 4 ; les listes communautaires vont deux niveaux plus loin (leurs niveaux 4 et 5 : les sujets Rank 02 de niveau 4 et le pool historique), qui ne reçoivent pas de placement Piscine et restent accessibles dans les parcours Rank 02 et Historique. Les profils de simulation ne changent pas : ils ne tirent jamais depuis un placement `piscine`.

## Historique et fondamentaux

Anciens pools Rank 02 : `ft_itoa_base`, `cycle_detector`, `check_mate`, `brainfuck`, `print_memory`, `brackets`, `rpn_calc`, `options`, `biggest_pal`. Fondamentaux : `ft_putchar`, `ft_putnbr`, `args`, `malloc`.

## Exclusions assumées : Rank 05 et Rank 06

Ft_Next est un entraîneur C. Les deux examens suivants du tronc commun restent hors périmètre, par choix :

- **Rank 05** : le cursus et l'examen sont en C++ (classes, flux, conteneurs, templates). Rien ne s'entraîne ici avec le runner C (`cc -std=c11`, symboles contrôlés par `nm -u` contre une liste de fonctions autorisées) ; aucun placement `rank05` n'existe.
- **Rank 06 (`mini_serv`)** : le sujet est un serveur HTTP minimal qui écoute un port, accepte plusieurs clients à la fois et répond à leurs requêtes. Il est incompatible avec le bac à sable du runner, qui coupe le réseau (`--network=none`) et applique le seccomp par défaut de Podman sans capabilities, et avec son verdict, qui juge un programme lancé seul sur son entrée standard, sa sortie, sa sortie d'erreur et son code de retour (voir `docs/RUNNER_SECURITY.md`). Aucun placement `rank06` n'existe.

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
