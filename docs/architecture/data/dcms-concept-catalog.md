---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# DCMS: Catalogue des concepts

- document: artefact informationnel identifiable et persisté, créé, reçu, assemblé ou manipulé.

- contenu: une unité informationnelle identifiable et structurée, destinée à être publiée ou diffusée.

Le document est le concept central de DCMS. Il peut prendre la forme d'une note, d'un fichier
de code source, d'un modèle ou d'un média. Une base de connaissances repose elle aussi sur des
documents et leurs relations.

La présentation des usages peut énumérer les bases de documents, de code source ou de
connaissances. Dans les descriptions opérationnelles et techniques, « document » désigne
l'ensemble de ces artefacts. « Contenu » précise une destination de publication ou de diffusion.

## DCMS root

Employer **DCMS root** dans la documentation, l’interface et le code pour désigner le
répertoire choisi comme racine du dépôt documentaire. La racine du dépôt Git,
l’état opérationnel et le [répertoire de travail](hybridflow-concept-catalog.md#répertoire-de-travail)
peuvent partager ce chemin. Ils gardent chacun leur fonction.

## DCMS link

Employer **DCMS link** pour une référence à un document ou à un dossier qui commence par
un seul `/` et se résout depuis le DCMS root. Par exemple, `/docs/guide.md` désigne un document,
`/docs` un dossier et `/` le DCMS root lui-même.
Le lien reste indépendant de l’origine web et du point de montage de Dashboard.
Un [lien Hybridflow](hybridflow-concept-catalog.md#hybridflow-link) désigne un tableau ou
un nœud. Le déplacement d’un document ne change pas ce lien.

## Périmètre des traitements

Le responsable du dépôt peut exclure des chemins des migrations, des mises à jour
de liens ou de la recherche automatique. Une exclusion limite un traitement.
Elle ne change ni la nature du document, ni la possibilité de cibler directement son dossier.
Chaque dépôt possède sa configuration partagée. L’état d’exécution et les préférences
d’affichage ont leur propre durée de vie.

Voir les [chemins, conversions et règles de parcours](/docs/solution-design/partitions/dcms/document-store.md) et les
[documents de configuration](/docs/solution-design/partitions/dcms/config-documents.md).
