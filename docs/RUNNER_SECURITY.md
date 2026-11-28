# Sécurité du runner

Le code utilisateur est considéré non fiable.

Le runner utilise Podman avec :
- réseau désactivé ;
- filesystem du conteneur en lecture seule ;
- capabilities supprimées ;
- no-new-privileges ;
- profil seccomp ;
- limite de processus ;
- limite CPU/RAM/swap ;
- limites de fichiers ;
- utilisateur non-root ;
- workspaces temporaires ;
- timeout de compilation et d'exécution.

Le code est monté en lecture seule dans le conteneur. Le runner ne possède aucun secret PostgreSQL.

Les sorties sont plafonnées et les workspaces sont supprimés après chaque Run.
