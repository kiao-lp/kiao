---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Functional overview

A **functional overview** inventories the features and processes available
for a given purpose. Readers can **find a feature by name** to look up how
to use it. They can also **trace its inputs and outputs** to reason about
what it does.

## One section per workflow

Choose the workflows that answer the reader’s questions. Include both
automatic and manual operations. Use the workflow’s name as the
section heading. Give the exact feature names readers can search for.

**Show what happens.** Start the section with a `hybridflow` block copied
from the board. A workflow groups related **chains**. Each chain begins
with its own **trigger** and connects the **steps** that follow.

Lay out each chain **from left to right**, with independent chains on
separate rows. Stack parallel steps in one column between the gateways
where the paths split and rejoin. Size cards to fit their titles and
controls, then **preserve the board layout** in the Markdown copy.

- Name each Start card after the event, command or schedule. Include the
  actor, location or time zone when it helps identify the trigger.
- Give each step a short verb phrase in the document’s language. Use
  **Script** cards for programmatic work and **Human** cards for human actions.
- Copy just that workflow with **Copy visible board as Markdown**. Keep
  the titles and connections. Omit descriptions, tags, notes and executable
  code. The copy runs no tasks.

**Show what moves.** Add a **data flow diagram** in the same section.
Trace inputs from their sources through the processes that produce and
consume data. Include **intermediate stores** and the final destinations.
Use rounded boxes for processes, cylinders for stores and rectangles for
external participants. Label each arrow with **the data it carries**.

**Explain what follows.** Use brief prose to clarify which version is read,
how copies stay in sync and what changes for the reader. Let the workflow
state the trigger. Describe interactions only where they clarify a sequence,
a trigger, an input or an output.

**Keep the illustrations current.** The copy is a snapshot. After a
workflow changes, copy it again, update the data flow and use **Render
diagrams** to refresh the SVGs. Check that card titles and arrow labels
remain legible.

## Example workflow for a PDF export

<!-- kiao:diagram
```hybridflow
{
  "linkStyle": "curves",
  "workflows": [{"id":"export","name":"Export PDF"}],
  "flowNodes": [
    {"id":"request","type":"start","title":"Export PDF","workflow":"export","status":"draft","spot":{"x":24,"y":47},"size":{"w":132,"h":96},"onSuccess":{"flowNode":"choose"}},
    {"id":"choose","type":"human","title":"Choose a template","workflow":"export","status":"draft","spot":{"x":196,"y":48},"size":{"w":174,"h":76},"onSuccess":{"flowNode":"render"}},
    {"id":"render","type":"system-script","title":"Render the PDF","workflow":"export","status":"draft","spot":{"x":410,"y":48},"size":{"w":168,"h":76},"onSuccess":{"flowNodes":["save"]}},
    {"id":"save","type":"system-script","title":"Save a copy","workflow":"export","status":"draft","spot":{"x":618,"y":48},"size":{"w":152,"h":76}}
  ]
}
```
-->
![Hybridflow board 1](functional-overview.assets/01-hybridflow.svg)

The renderer reads the **last saved revision**, so the exported PDF
excludes unsaved edits.

<!-- kiao:diagram
```mermaid
---
config:
  layout: dagre
  htmlLabels: false
  themeCSS: ".edgeLabel rect { opacity: 1 }"
  flowchart: {rankSpacing: 34, nodeSpacing: 26, wrappingWidth: 184}
---
flowchart TD
    docs[(Documents)] --&gt;|Saved revision| render(["Render the PDF"])
    templates[(Templates)] --&gt;|Selected layout| render
    render --&gt;|PDF bytes| cache[("Export cache")]
    cache --&gt;|Rendered PDF| save(["Save a copy"])
    save --&gt;|PDF file| files[(Downloads)]
```
-->
![Mermaid diagram 2](functional-overview.assets/02-mermaid.svg)

## What to leave out

Keep installation instructions, command lists, step-by-step procedures,
keyboard shortcuts, usage tips and case-by-case walkthroughs out of the
overview. **Link to the relevant passage** when it exists. Otherwise, move
useful details to a **companion file** and link to it. Use tooltips for
optional clarifications. Delete anything that does not answer a
reader’s question.

## How to write it

Write in **belle prose** using two options from `beautiful-prose`.

- **Lisible.** Keep paragraphs short. Bold the key phrases so readers can
  follow the argument at a glance. Use tables to compare like results.
- **Reliée.** Make logical connections explicit, as in the example above
  linking the saved revision to the contents of the PDF.

Readers should be able to identify a feature and trace its inputs and
outputs **without opening a link or a tooltip**.
