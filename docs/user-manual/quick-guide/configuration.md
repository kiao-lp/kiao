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

For a running runtime, the row shows its source and version, including the package revision where
available. **How to update the image** opens the replacement guide for components shipped in Docker.
Update a system package through its package manager. A separate PlantUML service supplies and
updates its own Graphviz. [Update the KIAO image](../deep-dive/kiao-docker.md#update-an-existing-container)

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

Open **Tools → Credential Store** and select an entry by name and status. Press **Enter**
or **Space** on its name to expand it. Before entering a secret, check **who requested it**
and **what it is for** above the fields.

- **Requested by** identifies the worker, a host sign-in, a Hybridflow card type or the
  profiles that declare the key. Several profiles can request the same key.
- For a **project**, look up the entry name in `.kiao-credentials.json` in the indicated
  project folder. If the declaration gives no purpose, the panel says so. Script access
  requires a separate choice.
- For **managed access**, **Declared by** lists the agents whose current publications
  include the integration. An example shows one operation when KIAO recognizes it.

**Value saved** means you can leave the field blank to keep the current secret. The eye
shows or hides the text you enter before saving. Choose **More actions → Test connection**
on entries that offer a check.

Choose **Add credential** (+) to prepare access before creating a card or profile.
Select **Atlassian · Bitbucket** or **Container Codex · OpenAI project API key** to
configure a fixed connection. For Git SSH, GHCR or Pi, select the key type and enter
a name. The two service connections stay available even when their servers are offline.

Choose **Refresh connections** after changing cards, profiles or installed agents.
**No current request** means the worker found no active declaration for a retained
entry. You can still manage its saved values. **Usage unknown** means the worker
could not verify the request. The detail names any sources it could not check, even
when it found another requester. Restore the connection or correct the profile and retry.

- **Git SSH key** entries identify individual SSH identities. Imported entries keep the
  SSH filename. **Git on the worker** means Git may try this key for an SSH remote
  of the current project. Execution profiles show their requests to fetch or push
  separately. A push also requires your permission on the key.
- **Atlassian · Bitbucket** serves pull request and commit status cards on active boards
  and the `bitbucket-status` channel. Archiving a card or its board stops that request.
- **Codex · Worker host sign-in** authenticates runs on the worker with a ChatGPT account or
  an OpenAI API key.
- **Mistral Vibe** saves the session after you [sign in through your browser](vibe-harness.md).
- **Container Codex · OpenAI project API key** authorizes the worker’s Responses API calls
  for a profile with a `codex-responses` channel. OpenAI bills the project that owns the
  key. Signing in to Codex on the host leaves this key optional.

Set up profile grants for services a containerized task needs. [Execution profiles and service grants](../deep-dive/container-profiles.md)

### Named connections for managed access

When you install an agent, **Tools → Credential Store** lists the authenticated integrations
in its latest publication. Agents that use the same connection type and authentication scheme
share a setup entry. For example, if two agents declare Jira, expand **Jira · Managed
access** to find both names and an example such as reading issues. After removing an
agent, choose **Refresh connections** to see the remaining requester.
The first lookup can take longer while the resource manager prepares the published dependencies.

1. Expand **Jira · Managed access**. Enter a **Connection name** such as `jira-read`.
   Use that name in the execution profile on this worker.
2. Enter the HTTPS **Site URL** without a trailing slash, for example
   `https://jira.example.com`. In **Account**, enter the Atlassian account email.
   Paste the **API token** and choose **Save**.
3. Reopen **Jira · Managed access · jira-read**. **Value saved** confirms the worker holds
   the token. The field stays empty. To rotate the token, enter a replacement and save.

For **Asana · Managed access**, use **Create a token in Asana** to open the developer console.
Create a personal access token, paste its value into **Personal access token** and save.
Choose **More actions → Test connection** to see the Asana account that owns the token.

Xray and Microsoft Graph take a **Client ID** and **Client secret**. Check the destination
and any token URL before saving. A contract can fix the site URL.

Use **Add credential** to add another site or account. Select the managed integration under
**Key type** and enter a unique **Key name**. **More actions → Revoke connection** removes
the usable secret. The name remains bound to its original site and authentication settings.

**A dependency indicates a possible need.** Listing an agent or saving a connection gives
the agent no access to that account. The owner must separately approve the contract and grant the
operation, resource and named connection in the execution profile. The worker authenticates
each permitted request and keeps the credential private. **Bitbucket · Managed access** and
**Confluence · Managed access** use their own named connections. For example, an agent
may declare an integration for reading pull requests while a status card uses
**Atlassian · Bitbucket** to track a build. Configure those entries separately.
An existing **Atlassian · Confluence** entry remains available for testing,
editing or clearing. Its values stay in that entry.
