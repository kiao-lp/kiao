---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Solution design

## Global

- [Assembly and deployment](views/Deployment.md)
- [Container views](views/Functions.md) and [container catalogue](containers.md)
- [Architecture principles](../architecture/principes.md)
- [Global constraints](../architecture/contraintes.md)
- [Architecture decision catalogue](../architecture/decisions/README.md)
- Proposals for [Pi integration](proposals/pi-harness-plan.md) and the [delivered resource catalogue](proposals/kiao-delivered-resources.md)

## Containers

| Container | Local design |
| --- | --- |
| Dashboard | [Dashboard design](/exchange/dashboard/docs/solution-design/README.md) |
| worker | [Worker design](/operation/worker/docs/solution-design/README.md) |
| hybridflow-store | [Store design](/operation/hybridflow-store/docs/solution-design/README.md) |
| agentic-resource-manager | [Service contract](/operation/agentic-resource-manager/README.md) |

## Shared working references

- Principles, global constraints, and structural decisions in the
  [architecture registers skill](/agentic-resources/skill-code-adjacent-architecture/SKILL.md).
- [Integration](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-integration/SKILL.md)
- [DCMS](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-dcms/SKILL.md) and [file actions](/agentic-resources/agent-kiao-developer/.apm/skills/file-actions/SKILL.md)
- [Hybridflow development](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-hybridflow-development/SKILL.md) and [agentic resources](/agentic-resources/skill-kiao-agentic-resources/SKILL.md)
- [File-store migrations](/agentic-resources/agent-kiao-developer/.apm/skills/kiao-file-store-migrations/SKILL.md)
