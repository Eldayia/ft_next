# Ft_Next — édition amis

Cette version de Ft_Next est préparée pour **Kali Linux, Arch Linux et Windows 10/11** et ne contient aucun profil préchargé.

## Linux portable (Fedora, x64)

La release Linux x64 inclut un runtime Node LTS et se lance avec `./launch.sh` :
aucun `sudo`, gestionnaire de paquets, GTK, Python, npm ou Node système n'est
requis. **Podman doit déjà être installé et opérationnel localement** ; aucun
moteur ni paquet système n'est installé automatiquement. La première
préparation des services peut nécessiter Internet, mais l'application ne dépend
pas de l'API GitHub. Voir [le guide portable Linux](docs/PORTABLE-LINUX.md)
pour les prérequis rootless, les données locales et les mises à jour manuelles.

## Installation sur Kali Linux

1. Décompresse `Ft_Next.zip`.
2. Ouvre un terminal dans le dossier `Ft_Next`.
3. Lance :

```bash
chmod +x INSTALL_KALI.sh
./INSTALL_KALI.sh
```

L'installateur utilise `apt`, prépare Podman, PostgreSQL, GTK/WebKit et installe Ft_Next dans ton menu d'applications.

## Installation sur Arch Linux

1. Décompresse `Ft_Next.zip`.
2. Ouvre un terminal dans le dossier `Ft_Next`.
3. Lance :

```bash
chmod +x INSTALL_ARCH.sh
./INSTALL_ARCH.sh
```

L'installateur utilise `pacman`, vérifie Podman rootless, prépare PostgreSQL et installe Ft_Next dans ton menu d'applications. Il effectue une mise à niveau complète du système avec `pacman -Syu` afin d'éviter une mise à niveau partielle non prise en charge par Arch.

Si l'installation signale l'absence de plages `subuid`/`subgid`, suis la commande affichée, reconnecte ta session puis relance le script. Avec un noyau `linux-hardened`, il peut aussi être nécessaire d'activer `kernel.unprivileged_userns_clone=1` pour Podman rootless.

Pour exécuter les tests E2E de développement sur Arch, installe aussi `chromium` avec `sudo pacman -S chromium`. Ce navigateur n'est pas nécessaire pour utiliser l'application, qui s'appuie sur WebKitGTK.

## Installation sur Windows 10/11

1. Décompresse `Ft_Next.zip`.
2. Si WSL2 n'est pas encore installé, ouvre PowerShell **en administrateur**, lance `wsl --install --no-distribution` puis redémarre.
3. Double-clique sur `INSTALL_WINDOWS.bat`.

L'installateur utilise `winget` pour installer Node.js LTS et Podman, crée la machine Podman (WSL2), installe Ft_Next dans `%LOCALAPPDATA%\NextFriends` (chemin technique conservé pour compatibilité) et ajoute un raccourci **Ft_Next** au menu Démarrer et au Bureau.

Ft_Next s'ouvre dans une fenêtre d'application Edge (ou Chrome). Fermer la fenêtre arrête le serveur. Pour tout arrêter, y compris PostgreSQL : `powershell -ExecutionPolicy Bypass -File "%LOCALAPPDATA%\NextFriends\scripts\stop-next.ps1"`.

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

Si le système demande un mot de passe pendant l'installation, c'est uniquement le mot de passe `sudo` de la machine pour installer les paquets système.
