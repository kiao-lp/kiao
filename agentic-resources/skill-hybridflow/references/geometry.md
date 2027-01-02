---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Size cards and arrange a board

The store reads one board snapshot per request. Coordinates, sizes and gaps are integer canvas pixels at any zoom. Use `cards` for an explicit list of IDs or `workflow` for one group's ID. An empty request measures the whole unarchived board. An explicit empty card list measures an empty selection.

## Fit the visible content

- **Tasks, Values and symbols.** Size a task for its displayed title, badges and controls. The task body and a Value's JSON schema open in the panel. A short schema title needs only the space for its icon and label. Keep a symbol's caption and connectors clear.
- **Notes and diagrams.** Choose a width that gives prose readable line lengths or makes the diagram's smallest label legible. Let the height follow the content. Use a fixed height when the visible portion is intentional, and check for clipping, scrollbars and large empty margins at the working zoom.
- **Gaps.** Align the edges of cards that should read together. Place the next card after the previous right edge (`x + w`) or bottom edge (`y + h`), with room for the link and its label. Leave more space between workflows where the title and frame occupy it. A low `freeSpace.percent` only describes the space *between* cards. Enlarging a mostly empty card can lower that percentage and make the board harder to read.

## Preview and apply with MCP

1. Read `board_get(view="outline")` for IDs, stored sizes and revisions. Call `board_geometry` with the board handle and optional scope. Each effective rectangle includes `w`, `h`, and the minima for an explicitly resized card, `minW` and `minH`.
2. Compare candidate rectangles together. For example, replace the placeholders below with IDs from the outline. This narrows a task to 176 px with natural height, widens a diagram note and moves it beside the task. Inspect `after.cards`, `after.overlaps` and the workflow frames. Check the content visually when a natural height is estimated.

   ```json
   {
     "handle": "review",
     "cards": ["<task-id>", "<note-id>"],
     "proposedSizes": {"<task-id>": {"w": 176}, "<note-id>": {"w": 320}},
     "proposed": {"<task-id>": {"x": 48, "y": 48}, "<note-id>": {"x": 264, "y": 48}}
   }
   ```

3. Apply the reviewed rectangles with `board_layout`, `action:"apply"`. Each entry in `moves` takes `id`, the preview's `revision` as `ifMatch`, the chosen `spot` and the proposed `size`. Copy the width-only size for natural height. For a single resize at the existing position, including an unplaced card, use [the card patch](cards.md). Measure again after applying.
4. To arrange the current sizes automatically, use `board_layout(action="plan")`. Lanes place successors left to right and group workflows vertically. The default gaps are 40 px between columns and 28 px between cards in a column. A workflow-scoped plan starts below the other positioned cards. Use `mode:"serpentine"` for a single chain. Both accept `columnGap`, `rowGap` and `measuredHeights`. Review the moves and send the exact array with `action:"apply"`. A stale revision requires a fresh plan.

## Measure, compare and apply over HTTP

Run this Bash example with `curl` and `jq`. Set `STORE_URL` to the direct hybridflow-store address and `BOARD_HANDLE` to an existing board slug or UUID. Set `CARD_IDS` to a JSON array containing the cards of one chain, or set `WORKFLOW_ID` to a workflow containing one chain. With neither variable set, the example arranges the entire board. For a secured store, supply its service token and your actor identity. The example runs with Dashboard closed and MCP disabled.

```bash
set -euo pipefail
base="${STORE_URL:-${KIAO_WORKER_HYBRIDFLOW_URL:?set STORE_URL}}/boards/${BOARD_HANDLE:?set BOARD_HANDLE}"
headers=(-H 'Content-Type: application/json')
if [[ -n "${KIAO_WORKER_HYBRIDFLOW_TOKEN:-}" ]]; then
    headers+=(-H "Authorization: Bearer $KIAO_WORKER_HYBRIDFLOW_TOKEN"
              -H "X-Kiao-Actor: ${KIAO_ACTOR:?set your actor identity}")
fi
request() {
    curl --fail-with-body --silent --show-error "${headers[@]}" -X "$1" "$base/$2" --data-binary "$3"
}
scope='{}'
if [[ -n "${CARD_IDS:-}" ]]; then
    scope=$(jq -cn --argjson cards "$CARD_IDS" '{cards:$cards}')
elif [[ -n "${WORKFLOW_ID:-}" ]]; then
    scope=$(jq -cn --arg workflow "$WORKFLOW_ID" '{workflow:$workflow}')
fi
request POST geometry "$scope" | jq '.before'
plan=$(request POST layout/plan "$scope")
jq '{moves,estimated,geometry}' <<<"$plan"
proposed=$(jq -c --argjson scope "$scope" '$scope + {proposed:(.moves | map({key:.id,value:.spot}) | from_entries)}' <<<"$plan")
request POST geometry "$proposed" | jq '{before:.before.freeSpace,after:.after.freeSpace,overlaps:.after.overlaps}'
if jq -e '.moves | length > 0' <<<"$plan" >/dev/null; then
    request PATCH layout "$(jq -c '{moves}' <<<"$plan")"
fi
request POST layout/plan "$scope" | jq -e '.moves | length == 0'
```

The plan starts at the upper right and reverses direction on each row. External succession links are allowed. A branch, convergence, cycle or disconnected path returns HTTP 400 with the affected cards. A stale `ifMatch` returns HTTP 409 and rolls back the complete batch. Read a fresh plan after a conflict.

## Geometry and grid parameters

- Each card has a revision, nullable `spot` and `heightSource`. A positive fixed height is `stored` on the board or `proposed` in a size preview. For natural heights, pass actual rendered canvas heights in `measuredHeights`, keyed by card ID, including external obstacles when available. The height is then `measured`. A new effective width or the release of a fixed height requires a fresh measurement. Until then the height is `estimated` by type. `estimatedCards` also lists obstacles whose height could affect clearance. Unplaced cards contribute no area.
- `bounds` encloses the positioned cards in scope. Workflow frames enclose all positioned members with a 32 px title margin and 16 px side and bottom margins. Each overlap gives its two IDs, kind, scope, intersection rectangle and area. The three kinds are `card-card`, `frame-frame` and `card-frame`. A card's own frame is excluded. Edge contact has zero area. `freeSpace.area` is the envelope area minus the union of the selected card rectangles. Its percentage is rounded to one decimal place.
- `POST /layout/plan` accepts `origin:{x,y}`, `columns`, `columnGap` and `rowGap`. Defaults are the selection's upper left (the canvas origin if every selected card is unplaced), the ceiling of the square root of its card count, 72 px and 56 px. At most one column per card is needed. The store centres each card in its cell and moves the block down to the first height clear of outside cards. The returned `moves` carry only changed positions and their expected revisions.
