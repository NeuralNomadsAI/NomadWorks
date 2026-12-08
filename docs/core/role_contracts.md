# Role Contracts

This document defines the workflow verbs and handoff output contract used across the NomadWorks Collective.

## Ownership Verbs

- **Owns:** Accountable for the correctness and completeness of that class of work.
- **Updates:** May edit the artifact during execution.
- **Verifies:** Checks that the artifact is sufficient for closure.
- **Closes:** Final workflow authority that decides whether the work can be considered complete.

## Commit And Closure Authority

- **Product Manager Agent (PMA):** Owns workflow closure in all modes. PMA decides whether evidence, documentation, and work item state are sufficient for final closure.
- **Tech Lead:** Default commit authority for direct execution paths and mini-team work.
- **Workflow Runner:** Delegated commit authority only for full-team complex workflow-runner paths that PMA explicitly starts.
- **Task closure:** Terminal transitions record the disposition and history at the same permanent path. Commit that record before reporting closure.
- **PMA’s final closure check:** After recording the closure decision, PMA checks `git status`. If any of this task’s closure changes remain (such as its disposition, evidence references, or SCR status), PMA commits only those changes and checks `git status` again. Raw evidence stays ignored. Leave unrelated staged and unstaged work untouched. If implementation changes remain, return them to the implementation commit owner. Report closure only when no task-related changes remain uncommitted.

## Documentation Responsibility Model

- **Business Analyst:** Owns product truth and product-facing feature documentation.
- **Technical Architect:** Owns architecture truth and technical design documentation.
- **Tech Lead / Developer / Workflow Runner:** May update code-adjacent documentation during execution.
- **PMA:** Verifies documentation closure and decides whether documentation impact has been fully resolved for the task.

## Task and subtask handoffs

The caller specifies the work IDs, applicable item-local AC IDs, and records needed for the next decision. Do not request or return a second report in chat.

The author records the result where the next owner will read it: `technical_plan` for design, `implementation_reports` for changes, `verification` for checks and retests, and `visual_reviews` for visual assessment. Preserve commands, observations and evidence references with the relevant entry. Use notes for requirements findings, documentation impact, unresolved risks or a recommended next step. A note does not replace a specialist verdict.

On completion, the caller reads tree status and the requested fields on the affected IDs. Check authorship where recorded, current criterion coverage, evidence and unresolved findings. Missing or insufficient results go back to their author; a successful child reply does not substitute for them. Do not request a recap when the records suffice.

Roundtable participants still speak in their replies. A specialist unable to write a result should identify the failed operation and work ID in its reply. PMA explains outcomes to the PO from the recorded work.
