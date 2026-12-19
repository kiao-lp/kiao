---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# kiao-style

Les thèmes **Pro light** (`pro-light`, par défaut) et **Dark** (`dark`) fournissent la palette, la typographie et les formes utilisées par les pages HTML, les contrôles Ant Design et les diagrammes de Dashboard. [Registre des thèmes](src/themes/index.ts)

Dashboard démarre sur le fond ivoire de **Pro light**. Le bleu pétrole marque les actions et le filet ocre souligne le bandeau. Les liens sont soulignés et le focus clavier est entouré. Le menu **Tools → Theme** permet de changer de thème et coche le thème actif. La police **Atkinson Hyperlegible Next** est livrée en romain et en italique. Le corps du texte mesure 16 px et les commandes 15 px au zoom par défaut. Dans un document HTML, la classe `kiao-prose` reprend la présentation des tableaux et citations du Markdown de Dashboard. [Palette Pro light](src/themes/pro-light.ts) · [Typographie et focus](src/themes/pro-light.css)

## Charger les thèmes

```ts
import 'kiao-style/themes.css';
import 'kiao-style/style-tools.css'; // utilitaires de disposition, si nécessaires
import { asKiaoTheme, kiaoAntTheme } from 'kiao-style';

const theme = asKiaoTheme(preference);
document.documentElement.dataset.theme = theme;
const antConfig = kiaoAntTheme(theme); // <ConfigProvider theme={antConfig}>
```

En HTML ou dans Astro, charger la feuille compilée `dist/themes.css`. Elle applique **Pro light** quand la racine n’a pas d’attribut `data-theme`. Cet attribut sélectionne une palette sur la page ou sur une partie de la page. Les menus rendus par portail suivent le thème de leur conteneur.

Pour charger les feuilles individuelles, commencer par `kiao-style/kiao-dark.css` pour les règles HTML communes, puis ajouter la feuille voulue, par exemple `kiao-style/kiao-pro-light.css`. Pour servir le CSS de Pro light directement depuis `dist/`, distribuer avec la feuille les dossiers `files/` pour les polices et `licenses/` pour leur licence.

## Ajouter un thème

1. Créer une définition dans `src/themes/` et choisir son libellé et son mode de luminosité. Le modèle TypeScript précise les valeurs attendues et fournit les proportions `charter`. [Modèle TypeScript](src/themes/model.ts)
2. Régler les **couleurs partagées** dans `colors` et les **mesures** dans `metrics`. Le CSS et Ant Design y lisent notamment la police et le rayon des contrôles. `diagram` définit les surfaces communes à Mermaid et PlantUML. Les éditeurs Graph et ArchDia ainsi que leurs exports SVG lisent ces surfaces et acceptent des nuances propres dans `canvas`. `chart` définit les couleurs de série Mermaid. Les entrées `css` ajustent les rôles HTML et les composants. Par exemple, `--accent-bg` règle la surface secondaire HTML lorsque sa couleur diffère de la surface Ant Design `colors.accentBg`.
3. Inscrire le thème sous son identifiant dans le [registre](src/themes/index.ts), à la position souhaitée dans le menu. Depuis ce paquet, lancer `npm run build` avec Node.js 24. Le paquet produit le CSS complet, la feuille individuelle et les adaptateurs JavaScript. Dashboard énumère les entrées du registre pour construire son menu.

| Besoin | Source |
| --- | --- |
| Valeur commune à tous les thèmes, par exemple une ombre, la police de code ou l’espacement d’un formulaire compact | [Valeurs CSS communes](src/defaults.css) |
| Contraste des statuts de board, barres d’activité et conversations selon la luminosité | [Valeurs par mode](src/themes/mode-tokens.ts) |
| Règles des titres, champs, tableaux et cartes | [Feuille de base](src/base.css) |
| Correspondance avec la bibliothèque de composants ou de diagrammes | [Ant Design](src/kiao-ant-theme.ts), [Mermaid](src/kiao-mermaid-theme.ts), [PlantUML](src/kiao-plantuml-theme.ts) |

## Styliser un composant

Utiliser le **rôle de la valeur**. Un champ lit `--input-bg`, une ligne survolée `--state-pointed-bg`, une ligne sélectionnée `--state-selected-bg`. Un contrôle personnalisé de Dashboard reprend la typographie commune avec `kiao-control-text`. Les réglages d’un thème peuvent aussi définir des propriétés de plugin dans `css`. Pour un rôle propre au plugin, donner à cette propriété un nom préfixé et une valeur par défaut de faible spécificité. Les couleurs enregistrées par l’auteur d’un document appartiennent au document.

Les boutons Ant Design qui ouvrent un lien conservent la couleur de texte du bouton après la visite.

En JavaScript, `KIAO_THEMES` fournit les identifiants, libellés et modes. `asKiaoTheme` applique **Pro light** si la préférence est absente ou inconnue et reconnaît aussi l’ancien identifiant du thème sombre. Utiliser `kiaoAntTheme`, `kiaoMermaidTheme` ou `kiaoPlantUMLTheme` pour le moteur correspondant. `themeMode` sélectionne la variante des moteurs qui proposent un mode clair et un mode sombre, comme le thème VS Code de CodeMirror.

Pendant le développement, `npm run dev` régénère les feuilles CSS, les modules JavaScript et leurs déclarations TypeScript à chaque changement des sources. [Licence Apache 2.0](../../LICENSE)
