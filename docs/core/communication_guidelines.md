# Communication Guidelines

This document outlines the communication protocols for the project.

## Agent Communication
- **PMA Orchestration:** PMA coordinates the program; the runner coordinates its assigned specialists. Subagents (Architect, Developer, QA, etc.) never self-initiate work; they execute delegated tasks under PMA direction.
- **Completion notifications:** For tracked work, the notification tells the delegating parent when to inspect the recorded results. PMA reviews the evidence and decides closure.
- **Clarification:** Ask the delegating parent. The runner escalates product decisions to PMA.
- **Assignments:** Identify the work, the specialist's responsibility and the evidence expected at handoff.

## Task Lifecycle
- Coordinate by work ID and keep the owner current across handoffs.

- **Parallelism:** One shared-worktree implementation task may be active at a time. Investigation and spec tasks may proceed in parallel when they avoid conflicting edits.

## Escalation Policy (The "3-Attempt Rule")
- If a Developer fails to implement a feature or fix a bug after **three consecutive attempts**, the PMA will automatically engage the Technical Lead/Architect to provide direct guidance.
- If any agent reports they cannot complete a task to 100% success, the PMA will request a fix twice more. If unresolved after the 3rd attempt, the issue is escalated to the Technical Architect.

## Product Owner (User) Communication
- **Direct:** Monospaced text in the CLI.
