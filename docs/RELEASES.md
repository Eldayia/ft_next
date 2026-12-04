# Releases et mises à jour de Ft_Next

## Statut et périmètre

**Chantier en cours, pas une annonce de disponibilité.** Le code présent couvre
le packaging Linux/Windows/macOS, les installations neuves et la mise à jour intégrée.
Les interfaces entre lots, tests, workflows et essais sur machines réelles
restent à confirmer par validation finale. Aucune nouvelle release, création
de tag ou opération de push n'a été effectuée dans ce chantier, faute
d'autorisation explicite.

La distribution cible Linux x64, Windows 10/11 x64 et macOS Apple Silicon
(arm64, macOS 12+), avec **Node.js 26.14.0**
embarqué et application locale React/Express préconstruite. Podman reste un
prérequis préparé séparément (Linux local/rootless ; Windows machine Podman
locale avec WSL2) mais n'est requis que pour le **runner** (compilation) et
la **migration d'une installation PostgreSQL héritée** : une installation
fraîche démarre et fonctionne sans lui. Aucun nouveau parcours n'installe
silencieusement des paquets système ou une VM ; aucun npm/build n'est requis
sur le poste utilisateur. Voir [Installation](INSTALLATION.md).

## Assets et protocole de release

Pour une version stable `VERSION` (sans prérelease) :

| Asset | Rôle |
| --- | --- |
| `Ft_Next-vVERSION-linux-x64.tar.gz` | Portable Linux, `launch.sh` |
| `Ft_Next-vVERSION-win32-x64.zip` | Portable Windows, `launch.cmd` |
| `Ft_Next-vVERSION-linux-x64-install.run` | Installateur Linux auto-extractible, payload hors ligne |
| `Ft_Next-vVERSION-win32-x64-setup.exe` | Setup utilisateur Inno Setup, payload hors ligne, **non signé** |
| `Ft_Next-vVERSION-linux-x64.update.gz` | Bundle de mise à jour Linux |
| `Ft_Next-vVERSION-win32-x64.update.gz` | Bundle de mise à jour Windows |
| `Ft_Next-vVERSION-darwin-arm64.tar.gz` | Portable macOS Apple Silicon, `launch.sh` |
| `Ft_Next-vVERSION-darwin-arm64-install.run` | Installateur macOS auto-extractible (`sh …`), payload hors ligne, **non signé ni notarisé** |
| `Ft_Next-vVERSION-darwin-arm64.update.gz` | Bundle de mise à jour macOS |
| `update-manifest.json` | Contrat de mise à jour, schéma/protocole 1, **exactement** Linux + Windows |
| `update-manifest-darwin-arm64.json` | Même contrat, artefact macOS seul |
| `SHA256SUMS` | Sommes des archives, installateurs, bundles et manifeste |

Les archives contiennent aussi `install.sh` et
`Install-Ft_Next.ps1` / `Install-Ft_Next.cmd`. Les installateurs sont
fresh-only ; ils ne remplacent ni n'adoptent une cible existante.
Le setup Windows ne dispose d'aucun certificat fourni : les avertissements ou
blocages SmartScreen doivent être annoncés, pas présentés comme contournés.

**Synchronisation finale requise :** vérifier que génération, tests, smoke et
listes d'assets utilisent tous les noms ci-dessus, notamment le suffixe Linux
`-install.run`. Leur présence dans le code ne prouve pas que les artefacts ont
déjà été construits, testés ou publiés.

**Manifeste macOS séparé.** Les updaters jusqu'à 0.4.0 refusent un
`update-manifest.json` qui contient plus de deux artefacts ou une plateforme
inconnue : y ajouter macOS bloquerait la mise à jour de toutes les
installations Linux/Windows existantes. Ce fichier reste donc strictement
Linux + Windows ; un client macOS lit `update-manifest-darwin-arm64.json`
(même schéma, un seul artefact) et n'utilise jamais le fichier historique en
repli. Les deux manifestes partagent version, commit et `serviceFingerprint`.

