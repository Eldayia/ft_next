# Ft_Next portable — Linux x64

La release `Ft_Next-vX.Y.Z-linux-x64.tar.gz` contient Node.js 22.23.5 LTS,
sa somme officielle vérifiée au packaging, les dépendances de production et
l'application. L'archive reste organisée en source sous `src/` et `content/`
pour préserver les chemins relatifs de l'application. `SHA256SUMS` vérifie
l'archive ; `release.json`, `NODE-LICENSE` et `THIRD-PARTY-LICENSES.json`
documentent le runtime et les licences.

## Prérequis machine

- Linux x64 avec les bibliothèques système compatibles avec le binaire officiel Node.
- Podman installé et opérationnel en mode local/rootless, avec la configuration
  de l'utilisateur (notamment subuid/subgid) et les capacités système nécessaires.
- Connexion Internet pour le téléchargement initial de l'image PostgreSQL et la
  construction du runner. La vérification de mise à jour par l'API GitHub est
  facultative : elle peut être désactivée avec `FT_NEXT_UPDATE_CHECK=0`, est
  mise en cache en mémoire 24 h par processus et ses erreurs ne bloquent pas
  l'application. Hors ligne ou en cas de rate limit, l'application locale reste
  utilisable ; seule l'information de mise à jour peut manquer.

Cette archive ne fournit ni Podman, ni moteur de conteneur, ni PostgreSQL
système. Elle n'appelle ni sudo, apt/dnf, GTK, Python, npm ni Node système ;
elle n'installe rien automatiquement. Sur un ordinateur administré, faire
valider Podman par le support informatique. Docker n'est pas utilisé par ce
lanceur.

## Premier lancement

1. Décompresser l'archive dans son emplacement final et stable.
2. Depuis ce dossier, exécuter `./launch.sh`.
3. Garder le terminal ouvert ; Ctrl+C arrête le serveur. PostgreSQL et ses
   données persistantes ne sont pas supprimés.

Le serveur n'écoute que sur `127.0.0.1`. `FT_NEXT_PORT` est prioritaire sur
`NEXT_PORT`, puis le port par défaut est `4318`. Si le port est pris, le
lanceur refuse le démarrage. L'ouverture du navigateur par `xdg-open` est
facultative ; l'URL reste affichée dans le terminal.

Avant toute création de fichier `.local/` ou démarrage de service, le lanceur
demande à `podman info` le booléen effectif `Host.ServiceIsRemote`. Il refuse
explicitement un moteur distant et échoue fermé si Podman ne peut pas confirmer
un moteur local. Ce contrôle suit la connexion effectivement résolue par
Podman, y compris ses connexions par défaut et `CONTAINER_HOST` /
`CONTAINER_CONNECTION` ; il ne force pas artificiellement un mode local qui ne
serait pas celui utilisé ensuite par les services.

Références Podman : [`podman info`](https://docs.podman.io/en/latest/markdown/podman-info.1.html)
expose `Host.ServiceIsRemote` (`host.serviceIsRemote` en JSON) ;
[`podman(1)`](https://docs.podman.io/en/latest/markdown/podman.1.html)
documente la sélection effective via `CONTAINER_HOST`, `CONTAINER_CONNECTION`
et la configuration des connexions par défaut.

Les données et secrets sont créés dans `.local/` à côté de l'archive. Ne pas
déplacer le dossier après le premier lancement : les services Podman
identifient leur installation à son chemin. Ne pas supprimer `.local/` et ne
pas supprimer manuellement les volumes Podman.

## Mise à jour manuelle

Arrêter le serveur, sauvegarder Ft_Next depuis l'application et décompresser la
nouvelle version à un emplacement de staging. Pour préserver l'installation,
copier le nouveau contenu de l'application dans le dossier d'installation
existant sans remplacer/supprimer `.local/`, en gardant exactement le chemin
racine. Conserver une sauvegarde de l'ancien dossier. Ne pas faire de mise à
jour en exécutant l'archive par-dessus une instance active. Il n'y a aucune
mise à jour automatique.

## Création et validation des releases

`node scripts/package-linux.mjs` produit l'archive à `release/`. Le script
refuse toute machine de packaging autre que Linux x64, exécute d'abord `npm run
build` afin de toujours embarquer un `dist/` frais, puis télécharge uniquement
le runtime Node 22.23.5 indiqué dans le script et valide son SHA-256 contre le
fichier `SHASUMS256.txt` officiel de nodejs.org. Le poste de packaging doit
donc disposer de Node/npm ; ces outils ne sont pas requis par l'archive portable.
`OUTPUT_DIR=/chemin node scripts/package-linux.mjs` permet de choisir la sortie.

Les workflows GitHub ne publient que sur un tag existant `vX.Y.Z` dont le nom
égale `package.json` version. `workflow_dispatch` sans publication exécute
seulement la vérification ; la publication manuelle exige le dispatch d'un tag
existant avec `publish=true`. Après CI, le job de publication crée une release
brouillon, valide le SHA-256 de l'artefact téléchargé, ajoute l'archive et
`SHA256SUMS`, puis seulement la publie. Une relance peut remplacer les mêmes
assets uniquement après avoir vérifié qu'il s'agit toujours de la draft
correspondant exactement au tag et à la version. Une release déjà publiée ou
une draft différente n'est jamais écrasée. Aucun workflow ne crée le tag.

Les tests CI nécessitent réellement Podman et Chromium. L'installation apt
dans GitHub Actions est réservée aux runners CI. Une validation statique locale
ne garantit ni le fonctionnement de Podman rootless sur Fedora, ni les
politiques d'un poste école 42 : un essai réel sur le matériel Fedora cible et
avec les administrateurs reste nécessaire. Le workflow n'a pas été exécuté
sur GitHub pour cette implémentation.
