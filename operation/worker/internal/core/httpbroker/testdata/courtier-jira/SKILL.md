---
name: courtier-jira
description: Read an authorized Jira issue from a KIAO execution.
---

# Read a Jira issue

Run the client from this skill directory in the agent or System Script execution.
The execution supplies its private socket in `KIAO_CHANNEL_SOCKET`.

```sh
python3 scripts/client.py issue get ABC-1
```