Le manifeste lie dépôt `Eldayia/ft_next`, version, tag exact `vVERSION`, commit,
`minUpdaterProtocol: 1`, `stateCompatibility` et `serviceFingerprint`.
Chaque bundle de format **`ftnext-gzip-v1`** est borné : taille téléchargée,
taille décompressée, nombre d'entrées et chemins autorisés sont vérifiés ;
un fichier `.update.gz` n'est pas une archive portable à lancer manuellement.
`release.json` décrit la version, la plateforme, le runtime et la compatibilité
du payload installé. Le runtime téléchargé au packaging est vérifié contre la
somme officielle de nodejs.org.

## Parcours utilisateur consenti

Le serveur recherche la dernière release **stable** via
`https://api.github.com/repos/Eldayia/ft_next/releases/latest`.
Les brouillons et préreleases ne sont pas des offres de mise à jour.
Les résultats sont mis en cache en mémoire pour 24 h par processus ; une panne,
un rate limit ou l'absence de métadonnées utilisables n'empêche pas le travail
local. `FT_NEXT_UPDATE_CHECK=0` désactive le réseau de mise à jour. Ce réglage
n'empêche pas la préparation paresseuse de l'image du runner à la première
compilation.

Le comportement implémenté, à valider de bout en bout, est :

1. **Proposer et consentir** à une version précise depuis l'interface. Rien
   n'est remplacé au seul motif qu'une nouvelle release existe ; si l'offre
   change, un nouveau consentement est nécessaire.
2. **Préparer** : télécharger le bundle de la bonne plateforme, vérifier
   taille/SHA-256/métadonnées, extraire dans un staging privé sous `.local/`.
   L'interface affiche les phases et la progression du téléchargement.
3. **Flush des brouillons et coordination** : les onglets participants doivent
   enregistrer leurs brouillons et confirmer qu'ils sont prêts. Hard,
   simulation, action incompatible ou onglet non répondant empêche
   l'application de la mise à jour. Terminer les activités et préserver le
   travail avant de fermer/recharger les autres onglets.
4. **Mettre à jour et redémarrer** : le superviseur bloque les nouvelles actions,
   attend l'état quiescent, passe la main au helper puis arrête le serveur avant
   le remplacement. Les onglets sont verrouillés pendant cette phase.
5. **Vérifier et reconnecter** : la nouvelle instance doit répondre avec la
   version attendue et une identité d'instance différente avant rechargement
   des onglets. Une perte de connexion n'est jamais une preuve de succès.

La coordination navigateur repose sur Web Locks et BroadcastChannel pour les
onglets du même contexte navigateur. Elle n'est pas une garantie de sauvegarde
de brouillons ouverts dans un autre profil/navigateur ou une ancienne interface.
Fermer proprement ces autres clients après avoir sauvegardé leur travail avant
une mise à jour. Sans API de coordination disponible, ne pas forcer l'opération.

## Installation reconnue et refus de compatibilité

Le marqueur `.local/installation.json` contient :

```json
{
  "schema": 1,
  "mode": "portable",
  "platform": "linux-x64",
  "updaterProtocol": 1
}
```

Les autres valeurs reconnues sont `mode: "installed"` et
`platform: "win32-x64"`. Ce marqueur est produit par les nouveaux parcours ;
ce n'est pas un fichier à créer à la main pour transformer un checkout source
en installation supportée.

La mise à jour automatique échoue fermée si :

- plateforme non prise en charge, checkout source/Git, marqueur ou métadonnées
  invalides, lancement non supervisé ;
- protocole incompatible, `stateCompatibility` différent ou
  `serviceFingerprint` différent de l'installation reconnue ;
- bundle altéré, métadonnées incohérentes, chemins dangereux, limite dépassée,
  verrou détenu ou récupération précédente non résolue ;
- activité incompatible, flush impossible ou coordination des onglets échouée.

