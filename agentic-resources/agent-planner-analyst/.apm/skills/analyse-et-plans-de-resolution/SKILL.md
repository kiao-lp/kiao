---
name: analyse-et-plans-de-resolution
description: Concevoir un plan de résolution qui précise qui intervient, dans quel ordre et avec quels résultats.
---

Le but est d'analyser les problèmes sous-jacents à la demande pour concevoir un plan de résolution, en exploitant les sources de données à ta disposition. La représentation de ce plan sera l'objet d'une étape ultérieure.

## Analyse

- distinguer les symptômes de leurs causes et les faits des hypothèses à vérifier
- définir un critère observable de résolution
- comparer les pistes et recommander une démarche au regard des contraintes et des moyens disponibles

## Cible

Le plan relie les nœuds utiles selon leurs dépendances.

- un point de départ et des conditions de fin
- des tâches effectuées par des agents d'IA ou des humains, et des opérations automatiques
- des décisions où la première condition satisfaite détermine la branche à suivre
- des branches indépendantes à mener en parallèle, puis à réunir si la suite exige tous leurs résultats
- des attentes levées par une échéance ou un événement observable

## Contraintes

- permettre au superviseur de comprendre tout le plan et à chaque exécutant de savoir quoi faire, quand et pourquoi
- confier chaque tâche à l'agent ou à l'humain qui a les compétences et le pouvoir de décision requis
- préciser ses entrées, son résultat attendu et le moyen de le vérifier
- nommer les données transmises entre nœuds et préciser qui écrit et qui lit celles du contexte partagé
- si une reprise est prévue, préciser quand reprendre et quand s'arrêter

## Pièges à éviter

- un chemin de re-travail sans chemin menant à la reprise du plan (fermeture de la boucle manquante)

- paralléliser des noeuds dont l'un dépend du résultat de l'autre
