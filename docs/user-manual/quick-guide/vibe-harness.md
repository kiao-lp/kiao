---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Set up Mistral Vibe

Use Mistral Vibe in a conversation or an AI task. Set it up on the worker that will run the agent.

1. Open **Tools → Extensions and Components**, find **Mistral Vibe** and install it. Keep the harness enabled.
   KIAO initially installs [Mistral Vibe 3.2.3](https://pypi.org/project/mistral-vibe/3.2.3/) with uv and Python 3.12.
   Use the **up arrow** on the Vibe row to install an available minor or patch release.
   If you manage the installation yourself, put both `vibe-acp` and `vibe-app-server` on the worker’s PATH.
2. **Sign in through your browser**. Open **Tools → Credential Store → Mistral Vibe** and
   choose **Log in to Mistral Vibe**. The same sign-in icon is under **Usage → Mistral Vibe**.
   Open the sign-in page, confirm the code and approve the request. KIAO saves the session
   in **Credential Store** and reuses it when the worker restarts.
3. Select the **gear icon** beside **Mistral Vibe** in **Usage**. Vibe lists the catalogue
   models available on your plan and any configured models it can run. Activate the models
   you want in the agent picker and choose a default. If Vibe cannot load the catalogue,
   it offers its built-in and configured models.
4. In **Conversations → New conversation**, find your agent’s row and the **Mistral Vibe**
   model column. Click one of the reasoning levels available for that model.
   For an AI task, use the same buttons in **Choose agent and harness**.

If the Mistral Vibe column says **Unsupported** for an agent, its published version lacks Vibe
support. In **Tools → Agentic resources**, open the agent editor, add **Mistral Vibe** under
**Overview → Supported harnesses**, then **publish the agent**. The picker uses the published
version for tasks and for new conversations by default.
[Manage agents](../hybridflow/agents.md)

## Check the account

When you upgrade, the worker imports an existing browser session from
`$VIBE_HOME/oidc_tokens.json` if Credential Store has no saved session and you have
never cleared the entry. KIAO ignores previously saved Mistral API keys.

After sign-in, you can close the browser. KIAO asks Vibe to **renew your session
automatically** when a conversation, board task, model catalogue or account check needs
a fresh token. The worker saves the renewed session in **Credential Store**.

In **Credential Store → Mistral Vibe**, choose **More actions → Test connection** to check
the saved session. If Mistral is temporarily unreachable, retry when the connection recovers.
If the entry says **Not configured**, the refresh token has expired or Mistral has revoked
it, sign in again through your browser. Choose **Clear saved values** to disconnect the worker.

In **Usage → Mistral Vibe**, select the **refresh icon** to see the monthly allowance. Accounts
without a reported allowance show **Usage unavailable**.

## Work in a conversation

If an existing task or conversation uses **Max** or **X-High** with Mistral Large 4,
choose an available level in **Effort** on the task or **Reasoning effort** in the conversation.
Then start the task or send your message. KIAO keeps your draft while you choose.

Choose **Manual** to review requests from Vibe. **Allow** approves that call once. **Manual Live**
adds a countdown. **Bypass permissions** is available only when the worker and Vibe permit it.
While Vibe works, you can draft your next message and send it when the turn ends.

The next turn resumes the session. Fork from a reply to keep the conversation through that
turn. Use the compact action to ask Vibe to shorten its context. Image attachments require a
model that accepts images.

## Use a configured provider

The worker reads model and provider settings from `$VIBE_HOME/config.toml` (by default
`~/.vibe/config.toml`). **Browser sign-in** is the only authentication method. A local
provider that requires no credentials can also run through its configured model alias.

Each turn gets a private copy of the model and provider settings. Changes made during a
conversation leave the worker’s terminal configuration intact. Configure the agent’s MCP
servers in KIAO. Vibe’s cloud connectors are disabled for these turns. [Configure tools and credentials](configuration.md)
