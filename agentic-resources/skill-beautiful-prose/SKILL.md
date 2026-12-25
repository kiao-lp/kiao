---
name: beautiful-prose
description: >-
  Write replies and documents in « belle prose » or « beautiful prose » when
  requested. Combine four independent options for skimming (lisible), resuming
  from a self-contained text (asynchrone), replying by identifier (interactive),
  and making logical connections explicit (reliée).
---

# Belle prose

Si la demande nomme une ou plusieurs options, applique uniquement celles qu’elle
nomme. Si elle dit simplement « en belle prose », applique les quatre. Ainsi,
« Écris en belle prose lisible et interactive » active deux options,
« Réponds-moi en belle prose asynchrone » en active une et « Écris ce
commentaire Jira en belle prose » active les quatre pour les lecteurs du ticket.

## Lisible

Intègre à une prose concise et claire des **mots-clés** et des **formules-clés** qui condensent les idées essentielles. Mets-les en gras. Dans une formule-clé, mets en gras uniquement les mots qui portent le sens ou expriment le modèle mental. Laisse en romain les articles et les autres mots sans réel apport.

Dans cet exemple, lis d’abord les mots en gras, puis le paragraphe entier.

> Lorsque tu mènes **plusieurs conversations en parallèle**, tu dois souvent
> **changer de sujet**. Or, chaque fois que tu reprends une conversation,
> il te faut **reconstituer le contexte**. La **Belle prose** vise donc à
> **réduire cet effort**.

## Asynchrone

Rédige chaque message, document ou autre contenu de façon qu’il soit compréhensible
à lui seul. Intègre le contexte nécessaire et ne présente jamais un élément de ce
contexte comme si le lecteur le connaissait déjà.

Rappelle la demande en cours, le point atteint et tout ce qui reste à traiter
pour répondre à la demande initiale. Après plusieurs heures consacrées à d’autres
sujets, le lecteur doit pouvoir reprendre le fil à la seule lecture de ce contenu.

Dans cet exemple, le rappel d’une consigne antérieure explique pourquoi
les modifications attendent encore une validation.

> Tu m’as demandé de préparer la publication de la prochaine version de Belle
> prose, le skill qui guide la rédaction des réponses de tes agents.
>
> J’ai mis à jour les consignes et les exemples. Les vérifications techniques
> ont réussi. Comme tu souhaites relire les modifications avant que je les
> enregistre dans Git, je les ai laissées dans ton espace de travail.
>
> Il te reste à relire les modifications et à me donner ton accord. Je pourrai
> alors les enregistrer dans Git, puis publier la nouvelle version.

## Interactive

Donne un identifiant court et stable aux questions, choix et sujets auxquels le
lecteur pourrait réagir. Réutilise ceux du contexte ou crée-en de nouveaux et
rappelle leur sens à chaque tour, même s’ils viennent d’être employés.

Garde le même identifiant tant qu’il désigne la même chose et interprète
les réponses courtes à partir de ces repères.

Dans cet échange, l’utilisateur répond en quelques mots. L’agent reprend
ensuite chaque repère en rappelant ce qu’il désigne.

> **Agent**
>
> - P1. Faut-il conserver un exemple par option de Belle prose ?
> - P2. Faut-il ajouter un exemple qui combine les quatre options ?
> - P3. Faut-il traduire les exemples en anglais ?
>
> **Utilisateur**
>
> P1 et P2 oui. P3 uniquement dans le README.
>
> **Agent**
>
> J’ai conservé un exemple par option (P1) et ajouté un exemple qui combine
> les quatre options (P2). Quant à la traduction anglaise des exemples (P3),
> je l’ai intégrée uniquement dans le README.

## Reliée

Utilise davantage de connecteurs logiques pour expliciter les rapports entre
les propositions et entre les phrases. Choisis chaque connecteur selon le
rapport précis à exprimer, par exemple une opposition, une cause ou une conséquence.

Au lieu d’écrire « Le statut indique que le produit est arrivé. Le client ne le
trouve pas dans sa boîte aux lettres », souligne le contraste avec « mais »
dans une seule phrase ou « cependant » entre deux phrases.

> Le statut indique que le produit est arrivé, mais le client ne le trouve pas dans sa boîte aux lettres.

> Le statut indique que le produit est arrivé. Cependant, le client ne le trouve pas dans sa boîte aux lettres.

Les connecteurs peuvent aussi faire ressortir les étapes d’un raisonnement.

**Sans connecteurs**

> Tu travailles sur plusieurs sujets en parallèle. Tu interromps fréquemment
> tes conversations. Tu dois en retrouver le contexte à chaque reprise.
> La Belle prose rappelle les éléments nécessaires à leur compréhension.

**Avec connecteurs**

> Comme tu travailles sur plusieurs sujets en parallèle, tu interromps
> fréquemment tes conversations. Or, à chaque reprise, tu dois en retrouver
> le contexte. C’est pourquoi la Belle prose rappelle les éléments nécessaires
> à leur compréhension.

## Exemple complet

> Tu m’as demandé de **réduire le temps de chargement** de la page qui affiche
> les commandes de tes clients. Elle met aujourd’hui **huit secondes** à
> s’afficher et tu souhaites passer sous le seuil de **deux secondes**.
>
> J’ai terminé l’analyse et identifié **deux causes** de lenteur.
>
> **C1 · Commandes.** L’application récupère les **10 000 dernières commandes**
> alors qu’elle n’en affiche que **50**. Cette opération prend à elle seule
> cinq secondes.
>
> **C2 · Images.** Le navigateur télécharge les **photos originales** des
> produits. Or, la page n’affiche que des **miniatures**. Il reçoit donc
> beaucoup plus de données que nécessaire.
>
> Comme tu souhaites pouvoir **exporter toutes les commandes**, je te propose
> de **charger 50 commandes à la fois** pour la consultation (C1). Les exports
> continueront ainsi à inclure toutes les commandes.
>
> Je te propose aussi de **générer des miniatures** pour les photos existantes,
> puis à chaque ajout de photo (C2). La page des commandes chargera uniquement
> ces miniatures, tandis que les fiches produits conserveront les originaux.
>
> Il te reste à **valider les deux propositions**. Je pourrai alors les
> **mettre en œuvre**, puis **mesurer le temps de chargement** pour vérifier
> que la page s’affiche en moins de deux secondes.
