# Technical Architecture

This document defines the global patterns and technical strategy for this project.

## Global Patterns
- **Orchestrated Subagent Workflow:** Using Product Manager as central coordinator.
- **File-Based Task Management:** Work tools derive each permanent `nomadworks/` record path from its ID and ancestry. The same group-prefix map filters model visibility and execution access. Work updates publish atomically. Each owner's folder holds its published discussions and local evidence; unbound discussions live at the top level of `nomadworks/`.
- **Complexity-Based Routing:** The workflow weight is determined by task complexity: `tiny`, `standard`, or `complex`.
- **Slice-Based Decomposition:** Complex work is decomposed into `foundation`, `core`, `logic`, `ui`, `polish`, `qa`, and `docs` slices.
- **Shared-worktree concurrency guard:** Before starting a managed runner, NomadWorks reserves the implementation task in `.nomadworks/runtime/implementation.json`. A successful launch binds the native runner session; a rejected launch rolls back the claim. Reports and idle periods do not change ownership.

## Tech Stack
- **Runtime:** Node.js with ECMAScript modules
- **Plugin SDK:** `@opencode/plugin` for OpenCode 2.3.2
- **Configuration Format:** YAML for NomadWorks config and CodeMaps
- **Tests:** Jest

## Architectural Patterns
- **Feature-First Organization:** Code and documentation are grouped by feature.
- **Prompt-Driven Agent Composition:** Agents are defined as markdown prompts with frontmatter and reusable includes.
- **Native specialist barrier:** PMA and runner use native parent–child reporting. The runner’s wrapper binds the actual child session ID before prompt admission, restricts delegation in that child, and resolves the open tool call on its native terminal report in the runner inbox. No synthetic notices or completion tool.
- **Integration check:** `npm run build && python3 scripts/native-specialist-smoke.py` exercises parallel QA and Tech Lead, PMA responsiveness, per-child session permissions and the late report boundary on OpenCode 2.3.2.
