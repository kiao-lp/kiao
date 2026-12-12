---
name: courtier-asana
description: Read an authorized Asana task from a KIAO execution.
---

# Read a Asana task

Run the client from this skill directory in the agent or System Script execution.
The execution supplies its private socket in `KIAO_CHANNEL_SOCKET`.

```sh
python3 scripts/client.py task get 12001
```
