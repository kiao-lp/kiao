---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Illustrer un board Hybridflow dans un document Markdown

Le JSON du document fait autorité. L’auteur peut décrire une illustration à la main,
avec un agent ou en copiant les cartes visibles d’un board. Le lecteur doit pouvoir
consulter le document après la suppression de ce board. Une équipe qui publie sur
GitHub doit aussi pouvoir vérifier l’image avant publication.

## Trois approches pour partager le dessin

| Approche | Avantage | Inconvénient |
| --- | --- | --- |
| **A. Dessiner le board entier en SVG** et lui superposer des commandes | Le même dessin sert directement aux trois usages. Les écarts de présentation sont faciles à détecter. | Il faut reprendre l’édition du texte, le défilement des notes, la navigation au clavier et le redimensionnement des cartes. |
| **B. Partager la géométrie, les symboles et les tracés** entre le board et une illustration SVG | Le board conserve ses commandes. L’aperçu et l’export utilisent le même dessin vectoriel. On peut vérifier les positions et les tracés sans exécuter de tâches. | Les cartes interactives et les cartes illustrées présentent le texte différemment. Il faut contrôler les retours à la ligne et les dimensions. |
| **C. Convertir en SVG une vue du board construite dans le navigateur** | La composition initiale réutilise la présentation du board, y compris les notes enrichies. | La conversion doit isoler les commandes et transcrire les styles, polices et contenus riches en formes autonomes. Chaque évolution du board risque de modifier l’export. |

**B est retenue.** Elle concentre les règles de dessin dans Dashboard et préserve
l’éditeur de boards. Aucun service supplémentaire ni changement du stockage des boards
n’est nécessaire. Les commandes et l’exécution restent dans Hybridflow.

## Effets sur la copie et la publication

La copie fige les positions, les dimensions mesurées, les groupes, les textes visibles,
les symboles, les états représentés et les relations entre cartes visibles.
Elle conserve les options d’affichage désactivées du board et reprend le libellé d’agent
affiché sur chaque carte IA. Le même moteur applique les
[options du bloc Markdown](../../../../docs/user-manual/dcms/hybridflow-boards.md#display-options)
à l’aperçu et au SVG exporté.
Le dessin garde les types des entrées et sorties pour signaler les incompatibilités.
L’auteur doit relire les titres et les notes, qui peuvent contenir des valeurs résolues.
Les instructions des tâches, les conditions de routage et les conversations restent sur le board.

Une modification du JSON recalcule l’aperçu localement. La [publication](../plugins/markdown-edit/static-versions.md)
régénère ensuite l’image à la demande. Si le JSON est invalide, Dashboard conserve la source et
signale l’erreur. Une image publiée précédemment peut donc être périmée.

Pour contrôler le résultat, comparer les cartes, le contour du groupe, le losange et les
deux branches nommées de l’[exemple](../../../../docs/user-manual/dcms/hybridflow-boards.md).
Modifier un libellé dans le document, vérifier le board inchangé, rouvrir le document sans
accès au board puis ouvrir le SVG seul.
