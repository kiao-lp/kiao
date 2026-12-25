---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Cards

Read when creating or configuring flow nodes. Their cards display these fields on the board.
MCP exposes the same fields through its card tools.
For editing rules, read [operations](operations.md); for control flow, read [chains](chains.md).

## Fields

| Field | Meaning |
|---|---|
| `id` | Stable UUID, minted on creation unless supplied for batch references. |
| `title` | Flow node name. For an AI prompt, used only when `body` is empty. |
| `type` | Flow node type from the table below. Write it explicitly. |
| `note` | Markdown displayed by a Note, including links. |
| `value`, `valueType` | Value payload and optional type; see [structured data](structured-data.md). |
| `roleId`, `roleKind`, `people` | `roleKind` is `human` (default) or `agent`. Role reference ID and ordered array of person lines. An empty ID clears the key, and `[]` clears the people. |
| `description` | Optional short plain-text summary of a Role card. An empty string clears it. |
| `body` | Task description in Markdown. |
| `assignee` | Optional name or role displayed on a Human task card. An empty string clears it. |
| `multiPartTemplate` | Treat an AI or Human description as a TemplateLang collection when instantiating a copy. See [templates](reuse/templates.md). |
| `criteria` | Task success criteria: `[{"id":"…","text":"…"}]`. Creation mints missing criterion ids. |
| `complexity` | Optional task estimate: `1`, `2`, `3`, `5`, `8`, `13` or `21`. Informational; never sent in the prompt. |
| `settings` | Task execution configuration; see [settings](#settings). |
| `outputType`, `output` | Task export schema and read-only last result; see [structured data](structured-data.md). |
| `at`, `duration` | Alternative Scheduler waits; see [Schedulers](chains.md#schedulers). |
| `harnessUsage` | Whole condition with `harness`, `windowMinutes`, `operator` and `percent` used. [Chains](chains.md) |
| `pullRequestId`, `pullRequestStatus` | Bitbucket PR Status identifier and target state. [Chains](chains.md) |
| `commitId`, `commitStatus` | Bitbucket Commit Status identifier and target state. [Chains](chains.md) |
| `scriptType`, `script`, `timeoutSeconds` | Interpreter (`system`, `python`, `nodejs`), source and positive timeout in seconds. [Scripts](execution/system-scripts.md) |
| `workingFolder`, `containerProfile`, `environment` | Task folder, execution profile and variable templates. The profile supplies the Python environment. |
| `spot` | Position on this board's canvas; see [placement](#placement). |
| `size` | Width and optional fixed height in canvas pixels. Creation, individual patches and layout moves accept the same object. |
| `tags` | Array of plain words; see [tags](#tags). |
| `status`, `chat` | Work state and AI conversation; see [status and chat](#status-and-chat). |
| `archived` | Boolean, false by default. Hides the card and its links. Successor links still count toward topology limits. |
| `onSuccess` | Successor links and AI conversation options; see [chains](chains.md). |
| `routes` | `{condition, flowNode}` entries. Exclusive gateways evaluate CEL in order. Scripts match exit codes. [Chains](chains.md) |
| `workflow` | This board's workflow group id, or empty for none. |
| `run` | Read-only id of the run holding the card, or empty. |
| `revision` | Read-only revision for conditional writes; see [operations](operations.md). |

## Flow node type

AI and Human flow nodes carry tasks. Each type is displayed as a card on the canvas.

| Type | Fields specific to that type |
|---|---|
| `human` | `title`, `body`, `criteria`, optional `complexity`, `assignee`, `settings.folder`, optional `outputType`, single successor. Work and submission happen in Dashboard. |
| `ai` | Task fields, plus complete AI `settings`, conversation options and optional `outputType`. |
| `system-script` | `scriptType`, `script`, `timeoutSeconds`, up to one successor in `onSuccess.flowNodes` and exit-code `routes`. |
| `start` | Title, tags, status, position and one optional successor. |
| `shutdown` | Title, tags, status and position. No task fields or successor. |
| `scheduler` | Title, tags, status, position, exactly one of `at` and `duration`, single successor. |
| `harness-usage` | A `harnessUsage` condition and a single successor. |
| `bitbucket-pr-status` | `pullRequestId`, `pullRequestStatus` and a single successor. |
| `bitbucket-commit-status` | `commitId`, `commitStatus` and a single successor. |
| `gateway` | Parallel gateway with `onSuccess.flowNodes` branches. |
| `exclusive-gateway` | `onSuccess.flowNodes` branches and `routes` in evaluation order. |
| `limiter` | `maxPasses`, current `remainingPasses` and one required and one optional successor in `onSuccess.flowNodes` order. Patch `resetPasses: true` to refill it. |
| `note` | `note` and position. The editor has no title, tags or status controls. |
| `value` | `title`, `value`, optional `valueType` and position. |
| `role` | `title`, `roleId`, `roleKind`, `description`, `people` and position. The role ID is unique among live roles on the board. |

Fields unsupported by a type are normalized away or refused. In particular, control cards
have no task description, criteria, complexity, settings or conversation. Only AI cards use
conversation options. Notes, Values and Roles cannot be played or linked. Old cards can infer AI from
an agent setting and otherwise Human; new writes should always state the type.

## Task instructions

Use `board_add_cards` with `type: "human"` and `assignee: "Review lead"` to name the person or role
responsible for a Human task. Read the value with `board_get_card`. Change it with
`board_patch_card` and `patch: {"assignee": "Release lead"}`, or send an empty string to clear it.
This plain text identifies responsibility on the board and leaves task execution and access governed by their usual settings.

An AI prompt contains `body` (or `title` when no body exists) and all success criteria. The
title is never added beside a body. A task needs at least one of a title, body or criterion
to be playable. Prefer a title naming the work and a body describing the request. Input
interpolation and export instructions are described in [structured data](structured-data.md).

A completed AI task starts a fresh conversation when replayed. An interrupted task can resume its existing chat. [Run controls](execution/runs.md)

Write image and document destinations as DCMS links such as `/docs/guide.md`, resolved from
the DCMS root. Pasted screenshots default to the board's folder. The runner supplies the
absolute paths of linked images on the worker.
Description templates are applied by the editor, not by execution; see [templates](reuse/templates.md).

## Settings

```json
{"agent":"<managed-agent-id>","effort":"high","permission":"bypassPermissions","folder":"/"}
```

| Key | Rule |
|---|---|
| `agent` | Required for AI: managed agent **id**. Select an active published agent using its published description; see [agents](execution/agents.md). |
| `effort` | Required for AI, using that agent harness's vocabulary. |
| `permission` | Required for AI, using that harness's supported permission modes. |
| `folder` | Required for AI. Optional for Human tasks. Use a DCMS link to the working folder or a context expression such as `{{workflowFolder}}`. `/` selects the DCMS root. |
| `runner` | Optional AI runner id. Without one, work executes where Play is pressed; see [runners](execution/runners.md). |
| `extra` | Preserved extension settings, as string key/value pairs. |

All four AI settings are explicit; deployment defaults do not supply missing values. `settings`
is replaced whole, including `runner` and `extra`. A conversation retains its original folder.
Conversation continuation requires matching folders; see [chains](chains.md).

Use `runner_options` on the target worker for its offered effort and permission values.
Legacy cards may read a harness name and `model` in settings. New writes select a managed agent
and keep its model on the agent, not the card.

## Status and chat

| Status | Meaning |
|---|---|
| `draft` | Being authored, unavailable for Play. |
| `ready` | Offered for Play when configuration is complete. |
| `todo` | Human work awaiting attention; Dashboard labels it To do. |
| `blocked` | External dependency reported by the task's agent or set by the user. The user can return it to `ready`. |
| `running` | Execution in progress: held by a run, or Human work opened in WorkOnTask. |
| `waiting-refresh` | A run retains the card while an agent usage limit prevents progress. |
| `interrupted` | Execution was stopped before completion. |
| `done` | Successful completion, including any required output validation. |
| `error` | Execution or validation failed. Instructions remain available for retry. |

Ready and done execution cards can play when configured. An interrupted AI task can resume. Human work uses Dashboard's Work button and completes by submission. A successful AI replay opens a fresh chat. [Execution](execution/runs.md)

## Placement

`spot:{"x":320,"y":160}` is the card's top-left corner in nonnegative canvas pixels. In an individual `board_patch_card`, send `patch:{"size":{"w":180}}` and the last `ifMatch` to change the width and restore natural height at the current position. A supplied `size` replaces the whole size. To keep a fixed height on a width edit, include it, for example `{"w":240,"h":90}`. Omitting `size` preserves both dimensions. Use `clearSpot:true` to release the position.

`board_get(view="outline")` gives the saved position, optional size and revision. `board_geometry` gives the effective rectangle even for a card with default dimensions. For choosing a size, previewing several changes and laying out a board, read [Board geometry](geometry.md).

## Tags

`tags` contains words, never ids or objects. Words are trimmed, inner whitespace is collapsed,
and duplicates are removed case-insensitively. Prefer existing spelling. Unknown tags are valid
and appear neutral grey. The store's `kiao-user-config/tags.json` assigns colors; change it only
when requested. Tags describe the work and have no execution effect. Replace the list whole;
an empty list removes all tags.
