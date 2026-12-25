---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Solution design

[Architecture](../architecture/README.md) defines responsibilities and concepts.
Use the [container catalogue](containers.md) for service boundaries,
[deployment](views/Deployment.md) for assembly and [flows](views/Flows.md)
for routing. The [services and functions](views/Functions.md) view maps capabilities to containers.

## Integration

- [Worker protocol](protocol.md) for shared types, access, endpoints and socket conventions.
- [DCMS](partitions/dcms/README.md) for paths, files, migrations, actions, media and search.
- [Hybridflow](partitions/hybridflow/README.md) for boards, claims, runs and task data.
- [Conversations](partitions/conversations/README.md) for harnesses, attachments, forms and turn transport.
- [Agentic resources](agentic-resources.md) for publication, package delivery and storage.
- [Environment and equipment](partitions/environment-equipment/README.md) for toolbox integration and the catalogue proposal.
- [Dependency checks and measures](../../bin/architecture/README.md) for the assembly plan.

## Containers

[Dashboard](/exchange/dashboard/docs/README.md) · [worker](/operation/worker/docs/README.md) ·
[hybridflow-store](/operation/hybridflow-store/docs/README.md) · [agentic-resource-manager](/operation/agentic-resource-manager/docs/README.md)

Use the [repository guide](/AGENTS.md#skills) to find development procedures.
