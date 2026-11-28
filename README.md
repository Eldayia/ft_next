# Ft_Next — édition amis

Ft_Next est une application locale d'entraînement C, sans profil préchargé.

## Distribution Linux et Windows x64

**Chantier en cours :** les mécanismes de packaging, d'installation et de mise à
jour intégrée sont présents dans le code ; leur validation finale et la
publication restent à effectuer. Ce guide décrit le contrat de la nouvelle
distribution, pas une release déjà publiée. Voir [l'état du projet](PROJECT_STATUS.md).

| Système | Portable | Installation utilisateur neuve |
| --- | --- | --- |
| Linux x64 | `Ft_Next-vVERSION-linux-x64.tar.gz` → `./launch.sh` | `Ft_Next-vVERSION-linux-x64-install.run` |
| Windows 10/11 x64 | `Ft_Next-vVERSION-win32-x64.zip` → `launch.cmd` | `Ft_Next-vVERSION-win32-x64-setup.exe` |

`VERSION` désigne la version stable exacte. Les archives proposent également
`install.sh` et `Install-Ft_Next.ps1` / `Install-Ft_Next.cmd`. Les chemins par défaut
restent `~/.local/share/next-friends` et `%LOCALAPPDATA%\NextFriends`.
**L'installateur Windows est non signé** : aucun certificat n'est fourni et
Windows / SmartScreen peut afficher un avertissement ou appliquer un blocage.

Le runtime **Node.js 22.23.5** et l'application React/Express préconstruite sont
embarqués : aucun Node/npm système ni build n'est requis sur le poste utilisateur.
L'application s'ouvre dans le navigateur et écoute sur `127.0.0.1`.
**Podman reste un prérequis à préparer séparément** : moteur Linux local/rootless,
ou machine Podman locale avec WSL2 opérationnel sous Windows. Les nouveaux
installateurs ne téléchargent pas de paquets système, ne demandent pas de `sudo`
et ne créent pas silencieusement de machine Podman. Leur payload fonctionne hors
ligne ; le premier démarrage des services peut nécessiter Internet pour les images.

Les installateurs refusent toute cible existante, active ou située dans un
checkout Git. **Ne supprime et ne déplace pas une ancienne installation pour
contourner ce refus.** Les installations historiques/source ne sont pas adoptées
automatiquement : leur transition nécessite sauvegardes et migration contrôlée
au même chemin, non couverte actuellement.

Voir [Installation et transition](docs/INSTALLATION.md) et
[Portable Linux](docs/PORTABLE-LINUX.md). Les anciens scripts `INSTALL_KALI.sh`,
`INSTALL_ARCH.sh` et `INSTALL_WINDOWS.bat` concernent le parcours historique
depuis les sources, avec modifications système ; ils ne sont pas les nouveaux
installateurs de release.

## Mises à jour intégrées

Les nouveaux modes portable et installé utilisent le même superviseur. Une
version stable de [`Eldayia/ft_next`](https://github.com/Eldayia/ft_next/releases)
peut être proposée, jamais appliquée sans consentement : téléchargement et
vérification, sauvegarde des brouillons dans les onglets, puis remplacement et
redémarrage contrôlés. Une activité incompatible (notamment Hard ou simulation)
ou un onglet non prêt bloque l'opération.

`FT_NEXT_UPDATE_CHECK=0` désactive le réseau de mise à jour ; une panne GitHub
n'empêche pas l'utilisation locale. Conserve **le même chemin racine**, `.local/`
et les volumes Podman. Le retour arrière protège le code, **pas la base de
données**. Les limites et les validations en attente sont détaillées dans
[Releases et mises à jour](docs/RELEASES.md).

## Connexion

Il n'y a pas de mot de passe.

Entre simplement ton blaze au lancement. Si tu réutilises le même blaze sur la même machine, Ft_Next recharge ton historique local.

Les profils ne sont pas des comptes en ligne. Les données restent sur l'ordinateur.

## Contenu

Ft_Next inclut les exercices C actifs, les modes Libre / Normal / Hard, les Sprints, les leçons, les simulations, la progression adaptative et le runner C isolé avec Podman.

Tous les exercices sont accessibles en Libre, Normal et Hard sans prérequis. Les suggestions d’exercices préparatoires sont facultatives.

Les 76 exercices du catalogue sont implémentés. Chacun inclut un énoncé, un starter, des tests locaux, des indices et une solution de référence compilée automatiquement par la suite de tests.

## Date d’examen

Dans **Compte et réglages**, tu peux indiquer la date de ton examen. L’accueil affiche alors un compte à rebours, et sur les 30 derniers jours les recommandations privilégient les exercices les plus utiles pour l’examen et les révisions dues.

## Examen blanc

La simulation propose 5 niveaux sur 3 heures : un exercice tiré au hasard par niveau, en évitant les sujets des deux dernières simulations. Chaque niveau réussi rapporte 10, 15, 20, 25 puis 30 points.

## Sauvegarde

Dans **Compte et réglages**, **Exporter ma progression** enregistre tout ton parcours dans un fichier `.json`. **Importer une sauvegarde** le restaure, sur le même ordinateur ou sur un autre, en remplaçant la progression du blaze connecté. Pense à exporter avant de réinstaller Podman ou de changer d'ordinateur.

## Important

Cette édition ne prétend pas reproduire officiellement une banque privée ou garantie de sujets d'examen.

Les nouvelles distributions ne demandent pas de mot de passe système pour
installer Ft_Next. La préparation séparée de Podman / WSL2 peut relever des
droits et politiques de l'administrateur.
