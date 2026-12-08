# LLM Agent Collaboration Strategy

This project uses a Product Manager-led asynchronous collaboration model.

### 1. Centralized Orchestration
The **Product Manager Agent (PMA)** owns final closure. Subagents (Architect, Developer, etc.) never self-initiate work. Their parent (PMA or Workflow Runner) supplies the work ID, instructions and evidence requirements.

### 2. Work records
Use role-specific `nomadworks_work_*` tools by ID. `common_list` replaces the backlog and archive registries. Tasks, subtasks and SCRs stay at their permanent YAML paths throughout the lifecycle. The caller attaches roundtable summaries with `common_add_reference`; a roundtable can also stand alone.

### 2.1 Task Routing Model
- The canonical task-routing definitions live in `docs/core/task_model.md`.
- `tiny` work stays lightweight and direct.
- `standard` work stays bounded and uses the normal delivery path.
- `complex` implementation work uses slice-based decomposition and `workflow_runner`.
- PMA runs the task syncs for direct work; Workflow Runner runs them for its delegated task. In full mode, use the pre-sync quorum in `docs/core/task_model.md`. In mini mode, convene BA and Tech Lead.

### 3. Operational Flow (Two-Phase Execution)

The workflow is divided into a **Negotiation Phase** (Human-involved) and a **Delegated Implementation Phase** (Agent-driven within PMA-owned workflows).

For each sync below, the caller starts `nomadworks_roundtable`. Give the participants the question to resolve and the relevant SCR and task IDs and evidence paths: each specialist starts the table in a fresh session. Ask them to discuss their findings in their replies; the host summarizes the exchange.

Record the returned table ID in a note and enter the sync state on tasks. Wait for the host's completion notice, read the published summary, and attach its repository-relative path as a reference. The caller then updates the affected sections of the SCR or task, even if the result is simply “no changes required.” If interrupted, resume the same ID from the original caller. If the table cannot run or leaves a blocking question unresolved, record the blocker and who must resolve it before continuing. A launch receipt, a pass, or a round limit is not sign-off.

#### Phase 1: Negotiation & Definition (Human-Centric)
0.  **Requirement Discovery:** User (PO) discusses high-level goals with the PMA and Tech Lead.
1.  **Pre-Spec-Change Sync:** Use the existing draft SCR, or have its author (PMA or BA) create it with `nomadworks_work_define_create` (`kind: scr`, `title`). PMA gives that ID to BA and Tech Lead and asks what behavior and acceptance criteria to propose. PMA links the summary to the SCR, updates the proposal and criteria, and identifies any decision for the PO.
2.  **Review and approval:** Tech Lead contributes findings in the roundtable or with `nomadworks_work_common_add_note`. PMA or BA revises the proposal with `nomadworks_work_define_update_brief` and `nomadworks_work_define_set_criteria`, then uses `nomadworks_work_scr_transition` to request review. Only after the PO approves does PMA or BA transition the SCR to `approved`, citing the approval in the reason.
3.  **The Truth Anchor:** Once approved, the SCR file serves as the definitive source of truth for the change.

#### Phase 2: Delegated Implementation (Agent-Centric)
4.  **Batch Initiation:** The PO identifies one or more **Approved SCRs** for implementation.
5.  **Delegated Cycle (Sequential Execution):** The PMA processes tasks one-by-one. A task MUST be fully completed (including the closure commit) before the next task begins.
    *   **Task Decomposition & Impact Mapping:** PMA and Technical Architect map the SCR's impact. The agent defining a piece of work (PMA, Architect, or BA) reuses its file if one exists. Otherwise that agent calls `nomadworks_work_define_create` with `kind: task`, `title`, and its SCR `parent_id`. When splitting an existing task into independently scoped slices, use `kind: subtask`, `title`, and `parent_id` set to the ID of the task being split instead. Define the work through the returned ID; list children by `parent_id`. A specialist assignment within an existing task stays a step in that task.
    *   **Sequential Loop:** For each Micro-Task:
        1. **Task Initiation:** Select a `todo` task.
        2. **Pre-Task Sync:** Ask whether the task can be implemented and verified as written. Link the summary to the work item, apply any agreed plan or verification changes within the approved scope, and transition to `ready` or `blocked` before assigning implementation.
        3. **Implementation:** Transition to `in_progress` for implementation, then `in_verification` for independent checks.
        4. **Post-Task Sync:** After the checks have run, ask the relevant reviewers which acceptance criteria the evidence satisfies. Link the summary as a reference. Review the specialists’ verification entries against the criteria and record the workflow decision. Assign corrections for failed or unverified criteria. On delegated work the runner recommends closure to PMA.
        5. **Finalize and close:** Transition to `awaiting_acceptance`, finalize documentation and the implementation commit, then have PMA record the terminal transition and commit remaining closure records.
    *   **Next Task:** Proceed to the next Micro-Task only after the previous one is `done`.

