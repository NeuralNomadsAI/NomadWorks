# Task Model

## How the team manages work

- **What the records mean:** A Spec Change Request (SCR) records a proposed change and its approval. A task tracks delivery or investigation; a subtask tracks a separately scoped slice of a task. A specialist handoff within the same scope keeps the same task ID. Product and architecture docs describe what has actually shipped.
- **Find and read:** Use `nomadworks_work_common_list` to discover work in this checkout, including children by `parent_id`. Use `nomadworks_work_common_get` with the exact ID; request `parts: ["all"]` for a full read. IDs and YAML paths stay the same when work is renamed, closed, or reopened. Use work tools for every read and write of these records; never maintain a separate backlog or edit, move, or archive the YAML by hand.
- **Define:** PMA or BA creates an SCR when required and records the Product Owner’s approval before implementation. PMA, BA, or Architect creates tasks and subtasks with `nomadworks_work_define_create`. Supply `parent_id` for a task under an SCR or a subtask under a task. Use the returned ID in handoffs.
- **Coordinate:** PMA coordinates direct work; Workflow Runner coordinates its delegated task. `nomadworks_work_coordinate_assign` records the owner, `nomadworks_work_coordinate_transition_task` records the stage, and native `subagent` asks a specialist to do the work. None substitutes for the others.
- **Contribute:** Use the tools for your role to record your plan, implementation report, verification result, or visual review against the ID. Use common notes for context and references for evidence paths. In a roundtable, give findings in your reply; the host publishes the summary and the caller links it. A discussion can stand alone.
- **Close or resume:** The coordinator moves work through readiness, execution, verification, and acceptance review. If blocked, record why and who can unblock it; resume from the saved stage. The Runner recommends closure. PMA reviews the evidence and alone accepts, abandons, or reopens the same ID by transition. History and disposition are written by the tool.

Tasks and subtasks also have three routing fields:

## 1. Complexity

- `tiny`: Very small, low-risk work such as copy edits, typos, trivial config fixes, or narrowly scoped non-behavioral changes.
- `standard`: The default delivery path for bounded bug fixes, focused features, and moderate documentation or QA work.
- `complex`: Multi-step work that benefits from decomposition, multiple specialist handoffs, and full Workflow Runner orchestration.

## 2. Track

- `implementation`: Code, tests, configuration, or documentation changes that advance approved delivery work.
- `investigation`: Discovery, debugging, audits, reproduction, or scoping work intended to produce findings rather than a full product change.
- `spec`: Requirement and specification work centered on SCRs and supporting documentation.

## 3. Slice

- `foundation`: Setup, scaffolding, interfaces, and plumbing.
- `core`: Shared services, domain primitives, and reusable data structures.
- `logic`: Feature behavior, orchestration, and business rules.
- `ui`: Components, screens, interactions, and visual styling.
- `polish`: Accessibility, performance, edge-case cleanup, and refinement.
- `qa`: Automated and manual verification work.
- `docs`: Product, architecture, and task documentation updates.

## Routing Rules

- `tiny` tasks should stay within one slice and usually one specialist handoff.
- `standard` tasks should keep one primary slice even if they touch adjacent areas.
- `complex` tasks should be decomposed into slice-based subtasks.
- `complex + implementation` is the default case for using `workflow_runner`.
- While one implementation task is active in the shared worktree, parallel work should be limited to `investigation` or `spec` tasks that avoid conflicting edits.

## Pre-Sync Specialist Defaults

In mini mode, convene BA and Tech Lead. In full mode, use these defaults:

- `tiny`: `developer` and `tech_lead`
- `standard`: `business_analyst` and `technical_architect`
- `complex`: `business_analyst`, `technical_architect`, and `tech_lead`
- Add `ui_ux_designer` to any task with UI, UX, or other user-facing interface impact.
- Add `business_analyst` to `tiny` work when product behavior, copy intent, or requirements are affected.
- Add `tech_lead` to `standard` work when technical risk or cross-cutting impact is elevated.