L'empreinte des services couvre les fichiers prévus dans `SERVICE_FILES` du
noyau de mise à jour (`scripts/services.ts`, `scripts/path-identity.ts`,
`scripts/Containerfile.runner`, `scripts/seccomp-runner.json`,
`src/server/db.ts`). Ces fichiers restent réels mais **inutilisés à
l'exécution** du serveur compilé (`tsx` et `pg` idem) : les anciens
updaters exigent leur présence. Une release modifiant ces éléments ne doit
pas être forcée via l'auto-update : elle nécessite une migration contrôlée.
`fingerprintScheme:2` (empreinte déclarée par la release) est implémenté
dans le code mais **non publié**. Il n'existe pas de rollback général des
services, du schéma SQL ou d'une migration destructive.

### Release suivant 0.1.1 : renommage des identifiants persistants

Cette release remplace l'ancien nom de marque dans les identifiants
persistants (conteneur `ft-next-db`, volume `ft-next-postgres`, image
`localhost/ft-next-runner:1`, étiquette `app.ft_next`, racines `~/.local/share/ft_next`
et `%LOCALAPPDATA%\Ft_Next`, journaux Windows dans
`%LOCALAPPDATA%\Ft_Next-InstallerLogs`). `scripts/services.ts` change donc
l'empreinte `serviceFingerprint` : une installation 0.1.1 n'est **pas** mise à
jour automatiquement et voit `SERVICE_MISMATCH` (installation manuelle
requise). Aucune migration de données n'est fournie ; la progression ne
suit pas toute seule. Procédure :

1. Avant de désinstaller, dans l'ancienne version : **Compte et réglages** →
   **Exporter ma progression** (un fichier par blaze).
