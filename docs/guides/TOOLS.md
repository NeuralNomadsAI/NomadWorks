# Plugin Tools

This page documents the tools provided by the NomadWorks plugin.

## YAML work tools

All names below start with `nomadworks_work_`. Role groups are prefix filters applied in the model catalog and at execution. All operations except creation and listing address an exact `id`, not a path or title. Writes return a compact summary including the permanent path. Use only the visible tools to maintain these files.

| Group (roles) | Actions and arguments (`?` = optional) |
| --- | --- |
| `common_*` (all) | `list(kind?, status?, parent_id?, assigned_to?, complexity?, track?, slice?, query?, limit?, cursor?)`; `get(id, parts?)`; `add_note(id, text)`; `add_reference(id, path, label?)` |
| `define_*` (PMA, BA, Architect) | `create(kind, title, parent_id?, complexity?, track?, slice?, objective?, criteria?)`; `update_brief(id, title?, objective?, scope?)`; `set_criteria(id, text)`; `update_routing(id, complexity?, track?, slice?)` |
| `design_*` (Architect, Tech Lead) | `set_technical_plan(id, text)` |
| `coordinate_*` (PMA, Runner) | `assign(id, assigned_to, reason?)`; `set_execution_plan(id, text)`; `transition_task(id, to, reason?)`. Only PMA may accept, abandon, or reopen a task or subtask. A transition affects only the named item; check its children separately before closure. |
| `implement_*` (Developer, Tech Lead) | `add_report(id, summary, evidence?)` |
| `verify_*` (QA, Tech Lead) | `add_result(id, finding, verdict, evidence?)` (`pass`, `fail`, `unverified`) |
| `visual_*` (UI/UX) | `add_review(id, finding, verdict, evidence?)` (`good`, `needs_fix_now`, `future_enhancement`) |
| `decision_*` (PMA, BA, Runner) | `record(id, decision, reason, decided_by)` |
| `scr_*` (PMA, BA, Runner) | `transition(id, to, reason?)`; Runner may only mark an approved SCR `implemented`. |

**Create:** PMA or BA can create an SCR; all three definers can create tasks and subtasks. A task requires `complexity`, `track`, and `slice`. A subtask requires a local task `parent_id` and `slice`; it inherits the parent’s complexity and track unless supplied. SCRs have no routing. For example:

```json
{"kind":"task","parent_id":"SCR-046","title":"Export history","complexity":"standard","track":"implementation","slice":"logic"}
```

**Storage:** schema version 1 stores one YAML mapping at `work/scrs/SCR-046.yaml`, `work/tasks/SCR-046-T01.yaml`, or `work/subtasks/SCR-046-T01.01.yaml`; standalone tasks use `work/tasks/TASK-024.yaml`. A title or status change never moves a file. `src/work-schema.js` defines the schema; `dist/work-item.schema.json` ships its JSON Schema representation. Reads parse YAML and check its schema and identity. Work tools do not migrate or edit old Markdown cards or registries. Finish outstanding old runner reservations before upgrading.

**Allocation and discovery:** the next number is one greater than the highest visible YAML filename sequence in its scope across local branch tips and worktrees, including date-prefixed sequences. There is no cross-worktree reservation; two concurrent creations in distinct worktrees can choose the same ID. `list` and `get` use only the current checkout. List returns at most 20 summaries by default (maximum 100) ordered by ID. Reuse `next_cursor` with the same filters. `get` defaults to a summary; use e.g. `parts: ["criteria", "verification"]` or `["all"]`.

**Writes:** brief and routing updates replace only supplied fields. Criteria and each named plan are single text values. Notes, reports, reviews, decisions and transitions retain author and time; references link a repository-relative path once. Only transitions write status, history and disposition. No stage transition checks evidence or a roundtable verdict. See [Workflow](WORKFLOW.md) for states. Writes publish one complete YAML file atomically. If another process is updating that item, retry after its write finishes. After a process crash, verify no writer remains before removing a stale `<id>.yaml.lock`.

