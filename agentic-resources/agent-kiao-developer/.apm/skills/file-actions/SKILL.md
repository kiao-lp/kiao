---
name: file-actions
description: Add or change a KIAO file action, its manifest, provider, applicability rule, or Dashboard and worker integration.
---

# File actions

Read the [file-action contract](/docs/solution-design/partitions/dcms/file-actions.md) and [integration sequence](/docs/solution-design/file-actions.md).

1. Implement the provider endpoint and supply its manifest entry in the target assembly.
2. Restart worker after a manifest change. Check the catalogue, applicability and operation result.
3. Test provider success, operation refusal, input validation and any writes before refusal. If applicability changes, update the matching tests in Dashboard's `appliesTo.test.ts` and worker's `actions_test.go` together.

```json
{"id":"audio.speech","label":"Generate speech","appliesTo":{"extensions":[".ttst.md"]},"provider":"http://localhost:18083/api/actions/audio.speech"}
```
