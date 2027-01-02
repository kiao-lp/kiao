---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Agentic resource flows

An **agentic resource** is a reusable artifact that supports delegated work.
[Agents](harnesses.md), skills and MCP server definitions are examples. Follow the
diagrams to trace a resource from its source to the [conversation](conversations.md)
that uses it. Rounded nodes represent processes, cylinders represent data stores
and rectangles represent external participants.

## Sources and publications

Agent authors select dependencies by referencing reusable resources. Skill sources supply
guidance and companion files. Tool packages supply integrations and their configuration.
A repository can hold application files and several resources. Its catalogue identifies
each package by path. A single commit can publish several packages together.

```mermaid
flowchart TB
    Author[Resource author]
    Shared[(Repository with catalogue and package sources)]
    Resolve([Resolve relative dependencies])
    Publish([Verify the committed sources and locks])
    Local[(Delivered packages)]
    Author -->|Definitions and dependency declarations| Shared
    Shared -->|Staged sources| Resolve
    Resolve -->|Agent locks| Author
    Shared -->|Selected commit| Publish
    Publish -->|Catalogue and execution packages| Local
```

A publication fixes the **source revision** and **dependency state**. Both free and
task conversations retain their selected publication. Authors can also publish locally
or start a **draft conversation** that captures the working definition and its resolved
dependencies. Later edits leave existing conversations unchanged.

See the [publication procedure](/agentic-resources/skill-kiao-agentic-resources/references/kiao.md)
for catalogue edits and lock generation.

## Delivery and execution

A **prepared deployment** contains the files needed to use a publication, including locked dependencies,
skill projections, tool runtimes and tool configuration. The **publication cache** stores
transferable packages. The **execution cache** stores installed files on the task machine.
Neither cache owns the source definitions.

```mermaid
flowchart TB
    Sources[(Published revisions and dependency sources)]
    Prepare([Prepare a fixed publication])
    Packages[(Publication package cache)]
    Context[(Task reference and conversation publication snapshot)]
    Install([Fetch and install the selected package])
    Installed[(Execution machine package cache)]
    Bind([Bind resources to a turn])
    Harness[Harness executing a turn]
    Evidence[(Execution provenance and conversation history)]

    Sources -->|Revision, dependency locks and source files| Prepare
    Prepare -->|Resolved deployment package| Packages
    Context -->|Publication ID| Install
    Packages -->|Download on execution cache miss: package files| Install
    Install -->|Unpacked deployment and cache metadata| Installed
    Installed -->|Skill catalogue and tool configuration| Bind
    Context -->|Published instructions and execution intent| Bind
    Bind -->|Instructions, skill paths and effective tool configuration| Harness
    Installed -->|Skill files and tool runtimes read in place| Harness
    Bind -->|Publication identity and effective configuration| Evidence
    Harness -->|Turn observations and history| Evidence
```

The runner **binds** a publication to a [harness](harnesses.md) by supplying instructions,
file references and the [working directory](interactions.md#dossiers-et-chemins).
It can render temporary configuration in the harness's format. The harness reads skills
from the agent's package in the execution cache.

**Execution provenance** identifies the publication, dependency revisions and effective runtime
configuration. Deleting a local source clone can make that publication unavailable for a new
installation. Retained references and execution evidence still identify what was selected.

Use the [delivery sequence](/docs/solution-design/agentic-resources.md#package-delivery-and-harness-binding)
to trace a task turn across services and the [storage inventory](/docs/solution-design/agentic-resources.md#storage-inventory)
to locate the files and records on each host.
