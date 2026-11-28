# Installation de Ft_Next

> Nouvelle distribution Linux / Windows en cours d'implémentation. Le code
> d'installation et de mise à jour existe ; les validations finales et la
> publication restent à effectuer. Voir `PROJECT_STATUS.md` et
> [Releases et mises à jour](RELEASES.md).

## Prérequis à préparer séparément

- Linux x64 : bibliothèques compatibles avec le binaire officiel Node.js,
  **Podman local/rootless opérationnel**, notamment subuid/subgid et espaces
  de noms utilisateur.
- Windows 10/11 x64 : **WSL2 et machine Podman locale déjà configurés et
  opérationnels**. Leur installation, démarrage initial et autorisation relèvent
  d'une préparation séparée, éventuellement avec l'administrateur.
- Un navigateur récent. La coordination des mises à jour entre onglets nécessite
  les API Web Locks et BroadcastChannel ; sans elles, l'application ne doit pas
  forcer une mise à jour intégrée.
- Internet peut être nécessaire au premier démarrage pour les images de services
  et ensuite pour rechercher/télécharger une mise à jour.

Les distributions embarquent **Node.js 22.23.5**, React/Express, l'interface
préconstruite et les dépendances de production. Aucun Node/npm système, build,
GTK/WebKit ou Python n'est requis pour ce nouveau parcours. Les installateurs
n'installent pas de paquets système ni Podman, et ne créent/réparent pas
silencieusement de VM ou de configuration WSL2.

## Choisir portable ou installé

