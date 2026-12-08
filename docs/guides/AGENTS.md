# Workflow Agents

NomadWorks installs the **NomadWorks Collective** into OpenCode: a role-based AI software development team that behaves more like a delivery organization than a single assistant.

The collective is designed so each agent represents a professional function inside an AI-native software company. Instead of one model improvising across all concerns, NomadWorks distributes responsibility across product, architecture, implementation, QA, technical review, and design roles.

## Primary orchestration agents

- `product_manager`: The default primary agent. Routes work by complexity, delegates specialists, and decides when to use the Workflow Runner.
- `workflow_runner`: Delegated orchestrator for complex implementation tasks. Handles task-readiness validation, pre-task sync, specialist delegation, post-task sync, and finalization. Records its closure recommendation on the task for PMA.

## Specialist agents

- `business_analyst`: Maintains product truth, clarifies requirements, and improves SCR quality.
- `technical_architect`: Defines interfaces, impact surfaces, and architectural consistency.
- `tech_lead`: Performs behavioral verification, code quality checks, and technical sign-off.
- `developer`: Implements code and tests.
- `qa_engineer`: Designs and executes verification and test coverage.
- `ui_ux_designer`: Reviews visual and interaction quality for UI-facing work.

## Discussion-Capable Agents

These agents can talk directly with the user and turn meaningful discussions into tracked handoff tasks:

- `product_manager`
- `business_analyst`
- `tech_lead`

## Agent Mode Semantics

- `primary`: The default main agent the user lands in for the repository.
- `subagent`: Intended for delegated specialist work rather than direct primary use.
- `all`: Can be used either as a directly selected agent or as a delegated specialist, depending on the workflow.

`mode: all` does not make an agent an orchestrator. Discussion-capable agents may speak directly with the user. When a discussion leads to work, hand the ID and supporting references to PMA. PMA owns closure and can delegate task coordination to Workflow Runner. See [how the team manages work](../core/task_model.md#how-the-team-manages-work).

## Repository Customization

- `.nomadworks/agents/<agent>.md`: full repository-local agent definition. Use this to override a bundled agent's base prompt or define a brand new custom repository agent.
- `.nomadworks/agent-additions/<agent>.md`: appends repository-specific instructions to a bundled or custom agent prompt.
- `.nomadworks/policies/*.md`: overrides shared repository policy files used by multiple agents.

Use shared policies and additive agent files by default. Use full agent definitions in `.nomadworks/agents/` when a repository needs a custom agent or needs to take over an agent's base prompt.

## Typical usage by task complexity

### Tiny

- PMA routes directly to the most relevant specialist.
- Verification stays lightweight.
- Use a single primary slice.

### Standard

- PMA orchestrates a bounded delivery sequence.
- One primary slice, with adjacent work only when necessary.
- Verification and documentation expectations remain normal.

### Complex

- PMA links the task to an approved SCR.
- Architect helps decompose the work into slice-based subtasks.
- `workflow_runner` executes the end-to-end delivery cycle through specialist delegation as a native PMA child with blocking leaf specialist calls. PMA stays available while the runner’s specialists work.