## `nomadworks_init`

Initializes NomadWorks in the current repository.

### Arguments

- `team_mode`: `mini` or `full`

### What it creates

- `.nomadworks/nomadworks.yaml`
- `.nomadworks/policies/README.md`
- `.nomadworks/agents/README.md`
- `.nomadworks/agent-additions/README.md`
- `.nomadworks/generated/agents/README.md`
- `.nomadworks/generated/policies/README.md`
- `codemap.yml`

### Notes

- Full repository-local agent definitions or custom agents are optional and can be created later under `.nomadworks/agents/`.
- Repository-specific additive agent instructions are optional and can be created later under `.nomadworks/agent-additions/`.
- Generated prompt dumps go to `.nomadworks/generated/agents/` when `features.debug_dumps` is enabled.
- Generated reference policy files go to `.nomadworks/generated/policies/` when `policies.extract_defaults` is set to `all`.
- The scaffolded README files in `.nomadworks/agents/` and `.nomadworks/agent-additions/` list common `plugin:` and `policy:` includes that custom agents can reuse.
- After a successful init, NomadWorks rereads the repository settings and reloads the agent catalog without disposing the OpenCode instance.

## `nomadworks_validate`

Validates NomadWorks workflow artifacts and CodeMap integrity.

It checks things like:

- missing root `codemap.yml`
- invalid or broken codemap references
- missing codemaps in maintained source directories
- placeholder documentation problems
- hidden/tool-owned trees such as `.github/workflows/` are ignored

## `nomadworks_start_discussion`

Starts or reopens an automatic discussion transcript for the current session.

### Arguments

Provide exactly one of:

- `title`: title for a new discussion
- `existing_discussion_id`: existing discussion ID to reopen

Also provide:

- `previous_message_count`: number of earlier **user and assistant** messages to include before live capture starts or before a discussion is reopened. Backfill is limited to OpenCode's active context; it cannot retrieve messages from before the latest compaction.

### Notes

- Use `0` if the discussion starts now.
- Use `existing_discussion_id` plus `previous_message_count` to reopen an older discussion and include a small amount of newer conversation that happened before the reopen call.
- Only one active discussion is allowed per session.
- While active, raw discussion transcripts are stored in `.nomadworks/runtime/discussions/`.
- When you submit a `question` tool answer during an active discussion, the transcript records the question and your answer together. Opening or dismissing the question adds nothing.
- The durable workflow artifact is written to `tasks/discussions/` when the discussion is stopped and summarized.
- Active discussion state is persisted in `.nomadworks/runtime/discussions.json`.
- Only discussion-capable agents should use these discussion tools.

## `nomadworks_stop_discussion`

Stops the automatic discussion transcript for the current session.

If no messages were recorded, the tool deletes the empty transcript, clears the active discussion, and reports that there was nothing to summarize. No Business Analyst is launched. For a reopened discussion, the prior summary is preserved.

This tool freezes capture, starts a native `business_analyst` child of the calling
session and returns its ID. The caller stays available; repeated stops while the
BA is working do not launch another child. OpenCode delivers the BA’s report.
NomadWorks archives the transcript only after successful execution and verification
of the new or updated summary file. Failure or cancellation restores active
capture. Pending child IDs are recorded in the registry for recovery after reload.

## `nomadworks_roundtable`

Only `product_manager` and `workflow_runner` may start or resume a round table. Use it for the [Pre-Spec-Change, Pre-Task, and Post-Task syncs](../core/agent_orchestration.md). The published summary can be linked to the SCR or task it informed. Only the assigned `roundtable_host` session may use the internal `nomadworks_roundtable_host` tool.

```json
{"action":"start","topic":"Review the export proposal. Which assumptions differ?","participants":["business_analyst","tech_lead"]}
```

