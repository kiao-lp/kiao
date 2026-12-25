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

1. **Identify the drivers.** Read applicable active principles, constraints and related
   ADRs. Link them where they affect the choice. Exclude conflicting designs and flag
   any constraint that would need to change.
2. **Set criteria before scoring.** Derive testable criteria from the need and the
   principles. Assign each a MoSCoW level for this decision.
3. **Develop at least two credible options.** Include the status quo when viable.
   If constraints appear to leave only one path, revisit the scope and assumptions
   with the user instead of inventing an alternative.
4. **Compare** with the `cropt` skill. Save one `.cropt.json` per decision beside its
   ADR, with explicit requirement levels and evidence for decisive assessments.
   A failed Must rules an option out regardless of its total. Resolve unknown Musts
   before recommending that option.
5. **Propose** one indexed [MADR](madr.md) record per decision using the
   [catalogue conventions](extensions.md). Set root `status: "proposed"`, link the
   matrix, list the same options and leave **Decision Outcome** pending.
6. **Seek approval** in one concise `beautiful-prose` reply. Give each decision and
   option a stable ID. Link each ADR and matrix. Explain assumptions, trade-offs and
   the recommendation. Ask for a choice per decision. On feedback, update the same
   files, revisit affected proposals and ask only about unresolved choices.
7. **Accept individually** only on explicit user approval of the option. Set root
   `status: "accepted"`, record the choice and rationale in **Decision Outcome** and
   check the catalogue and links. After silence, dismissal or a partial reply, keep
   unresolved choices and their dependent tasks open.
8. **Resume** each part of the original task once its prerequisites are accepted.
   Verify the implementation against the decisions.
