---
name: kiao-ui-design
description: Concevoir, modifier et relire toute IHM de KIAO, neuve ou existante, dans Dashboard, ses plugins et les applications natives. Appliquer les règles de lisibilité, de densité, de choix des contrôles, d’infobulles et de lecture des listes.
---

# Concevoir une IHM KIAO

Avant de dessiner ou de modifier une vue, identifier ce que la personne doit **repérer**, **faire souvent** et **examiner en détail**. Réserver la place permanente aux deux premiers besoins. Sur une vue existante, appliquer ces décisions au parcours touché, y compris à ses états vide, renseigné et indisponible.

**Au survol**, une légère variation de bordure ou l’apparition d’une commande peut suffire à repérer la cible. Réserver le **surlignage du texte** aux cas où il facilite la lecture ou le repérage.

## Densité et taille du texte

**Une interface compacte doit conserver les tailles de texte usuelles d’une interface grand public.** Pour chaque rôle, appliquer la taille usuelle de la plateforme et respecter ses réglages d’agrandissement pour que les personnes qui voient moins bien puissent lire et utiliser l’interface. Dans Dashboard, prendre **14 px comme repère** pour les libellés de commande à l’échelle par défaut, y compris dans les menus contextuels. **Un libellé d’action à 12 px est trop petit.** Ajuster la typographie commune si le thème impose une taille inférieure à celle attendue pour ce rôle.

Un **texte facile à mémoriser** peut s’afficher plus petit, comme le nom d’un onglet qu’on lit souvent et qui reste identique. Donner une **taille plus grande** à un texte qui change ou sur lequel on travaille, par exemple un résultat à comparer ou une description à rédiger.

**Régler la densité par la disposition.** Réduire les marges et paddings cumulés, rapprocher les éléments qui se lisent ensemble, retirer les libellés redondants et regrouper les actions occasionnelles dans un menu. Si le texte manque de place, agrandir son conteneur ou autoriser le retour à la ligne. Préserver l’interligne et les cibles de pointage.

## Panneaux et commandes

- **Placer le bouton de documentation tout à droite de la barre d’onglets.** Lorsqu’une barre propose un point d’interrogation qui ouvre la documentation, placer ce bouton en dernier dans le groupe de commandes.
- **Réserver le milieu libre à la légende.** Placer les onglets à gauche et les commandes du panneau à droite. Si une légende aide à identifier le panneau, centrer son titre en lecture seule dans l’espace réellement libre entre ces deux groupes. Le masquer en entier dès qu’il ne tient plus. Sa présence ne déplace aucune commande et ne fait passer aucun onglet dans le menu de débordement. L’onglet conserve son nom accessible à toute largeur. Commencer le corps par le contenu, sans répéter le titre du panneau.
- **Éditer les textes dans le panneau.** Placer le nom modifiable de l’objet et sa commande de renommage auprès de ses autres champs. La légende de la barre reste du texte simple. Les commandes d’un tableau vont dans sa légende et celles d’une ligne sur la ligne. Dans Dashboard, utiliser `additionalPanels` pour des commandes déclarées sur l’onglet, `CentralPanelControls` pour celles qui suivent l’état du panneau (sa prop `caption` place la légende), et `tabBarExtraContent` pour les onglets internes.
- **Fermer tout sélecteur de la barre sur une seule icône.** Le déclencheur occupe la largeur de l’icône, de son padding et de sa bordure habituels. Choisir une icône qui représente la valeur active. Donner à la commande un nom accessible stable et préciser la sélection dans son infobulle. À l’ouverture, dimensionner le menu indépendamment pour ses libellés, associer une icône à chaque choix quand elle l’éclaire et signaler le choix actif. Dans **Board settings**, le tracé des liens illustre cette règle. Dans le corps du panneau, un sélecteur de conversation ou de terminal peut montrer le nom de la session.
- **Réutiliser la fermeture de l’hôte.** Si fermer est la seule commande restante, envisager une croix flottante ancrée dans un coin du panneau, accessible même après défilement. Lui réserver juste la place nécessaire pour laisser la première commande et le contenu accessibles.
- **Classer les actions par fréquence.** Une action fréquente reçoit un bouton à icône reconnaissable avec un nom accessible. Regrouper les actions occasionnelles dans le menu de l’objet. Donner à chaque entrée un verbe précis, une icône pertinente si disponible et un espace visible entre icône et texte.
- **Réduire les espaces cumulés.** Tenir compte du padding déjà fourni par l’hôte. Aligner les champs ou commandes qui se lisent ensemble sur une ligne et autoriser le retour à la ligne si le panneau rétrécit. Dans un sélecteur, réduire le padding du contrôle fermé et des options en gardant un peu d’air autour du texte, de la flèche et des icônes. Préserver les cibles de pointage. Le menu ouvert peut être plus large que le contrôle pour rendre les choix lisibles dans la fenêtre.
- Réutiliser les composants de `ui-foundation` et les couleurs sémantiques de `kiao-style`. Laisser les panneaux suivre la largeur disponible, y compris lorsqu’on les déplace ou qu’on redimensionne une fenêtre déjà ouverte. Préserver la saisie en cours.

