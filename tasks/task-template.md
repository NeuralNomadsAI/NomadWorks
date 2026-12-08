---
id: TASK-[ID]
complexity: standard
track: implementation
slice: logic
status: todo
pma_disposition: null
scr: null
parent: null
assigned_to: product_manager
handoff_from: null
reopened_count: 0
---

# Task: [Task ID] - [Short Description]

## Feature: [Feature Name]

## Task Routing
- **Complexity:** `[tiny | standard | complex]`
- **Track:** `[implementation | investigation | spec]`
- **Slice:** `[foundation | core | logic | ui | polish | qa | docs]`

## Objective
[Short description of the intended outcome and scope.]

## Ownership
- **Assigned To:** `[product_manager | business_analyst | tech_lead | technical_architect | developer | qa_engineer | ui_ux_designer | workflow_runner]`
- **Handoff From:** `[agent_name or null]`

## Definition Of Ready Check
- [ ] Scope is clear, bounded, and appropriate for the task's declared complexity.
- [ ] Acceptance criteria are present, testable, and aligned with the objective.
- [ ] Complexity, track, and slice are set correctly.
- [ ] Required dependencies, assumptions, blockers, and open questions are resolved or explicitly recorded.
- [ ] Required pre-sync specialist review is complete.
- [ ] Required SCR exists and is approved when the workflow requires it.

## Acceptance Criteria
- [ ] AC-1: [Primary behavioral or task outcome]
- [ ] AC-2: [Secondary outcome, validation, or edge-case requirement]
- [ ] AC-3: Relevant verification is completed and evidence is recorded against each acceptance criterion.
- [ ] AC-4: Product documentation reflects the latest state of the application for this change, or this task explicitly records that no product-truth update was required.
- [ ] AC-5: Technical documentation reflects any architectural or implementation-significant change, or this task explicitly records that no technical-truth update was required.

## Acceptance Criteria Verification Map
- [ ] AC-1
  - **Method:** `[unit test | integration test | e2e | manual check | doc review]`
  - **Owner:** `[agent_name]`
  - **Evidence:** `[optional path or note]`
- [ ] AC-2
  - **Method:** `[unit test | integration test | e2e | manual check | doc review]`
  - **Owner:** `[agent_name]`
  - **Evidence:** `[optional path or note]`
- [ ] AC-3
  - **Method:** `[unit test | integration test | e2e | manual check | doc review]`
  - **Owner:** `[agent_name]`
  - **Evidence:** `[optional path or note]`

Use this section to record how each acceptance criterion will be verified. Evidence links are optional and should be added when they materially improve traceability. Shared evidence may cover multiple acceptance criteria.

### Source Authority (MANDATORY)
*   **Spec Reference:** [Commit Hash or SCR ID from documentation update]
*   **Documentation:** [Link to updated SPECIFICATION.md or FEATURES_LIST.md]
*   **SCR Link:** Use `null` only for `tiny` work that does not change product behavior or shared specifications.

### Documentation Impact
* **Product Documentation:** [List updated files or state `No product-truth update required`]
* **Technical Documentation:** [List updated files or state `No technical-truth update required`]

## Discussion Record

Use this section whenever PMA, BA, or Tech Lead need to hand work or reasoning to one another through the task file.

### Entry 1
- **From:** `[agent_name]`
- **To:** `[agent_name]`
- **Detailed Summary:** [Detailed summary of the discussion, reasoning, tradeoffs, and conclusions]
- **Open Questions:** [List open questions or write `None`]
- **Recommended Next Step:** [Exact thing the receiving agent should do next]

## Autonomous Delivery Readiness

- **Autonomous Mode:** `[not_requested | offered | approved | active | not_applicable]`
- **Permission Source:** `[explicit user phrase | PMA offered and PO approved | not applicable]`
- **Missing Inputs:** [List missing readiness inputs, or write `None`]
- **Core Decisions Required Before Autonomy:** [List required PO decisions, or write `None`]

## Decisions Taken On PO Behalf

Record routine autonomous delivery decisions that do not change core product behavior, core documentation truth, scope, constraints, or acceptance criteria.

| Decision | Reason | Impact | Decided By |
| :--- | :--- | :--- | :--- |
| None | Not applicable | Not applicable | Not applicable |

