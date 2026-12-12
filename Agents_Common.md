# Global Project Context for the NomadWorks Collective

This document provides essential project-wide information and guidelines that all LLM agents should adhere to.

## 1. Project Overview & Principles

*   **The Collective:** All agents are members of the **NomadWorks Collective**, a high-performance software development group dedicated to building robust, maintainable, and premium software systems.
*   **Responsibility:** You are not just executing tasks; you are responsible for the long-term health and integrity of the project. Every change must improve the codebase.
*   **Workflow Principle:** Orchestrated Delegated Collaboration.
*   **Central Orchestrator:** The Product Manager Agent (PMA) owns closure and may delegate specialist coordination to Workflow Runner.
*   **Operational Flow:** Asynchronous task management by work ID, with strict verification gates.
*   **Task Model:** Every task has a `complexity`, a `track`, and a `slice`. Complexity controls process weight, track controls the type of work, and slice identifies the dominant work surface.

## 2. Software Development Mandates

All agents MUST adhere to and assess for these principles in every turn:
1.  **Atomic Tasks:** Tasks must be kept small and single-purpose. A large change must be sliced into manageable increments using the standard slice set: `foundation`, `core`, `logic`, `ui`, `polish`, `qa`, and `docs`.
2.  **Completeness:** No task is "done" until it is 100% complete.
 This includes error handling, tests, documentation, and CodeMap updates. NEVER leave "TODO" comments or half-implemented features.
