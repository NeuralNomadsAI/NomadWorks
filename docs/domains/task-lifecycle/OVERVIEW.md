# Task Lifecycle

## Purpose

This domain defines how work is classified, discussed, executed, verified, and closed inside NomadWorks.

It is the primary product area responsible for turning approved work into structured task execution with the right amount of process for the task's complexity and risk.

## Scope

This domain includes:

- task classification by `tiny`, `standard`, and `complex`
- task routing by `implementation`, `investigation`, and `spec`
- slice-based task planning using `foundation`, `core`, `logic`, `ui`, `polish`, `qa`, and `docs`
- definition-of-ready and definition-of-done expectations for task execution
- pre-sync quorum rules
- task execution flow and handoff expectations
- verification and closure expectations

This domain does not include:

- low-level technical architecture details
- plugin installation and configuration guidance
- CodeMap schema rules

## Core Concepts

- **Complexity:** The process weight of the task.
- **Track:** The type of work being performed.
- **Slice:** The dominant work surface for the task.
- **Pre-Sync:** The required specialist discussion before execution starts.
- **Decomposition:** Breaking `complex` work into slice-based subtasks.
- **Verification:** The proof and checks required before closure.

## Owned Features

- versioned YAML work structure
- complexity-based routing
- pre-sync specialist defaults
- slice-based decomposition for complex work
- evidence and verification expectations
- task closure and reopening by ID

## Shared Rules

- `tiny` work should stay narrowly scoped within one primary slice.
- `standard` work should remain bounded and keep one dominant slice.
- `complex` work should be decomposed into slice-based subtasks.
- PMA convenes the task roundtables for direct work; Workflow Runner convenes them for its delegated task. The caller links each summary in the task and applies its outcome.
- UI and other user-facing interface work must include `ui_ux_designer` in pre-sync.

## Key Workflows

- classify task complexity and track
- select the required specialist quorum
- define objective and acceptance criteria
- decompose complex work when needed
- execute and verify the task; PMA closes it by transition. Use `nomadworks_work_common_list` filtered by status to find closed work at its permanent ID.

## Related Documents

- `docs/core/task_model.md`
- `docs/core/agent_orchestration.md`
- `.nomadworks/policies/definition-of-ready.md`
- `.nomadworks/policies/definition-of-done.md`
- `docs/guides/WORKFLOW.md`
- `docs/core/documentation_structure.md`
