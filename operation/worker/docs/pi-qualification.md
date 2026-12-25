---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Pi adapter qualification

The adapter supports **Pi 1.7.0**. Its kiao profile protocol is `pi-rpc-1.7`.
[Pi release](https://github.com/earendil-works/pi/releases/tag/v1.7.0) · [RPC protocol](https://github.com/earendil-works/pi/blob/v1.7.0/packages/coding-agent/docs/rpc.md)

The [installer](../internal/toolbox/install/pi.go) checks the SHA-256 digests of the KIAO
[manifest](../internal/toolbox/install/pi/pi-coding-agent-install-package.json) and
[lockfile](../internal/toolbox/install/pi/pi-coding-agent-install-package-lock.json)
before running `npm ci --ignore-scripts`. The lock derives from the Pi 1.7.0 release lock
(`b5a15d21f7805cbbb35165202a1177675b675aadf7fca73a4baf24f81527dc82`).
KIAO pins **ws 8.23.3** for automatic pong handling and overrides **minimatch to 11.0.19**
for glob compilation and cache fixes. [CVE-2026-140009](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr) ·
[CVE-2026-140008](https://github.com/isaacs/minimatch/security/advisories/GHSA-cf2h-pxjq-68xw)

The **`dist/cli.js`** entry point loads the locked dependencies. The installer overrides
**cross-spawn to 7.1.2** for Pi and its MCP client to fix the Windows process-launching advisories.
It also overrides **semver to 7.8.6** for the version-range parsing fix.
[CVE-2026-137197](https://github.com/advisories/GHSA-w3gc-668g-rf8f) ·
[CVE-2026-137198](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) ·
[CVE-2026-137199](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) ·
[CVE-2026-137201](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)

The worker checks the launcher, modular entry point and installed versions of Pi, ws, minimatch,
cross-spawn and semver before offering a toolbox installation. For an outdated **Pi 1.7.0** installation, use
**Install it again** in **Extensions and Components**. Profiles and sessions keep their
installation ID. Image staging refreshes stale copies on the next preinstall.
External installations remain under their owner's control.
Node.js 22.19+, 23.8+ or 24+ with Zstandard support is required.

Pi 1.7.0 passed the same RPC qualification after installation from **Extensions and Components** on Ubuntu
24.04 (Node.js 24.20.0) and in the Alpine 3.24.4 image built with `--preinstall pi-cli`
(the image's Node.js 24.22.3). The Linux launcher also passed with Node.js 22.19.0 and 23.8.0.
The test uses a simulated OpenAI-compatible endpoint, an authenticated stdio MCP server and
the production kiao permission bridge.

From the distribution root:

```bash
KIAO_PI_QUALIFY_CLI=/absolute/path/to/pi \
  KIAO_PI_QUALIFY_OUTPUT=/tmp/pi-qualification \
  python3 operation/worker/internal/hybridflow-runner/harnesses/pi/qualify.py
```

The script covers startup, LF/Unicode framing, catalogue and thinking levels, native images, responses, native
resume/clone/fork, source preservation, compaction, authenticated MCP, parallel Codemode calls,
native and nested approvals/refusals, steering, follow-ups, queue clearing and
abort during a parked permission. `testdata/rpc-*.jsonl` contains the qualified exchanges with
volatile filesystem roots normalized. `fake-pi.mjs` drives deterministic driver and browser tests.

The Go integration tests change an existing profile from `pi-1.5.2` to the qualified installation
and resume `testdata/session-1.5.2.jsonl`, recorded with Pi 1.5.2 and a simulated API.
They check the settings, the session file's original bytes and the history sent to the model on
the next turn. They also exercise two simultaneous accounts exposing the same provider/model
through different endpoints and verify secret redaction.

```bash
cd operation/worker
KIAO_PI_TEST_CLI=/absolute/path/to/pi go test -race ./internal/hybridflow-runner/harnesses/pi/ -run '^TestPiReference'
```

Known limits and lifecycle requirements:

- `agent_end` is not final; the adapter waits for `agent_settled` and process cleanup.
- `abort` alone does not release an extension dialog parked in a tool hook. The adapter clears
  queues, cancels outstanding dialogs, then aborts, with a supervisor fallback deadline.
- RPC forks select user entries. A retained assistant anchor maps to the following user entry;
  whole branches use clone. The source is copied privately before any new settings are applied.
- OAuth concurrent refresh is not qualified and is rejected. API keys use explicit references.
- Only completed blocks are exposed. Terminal custom layouts, advanced extension management,
  sub-harness orchestration and plan mode are not advertised.
- A distant paid API and an independently deployed local model need operator-supplied access;
  these were unavailable in the implementation environment. Simulations cover the protocols,
  native/Docker execution and account isolation, rather than model quality or remote availability.

A new version must pass the same script on native Linux and Alpine, then the driver/browser tests,
before updating the shared Pi version in `core/equipment`, the install manifests and the UI.

## Pi driver settlement

Completed text/thinking blocks and tool calls/results are correlated once, including parallel and
nested tool IDs. Provisional deltas are not exposed by this port. Retries and compaction emit notices.
The hub owns Manual Live deadlines. Pi uses the shared [conversation forms](/docs/solution-design/partitions/conversations/conversation-forms.md).

`agent_end` is not terminal: Pi may retry or process queued messages. Only `agent_settled`, followed
by process shutdown and descendant cleanup, produces the single terminal result. Stop clears the
queue, cancels open extension dialogs before aborting, and waits for cleanup before settlement. Process crashes produce a failure.
Session-total usage differences account for the current turn, including compaction and nested usage,
without adding individual reports again. Account quotas remain unavailable.
