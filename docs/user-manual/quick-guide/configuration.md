---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Configure Dashboard and its tools

[User manual](../README.md)

## Global Kiao settings

Open **Tools → Configuration** and choose a **Dictation language**.
Dashboard remembers the selection as soon as you make it.

Enter Markdown in **Task description footer** and choose
**Save**. When you create an AI or Human task directly on a Hybridflow board, its
description starts with two empty lines followed by the footer. Type on the first line to
leave a blank line before the footer. Save an empty field to turn the footer off.

Kiao stores the setting in `kiao-user-config/task-description-footer.md` in the current document store.

## Install tools and enable plugins

Open **Tools → Extensions and Components**. Search by name or filter for runtimes, MCP servers
or Dashboard plugins. Open a row to see its details and installation state. You can close the
panel while an installation runs and reopen it to see its result. On an MCP server row,
registration controls whether the server is available to turns.

For **Claude Code CLI** and **Codex CLI**, the panel checks for updates when opened and when
you select **Re-read**. When a newer version is available, use the **up-arrow button** on the
harness’s row. The job log shows the download and installation. The worker uses the updated
version on its next launch of that harness.

Toggle a Dashboard plugin and reload Dashboard when prompted. The installed Dashboard build
determines which plugins are available. Optional panels and menu entries appear when their plugin
is enabled.

## Choose harness models

Select the **gear icon** next to the harness name in **Usage** or on its row in
**Tools → Extensions and Components**. Select the models to offer in the agent picker and choose
a default. For **Pi (harness)**, configure profiles with their own provider, model and credentials.
[Set up Pi](pi-harness.md)
For **Mistral Vibe (harness)**, install Vibe, sign in and select a model available to your account.
[Set up Mistral Vibe](vibe-harness.md)

## Retry stalled turns

Open the harness settings with its **gear icon** and check **Retry stalled turns**. The setting is off by
default for every harness, including Muse. It takes effect on the next turn. The setting in
**Pi (harness)** covers all Pi profiles.

After two minutes without activity, a notice shows how long the harness has been quiet.
After eight minutes, the worker interrupts the attempt and tries once to resume it.
The timer pauses while the harness waits for your answer or approval. If the turn stalls
again, a board task can continue in one fork of the conversation.

Leave this off for tools that can work silently for eight minutes or more. A retry can
repeat work the tool has already performed.

## Manage credentials

Open **Tools → Credential Store** to set up accounts for integrations or grant a dedicated
project secret to a Hybridflow script. Expand an entry to read its purpose and edit its fields.
**Value saved** means you can leave the field blank to keep the current secret. The eye
shows or hides the text you enter before saving. Choose **More actions → Test connection**
on entries that offer a check.

- **Git SSH key** entries identify individual SSH identities. Imported entries keep the
  SSH filename so you can recognize the key used for Git.
- **Codex · Worker host sign-in** authenticates runs on the worker with a ChatGPT account or
  an OpenAI API key.
- **Mistral Vibe** saves the session after you [sign in through your browser](vibe-harness.md).
- **Container Codex · OpenAI project API key** authorizes the worker’s Responses API calls
  for Codex runs in a container. OpenAI bills the project that owns the key.

Set up profile grants for services a containerized task needs. [Execution profiles and service grants](../deep-dive/container-profiles.md)
