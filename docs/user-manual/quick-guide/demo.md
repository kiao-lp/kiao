---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Write and play a demo

Use **Demo** to narrate a Dashboard walkthrough with timed subtitles. On a
[Hybridflow board](../hybridflow/README.md), you can also highlight cards and arrows.
The audience can follow the demonstration while you keep using Dashboard.

## Prepare a script

1. Open the **Demo** tab on the right or place it through **Tools → Show**.
   If it is missing, enable **Demo** in [Extensions and Components](configuration.md).
2. Choose **New demo script** and enter a name. Dashboard creates a **.demo.srt**
   text file in the current folder with two example entries. You can also choose
   **Demo script** from the folder's creation menu.
3. Edit the times, subtitles and targets in the **Script** tab. Dashboard **saves as you type**.
   If the script contains an error, correct the line shown above the editor to enable playback.

To keep a board visible, right-click a script in **File tree** and choose **Open in Demo**.
You can also drop the file on the selector or choose a script from the current folder.
Opening a script as a document gives you the same editor and playback controls.

## Attach audio to a script

In the script’s **Audio** tab, choose an MP3, M4A, WAV or OGG file from the current
folder or drop one from Dashboard. The **Script** tab records the selection on an
`@audio /path/to/narration.wav` line above the timed entries. Moving or copying the
script preserves that reference. Use **Clear audio file** to remove it.

Check **Play audio** in **Demo settings** to hear the attached file when you start a
demo. Dashboard remembers this preference for the current screen size. Subtitles,
highlights and navigation follow the audio position and wait if the audio buffers.
If the recording ends first, the script continues from that point.

## Time subtitles and highlights

Separate entries with a **blank line**. The number before a time range is optional.
Times are relative to the start of the demo and use hours, minutes, seconds and
milliseconds. Use a comma or a period before the milliseconds.

```text
1
00:00:00,000 --> 00:00:04,000 top
@node write
Write a note.

2
00:00:04,000 --> 00:00:09,000 bottom
@path write -> review -> publish
Follow the arrows
from the draft to publication.

3
00:00:09,000 --> 00:00:12,000
@node review publish
@path review -> publish
```

- Put **top** or **bottom** after the range. The default is **bottom**.
  Each line of subtitle text keeps its own line break. Type `@@` to start a line with a literal `@`.
- **@node** highlights the named cards. Separate IDs with spaces.
- **@path** highlights each arrow in the indicated direction. Its endpoints stay
  unchanged unless you also name them with **@node**. Repeat either directive to add targets.
- Include **text, highlights or navigation commands**. Overlapping entries appear together.
  A highlight ends as soon as its last active entry ends.

Replace `write`, `review` and `publish` with your flow node IDs. Open a card and take the
ID after `/flow-nodes/` in the address bar. You can also use the **Hybridflow link**
starting at `/hybridflow/`, as in `@node /hybridflow/boards/release/flow-nodes/review`.
A link limits all highlights in that entry to its board. Use links to one board per entry.
Bare IDs refer to the open board. Only visible cards and existing arrows can light up.

## Open URLs during playback

Add **`@open 1 URL`** or **`@open 2 URL`** inside a timed entry to open a destination
in the first or second central area when that entry starts. You can open both from
the same entry. Dashboard reveals the second area when the script uses it.

```text
00:00:04,000 --> 00:00:09,000
@open 1 /hybridflow/boards/release
@open 2 /docs/release-notes.md
Review the board alongside the release notes.
```

Use a Dashboard link or a full HTTP or HTTPS address. Web pages open in a **Web page**
tab. If the site prevents embedding, use **Open page in a new tab** from that tab’s
toolbar. A command acts once at the start of its entry. The destination stays open
after that entry ends.

## Run the demonstration

Select **Start demo** and switch tabs or hide the column. The clock keeps running.
You can navigate between documents and boards yourself or let the script open them.
Subtitles work even when Hybridflow is unavailable.

Open **Demo settings** with the gear icon to adjust **subtitle size**, **highlight
thickness** and **subtitle area**. The settings open over the last central tab you
used. Changes apply immediately and Dashboard remembers them for this screen size.
Choose the whole Dashboard or either central area. While the second area is hidden,
subtitles assigned to it stay hidden too.

Reopen **Demo** and choose **Stop demo** to clear the subtitles and highlights.
Stopping or reaching the end of the script also stops its audio. Edits made during
playback apply the next time you start. Reloading Dashboard ends playback.
