# Sécurité du runner

Le code utilisateur est considéré non fiable.

Le runner utilise Podman avec :
- réseau désactivé ;
- filesystem du conteneur en lecture seule ;
- capabilities supprimées ;
- no-new-privileges ;
- seccomp : profil par défaut maintenu de Podman (liste d'autorisations), pas de profil maison — `scripts/seccomp-runner.json` reste présent tel quel pour la compatibilité de l'empreinte des services, mais il n'est plus passé au runner ;
- limite de processus ;
- limite CPU/RAM/swap ;
- limites de fichiers ;
- utilisateur non-root ;
- workspaces temporaires ;
- timeout de compilation et d'exécution.

Le code est monté en lecture seule dans le conteneur. Sous Linux, le montage est réétiqueté SELinux (`ro,Z`) ; sous Windows et macOS, il traverse le partage de fichiers de la machine Podman locale, sans réétiquetage (`ro`). Le runner ne possède aucun secret et aucun accès à la base locale `.local/ft-next.db`.

Les sorties sont plafonnées et les workspaces sont supprimés après chaque Run.

L'image (`localhost/ft-next-runner:1`) est construite ou vérifiée à la **première compilation**, pas au démarrage de l'application : sans Podman, Ft_Next démarre et tout l'usage hors compilation reste disponible ; une compilation répond 503 `RUNNER_UNAVAILABLE` et la tentative ne reçoit ni Run ni Evidence ni maîtrise (Internet peut être nécessaire pour préparer l'image si elle est absente).

## Runner v2 : entrées et options venant du contenu

La logique de planification (arguments `cc`, contrôle des symboles, verdict d'un cas) est pure et vit dans `src/server/runner-plan.ts` ; `tests/content-solutions.test.ts` l'utilise avec le compilateur local pour que les deux chaînes ne divergent pas.

- **stdin** : un cas peut fournir `stdin` (texte, 64 Kio max, validé). Il est écrit sur le stdin du processus `podman exec -i` ; sans `stdin`, le cas s'exécute sans `-i`. Il provient du contenu, jamais de l'apprenant, et ne donne aucun accès supplémentaire au conteneur.
- **Flags d'édition de liens** (`linkFlags`) : liste blanche stricte, `-lm` et `-Wl,--wrap=` suivi de `malloc`, `free`, `read`, `calloc` ou `realloc`. Tout autre flag fait échouer la validation avant tout lancement. Ils sont placés après les sources, uniquement à l'édition de liens.
- **Defines** (`defines`) : nom `[A-Z_][A-Z0-9_]*` (32 max), valeur `[A-Za-z0-9_]+` (32 max), passés en `-DNOM=valeur` à la compilation et à l'édition de liens, sans passage par un shell.
- **Verdict** : code de sortie attendu (`exitCode`, 0 par défaut) ; stderr `'empty'` (défaut), `'any'` ou chaîne exacte ; comparaison `'exact'` ou `'sorted-lines'` (lignes triées, le saut de ligne final reste significatif).
- **Contrôle `nm -u`** : la liste `allowedFunctions` est étendue par une table d'alias glibc/musl (`errno` → `__errno_location`, `fscanf` → `__isoc99_fscanf`/`__isoc23_fscanf`, `isspace` → `__ctype_b_loc`, etc.) ; le suffixe de version `@GLIBC_x` est ignoré. Les symboles hors liste restent refusés.
- **Symboles libc définis par l'apprenant** : en plus de `nm -u`, le runner lit `nm -g --defined-only user.o`. Un symbole global défini qui porte un nom de la libc (`LIBC_NAMES` dans `runner-plan.ts` : `read`, `write`, `dup2`, `pipe`, `fork`, `malloc`, `free`, `strlen`, `printf`, etc.) est refusé (`forbidden_function`), car il remplacerait la vraie fonction dans le harness. Les noms déclarés par le prototype de l'exercice sont exclus. `tests/content-solutions.test.ts` applique la même règle à toutes les solutions de référence.
- **Alias retirés** : `__isoc23_strto*` (inutile en `-std=c11`) et `_IO_2_1_std*_` ne sont plus acceptés ; `__isoc99_/__isoc23_` restent pour `scanf` et dérivés.
- **Limite connue** : sur musl, certaines fonctions de `<ctype.h>` sont des macros ou des fonctions inline sans symbole ; une définition statique ou un remplacement par macro n'est donc pas détecté. Le contrôle ne cherche que les symboles globaux, c'est une aide pédagogique et non une frontière de sécurité (celle-ci reste le conteneur).
- **Vérification de `--wrap`** : validé avec une compilation d'essai sur musl (image `localhost/ft-next-runner:1`, alpine/gcc) et sur glibc (hôte) : `-Wl,--wrap=malloc/free/read` + `-lm` se lient et les `__wrap_*` interceptent les appels de `user.o` (`__real_*` disponibles pour le harness).
