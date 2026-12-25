---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Hybridflow task lifecycle

A **run** starts at a [flow node](data/hybridflow-concept-catalog.md) and follows
the current board at each step. A named run keeps its starting point, the nodes visited,
the current node and the successors ahead. Runs can progress independently without an
open browser. Only one run may hold a given node at a time.

## Start and resume

Configured flow nodes in Ready or Done can start or continue a chain. Interrupted AI tasks can resume in
their linked conversation. Play reactivates a matching suspended run when the runner still holds
it. On replay, each completed AI flow node gets a new conversation as its primary conversation. A Continue link can fork the current run's predecessor conversation. Earlier transcripts
remain available in Conversations.

A person completes a **Human task**. Finishing its predecessor makes the task available
for the person to pick up. Starting work marks it in progress. Submission records
the answer and completes the task. If an output schema is declared the answer must
conform to it. Otherwise a person can supply plain text.

An **AI task** runs a turn in its conversation. Only one turn may run in a conversation
at a time. A steering message applies to the active turn. If the turn has ended,
the message returns to the sender. Manual permission waits for an explicit decision.
Manual Live grants an unanswered request at its deadline, even without a connected viewer.

## Completion and succession

1. **Interruption** suspends the task. A failed execution takes precedence over reply
   text. A temporary fault or usage limit may lead to a retry. A permanent failure
   or exhausted retries end the run in error.
2. **A question** suspends the task before export or succession. Answering resumes
   work in the same conversation while it remains linked.
3. **Success** validates the declared output and records the result and workflow
   values together. Only success enables the next step. A blocked task, a malformed
   completion or a failed export stops the chain.

Successors receive data independently of conversation handover or compaction.
A scheduler or status event takes its predecessor's output when it starts waiting
and forwards that value on success. An exclusive gateway takes the output from the predecessor
that activated it and forwards that value to the selected successor. A direct Play on an exclusive
gateway uses the most recently completed predecessor. A limiter forwards its input to the selected
successor.

A parallel gateway with one predecessor forwards that predecessor's result unchanged. With
several predecessors, it produces an output when at least one has exported a value. Each outgoing
branch receives the same array in board order, with `null` for each predecessor with no export.

## Stop and replay

Stopping a run lets a running turn settle and prevents succession. Waiting and
suspended runs end immediately. Resume continues the interrupted task. Restart
replays an ended run from its original starting node, retaining its name and identity.
The owner can forget an ended run.

[Run requests and retries](/docs/solution-design/partitions/hybridflow/chain-runs.md) · [Data passing](/docs/solution-design/partitions/hybridflow/structured-task-data.md) · [Worker playback](/operation/worker/docs/playing-board.md)