2. Arrêter puis supprimer l'ancien conteneur `next-friends-db` (`podman stop
   next-friends-db && podman rm next-friends-db`) : il occupe
   `127.0.0.1:54330` et la création de `ft-next-db` échouerait.
3. Supprimer l'ancienne racine d'installation et l'ancienne image Podman ;
   conserver l'ancien volume : il contient la progression d'avant export et
   ne doit pas être supprimé tant que l'import dans la nouvelle installation
   n'a pas été vérifié.
4. Supprimer les anciens raccourcis : Linux
   `~/.local/share/applications/com.ft_next.training.desktop` et la copie du
   Bureau (qui pointent vers `next-friends`) ; Windows `Ft_Next.lnk` (qui
   pointe vers `NextFriends`). L'installateur ne remplace jamais un raccourci
   existant : un raccourci 0.1.1 conservé lancerait l'ancienne installation.
5. Installer la nouvelle release à neuf, puis **Compte et réglages** →
   **Importer une sauvegarde…** avec le même blaze.

Un volume ou un conteneur ancien restant n'est pas réutilisé par la nouvelle
version.

`bootstrap.mjs` et les lanceurs `launch.sh` / `launch.cmd` sont des points
d'entrée **stables de protocole 1**, hors remplacement par les bundles.
Un changement de ce protocole impose une migration contrôlée, et non une
promesse que le bootstrap sera auto-remplacé.

Les raccourcis créés à l'installation pointent vers `launch-desktop.sh`
(Linux, `Terminal=false`) ou `launch-desktop.cmd` (Windows, console minimisée),
eux aussi stables et jamais remplacés par un bundle. La mise à jour automatique
**ne réécrit pas les raccourcis existants** : un raccourci créé avant ce
changement (`Terminal=true`, `launch.sh` ou `launch.cmd`) garde son ancien
comportement jusqu'à sa recréation.

## Persistance, récupération et limites opérationnelles

L'updater garde la **même racine**. `.local/` est exclu du payload remplaçable
et préservé : la base vivante `ft-next.db` (SQLite) s'y trouve, donc une copie
de `.local/` sauvegarde la progression. Le volume `ft-next-postgres` et le
conteneur `ft-next-db` d'une installation migrée ne reçoivent plus
d'écritures ; ils restent l'historique d'avant migration et ne doivent pas
être renommés ou supprimés. L'étiquette propriétaire liée au chemin racine
reste à conserver.

Les jobs utilisent `.local/updates/<jobId>/` pour archive, staging, journal
`job.json`, `backup/` du code et copie du helper. `active.json` /
`recovery.json` sous `.local/updates/` permettent de suivre et récupérer une
opération interrompue. Le runtime du helper est copié hors du payload dans
`.local/updater-runtime` ; c'est notamment nécessaire sous Windows pour ne pas
garder le `node.exe` remplacé ouvert. Le redémarrage écrit aussi
`.local/update-supervisor.log`. Le superviseur détaché écrit
`.local/logs/supervisor.log` et les lanceurs de raccourcis
`.local/logs/launcher.log` ; `.local/supervisor.json` (pid, port, identifiant
d'instance) est écrit quand l'instance est prête et supprimé à son arrêt.

Le code prévoit un retour à l'ancien payload en cas d'échec du healthcheck et
une récupération au lancement après interruption. Ce n'est pas une garantie
absolue face à une panne disque, droits modifiés, antivirus bloquant un
renommage, journal corrompu ou processus impossible à arrêter.
La validation finale doit exercer ces cas, particulièrement sous Windows.

**Le backup/rollback concerne le code uniquement.** Il ne touche pas `.local/`.
Avant une opération risquée, exporter la progression et copier le dossier
`.local/` : la base SQLite `ft-next.db` s'y trouve, donc une copie de
`.local/` contient les données. Le volume PostgreSQL hérité n'est plus
écrit ; il reste l'historique d'avant migration et se conserve.

En cas d'état inconnu ou de redémarrage non confirmé :

- Ne pas conclure que la mise à jour a réussi ; ne pas relancer un installateur
  neuf, extraire une archive par-dessus ou lancer une seconde instance à l'aveugle.
- Préserver le travail, les journaux et les backups ; vérifier les processus
  actifs avant une relance par le lanceur stable au même chemin.
- Si la récupération refuse de continuer, faire diagnostiquer l'état sans
  supprimer manuellement les verrous/journaux, `.local/` ou les volumes.

Les anciennes installations source/Git ne sont pas automatiquement adoptées.
Leur transition exige sauvegardes et migration en place contrôlée au même
chemin ; cette procédure reste hors couverture. Ne pas déplacer ou supprimer
le dossier historique pour contourner un refus.

## Intégrité et limites de confiance

Les téléchargements passent par HTTPS avec validation TLS et restrictions des
URLs/redirections attendues. Le manifeste, les tailles et les SHA-256 assurent
la cohérence des fichiers et leur intégrité de transport par rapport aux
métadonnées de la release.

**Ce n'est pas une signature cryptographique d'éditeur indépendante.**
Un attaquant contrôlant le compte/dépôt GitHub ou sa chaîne de publication
pourrait modifier ensemble payload et hashs. Ni `SHA256SUMS`, ni le manifeste,
ni un digest fourni par la même plateforme ne protège contre cette compromission.
Les binaires Windows ne sont pas signés ; aucune signature fictive ou garantie
SmartScreen n'est annoncée.

## Préparer une release — mainteneurs

Les commandes suivantes sont des instructions **à exécuter ultérieurement**,
pas des opérations effectuées par ce chantier. Ne pas créer de tag, pousser ou
publier (y compris par un dispatch `publish=true`, qui commite, tague et pousse
sur `main`) sans autorisation explicite.

### 1. Vérifier le code et les trois plateformes sans publication

Sur le poste Linux de développement préparé avec Podman/Chromium :

```sh
npm ci
npm run services
npm run build
npm run test:unit
npm run test:services
npm run test:e2e
```

Le développeur doit contrôler que les nouveaux tests de mise à jour et de
récupération sont bien exécutés, notamment les E2E ajoutés : la présence d'un
fichier de test ne l'ajoute pas automatiquement à `test:e2e`.

Après autorisation de pousser la branche de travail, déclencher uniquement la
validation/production d'artefacts du workflow de release :

```sh
gh workflow run release.yml --repo Eldayia/ft_next --ref NOM_DE_BRANCHE -f publish=false
```

Un dispatch de branche avec `publish=false` doit construire/tester/package les
trois plateformes et assembler les assets, **sans publier** (ni commit, ni tag,
et la version de `package.json` de cette branche est validée telle quelle). Un
dispatch de branche autre que `main` avec `publish=true` échoue dès le job
`prepare`, sans rien écrire.

### 2. Packaging local facultatif, sur chaque hôte natif

Linux x64 (choisir un nouveau dossier de sortie) :

```sh
OUTPUT_DIR=release-linux node scripts/package-linux.mjs
node scripts/assemble-release.mjs installer --metadata-dir release-linux
node scripts/smoke-release.mjs --metadata-dir release-linux
```

Windows x64 natif, PowerShell, avec Inno Setup installé préalablement sur le
poste de packaging :

```powershell
$env:OUTPUT_DIR = 'release-windows'
node scripts/package-windows.mjs
$env:ISCC_PATH = 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
node scripts/assemble-release.mjs installer --metadata-dir release-windows
node scripts/smoke-release.mjs --metadata-dir release-windows
```

macOS Apple Silicon natif :

```sh
OUTPUT_DIR=release-macos node scripts/package-macos.mjs
node scripts/assemble-release.mjs installer --metadata-dir release-macos
node scripts/smoke-release.mjs --metadata-dir release-macos
```

Les packagers reconstruisent l'interface et vérifient le runtime embarqué.
Après récupération des trois dossiers issus du **même commit/version**, sur
un poste d'assemblage avec le checkout correspondant :

```sh
node scripts/assemble-release.mjs assemble --metadata-dir release-linux --metadata-dir release-windows --metadata-dir release-macos --output-dir release-final --commit "$(git rev-parse HEAD)"
```

L'assemblage vérifie les trois plateformes, versions, empreintes de services et
hashs, puis produit les manifestes et `SHA256SUMS` dans un nouveau dossier.
Il ne publie pas. Les métadonnées intermédiaires ne sont pas des assets publics.

### 3. Publication

**Parcours recommandé : dispatch depuis GitHub, version automatique.** Depuis
`main` (aucune modification manuelle de `package.json`, aucun tag à pousser) :

```sh
gh workflow run release.yml --repo Eldayia/ft_next --ref main -f publish=true -f bump=patch
# ou une version explicite, strictement supérieure à l'actuelle :
gh workflow run release.yml --repo Eldayia/ft_next --ref main -f publish=true -f version=1.4.0
```

Entrées : `publish` (faux par défaut : validation seule), `bump`
(`patch`, `minor`, `major`, défaut `patch`) et `version` optionnelle `X.Y.Z`
stricte (sans `v` ni prérelease ; elle prime sur `bump`). Avant tout dispatch
publiant, faire approuver le numéro attendu et les preuves de validation.

Le job `prepare` (script `scripts/prepare-release.mjs`) :

1. refuse tout dispatch publiant hors `main`, une version non stricte ou
   non supérieure à `package.json`, un `package-lock.json` incohérent ;
2. vérifie que `main` distant est encore le commit du dispatch et que le tag
   `vX.Y.Z` n'existe ni localement ni sur le dépôt distant ;
3. ne modifie que les champs `version` de `package.json` et
   `package-lock.json` (mise en forme conservée), commite
   `chore(release): vX.Y.Z` (auteur `github-actions[bot]`), crée le tag annoté ;
4. pousse commit et tag en un seul `git push --atomic`, **sans force** : si
   `main` a avancé ou si le tag est apparu entre-temps, rien n'est poussé et
   le run échoue ; relancer ensuite le dispatch.

Un push fait avec `GITHUB_TOKEN` ne déclenche aucun autre workflow : tests,
packaging, assemblage et publication se déroulent donc **dans le même run**, sur
le SHA du commit de release (transmis en sortie de `prepare`, passé à tous les
`checkout` et à `ci.yml` via son entrée `ref`). Les gardes reçoivent
`RELEASE_REF=refs/tags/vX.Y.Z` explicitement : `resolveReleaseRef` n'accepte
cette surcharge que pour un tag stable strict, depuis un dispatch sur
`main` ; `verifyIdentity` reste inchangée (tag = `package.json`, tag distant
= commit du checkout). Si les tests ou le packaging échouent après le push,
le commit et le tag restent sur `main` sans release ; corriger puis, au choix,
republier ce tag existant (dispatch sur le tag ci-dessous) ou publier une
version supérieure.

**Parcours historique : tag poussé à la main** (toujours supporté). La version
de `package.json` doit être exactement `VERSION` :

```sh
git tag -a vVERSION -m "Ft_Next vVERSION" COMMIT_APPROUVE
git push origin refs/tags/vVERSION
```

Le push du tag déclenche la publication. Pour un tag distant déjà approuvé,
un dispatch explicite est également prévu (`bump` et `version` ignorés ou
refusés pour un tag) :

```sh
gh workflow run release.yml --repo Eldayia/ft_next --ref vVERSION -f publish=true
```

Une seule release publiante à la fois (groupe de concurrence `release-publish`,
sans annulation du run en cours). Prérequis : la protection de `main` doit
autoriser `github-actions[bot]` à pousser (sinon `prepare` échoue proprement,
sans tag) et le dépôt doit permettre aux workflows d'écrire avec `GITHUB_TOKEN`.

Le workflow enchaîne `prepare`, `identity` (garde rapide du tag/version),
`tests` (réutilise `ci.yml` : suite Linux complète + E2E, tests portables
Windows), puis le packaging. La liste des tests Windows n'existe que dans
`ci.yml`. Les fins de ligne sont fixées par `.gitattributes`, pour que les
fichiers empaquetés et les tests de contrat voient les mêmes octets sur les deux
plateformes. Les jobs de packaging Linux et Windows doivent tous deux avoir
réussi, puis l'assemblage être complet, **avant** création/reprise d'une draft
et upload. Le job de publication revalide l'identité, les fichiers et les octets
relus sur GitHub avant de publier. Seuls `prepare` (commit, tag, push) et
`publish` disposent de `contents: write` ; tests et packaging restent en
lecture. Une relance ne peut reprendre qu'une draft d'identité strictement
identique ; une release déjà publiée ou une draft différente n'est pas écrasée.

## Validation finale à consigner

- Linux : build, `npm run test:unit`, `npm run test:services` (Podman requis)
  et E2E avec Chromium ; les scénarios de compilation exigent Podman.
- Windows natif : build, sélection explicite de tests purs, archive avec
  dépendances Windows, runtime embarqué, setup utilisateur et smoke hors ligne.
  **Cela ne valide pas une VM Podman/WSL2 ni le runner C de bout en bout.**
- Essais réels Linux cible et Windows avec WSL2/machine Podman locale : premier
  lancement, persistance, runner, arrêt, refus de connexion distante/ambiguë.
- Portable et installé : consentement, flush des brouillons, autres onglets,
  activité incompatible, panne réseau, hash invalide, espace insuffisant,
  interruption/relance, rollback et absence de perte des données.
- Vérifier les chemins avec espaces/Unicode, les verrous de fichiers et
  les restrictions antivirus/politiques réelles Windows.
- Confirmer noms d'assets, marqueurs, protocole, API/UI et inclusion effective
  des nouveaux tests dans les commandes CI finales.
- Exécuter le dispatch de branche sans publication et conserver les résultats ;
  ne pas présenter des workflows écrits mais non exécutés comme validés.

Les succès et échecs devront être consignés après exécution avec leurs preuves.
Cette documentation ne revendique aucune nouvelle publication ni validation
Podman Windows complète.
