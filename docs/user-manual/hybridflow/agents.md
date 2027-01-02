---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Agents and runners

[User manual](../README.md) · [Boards, tasks and workflows](README.md)

## Architecture decisions

**KIAO Developer** reviews architecture decisions by default. Tell it “Skip the architecture
decision process for this task” to opt out. With **Developer** or **Equipped Developer**,
say “Use the architecture decision process” to opt in.

The agent groups foreseeable choices that are structural and costly to reverse for an
early review. Each proposal links to a decision record and a [comparison matrix](../dcms/criteria-options-matrix.md).
Approve options by ID or request changes. Work that depends on a choice resumes after approval.

## Agentic resources

Open **Tools → Agentic resources**. Use the tabs to browse agents, skills, MCP modules and other
packages. For a package delivered with the application, choose **View resource**. Check the
version, commit and source path. **Dependencies** shows linked packages and **Resources**
opens the files read-only. The published agent is available in the agent picker. To change
its contents, [update the sources and lock](../../../bin/README.md#develop-a-catalogued-agent)
and deliver the new commit.

For a separate editable project, choose **Edit resource** on the agent card.
In **Overview**, edit the **Agent name**,
**Supported harnesses**, **Description** and **Standing instructions**. The standing instructions
apply to every turn. Manage individual instruction files in the **Instructions** section.
**Supported harnesses** controls which columns the agent can use in **Choose agent and harness**.
In the agent’s row, click an **effort level** under the model or Pi profile you want.
Skill cards and dependency lists show the skill's display name when one is defined.
Expand a skill card to see its name, such as `managed-jira`, alongside its description.
The package type, Git repository and ID appear at the end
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

### Create or import an agent

Open **New agent** and fill in the agent’s details to create a local Git repository. To use an
existing repository, enter its Git URL or a path accessible to the resource manager. Leaving
the field starts the check and pauses editing.

- A reachable repository containing an agent fills the fields in read-only mode. Select **Import** to add it.
- An uninitialized repository keeps the fields editable. **Create** commits and pushes the initial agent draft.
- A Git access error appears by the repository field. Correct the URL or path and leave the field to check again.

The editor opens after creation or import. New agents start with all supported harnesses. To change
which harnesses the agent supports, open **Overview** and use **Supported harnesses**.
[Set up Mistral Vibe for an existing agent](../quick-guide/vibe-harness.md)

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
check its last contact and the resources and harnesses it reports. Use **Runner** on a Start, Scheduler, Script, AI task or Kiao Ready event to choose where
the chain continues. [Playing flow nodes](playing-flow-nodes.md)
