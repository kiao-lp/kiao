---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Kiao user manual

Use Dashboard to work with files in a folder you choose, organize work on Hybridflow boards,
and send tasks or conversations to AI agents.

## Get started

- [Choose an installation and start Kiao](quick-guide/components-and-installation.md)
- [Arrange panels and find help in Dashboard](quick-guide/dashboard.md)
- [Configure tools, plugins and credentials](quick-guide/configuration.md)

## Work with documents

- [Browse, search and import files](dcms/files.md)
- [Read, edit and share Markdown](dcms/markdown.md)
- [Use a Criteria × Options Matrix](dcms/criteria-options-matrix.md)
- [Copy text files between Kiao instances](quick-guide/copy-text-files.md)

## Work with boards and agents

- [Open a board, organize tasks and run a workflow](hybridflow/README.md)
- [Start, pin and fork conversations](hybridflow/conversations.md)
- [Manage and publish agents](hybridflow/agents.md)
- [Set up the Pi harness](quick-guide/pi-harness.md)
- [Set up Mistral Vibe](quick-guide/vibe-harness.md)

## Installation and execution reference

- [Docker image](deep-dive/kiao-docker.md)
- [`kiao` executable](deep-dive/kiao-executable.md)
- [Execution profiles and delegated credentials](deep-dive/container-profiles.md)

### Find logs

- **Docker image** uses Docker's container output for startup messages and `/var/log/` inside
  the container for service logs. [Read Docker logs](deep-dive/kiao-docker.md#logs)
- **Installed `kiao`** writes to the terminal in the foreground and to a file per detached
  instance. [Find executable logs](deep-dive/kiao-executable.md#logs)
- **Local development and end-to-end tests** use the terminal and the checkout's `log/` directory,
  respectively. [Find development and test logs](../../AGENTS.md#development-and-test-logs)
- **Worker service logs** include request IDs and timings. A worker running under systemd normally
  writes to the system journal. [Read worker service logs](../../operation/worker/docs/request-handling.md#worker-logs)
- **Hybridflow execution history** lives in worker state.
  [Locate worker state](../../operation/worker/docs/state.md#service-state) · [Turn traces](../../operation/worker/docs/conversation-folder.md) · [Board run logs](../../operation/worker/docs/playing-board.md)
