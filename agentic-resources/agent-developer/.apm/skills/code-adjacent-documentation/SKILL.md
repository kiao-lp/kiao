---
name: code-adjacent-documentation
description: Plan, write, or review repository documentation and code comments.
---

# Code-adjacent documentation

## Classify and maintain documentation

Classify each passage by **what it describes** before considering its scope.

- **Architecture** describes what would still hold if the solution changed, such as
  business rules, the meaning of data, application responsibilities and technology requirements.
- **Solution design** explains how the chosen solution meets those requirements.
  Separate integration across deployable units from each unit's implementation.

Split mixed documents along these boundaries and link the parts. Keep one source per
topic. Centralize shared references and make each unit's local documentation easy to
find from its root without searching the source tree.

Update technical documentation and index links with the change. Follow the project's
schedule for architecture records. Apply `markdown-metadata`. Describe the current
state. Mention a removed element only in immutable material.

Read [Functional overview](references/functional-overview.md) when readers
need to discover available features and processes, look up how to use them
or reason about their inputs and outputs. Give each workflow its own section.
Use a **Hybridflow copy** for triggers, chains and steps, and a **data flow
diagram** for inputs, intermediate stores and outputs.

## Document indexes for readers

List each document once in a flat list. Start each bullet with its linked title,
then state its purpose briefly. Merge entries about the same file. Omit topic
headings, extra links and fragments such as `#heading` or `#text=`.

```markdown
- [Document title](guide.md) : explain what the reader can do with this guide.
```

Keep precise cross-references in the body and section links in a document's own
table of contents.

## Help agents find details

Give each reference a **read trigger**. Link directly to the relevant section or
passage when helpful. Keep details in the referenced file and nest long lists.

When listing skills in a file for agents, use this exact introduction.
Give each skill its own bullet with its name in backticks and a `when` clause.

```markdown
Read applicable skills before acting:

- `skill a`, when ...
- `skill b`, when ...
```

## Present information

Optimize human readability through conciseness and the use of words in their literal meaning.
Embed key phrases in prose to summarize the surrounding ideas in a few words.
Bold the words that carry the meaning.

For procedures, prefer a numbered list with key phrases. Use a sequence or
communication diagram to explain complex interactions.

In a **data flow diagram**, name the processes that produce and use the
data, the stores that hold it and the data carried by each arrow. See the
[illustrated workflow](references/functional-overview.md#example-workflow-for-a-pdf-export).

## Code comments

Explain intent and constraints the code leaves implicit. Keep comments concise
and omit line-by-line narration and decorative banners.
