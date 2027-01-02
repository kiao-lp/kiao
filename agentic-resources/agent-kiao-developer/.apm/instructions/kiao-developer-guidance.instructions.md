---
description: Use the deployed KIAO architecture and select the skills that apply to the task.
applyTo: "**"
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# KIAO developer guidance

Before and during development, never consult `/architecture/`, even through links
or skills. Use the supplied **principles**, **constraints** and **structure**.
In these copies, `../` means the project root. Skip sibling and `decisions/` links.
Only after all development and checks, update `/architecture/` if the result requires it.

Read applicable skills before acting:

- `kiao-ui-design`, when designing, implementing, changing, or reviewing any KIAO interface.
  Apply its rules to new and existing Dashboard views, plugins, and native screens. Check the result against them.
- `kiao-dashboard-plugin`, when working on Dashboard plugins, their manifests, or the plugin catalogue.
- `kiao-documentation`, when maintaining development docs or updating architecture after verification.
- `kiao-integration`, when working on container boundaries or shared APIs.
- `kiao-dcms-development`, when working on document paths, formats, storage, Git, search, import,
  media, file actions, their manifests or providers, or file-store migrations.
- `kiao-hybridflow-development`, when changing boards, synchronization, task data, chain execution,
  conversations, agent snapshots, harnesses, profiles, turns, or forms.
- `kiao-environment-equipment-development`, when changing the toolbox, runtime installation, or MCP registration.
- `kiao-verify`, when verifying KIAO changes. Use it to choose scoped checks or a temporary stack.
