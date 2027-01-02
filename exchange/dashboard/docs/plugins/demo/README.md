---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Demo

The [user guide](/docs/user-manual/quick-guide/demo.md) defines the **.demo.srt**
syntax and the controls. The [manifest](../../../src/plugins/demo/index.tsx) registers
the document view, the movable Demo tab and two optional capabilities.

## Script and playback lifetimes

[ScriptsProvider](../../../src/plugins/demo/scripts.tsx) keeps the panel's script across
tab changes and column removal. Opening a script selects it for the panel. The document
view and the tab share one draft when they show the same file. The editor uses
[conditional writes](../../core/files/disk-sync.md) and saves the exact source,
including incomplete entries. The **Audio** tab sets the `@audio` header through
that same draft. It stores a DCMS link in the script and preserves the cue text.
The worker includes `.demo.srt` when repairing DCMS links after a rename or deletion.

[PlaybackProvider](../../../src/plugins/demo/playback.tsx) owns one run in the current
browser tab. It takes the parsed entries and the script’s audio selection at start.
Playback resolves the link through Dashboard’s authenticated file URL. The **Play audio**
preference persists with the presentation settings in global view state under `demo`
for each screen size.

[playCues](../../../src/plugins/demo/playCues.ts) schedules the next cue boundary against
the audio element's current time when sound is enabled. Cues start on `playing` and hold
while the element waits for data. A demo without audio uses a monotonic clock. If the
audio ends early or fails, that clock takes over at the current position.
[frameAt](../../../src/plugins/demo/script.ts) includes starts, excludes ends and combines
concurrent entries in source order. A delayed callback computes the current frame directly.
Stopping, reaching the last cue's end or unmounting the provider cancels the timer and
releases the audio element.

## Navigation

The playback clock dispatches `@open` commands once at cue start. When a delayed callback
crosses several commands, the latest destination due for each area takes precedence.
[The navigation adapter](../../../src/plugins/demo/navigation.tsx) uses the Dashboard router
for the first document or an available app panel. It uses the secondary document host for
files in the second area. Web URLs and destinations that need a separate router open in a
sandboxed Web page tab. A recognized Dashboard app route can keep its same-origin session
when it runs in that tab. Each command targets its own area. A more recent command or a
stopped run supersedes a pending secondary file lookup.

## Rendering

The shell renders **layout.overlay** once globally and once per visible central area.
Demo draws non-interactive text in the selected area. Panel placement, scrolling and
column resizing leave the playback clock untouched.

The [capabilities kit](../../../src/kit/capabilities/index.ts) defines **board.highlights**.
[BoardCanvas](../../../src/plugins/hybridflow/components/BoardCanvas.tsx) asks for the
current board's card IDs, directed segments and stroke thickness. It outlines the
matching cards and draws beneath the routed arrows using the same geometry. It accounts
for canvas zoom. A separate `@open` command may navigate to a board or a node.
Without the capability, the canvas draws normally. Without a board, Demo still shows
subtitles.
