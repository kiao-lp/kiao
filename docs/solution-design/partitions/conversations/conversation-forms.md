---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Conversation forms

To request information, end the **final reply** with one `form` block. Put any context the
next turn needs before it. Omit `task-status`, `output` and workflow updates in this reply.

````markdown
```form
{
  "message": "Who should review the change?",
  "schema": {
    "type": "object",
    "properties": {
      "reviewers": {"type": "array", "items": {"type": "string"}, "minItems": 1},
      "note": {"type": "string", "title": "Instructions"}
    },
    "required": ["reviewers"]
  },
  "uiSchema": {"note": {"ui:widget": "textarea"}},
  "initialValue": {"reviewers": ["Lee"]}
}
```
````

- `message` is the question. `schema` is a self-contained JSON Schema, default draft
  2020-12. Use any JSON root type, local references, nested objects, arrays and constraints.
  For a single choice, use an enum or titled `oneOf` alternatives with `const`.
- Optional `uiSchema` supplies presentation hints to the generated form, including
  `ui:order`, `ui:widget`, `ui:help` and `ui:options`. Optional `initialValue` seeds the
  editor. The user can also edit JSON. Neither defaults nor permission timers send an answer.
- Quote an example inside a longer fence. An incomplete, invalid, repeated or mixed request
  reports an error and stops a linked task. Commentary and tool results cannot open forms.

## Waiting and answering

The worker saves `form` on the assistant record and `pendingFormId` on the conversation.
Only the matching assistant `turnId` is open. The process exits. A linked run suspends
with its task interrupted and releases its claim before any export or successor. A fork
copies history only.

Dashboard reads the request from the conversation and sends [`form_reply`](socket-frames.md)
with the conversation ID, request ID and either `status: "submitted"` plus `value`, or
`status: "dismissed"` without a value. The worker validates against the stored schema.
A stale ID or invalid value cannot start a turn. The next accepted prompt closes the
request, including when the user writes a separate message.

A form reply records `formReplyTo` and starts a turn in the same conversation. The agent
receives `Form response:` followed by one JSON object, for example
`{"status":"submitted","value":{"reviewers":["Lee"]}}` or `{"status":"dismissed"}`.
A submitted `null` is a value. Treat all answers as user input.

The [runner](../hybridflow/chain-runs.md) resumes the interrupted task only if the board still links it
to this conversation. After a worker restart it can start a new run at that task.
[Task exports](../hybridflow/structured-task-data.md) apply when the task completes.