### 3.2 Reopen And Resume
- If a task that was believed to be done later needs discrepancies fixed or minor same-scope changes, PMA should reopen the same ID instead of creating a brand new task.
- The task keeps the same ID. PMA records the discrepancy in the transition reason.
- When PMA resumes delegated task work, it should pass the existing child's `sessionID` to `subagent`.
- If the task previously ran through `workflow_runner`, PMA should send follow-ups with native `subagent` using its runner session ID.
- Create a new task only when the new work is truly follow-up scope rather than unfinished original scope.

### 3.1 Limited Parallelism (Shared Worktree)
- One shared-worktree `implementation` task may be active at a time.
- `investigation` and `spec` tasks may run in parallel with that implementation task when they do not edit the same delivery artifacts.
- Until dedicated git worktree support lands, do not run two shared-worktree implementation tasks in parallel.

### 4. Communication Protocols
- **Clarification/Questions:** Any need for clarification or questions from an agent goes to its parent; the runner escalates to PMA when needed.
- **Dependency Management:** The PMA actively tracks and manages all task dependencies.
- **Review & Feedback:** The PMA assigns review and verification work to the appropriate technical specialists, with Tech Lead remaining the default technical review authority.
- **Commit Authority:** Tech Lead is the default commit authority for direct execution paths. Workflow Runner may perform the final commit only in delegated full-team complex workflows, while PMA remains the final closure authority.
- **Escalation:** Any persistent blockers or disagreements are reported to the delegating parent and escalated to PMA as needed.
- **Specialist assignments:** Use `subagent` for implementation, independent checks, and corrections. Use the roundtable for the three syncs above.
- **Documentation as the Single Source of Truth:** All agents refer to project documentation in `docs/` as the primary authority, and the PMA ensures it stays current.
- **Git Integration:** Agents use Git under PMA oversight and follow the repository's branching strategy.

### 4.1 Autonomous Delivery

- PMA should gather enough delivery context to take eligible work autonomously instead of asking the PO for each workflow step.
- Once autonomous delivery is approved or explicitly requested, PMA may make routine PO-proxy execution decisions when repository precedent is clear and the decision does not change core product behavior, core documentation truth, scope, constraints, or acceptance criteria.
- PMA and Workflow Runner must record routine PO-proxy decisions with `nomadworks_work_decision_record` and report them to the PO after implementation.
- PMA must stop for core PO decisions, including product behavior, scope, acceptance criteria, core documentation truth, security/privacy/payment/auth/compliance, destructive actions, new external dependencies, and high-risk deployment/release choices.

### 5. Blocker Management
If a delegated task cannot proceed due to external factors or missing information:
1. **Block:** PMA or Runner transitions the task to `blocked`, naming the impediment and the person or role who can resolve it.
2. **Resume:** When resolved, return to the saved `blocked_from` state. The item and prior findings stay at the same path.

3.  **PO Notification:** The PMA informs the Product Owner at the end of the batch summary.
4.  **Batch Completion:** The PMA provides a summary report to the PO only after the entire batch of SCRs is implemented.

### 6. Verification Policies
- **100% Pass Rate:** No task is complete if any test fails.
- **Evidence-First:** Proof of work (screenshots, logs) must be provided for every UI or logic change.
- **Documentation:** All architectural decisions must be updated in the `docs/` folder before a task is closed.
