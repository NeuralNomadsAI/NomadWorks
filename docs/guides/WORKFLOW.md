# Workflow Usage

NomadWorks uses three task complexity levels and three work tracks.

## Complexity

- `tiny`: Minimal, low-risk work.
- `standard`: Default bounded delivery work.
- `complex`: Multi-step work that uses decomposition and the Workflow Runner.

## Track

- `technical`: Build, change or verify. The same technical task can include test authoring and a retest. Use `investigation` instead when discovery, rather than a defined change or check, is the objective.
- `investigation`: Discovery and debugging work intended to produce findings.
- `spec`: SCR and specification work.

## Slice set

- `foundation`
- `core`
- `logic`
- `ui`
- `polish`
- `qa`
- `docs`

## Routing rules

- Prefer `tiny` when one specialist can complete the task in one slice with lightweight verification.
- Use `standard` for the normal delivery path when a task is still bounded and does not require decomposition.
- Use `complex` when the work needs an approved SCR, multiple handoffs, or slice-based subtasks.

## SCR Requirement Rules

- Define work delivering a proposed product change under its SCR. Technical work bound to an SCR requires approval before readiness.
- A retest of shipped behavior, including adding missing coverage, can be a standalone technical task. Reference the original delivery for context if needed. Complexity alone does not make it a change proposal.
- `spec`: SCR required by definition
- `investigation`: SCR optional unless the work is already formalizing a proposed change

## Team modes

- `mini`: supports `tiny` and `standard` only, using `product_manager`, `business_analyst`, and `tech_lead`
- `full`: supports `tiny`, `standard`, and `complex`, including `workflow_runner`

See also:

- `docs/guides/TEAM_MODE_MINI.md`
- `docs/guides/TEAM_MODE_FULL.md`

## Current parallelism rule

- Managed technical runners reserve the worktree before launch, including standalone retests: QA may need to edit tests. Coordinate direct-path edits with the active owner as well.
- Investigation and spec tasks may run in parallel when they avoid conflicting edits.

## YAML work lifecycle

Use the [work tools](TOOLS.md#yaml-work-tools) throughout the lifecycle. SCRs, tasks and subtasks have permanent IDs; acceptance criteria have stable item-local IDs and revisions. Associate each sync with its work item and review current coverage and outstanding findings before handoff.

- **SCR:** `proposed → review → approved → implemented`. Review may return to proposed; an approved proposal can return to review. PO approval is a human decision; include its source in the transition reason.
- **Task or subtask:** `todo → pre_task_sync → ready → in_progress → in_verification → post_task_sync → awaiting_acceptance → done`. Enter each sync when its table starts. Link every completed table to the item it informed; a roundtable need not have a work item at all.
- **Correction:** verification or post-task review can return to implementation. Post-task review or PMA acceptance review can return work to verification. Preserve earlier findings and append retests.
- **Blocked:** any nonterminal task may block or be abandoned. Blocking saves the prior state; resume to that state. Record the impediment and next owner in the reason. A repeated transition to the current state is a no-op.
- **Close or reopen:** Runner recommends acceptance. Only PMA should mark `done` or `abandoned`; the transition writes its disposition and history. Reopen the same ID to `todo`, `pre_task_sync`, `in_progress`, or `in_verification` as appropriate, with a reason. Reopening clears the old disposition. PMA commits remaining closure records before reporting closure.

## Documentation lookup

When deciding where documentation belongs:

- use `docs/product/` for whole-product truth
- use `docs/domains/` for stable product areas that contain multiple features
- use `docs/features/` for one concrete capability
- use `docs/architecture/` for technical design and cross-cutting engineering decisions
- use `work/scrs/` for SCR history from proposal through implementation; the record stays at the same path after delivery

See `docs/core/documentation_structure.md` for the canonical rules.
