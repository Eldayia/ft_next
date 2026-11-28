# Ft_Next portable — Linux x64

> Distribution et mise à jour intégrée en cours d'implémentation. Les
> mécanismes sont présents dans le code ; leur validation finale, les essais
> sur postes cibles et la publication restent à effectuer. Les instructions
> décrivent le contrat de release, pas une validation Fedora/école acquise.

## Contenu et prérequis

`Ft_Next-vVERSION-linux-x64.tar.gz` embarque **Node.js 22.23.5**, dont le
SHA-256 est vérifié au packaging contre `SHASUMS256.txt` officiel, l'application
React/Express, `dist/` et les dépendances de production. Les chemins `src/` et
`content/` restent présents pour l'exécution locale ; ce n'est pas un checkout
de développement nécessitant npm ou un build sur le poste utilisateur.
`release.json`, `NODE-LICENSE` et `THIRD-PARTY-LICENSES.json` documentent la
release, le runtime et les licences.

Préparer séparément :

- Linux x64 compatible avec le binaire officiel Node et ses bibliothèques système.
- **Podman local/rootless opérationnel** pour l'utilisateur, avec subuid/subgid,
  espaces de noms utilisateur et capacités système appropriées.
- Un navigateur ; `xdg-open` sert seulement à l'ouvrir automatiquement.
- Internet pour le téléchargement initial des images de services si elles
  ne sont pas déjà présentes.

Ni Podman, ni PostgreSQL système ne sont installés par l'archive. Elle n'appelle
ni `sudo`, apt/dnf/pacman, GTK, Python, npm ni Node système. Docker n'est pas le
moteur utilisé. Sur un ordinateur administré, faire préparer/valider Podman par
le support informatique plutôt que contourner la politique du poste.

## Premier lancement

1. Télécharger l'archive et `SHA256SUMS` de la même release stable
   [`Eldayia/ft_next`](https://github.com/Eldayia/ft_next/releases).
2. Vérifier la somme de l'archive, par exemple dans un dossier contenant ces
   deux fichiers :

   ```sh
   sha256sum --ignore-missing -c SHA256SUMS
   ```

   Vérifier que la ligne de l'archive attendue est bien présente et indique `OK`.
3. Extraire l'archive dans son **emplacement final et stable**, sans écraser un
   dossier existant, puis exécuter `./launch.sh` depuis le dossier `Ft_Next`.
   Le lanceur démarre Ft_Next en arrière-plan, ouvre le navigateur et rend la
   main ; un second lancement ouvre l'instance déjà en marche.
4. Arrêter depuis le bouton **Quitter Ft_Next** de l'interface (avec
   confirmation), ou depuis le dossier `Ft_Next` :

   ```sh
   runtime/bin/node scripts/supervisor.mjs --stop
   ```

   Quitter arrête aussi le conteneur `ft-next-db` (`podman stop`) ; PostgreSQL
   et ses données persistantes ne sont pas supprimés. `FT_NEXT_FOREGROUND=1
   ./launch.sh` garde l'ancien mode au premier plan (Ctrl+C arrête l'application).
   Journaux : `.local/logs/supervisor.log` et `.local/logs/launcher.log`.

Le serveur écoute seulement sur `127.0.0.1`. Le port est choisi dans l'ordre
`FT_NEXT_PORT`, `NEXT_PORT`, puis `4318`. Un port occupé provoque un refus.
Si l'ouverture du navigateur échoue, utiliser l'URL affichée. Fermer uniquement
l'onglet n'arrête pas le serveur.

Le lancement supervisé vérifie le moteur Podman effectif et exige
`Host.ServiceIsRemote=false` ; un moteur distant, une configuration ambiguë ou
non vérifiable est refusé. Les surcharges de connexion/environnement non
autorisées sont également refusées, sans forcer silencieusement une autre
connexion globale. Les vérifications finales de ces diagnostics font partie
des validations restantes.

Références : [`podman info`](https://docs.podman.io/en/latest/markdown/podman-info.1.html)
et [`podman(1)`](https://docs.podman.io/en/latest/markdown/podman.1.html).

## Installation facultative depuis l'archive

`./install.sh` copie le payload hors ligne vers
`~/.local/share/ft_next` et propose des raccourcis utilisateur. Le payload
auto-extractible `Ft_Next-vVERSION-linux-x64-install.run` fournit le même
parcours sans extraction manuelle préalable.

Il s'agit d'une **installation neuve uniquement** : cible existante (même vide),
active ou située dans Git refusée. Ne pas supprimer un ancien dossier ni
déplacer sa racine pour contourner le refus. Les anciennes installations source
nécessitent une migration contrôlée au même chemin, avec sauvegardes, qui n'est
pas couverte actuellement. Voir [Installation](INSTALLATION.md).

## Persistance et mises à jour

Le premier lancement crée `.local/installation.json` (schéma `1`, mode
`portable`, plateforme `linux-x64`, `updaterProtocol: 1`). L'installation neuve
écrit le même contrat avec le mode `installed`. Les deux modes utilisent le
même bootstrap et superviseur.

**Conserver le chemin racine et tout `.local/`.** Les données PostgreSQL se
trouvent réellement dans le volume `ft-next-postgres`, pas dans une copie
de `.local/`. Ne pas supprimer ce volume, le conteneur `ft-next-db`, leurs
identifiants persistants ou leur étiquette propriétaire liée à la racine.
Protéger `.local/db.json`, qui contient des secrets.

La mise à jour intégrée recherche la dernière release stable GitHub, propose
une version à confirmer puis prépare les fichiers, enregistre les brouillons
dans les onglets et redémarre sous supervision. Terminer les activités
incompatibles (Hard, simulation, action en cours). Un onglet non répondant
doit être rechargé ou fermé après avoir préservé son travail, avant de réessayer.
Le mécanisme est implémenté ; sa validation de bout en bout reste à confirmer.

La recherche est facultative, mise en cache en mémoire pendant 24 h par
processus. `FT_NEXT_UPDATE_CHECK=0` désactive le réseau de mise à jour :

```sh
FT_NEXT_UPDATE_CHECK=0 ./launch.sh
```

Une panne réseau, un rate limit ou l'absence de release ne bloque pas
l'utilisation locale déjà préparée. Ne pas décompresser de nouvelle archive
par-dessus une instance active ni utiliser l'installateur neuf comme updater.
Une mise à jour incompatible exige une procédure contrôlée, pas un remplacement
manuel improvisé. Voir [Releases et mises à jour](RELEASES.md) pour les refus,
les limites de confiance, les journaux et le rollback de **code uniquement**.

## Packaging et validation

Les commandes mainteneur et les contrôles de publication Linux/Windows sont
regroupés dans [Releases et mises à jour](RELEASES.md).
`node scripts/package-linux.mjs` est réservé à un poste Linux x64 de packaging
avec Node/npm et reconstruit l'interface avant d'embarquer le runtime.
Ce n'est pas une commande à lancer sur le poste utilisateur.

Les installations de dépendances système dans GitHub Actions concernent
uniquement les runners CI. Une réussite de tests purs ou de smoke packaging ne
prouve pas le fonctionnement de Podman rootless sur Fedora ni le respect des
politiques d'une école 42 : un essai réel avec les administrateurs reste requis.
