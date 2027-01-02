---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Illustrate a Hybridflow board in Markdown

[Read and edit Markdown](markdown.md) · [Use Hybridflow](../hybridflow/README.md)

## Start from a board

Right-click an empty part of the board and choose **Copy visible board as Markdown**.
Paste the block into the source pane of a Markdown document. Filters determine which
cards, groups and connections appear. Review the titles, notes and agent labels before sharing.
They can include values taken from the board. Notes appear as plain text.

The JSON in the document is an independent copy. Editing it updates the preview immediately.
The original board can change or disappear. Viewing the illustration needs no Hybridflow
connection and runs no tasks.

## Write the JSON directly

Write a `hybridflow` block yourself or ask an agent to draft one. Give each card a unique
`id`. Omit `spot` and `size` for automatic placement and default dimensions.

````markdown
```hybridflow
{
  "flowNodes": [
    {"id": "draft", "title": "Draft", "onSuccess": {"flowNode": "check"}},
    {"id": "check", "title": "Review"}
  ]
}
```
````

## Example with a group and two branches

Open **Show Editor** to see the JSON behind this picture. Change **Revise** to **Rewrite**
in `branchLabels` to update only the lower branch. Each label belongs to a destination ID.

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "workflows": [{"id": "review", "name": "Editorial review"}],
  "flowNodes": [
    {
      "id": "check", "title": "Read draft", "type": "human", "workflow": "review",
      "spot": {"x": 42, "y": 155}, "size": {"w": 172, "h": 72},
      "onSuccess": {"flowNode": "decision"}
    },
    {
      "id": "decision", "title": "Accepted?", "type": "exclusive-gateway", "workflow": "review",
      "spot": {"x": 305, "y": 145}, "size": {"w": 154, "h": 130},
      "onSuccess": {"flowNodes": ["publish", "edit"]},
      "branchLabels": {"publish": "Publish", "edit": "Revise"}
    },
    {
      "id": "publish", "title": "Send to press", "type": "hybrid",
      "spot": {"x": 601, "y": 66}, "size": {"w": 175, "h": 88}
    },
    {
      "id": "edit", "title": "Edit draft", "type": "ai",
      "spot": {"x": 601, "y": 279}, "size": {"w": 188, "h": 92}
    }
  ]
}
```
-->
![Hybridflow board 1](hybridflow-boards.assets/01-hybridflow.svg)

Cards in the same group share a `workflow` ID. Positions and dimensions use board pixels.
Choose `curves`, `lanes` or `straight` for `linkStyle`. Include only drawing fields.
For `inputType` and `outputType`, use the ID of a visible JSON Schema card. An arrow
turns red when it joins two different schema IDs. Copying a board omits references to
schemas outside the picture. If Dashboard reports an error, correct the indicated JSON
before publishing.

## Display options

Set an option to `false` at the top level of the JSON to hide its elements in the preview
and the published image. Each option defaults to `true`. A copy from the board carries its
display settings and includes the visible agent label on each AI card.

| Option | Elements it controls |
| --- | --- |
| `showStatuses` | Status labels, icons and border colors on cards and symbols |
| `showAgents` | Plain-text `agentLabel` values on AI cards |
| `showSchemaLinks` | Dotted output schema links. Type warnings stay visible. |

## Publish the document

1. Save the document. In the file browser, right-click it and choose **Render diagrams**.
2. Publish the Markdown file and its sibling `.assets` folder together. Keep their relative
   paths so readers on GitHub can see the SVG. The image also opens on its own.
3. After editing the JSON, run **Render diagrams** again to refresh the published SVG.
   Dashboard always draws the preview from the JSON, even if the image is older.

For a separate publication without the JSON, name the original `guide.src.md` and choose
**Generate static version**. Share `guide.md` and `guide.assets` together.
