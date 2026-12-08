# Task Model

## How the team manages work

- **What the records mean:** A Spec Change Request (SCR) records a proposed change and its approval. A task tracks delivery or investigation; a subtask tracks a separately scoped slice of a task. A specialist handoff within the same scope keeps the same task ID. Product and architecture docs describe what has actually shipped.
- **Find and read:** Consult existing work before defining anything new. Use work tools and the same ID throughout the lifecycle; never maintain a separate backlog or move the YAML by hand.
- **Define:** PMA or BA defines a proposal and records the Product Owner’s approval before implementation. PMA, BA or Architect defines the delivery tasks and separately scoped subtasks.
- **Coordinate:** PMA coordinates direct work; Workflow Runner coordinates its delegated task. `nomadworks_work_coordinate_assign` records the owner, `nomadworks_work_coordinate_transition_task` records the stage, and native `subagent` asks a specialist to do the work. None substitutes for the others.
- **Contribute:** Use your role's tools to record plans, implementation, verification or visual review on the work ID. Use common notes for context and references for evidence. Cite the active AC IDs you tested; record additional findings without AC IDs. In a roundtable, give findings in your reply. A work-bound table attaches its published summary automatically; a discussion can also stand alone.
- **Close or resume:** The coordinator moves work through readiness, execution, verification, and acceptance review. If blocked, record why and who can unblock it; resume from the saved stage. The Runner recommends closure. PMA reviews the evidence and alone accepts, abandons, or reopens the same ID by transition. History and disposition are written by the tool.

Tasks and subtasks also have three routing fields:

## 1. Complexity

- `tiny`: Very small, low-risk work such as copy edits, typos, trivial config fixes, or narrowly scoped non-behavioral changes.
- `standard`: The default delivery path for bounded bug fixes, focused features, and moderate documentation or QA work.
- `complex`: Multi-step work that benefits from decomposition, multiple specialist handoffs, and full Workflow Runner orchestration.

## 2. Track

- `technical`: Build, change or verify code, tests, configuration or documentation. A retest can include test-authoring work without reclassification. Define acceptance criteria for the requested outcome: reporting what happened is different from fixing the behavior.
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
- `complex + technical` is the default case for using `workflow_runner`.
- While one implementation task is active in the shared worktree, parallel work should be limited to `investigation` or `spec` tasks that avoid conflicting edits.

## Pre-Sync Specialist Defaults

In mini mode, convene BA and Tech Lead. In full mode, use these defaults:

- `tiny`: `developer` and `tech_lead`
- `standard`: `business_analyst` and `technical_architect`
- `complex`: `business_analyst`, `technical_architect`, and `tech_lead`
- Add `ui_ux_designer` to any task with UI, UX, or other user-facing interface impact.
- Add `business_analyst` to `tiny` work when product behavior, copy intent, or requirements are affected.
- Add `tech_lead` to `standard` work when technical risk or cross-cutting impact is elevated.
