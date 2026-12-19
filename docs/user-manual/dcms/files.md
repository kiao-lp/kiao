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

## Git

With Git enabled, open the **Git** panel to see changes in the repository. In **Staged Changes**
or **Changes**, click or tap a file name to open its diff. With the keyboard, focus the file name
and press **Enter** or **Space**.

File actions appear when you hover over a row or tab to it, and stay visible on touchscreens.
Hover over or focus a status badge to read its meaning. On a touchscreen, tap the badge.
Stage the changes you want in the next commit and enter a commit message.
In the **Git** panel, choose **Changes → More actions → Pull** to fetch and merge changes
from the configured remote.

## File optimizations

Enable **File optimizations** in **Extensions and Components** to add a Tools entry. Its reports scan your
store for duplicate and large files. In the duplicate report, choose the folder and name to keep
before consolidating a group. In the large-file report, select the files you want to delete.
