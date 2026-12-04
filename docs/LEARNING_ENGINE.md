# Learning Engine

Le moteur v1 est volontairement transparent.

Priorité exacte d'un exercice, calculée sur les compétences qu'il mobilise :

```text
(1 − maîtrise moyenne) × 2
+ incertitude moyenne
+ pertinence examen de l'exercice
+ 2 si une révision arrive à échéance
+ 1,5 si une mécanique est fragile
+ 0,2 par erreur récente sur ces compétences (plafonné à 1)
+ (1 − transfert moyen) × 0,3
− 0,9 par tentative de cet exercice dans la dernière heure
− 1 par prérequis non maîtrisé
+ urgence examen × (pertinence + 1 si révision due)
```

Un prérequis non maîtrisé (probabilité < 0,4 ou deux échecs récents) n'exclut jamais
un exercice : tout exercice disponible reste candidat, et chaque prérequis manquant
baisse simplement sa priorité d'un point. Les candidats sont triés par priorité
décroissante puis par difficulté croissante ; la recommandation du moment est le
premier de cette liste.

Les preuves sont pondérées par réussite, aide demandée, délai, mode chronométré et rappel différé.

Couleur d'une compétence :
- rouge : échec récent, ou tentée avec une probabilité de maîtrise < 0,45 ;
- vert : maîtrise ≥ 0,7, incertitude ≤ 0,4, rétention ≥ 0,6, robustesse ≥ 0,5,
  transfert ≥ 0,4, et au moins une journée distincte de réussite sans aide ;
- gris : tout le reste.

Progression visible :
- maîtrise ;
- rétention ;
- transfert ;
- robustesse.
