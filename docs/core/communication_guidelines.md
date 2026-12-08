# Communication Guidelines

This document outlines the communication protocols for the project.

## Agent Communication
- **PMA Orchestration:** PMA coordinates the program; the runner coordinates its assigned specialists. Subagents (Architect, Developer, QA, etc.) never self-initiate work; they execute delegated tasks under PMA direction.
- **Background reports:** Return results to the session that delegated the work. Native children report each round. Independent runner specialist calls block the same model step until their native reports arrive. OpenCode delivers the runner’s ordinary reply to its parent; PMA decides task closure.
- **Clarification:** Ask the delegating parent. The runner escalates product decisions to PMA.
- **Assignments:** Give each native child a short task-specific `description`. NomadWorks supplies the role prefix if omitted. Pass the work ID and expected evidence in the prompt.

## Task Lifecycle
- Use `nomadworks_work_common_list` to find current-checkout items. Coordinate by ID; task transitions update the YAML status in place. Use the assignment tool for handoffs.

- **Parallelism:** One shared-worktree implementation task may be active at a time. Investigation and spec tasks may proceed in parallel when they avoid conflicting edits.

## Escalation Policy (The "3-Attempt Rule")
- If a Developer fails to implement a feature or fix a bug after **three consecutive attempts**, the PMA will automatically engage the Technical Lead/Architect to provide direct guidance.
- If any agent reports they cannot complete a task to 100% success, the PMA will request a fix twice more. If unresolved after the 3rd attempt, the issue is escalated to the Technical Architect.

## Product Owner (User) Communication
- **Direct:** Monospaced text in the CLI.
