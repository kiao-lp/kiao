---
name: kiao-agentic-resources
description: Create, edit and publish KIAO skills, MCP packages and agents. Use for Microsoft APM manifests and lockfiles, repository paths, project catalogues, the Agentic resources editor and package delivery.
---

# KIAO agentic resources

For a catalogued resource, edit its source in the owning repository. Commit the
package, its relative dependencies and all affected agent locks together. A delivery
selects one Git revision for the entire assembly.

- To share guidance across agents, read [personas, instructions and skills](references/apm.md#personas-instructions-and-skills)
  and the Developer guidance example.
- For source layouts, dependency references and reproducible installs, read
  [Microsoft APM](references/apm.md).
- For editing the catalogue, locking agents and verifying delivery, read [KIAO resource lifecycle](references/kiao.md).
- In a KIAO checkout, read the [resource flows](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/references/agentic-resources.md) for ownership and provenance, [runtime delivery](/docs/solution-design/agentic-resources.md) for service interactions and storage, and [worker package checks](/operation/worker/docs/execution-packages.md) for recovery.

Start a new conversation to use a newly delivered agent. Existing conversations keep their snapshot.