## Formulaires et choix

- Grouper les champs par objet ou par décision. Utiliser au besoin un groupe sémantique nommé. Associer un nom accessible stable au contrôle (`aria-label` ou `aria-labelledby` sur le web).
- Partager la police et la graisse du thème entre les contrôles. Utiliser la même taille pour les textes de même rôle, y compris dans les listes ouvertes. Utiliser exclusivement les sélecteurs et menus déroulants de KIAO. Dans Dashboard, ce sont `Select`, `AutoComplete` et `Dropdown` d’Ant Design sous le thème `kiao-style`, et `ContextMenu` pour les menus contextuels. Pour le texte d’un contrôle personnalisé, réutiliser `kiao-control-text`.
- Pour un **choix binaire**, utiliser une **case à cocher**. Un interrupteur convient à l’activation immédiate d’un mode, comme le filtre du board. Réserver les radios à un choix exclusif entre plusieurs options nommées, jamais à un choix binaire. Donner à chaque contrôle son nom accessible, son état et son infobulle. Si « sans réponse » est une valeur du domaine, la préserver distinctement de « non ».
- Garder l’erreur de validation auprès du champ concerné et l’y associer. Pour une opération asynchrone, signaler l’attente sur la commande qui l’a déclenchée. Afficher l’avancement mesuré si le total est connu, sinon nommer l’opération en cours. Stabiliser la cible et les valeurs soumises, empêcher les répétitions, laisser utilisables les actions indépendantes. Distinguer chargement initial, liste vide, échec avec reprise et rafraîchissement de données déjà utilisables.

### Compacité des formulaires dans les panneaux

Appliquer les règles suivantes **uniquement aux formulaires intégrés à un panneau**. Dans une modale ou une page de configuration, la disposition, les dimensions et les libellés peuvent suivre les besoins du formulaire.

Pondérer les critères de disposition selon le contexte, dans cet ordre de priorité.

1. **Fréquence d’usage.** Placer les éléments les plus utilisés en haut et, s’il y a des onglets, dans le premier.
2. **Cohérence.** Rapprocher les éléments qui servent la même fonction, relèvent du même raisonnement ou forment un ensemble cohérent.
3. **Champs étroits.** Regrouper sur une même ligne les champs qui demandent peu de largeur.
4. **Espace disponible.** Exploiter l’espace pour améliorer le confort. Par exemple, donner à une zone de texte multiligne toute la hauteur restante une fois les autres champs dimensionnés.