## Reopen History

Use this section when a task that was thought to be done must be resumed using the same task file.

### Reopen 1
- **Requested By:** `[agent_name]`
- **Reason:** [What discrepancy, incomplete work, or minor same-scope change was found]
- **Resume Path:** [How the task returns to Active and which agent owns the next step]
- **Subagent Resume:** [Reuse the same child `sessionID` if applicable, otherwise write `Not applicable`]
- **Workflow Session Resume:** [Reuse the same Workflow Runner `sessionID` if applicable, otherwise write `Not applicable`]

### Pre Sync
* **Caller:** PMA for direct work; Workflow Runner for its delegated task.
* **Roundtable:** [Pending table ID; on completion, file-relative link to the published summary]
* **Readiness:** [Ready or Blocked; update the affected plan or verification steps and name the owner of any blocker.]
* **Default specialists by complexity (full mode; use BA and Tech Lead in mini mode):**
  * `tiny`: `developer`, `tech_lead`
  * `standard`: `business_analyst`, `technical_architect`
  * `complex`: `business_analyst`, `technical_architect`, `tech_lead`
* **Conditional specialists:**
  * Add `ui_ux_designer` for UI, UX, or other user-facing interface work.
  * Add `business_analyst` to `tiny` tasks when product behavior, copy intent, or requirements change.
  * Add `tech_lead` to `standard` tasks when technical risk or cross-cutting impact is elevated.
* [ ] Required specialists participated in pre-sync.

### Decomposition (complex only)
* Leave this section empty for `tiny` and `standard` tasks.
* Use this section only when `complexity: complex`.
* The agent defining a slice (PMA, Technical Architect, or BA) links its subtask here. For a new slice, use `nomadworks_create_work_artifact` with `kind: subtask`, `title`, and this task's ID as `parent`.

### Slice Planning
* **Use one primary slice for `tiny` and `standard` tasks.**
* **Use multiple slice-based subtasks for `complex` tasks.**
* **Standard slice meanings:**
  * `foundation`: setup, scaffolding, interfaces, plumbing
  * `core`: shared services, domain primitives, shared data structures
  * `logic`: feature behavior and orchestration
  * `ui`: components, screens, interactions, styling
  * `polish`: accessibility, performance, edge-case cleanup, refinement
  * `qa`: automated/manual verification work
  * `docs`: product, architecture, and task documentation updates

### Verification
* **Post-Task Sync:** [Pending table ID; on completion, file-relative link to the published summary]
* **Result:** [Record each AC's verdict and evidence in the verification map. Name the owner of any correction.]
* [ ] Tech Lead: Functional & Behavioral Verification
* [ ] UI / UX Designer: Visual UI/UX Review
* [ ] Product Manager: Acceptance Criteria and Evidence Coverage Verification
* [ ] User: Final Approval

## Definition Of Done Check
- [ ] All in-scope acceptance criteria are satisfied or explicitly marked blocked with reason.
- [ ] Required tests, builds, and verification commands pass.
- [ ] Required evidence and verification artifacts are recorded.
- [ ] Documentation impact is resolved according to repository policy.
- [ ] Relevant CodeMap updates are complete when needed.
- [ ] Task files and workflow registries are updated.
- [ ] Authorized review and closure checks are complete.
- [ ] Final committed state contains all required code, documentation, and registry updates.

### Finalization
* [ ] [Assigned Agent]: CodeMap Update (Update `codemap.yml` if entrypoints/wiring changed)
* [ ] [Assigned Agent]: Documentation Update (Update relevant docs in `docs/`)
* [ ] Technical Architect: Documentation Verification - *[Comment: ]*
* [ ] Tech Lead: Code Commit
* [ ] Product Manager: Documentation Closure Verification
* [ ] Product Manager: Task Archiving

### Status: [todo / in_progress / review / done / blocked]

### Reopen Rule
- If a completed task needs discrepancies fixed or minor same-scope changes after implementation, move the same task back into `Active` rather than creating a new task for the same unfinished scope.
- Keep the same task file ID.
- Pass the existing child's `sessionID` to `subagent` when resuming delegated task work.
- Use native `subagent` with the existing runner ID when resuming the task.

# Reviews
## Technical Architect:
- [Comments]
