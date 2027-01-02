---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# From open choices to accepted decisions

**Prepare the first review before implementation.** Identify dependencies between choices.
Present independent decisions together and describe conditional ones under the assumptions
that make them relevant. Defer only what genuinely needs new evidence or an earlier answer.
Pause work that depends on an open decision, including any discovered later.

1. **Identify the drivers.** Apply relevant principles, constraints and decisions
   from permitted sources. Cite them where they affect the choice. Exclude
   conflicting designs and flag constraints that would need to change.
2. **Set criteria before scoring.** Derive testable criteria from the need and the
   principles. Assign each a MoSCoW level for this decision.
3. **Develop at least two credible options.** Include the status quo when viable.
   If constraints leave only one path, revisit the scope and assumptions with the user.
4. **Compare** with `cropt`. Include requirement levels and evidence for decisive
   assessments. A failed Must rules out an option regardless of its total.
   Resolve unknown Musts before recommending that option.
5. **Propose** the choices and comparisons. Normally prepare the records below and
   link them in the proposal. If the project reserves register access for the end
   of development, present the proposal in the conversation and defer all files,
   catalogue IDs and links until that final review.
6. **Seek approval** in one concise `beautiful-prose` reply. Give each decision and
   option a stable ID. Explain assumptions, trade-offs and the recommendation.
   Ask for a choice per decision. Revise affected proposals in place.
7. **Accept individually** only on explicit user approval. After silence, dismissal
   or a partial reply, keep unresolved choices and their dependent tasks open.
8. **Resume** each part once its prerequisites are accepted. Verify the result
   against the approved decisions.

## Recording decisions

At the project's recording step, save one `.cropt.json` beside each indexed
[MADR](madr.md) using the [catalogue conventions](extensions.md). Link the matrix
and list the same options. Use root `status: "proposed"` and leave **Decision Outcome**
pending for open choices. For approved choices, set `status: "accepted"`, record the
choice and rationale in **Decision Outcome** and check the catalogue and links.
