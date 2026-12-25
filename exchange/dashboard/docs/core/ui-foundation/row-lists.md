---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Card and tabular lists

Part of the [Dashboard solution design](../../README.md).

For row content, disclosure, state precedence and the exceptions for matrices and
reflowing grids, see the [KIAO Developer UI design skill](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-ui-design/SKILL.md).

**Card lists.** `CardList` and `CardListItem` in `ui-foundation/layout/CardList` provide the full-width bordered rows used by Agentic resources and Credential Store. Plugins import both from `@kiao-dashboard-core`. Pass the name, the information needed for selection and the row’s actions. For a disclosure, pass `expanded`, `onToggle` and the detail as children. A detail paragraph and a footer with a technical identifier inherit the common typography.

The item takes one set of `menuItems`. A right click on the card opens the menu at the pointer. The **More actions** button, **Menu** key and **Shift + F10** open it at the button. Text fields retain their editing menus.

**Tabular lists.** Native tables receive even-row colour from `kiao-style`.
`.kiao-zebra-rows` applies `var(--table-even)` to even children of a row container.
Where siblings include non-rows, `:nth-child(even of .row-class)` counts just the rows.
Low selector specificity lets interaction states take precedence regardless of source order.

**Width.** `.kiao-row-list` occupies the available width up to `--row-list-max-width`
(920px by default). The [Criteria × Options Matrix](/docs/user-manual/dcms/criteria-options-matrix.md)
uses requirement and assessment colours defined in [its table stylesheet](../../../src/plugins/cropt-view/cropt/components/CriteriaOptionsMatrix.css).
