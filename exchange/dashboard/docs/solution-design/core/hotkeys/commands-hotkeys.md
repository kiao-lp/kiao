---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Hotkey system (`src/core/hotkeys/`)

Part of the [Dashboard solution design](../../README.md).

Plugins contribute hotkeys declaratively; the framework owns registration, context
and dispatch.

- **[`HotkeyRegistry.ts`](../../../../src/core/hotkeys/HotkeyRegistry.ts)** — a plain class keyed by
  plugin id. `HotkeyDescriptor` = `{ id, key, title, group?, enabledWhen?(ctx), execute(ctx) }`.
  `getHotkeys(ctx)` returns the enabled hotkeys for the current `CommandContext`
  (`{ pointedElement, selection, currentPath, currentFile, … }`).
- **`HotkeyRegistry-ctx.tsx`** — the React provider wrapping the registry.
- **`usePluginHotkeys.ts`** — the hook a plugin calls to register its
  hotkeys for its lifetime.
- **`HotkeyDispatcher-ctx.ts`** — assembles the live `CommandContext`
  and routes keydown matching.

The dispatcher leaves keyboard navigation to the **focused menu**. Enter and Space activate
a focused menu button.

In the SVG editor, `Ctrl+D` duplicates, `Ctrl+Shift+Home` brings the selection to the front,
and `Ctrl+Shift+B` sends it to the back. `Alt+Arrow` resizes the selection, with `Alt+Up/Down`
adjusting font size for text. The wheel resizes the shape under the pointer or changes the font size over text.
Right-clicking opens the shape menu.
