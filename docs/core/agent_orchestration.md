# LLM Agent Collaboration Strategy

This project uses a Product Manager-led asynchronous collaboration model.

### 1. Centralized Orchestration
The **Product Manager Agent (PMA)** owns final closure. Subagents (Architect, Developer, etc.) never self-initiate work. They receive instructions and task files from their parent (PMA or Workflow Runner).

### 2. File-Based Task Management
- **Tasks Directory:** `tasks/`
- **Central Registries:** 
    *   `tasks/current.md`: The active dashboard. Tracks **Active Discussions**, **Active**, **Todo**, and **Blocked** tasks.
    *   `tasks/done.md`: The historical registry. Maps completed tasks to SCRs and commits.
- **Subdirectories:** `todo/`, `blocked/`, `done/`.
- **Working Task Files:** Active working task files normally live in `tasks/todo/` and are marked as active through `tasks/current.md` rather than being moved into the root of `tasks/`.
- **Task Template:** All tasks must follow the standard `task-template.md`.

### 2.1 Task Routing Model
- The canonical task-routing definitions live in `docs/core/task_model.md`.
- `tiny` work stays lightweight and direct.
- `standard` work stays bounded and uses the normal delivery path.
- `complex` implementation work uses slice-based decomposition and `workflow_runner`.
- PMA runs the task syncs for direct work; Workflow Runner runs them for its delegated task. In full mode, use the pre-sync quorum in `docs/core/task_model.md`. In mini mode, convene BA and Tech Lead.

### 3. Operational Flow (Two-Phase Execution)

The workflow is divided into a **Negotiation Phase** (Human-involved) and a **Delegated Implementation Phase** (Agent-driven within PMA-owned workflows).

For each sync below, the caller starts `nomadworks_roundtable`. Give the participants the question to resolve and the paths to the relevant SCR, task, or evidence: each specialist starts the table in a fresh session. Ask them to discuss their findings in their replies; the host summarizes the exchange.

Record the returned table ID as pending in the SCR or task section named below. Wait for the host's completion notice, read the published summary, and place a file-relative Markdown link to it in that same entry. The caller then updates the affected sections of the SCR or task, even if the result is simply “no changes required.” If interrupted, resume the same ID from the original caller. If the table cannot run or leaves a blocking question unresolved, record the blocker and who must resolve it before continuing. A launch receipt, a pass, or a round limit is not sign-off.

#### Phase 1: Negotiation & Definition (Human-Centric)
0.  **Requirement Discovery:** User (PO) discusses high-level goals with the PMA and Tech Lead.
1.  **Pre-Spec-Change Sync:** Use the existing draft SCR, or have its author (PMA or BA) create it with `nomadworks_create_work_artifact` (`kind: scr`, `title`). PMA gives that path to BA and Tech Lead and asks what behavior and acceptance criteria to propose. PMA links the summary under **Review & Approval**, updates the proposal and criteria, and identifies any decision for the PO.
2.  **Iteration Loop:** The PO, BA, and Tech Lead iterate on the SCR file until all details are clear and approved.
3.  **The Truth Anchor:** Once approved, the SCR file serves as the definitive source of truth for the change.

#### Phase 2: Delegated Implementation (Agent-Centric)
4.  **Batch Initiation:** The PO identifies one or more **Approved SCRs** for implementation.
5.  **Delegated Cycle (Sequential Execution):** The PMA processes tasks one-by-one. A task MUST be fully completed (including commit and archiving) before the next task begins.
    *   **Task Decomposition & Impact Mapping:** PMA and Technical Architect map the SCR's impact. The agent defining a piece of work (PMA, Architect, or BA) reuses its file if one exists. Otherwise that agent calls `nomadworks_create_work_artifact` with `kind: task`, `title`, and the `scr` ID. When splitting an existing task into independently scoped slices, use `kind: subtask`, `title`, and the `parent` task ID instead. Complete the returned file, link it from the SCR or parent task, and update the task registry. A specialist assignment within an existing task stays a step in that task.
    *   **Sequential Loop:** For each Micro-Task:
        1. **Task Initiation:** Activate the task card.
        2. **Pre-Task Sync:** Ask whether the task can be implemented and verified as written. Link the summary under **Pre Sync**, apply any agreed plan or verification changes within the approved scope, and record **Ready** or **Blocked** before assigning implementation.
        3. **Implementation:** Delegate Dev/QA.
        4. **Post-Task Sync:** After the checks have run, ask the relevant reviewers which acceptance criteria the evidence satisfies. Link the summary under **Verification** and update the task's verification map with the result and evidence for each criterion. Assign corrections for failed or unverified criteria. On delegated work the runner recommends closure to PMA.
        5. **Finalize, Commit, & Archive:** Finalize code and registries, perform the authorized final commit, and then close the task.
    *   **Next Task:** Proceed to the next Micro-Task only after the previous one is in `tasks/done/`.

### 3.2 Reopen And Resume
- If a task that was believed to be done later needs discrepancies fixed or minor same-scope changes, PMA should move that same task back into `Active` instead of creating a brand new task.
- The task keeps the same task file ID and records the discrepancy in `Reopen History`.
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
- PMA and Workflow Runner must record routine PO-proxy decisions in the task file under `Decisions Taken On PO Behalf` and report them to the PO after implementation.
- PMA must stop for core PO decisions, including product behavior, scope, acceptance criteria, core documentation truth, security/privacy/payment/auth/compliance, destructive actions, new external dependencies, and high-risk deployment/release choices.

### 5. Blocker Management
If a delegated task cannot proceed due to external factors or missing information:
1.  **Move to Blocked:** The PMA moves the task folder to `tasks/blocked/`.
2.  **Blocker Report:** The PMA creates a `BLOCKER.md` inside the task folder explaining exactly what is missing and what the PO needs to resolve.
3.  **PO Notification:** The PMA informs the Product Owner at the end of the batch summary.
4.  **Batch Completion:** The PMA provides a summary report to the PO only after the entire batch of SCRs is implemented.

### 6. Verification Policies
- **100% Pass Rate:** No task is complete if any test fails.
- **Evidence-First:** Proof of work (screenshots, logs) must be provided for every UI or logic change.
- **Documentation:** All architectural decisions must be updated in the `docs/` folder before a task is closed.