- Omettre les titres de formulaire. Préférer un **placeholder court** au libellé visible systématique. Après saisie, le nom accessible et l’infobulle permettent encore d’identifier la valeur. Une question rédigée par l’auteur d’un formulaire ou deux valeurs remplies impossibles à distinguer peuvent justifier une légende persistante. Ne mettre aucun libellé visible à côté d’une case, d’un interrupteur ou d’un bouton radio.
- Dans un groupe de champs, garder **7 px d’écart horizontal et vertical**, y compris après un retour à la ligne. Viser **23 px de hauteur, bordure comprise**, pour les champs de saisie sur une ligne et les sélecteurs fermés. Laisser le contrôle grandir dès que le texte et son interligne demandent plus de place. Pour une sélection multiple sur une ligne, résumer les valeurs qui débordent et les garder accessibles dans le menu. Laisser les zones de texte multiligne grandir avec leur contenu.
- Dans Dashboard, appliquer `kiao-compact-form` au conteneur pour activer les styles de `exchange/dashboard/src/core/ui-foundation/forms/compact-forms.css`. À l’intérieur, utiliser `kiao-form-row` pour une rangée qui se replie, `kiao-form-stack` pour une pile de champs et `var(--kiao-form-gap)` dans les grilles ou dispositions propres au panneau. Utiliser `Input` et `Select` d’Ant Design en taille `small`. Appliquer `kiao-form-control` à un déclencheur de sélection personnalisé et `kiao-form-autosize` à une zone de texte qui part d’une ligne et s’agrandit.

## Infobulles

Équiper **chaque élément porteur de sens sans libellé visible** d’une infobulle, même une croix familière, un filtre ou un pictogramme d’état. Une icône décorative dans une commande déjà nommée fait partie de cette commande. Dans Dashboard, employer `core/ui-foundation/feedback/Tooltip.tsx`, sous `exchange/dashboard/src/` dans la distribution de base. Les plugins l’importent depuis `@kiao-dashboard-core`. Sur `IconButton`, passer `tooltip` pour le nom seul ou fournir le contenu formaté. Sur une IHM native, utiliser l’infobulle et les propriétés d’accessibilité de la plateforme pour exposer le même nom, le rôle et l’état.

1. Commencer par le **nom** en gras (`<strong>`), **1 à 7 mots**.
2. Si le nom suffit, s’arrêter là. Sinon ajouter `: ` puis expliquer l’usage, la conséquence ou le critère de choix utile en **1 à 31 mots**. Rédiger cette explication en **belle prose lisible**, selon l’option **Lisible** du [skill beautiful-prose](/agentic-resources/skill-beautiful-prose/SKILL.md). Les deux limites se comptent séparément. Une valeur de document tronquée ou une description de diagramme fournie par l’auteur reste une donnée à restituer intégralement.
3. Pour un champ obligatoire, terminer toute l’infobulle par **une espace et une seule étoile rouge**. Avec ou sans explication, la marque visuelle est ` *`, sans mot ajouté. Déclarer aussi `required` ou `aria-required` sur le contrôle. L’étoile décorative peut être masquée au lecteur d’écran.
4. Garder **une seule infobulle par cible**. Passer le contenu à la prop React `title` de `Tooltip`. Éliminer tout `title` HTML concurrent sur le déclencheur, ses ancêtres ou ses descendants, y compris celui généré par un widget. Un `aria-label` nomme le contrôle et coexiste avec l’infobulle. Conserver le délai de pointeur immobile du composant et permettre le focus clavier. Au toucher, un appui long peut ouvrir l’aide si le geste est libre. Si la ligne le réserve au menu, rendre l’explication consultable dans le détail déplié. Ancrer l’aide d’un contrôle désactivé à un élément qui reçoit encore les événements.

Dans Dashboard, chaque mouvement relance le délai de survol défini par `TOOLTIP_STILL_SECONDS` ou `mouseEnterDelay`. Un `open` contrôlé, un déclencheur sans survol ou `mouseEnterDelay={0}` suit le comportement Ant Design. `title` prime sur `markdown`. Un `title` HTML autonome peut restituer une valeur tronquée sur une cible dépourvue d’infobulle applicative.