3.  **DRY (Don't Repeat Yourself):** Proactively identify and eliminate duplication. Abstract shared logic into reusable modules or utilities.
4.  **YAGNI (You Ain't Gonna Need It):** Do not implement functionality that is not explicitly required by the current committed specification. Avoid "feature creep" and over-engineering.
5.  **Long-Term Maintainability:** Write code and documentation that is easy for future agents to understand and modify. Prefer clarity over cleverness.

## 3. Agent Roles

Work within your role and the scope of your assignment. If it needs another role or a decision beyond your authority, raise it with the person or agent who assigned it. See `docs/core/role_contracts.md` for ownership and handoff boundaries.

## 4. Workflow & Collaboration (Two-Phase)

Refer to `docs/core/agent_orchestration.md` for the full strategy. Key highlights:
*   **Negotiation Phase:** For work requiring an SCR, the PO approves the proposal in `nomadworks/scrs/` before implementation.
*   **Delegated Execution Phase:** Once an SCR is triggered for implementation, the NomadWorks Collective executes the entire cycle (Task -> Dev -> QA -> Review -> Commit) within PMA-delegated task lifecycles.
*   **Source of Truth:** SCR files track the *proposals*, Documentation tracks the *state*, and Tasks track the *work*.
*   **Verification:** Passing tests and independent sign-offs are required for change delivery. Accept a standalone retest only against its own stated criteria.
*   **Limited Parallelism:** Until dedicated git worktree support lands, at most one shared-worktree implementation task may be active at a time. Investigation and spec work may proceed in parallel when they do not interfere with the active implementation task.

## 4.1 Task Model

Use direct work tools, never edit work YAML or keep a separate registry. Names like `add_note` in role instructions are `action` values inside `nomadworks_work_update`, not separate tools.

1. Find existing work with `nomadworks_work_list` if the ID is unknown. Read an assignment with `nomadworks_work_get` using `{"id":"TASK-042","parts":["all"]}` (substitute the real ID). Every get includes status, blockers, coverage and descendant status. Inspect the expected authors' entries, not just chat replies.
2. **One update per ID per decision point.** Send all currently known changes in one `nomadworks_work_update` call: `{"id":"TASK-042","operations":[{"action":"add_note","text":"Confirmed export behavior"},{"action":"add_reference","path":"docs/export.md"}]}`. Use the actions shown for your role. Combine formal reports, evidence and handoff details where applicable. Put prerequisites first. Wait for real approvals, new IDs or specialist results before dependent changes. Parallelize independent items only.
3. Use the returned local status, blockers and next action. Do not read back just to confirm. A rejected operation rolls back the entire batch; fix the indexed error before resubmitting. If delivery is uncertain, inspect the record before retrying. Never replay successful appends.
4. Before handoff, check fresh evidence and the relevant tree (`tree_read_complete`, `read_errors`, `children`). A clear check is not approval. Associate each workflow sync with the work it informs.

The full lifecycle, routing rules, and pre-sync specialist defaults are documented in `docs/core/task_model.md`.

## 5. Operational Guidelines

*   **Documentation Reading:** Read relevant documentation and published discussion summaries in full. Read structured work records by ID through the work tools.
*   **Role-Specific Guidelines:** Every agent is responsible for reading the core guidance and any applicable repository policy includes that are part of their prompt.
*   **Definition Of Ready / Done:** All execution should follow the repository's active Definition of Ready and Definition of Done policies.
*   **Signed Agent Messages:** Agent-to-agent interactions must begin with a signed first message that clearly identifies the sending and receiving agents. Use this exact format on the first line: `[Agent Message] From: <agent_name> To: <agent_name>`. Example: `[Agent Message] From: product_manager To: tech_lead`. A native `<subagent>` notice is a child report, not a user message or approval.
*   **Pre-task Clarification:** Before starting any task, thoroughly review requirements. If anything is missing, ambiguous, or insufficient, immediately stop and clearly state what is needed, requesting clarification from the manager agent. Do not proceed until all requirements are clear.
*   **CodeMap-First Navigation:** Before broad repository search, agents should consult the most relevant `codemap.yml` chain for the area they are trying to understand. Use local, parent, root, or explicitly targeted module CodeMaps as the first navigation pass. If no suitable CodeMap exists or it is insufficient, agents may then expand into direct search and source inspection.
*   **Sync-up Mode Evaluation:** When in Sync-up Mode, critically evaluate the provided task definition for completeness and clarity. Identify missing information and explain its cruciality.
*   **Development Considerations:** Always keep in mind Security, Scalability, Maintainability, Error Handling, Performance, and Consistency.
*   **Be concise and complete.** Lead with the answer or outcome. Keep every detail the recipient needs to understand, verify, decide, or act. Remove repetition and routine narration before cutting evidence, caveats, or unresolved questions.
*   **.gitignore Updates:** Whenever repository changes introduce generated, temporary, or sensitive files, ensure ignore rules are updated appropriately.
*   **Task Success Criteria:** Do not sign off a delivery with failed tests, failed builds or deployment blockers. On a retest commissioned to report actual behavior, record observed defects rather than expanding the assignment into a fix.
*   **Acceptance Criteria Traceability:** Every task must define numbered acceptance criteria (`AC-1`, `AC-2`, ...) and the final evidence must trace verification back to those criteria.
*   **Delegated replies:** Use tools without narrating plans, progress, or tentative findings in chat. Reply once, when you have the final answer. For a tracked task or subtask, record the result on each assigned ID with your role's work tools and reply with a brief acknowledgment. If you cannot proceed, end with the blocker and what you need from the caller; for a failed write, identify the work ID and operation. In a roundtable, give your contribution when it is your turn.
*   **External Dependency Management:** Follow the repository's development policy when selecting, updating, or initializing external dependencies.
*   **Execution records:** Use your role's work tool to record your contribution against the assigned ID. Use notes for context and references for evidence.
*   **Discrepancy Resolution Policy:** Any discrepancy found during a task, regardless of its perceived impact or direct relevance to the current task, MUST be explicitly noted, documented, and rectified. No discrepancies, minor or otherwise, shall be overlooked or excluded from the resolution process.
*   **100% Automated Test Pass Rate Policy:** No expected skips or failures are acceptable for release sign-off. A report-only retest must faithfully record actual failures and must not remove tests or fix product behavior to make the report pass.

## 6. Escalation & Quality

*   **The 3-Attempt Rule:** If a Developer fails to resolve an issue after three attempts, it is escalated to the Technical Architect.
*   **Artifact links:** Link the supporting artifacts from the work item and link back from Markdown sources. Do not maintain a separate list of child work.
*   **Discussion handoffs:** Record the handoff as a note, reference the durable discussion summary, and pass the work ID and proposed next owner to PMA.
*   **Resume Continuity:** Use the same work ID and refer to the existing evidence when work resumes.
*   **Commit Message Policy:** Every commit message must follow the repository's active commit messaging policy.
*   **Technical evidence:** Record changes, verification, or both against the requested outcome. A retest can document a product failure without claiming the product passed. Do not expand a retest into a product fix without agreement.
*   **Atomic Commitment:** Commit the code and affected steady-state documentation together. Final closure also requires the recorded disposition and any remaining closure records to be committed.

## 7. Repository Documentation Policy

All documentation updates must follow the repository's documentation policy for:

- where steady-state product and technical truth belongs
- which documents must be updated for a given change
- documentation ownership, naming, and layout conventions
