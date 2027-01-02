---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Find and manage files

[User manual](../README.md)

## Browse and search

Open **File tree** to browse all the files in your Kiao folder. Expand a folder to see its children.
Click its name to open it in **Document**. Use the crosshair in the tree to locate the current
file or folder. The crosshair beside a Markdown link reveals its destination in the tree.

Open the search dialog with **Tools → Search** or **Ctrl+Shift+F** (**Cmd+Shift+F** on Mac).
Type a query and press **Enter** or choose **Search** to search the current folder. Open a result
to read or edit it. Use the folder breadcrumb to move up or to switch to a sibling folder.

## Add and move files

Use the folder toolbar or the file and folder context menus to create, rename, copy, move or
delete files. Select several rows for a batch operation. Use **Cut** and **Paste** to move selected
files between folders. [Copy text files between Kiao instances](../quick-guide/copy-text-files.md)

### Create a ZIP

Right-click a folder in **File tree** or the folder browser and choose **Create ZIP**.
In the details view, you can also use the row’s **File actions** menu.
Kiao saves the archive **beside the folder** and keeps the folder itself, including
empty subfolders, inside the ZIP. If `Course.zip` exists, Kiao creates `Course (copy).zip`,
then `Course (copy 2).zip`. Choose **Download** to save a ZIP directly to your device.

### Review uploads

Drop files or folders from your computer into the file browser, or use the upload control.
The review opens with the staged files on the left and readable text on the right. For a readable
file, choose **Import** to keep the file or **Delete** to discard it. When Kiao has converted
the file to Markdown, **Import as text** keeps the Markdown version. You can review or redact
the text before importing it. Cancel closes the review and discards the staged upload.

## Bookmarks

Use the star in **Bookmarks** to add or remove the current file or folder. Expand a row to read
its note. Edit its title, link or note with the pencil. Changes save as you type. Drag the grip or
focus it and use **↑**, **↓**, **Home** or **End** to change the order. The list lives in
`kiao-user-config/bookmarks.json`.

## Architecture

Enable **Architecture** in **Tools → Extensions and Components**. The panel opens in the
central area. Type a few words once and switch between **Decisions**, **Constraints** and
**Principles** to compare matches. Click **Date** or **ID** to change the sort order.
Click a title to open the decision file or jump to the entry in its Markdown register.

Use the **Architecture sources** folder button beside the tabs. Choose a tab and drop
a folder of decisions or a Markdown file of constraints or principles from **File tree**.
You can also type its path and press **Enter**. Expand a source to change its path or give
it a name you can search for. **More actions → Remove source** keeps the files in place.

### Architecture evaluations

Open **Architecture → Evaluations**. Pick a project and a snapshot. This checkout
already lists **KIAO** and **KIAO with tests**. For another project, open **Architecture sources → Evaluations**,
then drop its `report.json` or `architecture.json` into the list. Expand the source
to name it or supply a different definition path and [additional metrics](/exchange/dashboard/docs/plugins/code-adjacent-architecture/README.md#evaluation-sources).

**Latest** follows the report produced by [the conformance check](/bin/architecture/README.md).
Opening the panel only reads files. **Current definition** shows the declarations on
disk. Select a dated **History** entry to inspect an earlier check. Expand the revision
to identify the inputs. The numbers at the top always cover the whole project.

| View | How to explore |
| --- | --- |
| **Map** | Pick a relationship layer. Select a container to see its components, then select a component to follow its links. Numbers on arrows count grouped links or import occurrences. |
| **Matrix** | Read from a row to a column. Move between cells with the arrow keys and press **Enter** for the rule, observations and runtime calls. Select an element name to compare its dependencies or consumers. |
| **Conformance** | Filter violations, gaps, imports needing review and runtime contracts. Follow a source location to open the current file. |
| **Metrics** | Choose a measure and an element type. Set an inclusive minimum or maximum to find outliers. Select a bar for the element’s other measurements. |

For **test coverage**, run [`npm run metrics`](/bin/architecture/README.md#test-coverage)
in the checkout, then choose **KIAO with tests → Metrics**. Select Go statements or
JS/TS statements, lines, functions or branches. Expand **Test coverage** to check the
date and suite results. Expand a **partial** or **failed** suite to find the missing
prerequisite or affected tests. Pick a bar and expand the file count to see which
suites contributed to each file and to open its source.

**Playwright separate** means this evaluation includes only the standalone suites.
With **Playwright included**, expand **e2e/playwright** to check the imported run's
date, selected scenarios and count outside the selection. The
[browser coverage commands](/bin/architecture/README.md#playwright-coverage)
explain how to record and import a run on temporary data.

**0%** means the measured tests reached none of the counted items. A dash means that
no rate could be calculated. A **partial** result can change when skipped tests run.
When a history entry carries a comparison warning, check the suites and item counts
against **Latest** before interpreting a change. Ordinary dependency checks leave this
history intact.

Switch views to keep examining the same element. **Clear focus** returns to the
whole project. A forbidden import with zero occurrences is a boundary the code
respects. A runtime call across that boundary can still be valid. **Partial** means
some checks remain unresolved, even when the violation count is zero.

## Git

With Git enabled, open the **Git** panel to see changes in the repository. In **Staged Changes**
or **Changes**, click or tap a file name to open its diff. With the keyboard, focus the file name
and press **Enter** or **Space**.

- **Staged Changes** shows what will go into the next commit. Both panes are read-only.
- **Changes** shows what is still unstaged. Edit and save the file in the **Working tree** pane.

File actions appear when you hover over a row or tab to it, and stay visible on touchscreens.
Hover over or focus a status badge to read its meaning. On a touchscreen, tap the badge.
Stage the changes you want in the next commit and enter a commit message.
In the **Git** panel, choose **Changes → More actions → Pull** to fetch and merge changes
from the configured remote.

## File optimizations

Enable **File optimizations** in **Extensions and Components** to add a Tools entry. Its reports scan your
store for duplicate and large files. In the duplicate report, choose the folder and name to keep
before consolidating a group. In the large-file report, select the files you want to delete.