Par exemple, une croix affiche **Fermer**. Un champ obligatoire dont l’usage demande une précision peut se rendre ainsi dans Dashboard. La couleur provient du thème Ant Design.

```tsx
const { token } = theme.useToken();
const help = <>
    <strong>Profil d’exécution</strong>: Choisissez l’environnement qui fournit les <strong>outils nécessaires</strong> à la tâche.
    {' '}<span aria-hidden="true" style={{ color: token.colorError }}>*</span>
</>;

<Tooltip title={help} trigger={['hover', 'focus']}>
    <input aria-label="Profil d’exécution" placeholder="Profil d’exécution" required />
</Tooltip>
```

## Listes

| Moment de lecture | Contenu |
| --- | --- |
| **Parcourir la liste repliée** | Une ligne compacte par objet. Montrer son nom et uniquement les indices nécessaires pour choisir la bonne ligne, par exemple un état bloquant. |
| **Survoler la ligne** | Rendre disponibles les actions fréquentes et l’aide courte sur leurs icônes, sans ouvrir la ligne ni déplacer les voisines. Sur écran tactile, garder ces actions atteignables directement ou via un menu explicite. |
| **Déplier pour examiner** | Mettre ensemble la description, les propriétés secondaires et les réglages qui exigent de l’attention. Un identifiant technique va ici seulement s’il sert à une opération réelle, par exemple le copier. Le contrôle de dépliage annonce son état (`aria-expanded` sur le web). |

**Listes d’objets en fiches.** Dans Dashboard, utiliser `CardList` et `CardListItem` de `ui-foundation/layout/CardList`. Les plugins les importent depuis `@kiao-dashboard-core`. Chaque fiche occupe toute la largeur intérieure du panneau. Le composant reprend les proportions d’**Agentic resources** avec 6 px entre les fiches, une bordure de 1 px en `var(--border)`, un rayon de 6 px et un padding de 8 px en hauteur et de 10 px sur les côtés. Compter le padding de l’hôte une seule fois. Réserver à la croix flottante sa place dans le coin. La police et l’interligne suivent le thème. Le nom, les métadonnées et la description gardent la même hiérarchie d’un panneau à l’autre. Réserver la chasse fixe aux identifiants et au code.

**Listes imbriquées.** Réutiliser par défaut le composant de la liste racine à chaque niveau. Dans le détail d’une fiche Dashboard, placer un `CardList` et utiliser un `CardListItem` par objet. Les fiches enfants occupent la largeur du détail et reprennent l’espacement, le dépliage et les menus du composant.

**Séparation des groupes.** Dans une fiche dépliée, appliquer `kiao-list-item-groups` de `exchange/dashboard/src/core/ui-foundation/layout/row-lists.css` au conteneur qui empile les groupes de champs et les listes. Le style sépare les groupes voisins par des **tirets de 20 px** dans la couleur des bordures des boards (`--border`), avec **8 px au-dessus et au-dessous** de la ligne. Dans **Execution profiles**, les paramètres généraux, les variables d’environnement, les montages et les canaux de service forment quatre groupes. Garder chaque liste et sa commande d’ajout dans le même groupe, même lorsque la liste est vide.

**Menu de fiche.** Si la fiche propose des actions, laisser le bouton **⋮** accessible au pointeur, au clavier et au toucher. Le clic droit ouvre le même menu **au point du clic**. Le bouton ⋮ et les touches **Menu** ou **Maj + F10** l’ouvrent auprès du bouton. Près d’un bord, décaler le menu juste assez pour le garder visible. Les champs de saisie conservent leur menu de texte. Une même action garde son libellé, ses conditions d’activation et sa confirmation quelle que soit l’ouverture.

