---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Pi integration — proposed solution design

Proposal dated 18 October 2026. The accepted execution-profile contract is recorded in
[Pi profile contract](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/pi.md); this page describes the wider
integration proposal rather than claiming every capability is implemented.

Integrate the **Pi harness** into conversations and board playback through worker's
`HarnessDriver` port, using an RPC adapter.

| Element | Responsibility |
| --- | --- |
| Pi installation | Provide a specific Pi version. Several versions may coexist. |
| Execution profile | Select the installation and carry API connections, secret references, available models and extensions. |
| hybridflow agent | Reference a profile, select a model and provide standing instructions. |
| Free conversation | Select a profile and model directly, without a board agent. |

**Profiles are independent of agents and reusable across them.** A profile can offer GPT and
DeepSeek through their respective connections. Multiple profiles distinguish accounts, APIs,
models and Pi versions. Connections belong to the profile.

worker resolves the profile on the runner executing the work and composes the turn configuration.
The agent configuration carries the stable profile reference. The executing worker keeps the secrets.
An unavailable profile produces an explicit refusal.

Conversations and chains share one execution lifecycle and monitoring mechanisms. Native Pi
sessions provide resumption, branching and compaction; changing profiles creates a separate
session with the context passed to it. Available capabilities depend on the harness and model:
reasoning, steering, queued messages, tools and user interactions. MCP, skills and extensions
integrate with the resources KIAO already provides.

Implementation reviews must distinguish the accepted profile contract from proposed session
and capability behavior, and define work packages and validation criteria for each increment.