Remplacer `VERSION` par la version stable exacte dans les noms ci-dessous.
Télécharger les assets correspondants de `Eldayia/ft_next` et vérifier les
SHA-256 avec le `SHA256SUMS` de la même release avant exécution.
Les hashs et HTTPS ne sont pas une signature d'éditeur ; voir [les limites
de confiance](RELEASES.md#intégrité-et-limites-de-confiance).

| Plateforme | Portable | Installable hors ligne |
| --- | --- | --- |
| Linux x64 | `Ft_Next-vVERSION-linux-x64.tar.gz` | `Ft_Next-vVERSION-linux-x64-install.run` |
| Windows x64 | `Ft_Next-vVERSION-win32-x64.zip` | `Ft_Next-vVERSION-win32-x64-setup.exe` |

### Portable

Extraire l'archive dans son **emplacement final et stable**, puis lancer
`./launch.sh` sous Linux ou `launch.cmd` sous Windows. Ne pas extraire une
nouvelle archive par-dessus une installation existante, surtout active.
Le portable n'est pas une application à déplacer après chaque utilisation :
les services persistants identifient sa racine par son chemin.

### Installation utilisateur neuve

Sous Linux, lancer le payload auto-extractible sans `sudo` :

```sh
chmod +x Ft_Next-vVERSION-linux-x64-install.run
./Ft_Next-vVERSION-linux-x64-install.run
```

Une archive Linux extraite permet aussi `./install.sh`.
Sous Windows, lancer le setup utilisateur Inno Setup, ou, depuis l'archive
extraite, `Install-Ft_Next.cmd` / `Install-Ft_Next.ps1`.
Le runtime embarqué est utilisé dans tous les cas, sans téléchargement npm/build.
L'installation des fichiers est hors ligne ; ce n'est pas la promesse que les
images Podman sont déjà disponibles hors ligne.

**Le setup Windows est NON SIGNÉ : aucun certificat n'est fourni.**
SmartScreen ou la politique du poste peut avertir/bloquer son exécution.
Ne pas désactiver les protections du poste pour contourner un blocage ; faire
vérifier la provenance et la politique applicable par l'administrateur.

Les destinations par défaut sont :

- Linux : `~/.local/share/ft_next`
- Windows : `%LOCALAPPDATA%\Ft_Next`

Ces chemins sont des identifiants persistants depuis la release suivant 0.1.1 ;
ne plus les renommer sans migration. Des raccourcis utilisateur sont créés si
possible, sans écraser un raccourci existant. À défaut, lancer `launch-desktop.sh`
/ `launch-desktop.cmd` dans la racine installée (`launch.sh` / `launch.cmd`
restent valables).

**Installation neuve uniquement :** une cible déjà existante, même vide, est
refusée ; une installation active ne peut pas être écrasée et les checkouts Git
sont refusés. Les scripts ne suppriment ni `.local/` ni les volumes Podman.
Ne pas supprimer le dossier historique, changer sa destination ou déplacer sa
racine pour contourner ce refus.

## Anciennes installations et checkout source

Les anciens scripts `INSTALL_ARCH.sh`, `INSTALL_KALI.sh` et
`INSTALL_WINDOWS.bat` appartiennent au parcours historique depuis les sources.
Ils peuvent installer des dépendances et modifier le système ; ils ne sont pas
les installateurs autonomes de la nouvelle distribution.

Une ancienne installation, y compris au chemin par défaut, n'est **pas
automatiquement adoptée** par le nouvel installateur ou l'updater. La transition
nécessite une procédure contrôlée **en place au même chemin** :

1. Sauvegarder la progression depuis l'application, puis arrêter proprement
   l'application et vérifier les autres onglets/processus.
2. Prévoir une copie de sécurité du code, des secrets/configurations `.local/`
   et une sauvegarde PostgreSQL adaptée. Protéger les fichiers secrets.
3. Faire valider une migration compatible avec les verrous, l'identité de racine,
   les services et les données existantes avant tout remplacement.

**Cette procédure de migration n'est pas fournie ni validée actuellement.**
Ne pas fabriquer manuellement un marqueur d'installation, supprimer `.git`,
réinstaller à côté pour « récupérer » les services ou copier une archive sur les
sources en supposant que cela réalise l'adoption.

## Lancement et arrêt

Portable et installé utilisent le même bootstrap et superviseur de protocole 1.
Le superviseur vérifie le moteur Podman autorisé, prépare les services et lance
le serveur Express. L'application React s'ouvre dans le navigateur ; si
l'ouverture échoue, utiliser l'URL affichée.

- Écoute : `127.0.0.1` uniquement.
- Port : `FT_NEXT_PORT`, puis `NEXT_PORT`, puis `4318`.
- Un port occupé ou une autre instance incompatible provoque un refus, pas
  l'écrasement d'un processus.
- Garder le terminal du lanceur ouvert ; Ctrl+C demande l'arrêt de
  l'application. Fermer seulement un onglet navigateur n'arrête pas le serveur.
- PostgreSQL et ses données persistantes ne sont pas supprimés à l'arrêt.

La vérification Linux exige un moteur local/rootless, sans connexion distante.
Sous Windows, seule une connexion vérifiée vers une machine Podman locale est
acceptée ; un serveur distant arbitraire n'est pas un substitut. Une ambiguïté
ou un échec de vérification bloque le démarrage. Voir le code/diagnostic final
du lanceur pour les paramètres de sélection pris en charge ; ne pas modifier
les connexions globales à l'aveugle.

Au premier lancement, saisir un blaze crée un profil local sans mot de passe.
Les profils ne sont pas des comptes en ligne.

## Données et identité à préserver

- `.local/installation.json` : marqueur de schéma `1`, `mode: portable|installed`,
  `platform: linux-x64|win32-x64`, `updaterProtocol: 1`.
- `.local/db.json` et le reste de `.local/` : configuration, secrets, état
  opérationnel et journaux. Ne pas publier ce dossier.
- **Données PostgreSQL réelles : volume Podman `ft-next-postgres`.**
  Sauvegarder `.local/` seul ne sauvegarde pas la base.
- Conteneur PostgreSQL : `ft-next-db` ; les identifiants persistants et
  l'étiquette propriétaire liée au chemin racine sont à conserver.
- Menu Linux : `com.ft_next.training.desktop`.

Ne pas déplacer/renommer la racine après le premier lancement, y compris entre
deux mises à jour ; ne pas supprimer les volumes ni réinitialiser Podman pour
résoudre un refus d'installation.

## Mettre à jour et sauvegarder

Les installations gérées compatibles proposent une mise à jour consentie depuis
l'interface : préparer, enregistrer les brouillons de chaque onglet, puis
mettre à jour et redémarrer. Les activités incompatibles ou les onglets non
prêts doivent être traités avant de réessayer.

`FT_NEXT_UPDATE_CHECK=0` désactive le réseau de mise à jour sans désactiver
l'application locale. Le mécanisme, ses refus de compatibilité, le rollback de
code et les cas nécessitant une intervention sont détaillés dans
[Releases et mises à jour](RELEASES.md). Ne pas relancer l'installateur neuf
pour mettre à jour une cible existante.

L'export JSON de progression est disponible dans **Compte et réglages**.
Il ne remplace pas une sauvegarde complète de PostgreSQL. Le rollback de
l'updater ne sauvegarde pas la base et n'annule pas une migration destructive.
