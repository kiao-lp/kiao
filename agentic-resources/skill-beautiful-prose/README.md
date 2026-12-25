---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Beautiful Prose

Beautiful Prose helps you keep up with **many agent conversations at once**. You can skim a reply, switch threads and pick up where you left off hours later. Less rereading means **less fatigue**.

## Example

Here’s how an agent might introduce [Beautiful Prose](SKILL.md) in its own style.

> You asked how **Beautiful Prose** can help you follow several conversations at once. Here’s how it works and what you can try in your next reply.
>
> Asking me to write “in beautiful prose” or “en belle prose” turns on **all four options**. You can also ask for just the ones you want.
>
> **L · Readable**. **Bold text** draws your eye to the words that carry the idea. Skim them to find the passage worth reading in full.
>
> **A · Asynchronous**. Each message or document explains the **context**, **what you asked for**, **what’s done** and **everything still outstanding**. You can therefore pick up the thread hours later from that text alone.
>
> **I · Interactive**. Each question or choice has a **short, stable label**. You can reply “A — shorten the recap” and I’ll know which passage to revise.
>
> **R · Connected**. **Linking words** make the relationship between ideas explicit. For example, “therefore” in paragraph A shows why a self-contained text lets you pick up the thread.
>
> To try two options together, ask me to “rewrite this update in beautiful prose using only **Readable (L)** and **Connected (R)**.”

## Installation

**With APM**, use the path to this skill in the consuming package's `apm.yml`.
For a sibling package, add `path: ../skill-beautiful-prose` to `dependencies.apm`
and run `apm install` from the consumer directory.

**In KIAO**, start a conversation with **Developer**, which already includes the skill. Try “Write this project update in beautiful prose.” To install it in a project, open that project with Developer and ask “Install your Beautiful Prose skill here for Codex.”