Use at least two distinct, enabled, subagent-capable specialists in speaking order. Start does not accept an ID. The tool returns a generated ID immediately. A hidden `roundtable_host` is a native child of the caller; each participant is a native child of the host. The caller must be allowed to delegate to the participants, and ordinary native agent-mode, permission and depth limits apply. The table takes two levels below its caller (depth three for PMA → Workflow Runner → host → specialist). It does not increase the configured depth.

Each agent uses one session across rounds. The first pass includes preceding turns; later prompts include turns since that agent last spoke. Replies remain visible in the native chats and are recorded verbatim. To pass, use `nomadworks_roundtable_nothing_further_to_add` alone in the reply body, optionally after the normal `[Agent Message] From: <speaker> To: roundtable_host` signature. After the opening round, one full round of passes ends discussion; a pass does not imply agreement. New tables allow up to five discussion rounds. If discussion is still open, round six requests final views and ends the table.

The host writes only the outcome: agreements, conditions, material contributions and unresolved differences. The plugin adds the ID, exact brief, participants in speaking order, round count and ending reason from the checkpoint, then saves the document to `tasks/discussions/roundtables/ROUNDTABLE-NNN.md`. The caller receives the ID and verified path. The full transcript and native session IDs stay in `.nomadworks/runtime/roundtables/ROUNDTABLE-NNN.yaml`. Keep this checkpoint to resume an unfinished discussion.

```json
{"action":"resume","resume_id":"ROUNDTABLE-001"}
```

Resume from the original caller using the ID from start or the failure notice. A running or completed table cannot be resumed. An interrupted host may also produce OpenCode's own cancellation notice. The host and child sessions are reused; recorded turns are not repeated. Resume retries the first turn missing from the YAML transcript, even if its reply appeared in chat. If only summarization remains, no specialist is called. To revisit a completed discussion, start a new one with the earlier summary path in the brief.

The opening, follow-up and final-turn texts are plugin-internal files in `templates/roundtable/`.

## Native `subagent` timing

PMA launches `workflow_runner` with native `subagent`. Include a separate line `Task ID: SCR-046-T01` in the launch prompt and save the returned runner `sessionID`. Root PMA receives a background launch receipt and can handle unrelated work. Use native `subagent` with the same ID for follow-ups. In both team modes, [timing follows the caller’s lineage](../setup/CONFIGURATION.md#when-subagent-calls-wait), not the target role.

The runner calls `subagent({agent, description, prompt})` once per assignment. Supply a short description, the task ID, instructions and evidence requirements. **Emit independent calls together in the same model response** to run them concurrently. Sequential calls are serial. If QA needs a developer’s changes first, use a later step for QA.

Omit `sessionID` for a new child. For a blocking follow-up, pass an idle child’s `sessionID` with its original role. Optional `model` goes to the native executor. OpenCode checks mode, permissions and depth. Bundled leaf specialists cannot delegate further in either timing mode. For a nested NomadWorks call, the wrapper waits for its terminal native report to enter the caller’s inbox and returns the report in `content`. A call from a root session returns its launch receipt immediately. Both paths preserve native session links and live progress. No completion tool or synthetic relay is needed.

A blocking call has no NomadWorks time limit. If OpenCode signals that the child was interrupted or failed, that call returns `cancelled` or `error` even if no child report arrives. Its siblings continue, and the caller reviews the results once all calls in the step settle. Stopping the calling tool, unloading the plugin, or losing the event subscription aborts pending waits affected by that stop and requests interruption of their children. Waits are local to the service process and are not restart-safe.

### Worktree ownership

Only one runner implementation may own the shared worktree. On the next implementation launch, NomadWorks checks the permanent YAML item’s PMA disposition and that the runner and its descendants are idle. A missing item, a blocker, or an idle report alone does not release ownership. Reopen using the task transition tool. Before manually recovering a stale `.nomadworks/runtime/implementation.json`, verify that the whole family has stopped.