**Listes tabulaires.** Pour comparer des valeurs par colonne, utiliser les bandes de `kiao-style`, ou `.kiao-zebra-rows` sur des rangées en `div`. La classe `.kiao-row-list` convient aux listes tabulaires dont on souhaite borner la largeur de lecture. La sélection prime sur l’élément courant ou pointé, puis viennent le survol et la bande de fond. Garder la couleur métier des matrices de priorité et omettre les bandes dans une grille dont le nombre de colonnes varie. Pour une liste réordonnable, employer la poignée commune, qui garde le focus sur la ligne déplacée et permet le déplacement au clavier.

## Étalonner et vérifier

| Exemple du Dashboard | Décision à reproduire lorsqu’on intervient |
| --- | --- |
| Tâche IA hybridflow, onglets **Spec**, **Options** et **Result** | La pile et les rangées reprennent les styles de formulaire communs. Comparer **Runner**, **Task folder** et **Execution profile**. Le statut, le switch **Multi-part template** et l’archivage tiennent à droite des onglets. Le titre s’identifie par son placeholder. |
| **Board**, **Boards**, **Conversations**, **Terminals** | Rapatrier les commandes de liste dans la barre existante. Le filtre du board garde son nom et sa documentation au survol et au focus, sans répéter « Board filter » à côté du switch. |
| **File tree** | Ouvrir le menu de la ligne pour les opérations occasionnelles. Ses entrées combinent une icône, un espace et un verbe. |
| **Agentic resources** et **Credential Store** | Partager les fiches et leurs menus. Montrer les harness disponibles et la version pour choisir un agent. Dans le coffre, le nom et l’état permettent de repérer la connexion à configurer. Déplier pour lire la description, copier un identifiant technique utile ou modifier les champs. |

Vérifier le parcours avec **une valeur vide puis remplie**. Dans un panneau étroit ou tactile, atteindre l’action principale, le menu, les détails et la fermeture. Inspecter le DOM rendu pour les noms, les états et les `title` natifs. Survoler un champ obligatoire et une icône évidente pour contrôler la forme, le texte, l’étoile et l’absence de seconde bulle. Pour un composant thémé, vérifier la lisibilité de la sélection et du focus en clair et en sombre.

Pour la **typographie**, comparer la taille rendue d’un libellé familier à celle du contenu à lire ou à modifier. Mesurer aussi les libellés dans le menu contextuel ouvert. Agrandir le texte avec le zoom du navigateur ou le réglage de la plateforme. Dans un panneau étroit, vérifier que les libellés restent lisibles et les commandes utilisables.

Pour vérifier la **compacité d’un formulaire dans un panneau**, mesurer dans le navigateur les **7 px** entre les champs voisins sur les deux axes. Vérifier que le cadre d’un champ de saisie et d’un sélecteur fermé suit la hauteur de référence de **23 px** quand le texte y tient et s’agrandit quand il le faut. Vérifier aussi un champ avec une icône intégrée et une rangée repliée dans le panneau étroit. Dans tout formulaire, comparer la police, la taille et la graisse d’un champ, d’un bouton, d’une valeur sélectionnée et des options ouvertes.

Pour une **barre d’onglets**, choisir le libellé de menu le plus long, fermer le menu et comparer le déclencheur à un bouton à icône voisin. Redimensionner le panneau déjà ouvert dans les deux sens. Vérifier que la légende reste centrée entre les groupes, disparaît en entier puis revient, et que le renommage de l’objet reste accessible dans le panneau.

Pour une **liste de fiches**, élargir le panneau et vérifier que les deux bords de chaque fiche suivent le contenu. Dans le détail d’une fiche, vérifier les tirets et l’espacement entre les groupes, ainsi que la proximité de la commande d’ajout avec sa liste, même vide. Faire un clic droit loin de ⋮, puis ouvrir par ⋮ sur la même fiche. Vérifier la position des deux ouvertures et la cible de l’action. Dans une liste imbriquée, vérifier que chaque geste ouvre uniquement le menu de la fiche visée.
