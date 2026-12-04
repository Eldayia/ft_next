# Design system

Direction : calme, professionnelle et durable plusieurs heures. Le thème par défaut est Catppuccin Mocha (sombre) ; l'interface reste lisible dans les six thèmes.

## Thèmes

| id | description |
|---|---|
| `mocha` (défaut) | Catppuccin Mocha |
| `macchiato` | Catppuccin Macchiato |
| `frappe` | Catppuccin Frappé |
| `latte` | Catppuccin Latte (clair) |
| `classic-dark` | ancienne palette sombre de Ft_Next |
| `neutral-light` | clair neutre, sans teinte Catppuccin |

Le choix (un id ou `system`, qui prend Mocha ou Latte selon `prefers-color-scheme`) est stocké dans `localStorage` sous la clé `ft-next:theme`. Un id inconnu retombe sur Mocha.

- `public/theme-init.js` pose `data-theme`, `color-scheme` et `<meta name="theme-color">` avant le premier rendu. C'est un script classique, ni inline ni module : la CSP n'autorise que `script-src 'self'`.
- `src/ui/theme.ts` : registre des thèmes, lecture, application et hook `useTheme` (synchronisé entre onglets).
- `src/ui/themes.css` : un bloc `:root[data-theme='<id>']` par thème, avec des valeurs hexadécimales littérales (le test de contraste les lit). Les nuances dérivées (`--accent-soft`, `--accent-border`, `--accent-hover`, `--success-soft`, `--danger-soft`, `--success-border`, `--danger-border`) sont calculées avec `color-mix`, uniquement pour du décoratif.
- Ajouter un thème : l'ajouter dans `theme.ts`, `theme-init.js` et `themes.css` ; `tests/theme.test.ts` vérifie la cohérence et les contrastes.

## Jetons sémantiques

`--bg`, `--bg-soft` (barre latérale, barre d'éditeur ; l'en-tête est un `--bg` translucide flouté), `--bg-inset` (champs, code, éditeur), `--surface` (cartes), `--raised` / `--raised-hover`, `--border` / `--border-strong`, `--text`, `--text-soft`, `--muted`, `--subtle`, `--faint`, `--accent`, `--accent-text`, `--on-accent`, `--success` / `--danger` / `--warning` (remplissages, points) et `--success-text` / `--danger-text` / `--warning-text` (texte), `--code-accent`, `--code-error`, `--caret`, `--selection`, `--shadow`, `--scrim`.

L'éditeur de code (`src/ui/code-editor/theme.ts`) utilise `--caret`, `--selection` et les jetons de coloration `--syntax-keyword`, `--syntax-type`, `--syntax-string`, `--syntax-number`, `--syntax-comment`, `--syntax-function`, `--syntax-preproc`, `--syntax-operator`. Sa taille et sa police viennent des variables `--editor-size` et `--editor-font` posées par `src/ui/code-editor.tsx`.

Règles :
- `style.css` ne contient aucune couleur en dur ; tout passe par ces jetons (vérifié par `tests/theme.test.ts`).
- Les couleurs vives brutes de Latte (vert, pêche, jaune) ne sont jamais utilisées comme texte : on utilise les variantes `*-text`.
- Contrastes visés : texte/fond ≥ 7 (≥ 6,5 sur les surfaces), `--muted` ≥ 4,5, `--subtle` ≥ 4,3 sur les fonds et ≥ 4,5 sur `--bg-inset` et `--raised`, `--faint` ≥ 4,5 sur `--bg` et `--bg-inset`, `--text-soft` ≥ 4,5 sur `--bg-inset` et `--raised`, `--accent-text`, `--*-text` et `--on-accent`/`--accent` ≥ 4,5.
- Écarts assumés par rapport aux palettes officielles : en Latte, `--accent` vaut `#2058c8` (le bleu `#1e66f5` n'atteint pas 4,5:1 sur les teintes douces) ; `--success-text`, `--danger-text` et `--warning-text` de Latte sont légèrement assombris pour la même raison ; les gris secondaires (`--faint`, `--subtle`, `--text-soft` et `--muted` en Latte) sont assombris dans les thèmes clairs et éclaircis dans les thèmes sombres (le `--raised` de Frappé est assombri) pour tenir les seuils ci-dessus sur les paires réelles du CSS (`.notice`, `.local-tag`, numéros de ligne des leçons).
- L'accent sert aux actions et sélections, pas à décorer tout l'écran.

Pas de particules, vidéo de fond, gros halos ou gamification agressive. Les animations restent discrètes. L'inspiration « eau » doit rester une sensation de fluidité, pas un décor.

## Navigation

- La route (page, rubrique, leçon, axe, et au plus une surcouche : fiche, atelier ou session) est portée par le hash : `#/maintenant`, `#/apprendre/entrainement`, `#/apprendre/lecons/<leçon>`, `#/apprendre/preparation-c/<axe>`, `#/apprendre/sprint`, `#/simuler`, `#/progres`, `#/compte`, suivis au besoin de `/exercice/<id>`, `/tentative/<id>` ou `/session/<id>`. Pas de routage par chemin. Logique pure dans `src/ui/navigation.ts`.
- Le bouton Retour du navigateur, le rechargement et les liens du fil d'Ariane fonctionnent. Les anciennes rubriques (`recommandee`, `classique`, `aleatoire`) redirigent vers l'Entraînement ; une page inconnue retombe sur Maintenant, une rubrique inconnue sur l'Entraînement.
- Menu Apprendre groupé : Pratiquer (Entraînement, Préparation C), Comprendre (Leçons), Consolider (Révisions dues, Faiblesses), Séquences (Sprint). Les intitulés de groupe ne sont pas interactifs.
- Fil d'Ariane (`<nav aria-label="Fil d'Ariane"><ol>`) : parents en liens, page courante en `<span aria-current="page">`, jamais un titre.
- Pendant une session active, la navigation est désactivée avec une explication ; le menu actif porte `aria-current`.
- Raccourcis (inactifs dans un champ, pendant une session ou une mise à jour) : `Alt+1…5` (Maintenant, Apprendre, Simuler, Progrès, Compte, via `event.code`), `/` recherche, `?` aide, `Alt+U` notice de mise à jour, `Échap` retour depuis une fiche ou une leçon.
- Le thème se choisit sur l'écran d'entrée et dans Compte et réglages (plus dans la barre latérale) ; le bas de la barre latérale réunit le profil et l'accès à Compte et réglages en un seul bouton.
- Mobile (< 760 px) : la barre latérale devient un bandeau ; Compte et réglages et Quitter y restent accessibles.
- Rien d'autre que la mise à jour en cours ne doit utiliser `inert`.
