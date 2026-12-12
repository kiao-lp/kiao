---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Agents and runners

[User manual](../README.md) · [Boards, tasks and workflows](README.md)

## Agentic resources

Open **Tools → Agentic resources**. Use the tabs to browse agents, skills, MCP modules and other
packages. Open a resource card to edit its package. For an agent, **Overview** contains its
instructions and harness settings. The package type, Git repository and ID appear at the end
of **Overview**. Use **Dependencies** to manage what the package uses and **Resources** to edit
its files. **Diagnostics** checks the agent’s MCP servers on the worker.

In **Resources**, expand a folder in the **File tree** on the left and select a file to open it on
the right. Drag the divider to give either side more room. **Add resource** creates a skill,
instruction, prompt or file. Open a file's **⋮** menu to rename or delete it. With the keyboard,
use the arrow keys to browse, **Enter** to open and **Shift + F10** for the menu.

Changes save as you type. If someone edits the same file before your save completes, your text
stays in the editor. Copy any changes you want to keep before choosing **Reload file** to read
the current source. Relative links and images in Markdown resolve within the package.
Paths starting with a slash resolve from the DCMS root.

### Work with the draft repository

The Git status shows whether the remote has incoming commits or release tags. Use **Pull** to
bring them into the local repository. **Repository → Install draft dependencies** resolves the
editable `apm.yml`.

Publish a release to make that version available to tasks and conversations. To try work in
progress, choose **Use local draft** in the conversation agent picker.

### Inspect a publication

The draft shows the **latest publication**. New conversations use this version by default.
Workers install versions on demand. Each conversation’s **Details** shows the version it uses.

Select a published version in the version picker to inspect it and see its preparation status.
**Cached** means the resource manager has prepared the package. **On demand** means the manager
will prepare it when needed. Use **Prepare dependencies** to prepare the selected version now or
retry a failed attempt. **Clear message** removes the saved failure for that version. A later failed
attempt can record a new message.

## Runners

Open **Tools → Runners** to see the workers that can execute Hybridflow tasks. For each runner,
check its last contact and the resources and harnesses it reports. On an AI task, use **Runner**
to choose where it runs when it needs a particular worker. [Task settings](settings.md#agent-choices)
