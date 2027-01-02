---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Pi (Harness)

Pi can work in a free conversation or play a hybridflow task. It needs a compatible Node.js runtime
with Zstandard support (22.19+, 23.8+ or 24+) and
access to a supported model API. A local compatible API can be used without a paid account.

The optional **Retry stalled turns** setting above the tabs applies to all Pi profiles.
It is off by default. [Harness settings](configuration.md)

1. Open **Extensions and Components** and install **Pi (Harness)**. Update Node.js there if necessary.
2. Select the **gear icon** on the Pi row in **Extensions and Components**. Create a named profile and select its Pi installation.
3. Use **Add connection**, or expand an existing connection by its name. Set its name, API format
   and **base URL**. DeepSeek uses `https://api.deepseek.com`, for example, and Pi adds
   `/chat/completions` itself. Choose a stored key or use **Add API key** to store and attach one.
   **Environment variable (advanced)** uses a variable set on the runner. Choose
   **No API key (local API)** for an endpoint that needs no key.
4. Use **Add model** and enter the provider’s model ID. Expand a model to edit its **reasoning and
   image support**, reasoning levels and token limits. X-High and Max stay hidden until selected.
   The first model becomes the default. To change it, select the model row’s radio button,
   **Use by default**. Hover over a control or focus it with the keyboard to see its help.
   The **⋮** menu on each connection or model row offers removal.
5. Changes save automatically. A **Changes not saved** message identifies incomplete or rejected
   edits; checks wait for a successful save. **Check models** verifies only the model IDs you added
   and lists their capabilities; it does not discover the provider's models or verify API access.
   **Test API connection** sends a small request using the default model to verify the endpoint and key.
   **API request failed** shows the API error details, such as a rejected key or unknown model.
   **Pi stopped unexpectedly** means the runtime stopped before verification; it does not establish
   whether the connection works. Expand **Technical details** for its exit status and redacted error
   output. Retry the test; if it repeats, include those details when reporting the problem.
   An error mentioning `createZstdDecompress` means Pi is using an incompatible Node.js runtime;
   install or update Node.js LTS. It does not indicate that your API key was rejected.
6. In **Agents**, create an agent, select **Pi (Harness)** and its profile and model, then publish it.
   Choose the agent in **New conversation** or in a board task.

A profile can supply several agents with the same connections. Each agent supplies its own
instructions, skills and tools.

The **API keys** tab lists every stored private key, its masked preview and the profiles/connections
using it. **Show key** reveals its value on request, **Hide key** masks it again, and **Remove key**
deletes it from the runner. Connections still referring to a deleted key show **Key missing** and
need a replacement. Environment variables are managed on the runner and are not stored keys.

During a turn, choose **Steer now** to redirect the work or **After current work** to queue another
message. The queue shows delivery and cancellation. **Stop** cancels pending messages and waits for
the running work to stop. Questions always wait for your answer; permission modes control tools.

A conversation keeps the profile and model resolved from its agent publication. To use a
different profile or model, select another publication when forking. A fork onto a different Pi
profile starts a separate session with the copied transcript as context. Use **Compact** to
reduce the context of the current session.

Profiles are local to the runner. A task referring to a missing profile is refused with an
explanation; choose a runner equipped with that profile. Existing conversations remain readable.
Keys are kept by the worker and do not appear in boards or transcripts.

## Update Pi

In **Extensions and Components**, select **Re-read** and use the **up arrow** on the Pi row
when a new version is available. The worker checks the new installation and keeps the previous
one. Existing profiles and native sessions stay in place.

Open the **gear icon** on the Pi row and select the profile you want to change. Under
**Pi installation**, choose the new version. Wait for **Changes saved automatically**.
You can switch back while the previous version is installed. Move every profile off a version
before removing it.

## Upgrade an existing 1.5.2 profile

For a toolbox installation, install **Pi (Harness)** in **Extensions and Components** if the image
does not already provide it. Open the existing profile in **Pi (harness) → Profiles**. Under
**Pi installation**, select **Pi 1.7.0 · pi-1.7.0** and wait for **Changes saved automatically**.

For an externally managed Pi, update the executable and use **Advanced → Declare installation**
with its existing installation name and the path to Pi 1.7.0.

Use **Check models**, then send a message in an existing conversation. The next turn uses
Pi 1.7.0 and continues the same native session. Keeping the profile ID preserves agent
references, connections, API keys, model defaults and tool settings.

See the [profile and protocol reference](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md) for configuration fields,
installation declarations, pinned extensions and the supported browser interactions.
