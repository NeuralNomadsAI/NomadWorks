# Plugin tools

This guide explains how to follow work through NomadWorks: who can change it, which artifacts to inspect, and what to do if a handoff stops. For exact arguments, OpenCode shows each agent the calling instructions for its permitted tools. Those instructions are also available here:

- [Work tools](../../src/work-tools.help.yaml) — SCRs, tasks, subtasks, verification and decisions.
- [Repository and discussion tools](../../src/index.help.yaml) — onboarding, validation, tracked discussions, roundtables and NomadWorks-specific delegation guidance.

### Agent access to plugin storage

`.nomadworks/` is for the plugin and human operators. Managed agents receive native read/edit deny rules for it. Use work tools to read and update YAML by ID. Published summaries and the assigned item's Git-ignored `evidence/` folder under `nomadworks/` are accessible to reviewers. The plugin rejects shell and search calls explicitly targeting the private directory. The discussion summarizer receives the captured conversation in its assignment.

These checks reduce accidental access; they are not filesystem isolation. OpenCode's host shell, recursive searches, and external tools can have independent filesystem access. If agents must have no route to private files, run agent-accessible execution and file services against an isolated workspace that excludes private storage, including accessible Git copies, and keep the trusted NomadWorks service outside that boundary.

## YAML work tools

Use these four tools directly in OpenCode, not through Code Mode. Work records are local to the current checkout. Use IDs returned by the plugin, not filenames or invented IDs.

| Tool | When to call it | What you get |
| --- | --- | --- |
| `nomadworks_work_list` | Find an existing item by title, owner, parent, routing or status. | Summaries and a cursor for the next page. |
| `nomadworks_work_get` | Read an assignment or review a handoff. Use `{"id":"TASK-042","parts":["all"]}` for the full record or `{"id":"TASK-042","parts":["verification","notes"]}` for specific evidence. | Status, next action, blockers, coverage and descendant status **plus** requested fields on this ID. Omit `parts` for status alone. |
| `nomadworks_work_create` | Start a new proposal, task or subtask. Include known objective, scope and criteria. | Permanent ID, path, routing and allocated acceptance criterion (AC) IDs. |
| `nomadworks_work_update` | Record all changes ready now for one existing ID, in order. | Local status, coverage, outstanding findings, blockers, next action and owner, number of changes and any new criterion or finding IDs. |

### One call per item and decision point

For example, after reviewing the pre-task sync and confirming readiness, the coordinator can record the handoff and start execution together on a `ready` task:

```json
{
  "id": "TASK-042",
  "operations": [
    {"action":"set_execution_plan","text":"Implement export, then verify ordering and empty output."},
    {"action":"assign","assigned_to":"developer","reason":"Design confirmed in pre-task review."},
    {"action":"transition","to":"in_progress"}
  ]
}
```

Delegate only after the update succeeds. Each action sees the preceding changes. The plugin locks the item once and publishes the whole update atomically. A duplicate reference or same-stage transition is a no-op excluded from `operations_applied`. If `operations[2]` fails, the third action failed and **nothing** was saved. Correct the batch and retry, or submit just the valid changes if the transition needs new evidence. If the response was lost, inspect the record before retrying to avoid duplicate notes or findings.

Use the returned status instead of rereading after each write. Start another call when new information arrives, such as a generated ID, specialist result or explicit approval. Make independent calls for separate IDs; never race writes to the same ID. `can_advance` is a local check, not permission to skip a review. At a handoff use one `get` with the relevant `parts` to inspect both evidence and the tree.

### Available update actions

The model sees only the variants for its role. Execution checks each action again. Retained built-ins and custom roles have at most list, get and the two common update actions. The previous per-action tools have been removed. Update repository prompts and tool permission rules to use these four names; a rule on `nomadworks_work_update` controls the entire tool, not individual actions.

| Action inside `operations` | Who uses it | What to look for in a review |
| --- | --- | --- |
| `add_note`, `add_reference` | All roles | Context and repository-relative paths. Neither substitutes for verification. |
| `update_brief`, `update_routing`, `set_criteria` | PMA, Business Analyst, Technical Architect | These roles can also create work. Only PMA or BA creates an SCR. Supply the complete active list to `set_criteria`, preserving existing IDs or they retire. |
| `set_technical_plan` | Architect, Tech Lead | Agreed design, interfaces and constraints. |
| `set_execution_plan`, `assign`, `transition` | PMA, Workflow Runner | Assignment does not delegate. Transitions affect only this task or subtask. Only PMA accepts, abandons or reopens. |
| `add_report` | Developer, Tech Lead, QA Engineer | Implementation, including tests authored. |
| `add_result` | QA Engineer, Tech Lead | Attributed findings, evidence and retests. |
| `add_review` | UI/UX Designer | Visual judgment based on screenshots. |
| `record_decision` | PMA, BA, Workflow Runner | Decision, reason and actual decision-maker. |
| `transition_scr` | PMA, BA, Workflow Runner | Approval requires a reason citing the Product Owner. Runner can only mark an approved SCR implemented. |

For example, QA can report both a test it authored and the result it observed in one update:

```json
{
  "id":"TASK-042",
  "operations":[
    {"action":"add_report","reports":[{"summary":"Added empty export regression test."}]},
    {"action":"add_result","reports":[{"finding":"Empty export returned []","verdict":"pass","ac_ids":["AC-1"],"evidence":"npm test: empty export passed"}]}
  ]
}
```

### Following a delivery record

Suppose the PO approves an export proposal, `SCR-046`. The BA might define its delivery task with `nomadworks_work_create`:

```json
{
  "kind": "task", "parent_id": "SCR-046", "title": "Export history",
  "complexity": "standard", "track": "technical", "slice": "logic",
  "objective": "Let users export their history in order.",
  "criteria": [{"text": "Exported entries preserve their original order."}]
}
```

The result supplies the actual task ID, permanent path and item-local `AC-1`. For example, `nomadworks/scrs/SCR-046/scr.yaml` owns `tasks/SCR-046-T01/task.yaml` under its folder; that task can own `subtasks/SCR-046-T01.01/subtask.yaml`. Standalone tasks start at `nomadworks/tasks/TASK-024/task.yaml`. Renaming, closing and reopening an item preserve its path. The package ships the version 2 record schema at `dist/work-item.schema.json`.

**Reading verification.** QA might record a pass against `AC-1` and separately report an existing text-export regression without an AC. The status view can then show both full criterion coverage **and an outstanding failure**. A later passing check only resolves that failure if the original reviewer links the retest to its finding ID. If the BA edits `AC-1`'s wording, prior verification of that criterion needs rechecking; reordering criteria alone does not invalidate it. Retired IDs are not reused.

**Reviewing a submission.** Implementation, verification and visual reviewers can submit every entry from one pass on one work item together. Each entry remains individually attributed and ordered in the work record. The receipt counts entries saved by this call; for verification it also lists each finding ID in input order. If any entry is invalid, none of the batch is written.

**Reading the tree.** Follow `children` to see each item's status, blockers, evidence roles and visual reviews. The parent's `AC-1` and a child's `AC-1` are separate requirements. A parent's `can_advance` describes only its own transition, not acceptance of the entire delivery. If the tree could not be fully inspected, `tree_read_complete` is false and `read_errors` identifies the problem; readable siblings are still shown.

**Reading readiness.** Forward transitions use the same checks shown by `nomadworks_work_get`. A technical task enters review with either an implementation report or a verification result. To advance beyond verification it needs current passing coverage for every active task criterion and no unresolved findings. SCR-bound delivery also needs Tech Lead sign-off (and QA sign-off for complex full-team work). PMA judges whether the evidence supports acceptance. See [Workflow](WORKFLOW.md) for approval, correction and reopen paths.

**Example: retest as shipped.** For the criterion “Run the empty-export case and record actual output,” QA can record a passing task verdict, an observed product verdict of `fail`, and the failing output. For “Fix empty export so it returns `[]`,” that same output fails the task criterion. Adding a missing test is reportable on the same task; neither the report nor an unrelated passing check satisfies that criterion.

**Finding and updating work across checkouts.** List results are ordered by ID (20 by default, up to 100 per page). Continue with the returned cursor and the same filters. Listing and reading are local to the checkout, but number allocation looks at local branch tips and other worktrees, including date-prefixed sequences. There is no cross-worktree reservation: simultaneous creations in separate checkouts can choose the same number. Within a checkout, updates publish a whole record atomically. If a writer holds the item lock, retry after it finishes; after a crash, verify that no writer remains before removing the stale `.yaml.lock` beside the record.

## `nomadworks_init`

Start with PMA in the repository you want to enable. Choose `mini` for bounded work with PMA, BA and Tech Lead, or `full` when you need Workflow Runner and the specialist team. Init preserves existing configuration and the root CodeMap; rerunning it with another preset is not a way to switch an existing repository's mode.

| Location | What you will find |
| --- | --- |
| `.nomadworks/nomadworks.yaml`, `codemap.yml` | Repository settings and the root navigation index. |
| `.nomadworks/agents/`, `.nomadworks/agent-additions/`, `.nomadworks/policies/` | README placeholders showing where to put local agent definitions, additive instructions and policy overrides. The agent READMEs list available includes. |
| `.nomadworks/generated/agents/`, `.nomadworks/generated/policies/` | Generated-area READMEs. Prompt dumps appear when debug dumps are enabled; bundled policy copies appear when `policies.extract_defaults` is `all`. Edit local overrides rather than generated references. |

After setup, NomadWorks rereads the settings and reloads the agent and tool catalogs. If the team remains disabled, check the existing `enabled` setting. See [Configuration](../setup/CONFIGURATION.md) for overrides and project delegation depth.

## `nomadworks_validate`

Use validation to answer “Can another agent navigate this checkout and read its work records?” A failure can identify a missing root or module CodeMap, a broken path, an unindexed source file, a documentation placeholder, or a YAML work record whose schema or identity is invalid. Hidden/tool-owned trees such as `.github/workflows/` are excluded from the CodeMap walk. A pass is a repository integrity check; product test results and review evidence belong on the task separately.

## Tracked user discussions

**`nomadworks_start_discussion`.** PMA, BA or Tech Lead can capture a conversation when it starts producing decisions worth handing off. Start a new discussion or reopen an existing summary by its `DISCUSSION-…` ID. Backfill can include recent user and assistant messages from the active context, not messages lost to compaction. An answered question form records the question and answer together; opening or dismissing the form adds nothing. One discussion can be active per session.

**`nomadworks_stop_discussion`.** Stopping a nonempty discussion freezes the transcript and starts a background BA to summarize it. Supply `work_id` when starting a discussion with a known owner or when stopping an unpublished discussion after defining the owner. The published summary goes in the owner's `discussions/product-owner/` and is referenced on the work item. With no owner, it goes under `nomadworks/discussions/product-owner/`. Stopping again while the BA is working does not start a second summarizer. An empty discussion closes without a BA, and an empty reopened discussion leaves the earlier summary intact.

**If the summary is missing:** the raw transcript is under `.nomadworks/runtime/discussions/`; `.nomadworks/runtime/discussions.json` tracks the active discussion and pending child. NomadWorks archives the transcript only after verifying the new or updated summary. Cancellation, failure or an unchanged summary restores capture for retry. Use the verified summary, rather than the runtime transcript, as the handoff artifact.

## Specialist roundtables

**`nomadworks_roundtable`.** PMA or Workflow Runner convenes a table for a pre-spec, pre-task or post-task sync, or a standalone question. For example:

```json
{"action":"start","work_id":"SCR-046","topic":"Which export behaviors need acceptance criteria?","participants":["business_analyst","tech_lead"]}
```

The caller receives a table ID immediately. A hidden host runs as its native child, and at least two distinct, enabled specialists speak as children of the host. The caller must be allowed to delegate to each participant. A table uses two levels below the caller; a runner-led table therefore needs three below PMA. Each speaker keeps one session across rounds and receives the intervening contributions. After the opening round, a full round of passes ends the discussion; a pass is not agreement. If five discussion rounds do not settle the topic, a sixth collects final views.

The original PMA or Workflow Runner session can add questions before summarization begins:

```json
{"action":"add_question","roundtable_id":"ROUNDTABLE-001","question":"How would this affect backward compatibility?"}
```

The tool returns the target round. Everyone finishes the current round first. Each speaker receives all queued questions in order in the next round, even after a full round of passes or at the normal round limit. Questions survive interruption and resume. The published summary lists them alongside the original brief and reports their outcomes.

**`nomadworks_roundtable_host`.** Only the assigned host session uses this internal tool. The host publishes agreements, conditions and unresolved differences. NomadWorks adds the original brief, speakers, round count and ending reason. A work-bound table publishes `discussions/roundtables/ROUNDTABLE-NNN.md` beneath its owner and links the verified summary to that item. A standalone table publishes under `nomadworks/discussions/roundtables/`. Its transcript, session identities and recovery state stay in `.nomadworks/runtime/roundtables/ROUNDTABLE-NNN.yaml`.

**If interrupted:** preserve the checkpoint and resume from the original caller, for example `{"action":"resume","resume_id":"ROUNDTABLE-001"}`. Do not supply new participants or a new work ID. Resume reuses the host and speakers and retries the first turn missing from the checkpoint, even if a reply appeared in chat. If only publication or linking remains, the speakers do not repeat the discussion. A running or completed table cannot be resumed; revisit a completed topic in a new table referencing the earlier summary.

## Native `subagent` timing

Assignment records responsibility; `subagent` starts the work. When PMA launches Workflow Runner, its prompt includes a separate line such as `Task ID: SCR-046-T01`. Keep the runner session identity for follow-up. In either team mode, a root caller gets a background receipt and stays available to the user. A nested NomadWorks caller waits for the child's terminal native report. Thus the runner can launch QA and Tech Lead together after implementation, then review both findings before proceeding. Bundled specialists cannot further delegate.

For task handoffs, the native completion is a notification. PMA or Workflow Runner uses `nomadworks_work_get` with the expected fields on the parent and affected IDs. For example, QA can reply “Recorded” after saving `verification`; a detailed chat verdict without an entry does not count. Runner records its closure recommendation in the delegated task’s notes for PMA.

For a blocking follow-up, continue the caller's own idle child under its original role. An interrupted or failed specialist call can return `cancelled` or `error` while its siblings continue. There is no NomadWorks timeout on the wait. Stopping the calling tool, unloading the plugin or losing its event stream can abort pending waits and request child interruption. Waits do not survive service restarts; inspect the execution state and existing work records before resuming.

### Worktree ownership

Only one managed implementation runner can own a shared worktree. Before another implementation starts, NomadWorks checks both the permanent item's PMA disposition and whether the runner and all descendants are idle. A blocker, missing item or quiet session alone does not release ownership. Reopen the same task for corrections. Before manually recovering a stale `.nomadworks/runtime/implementation.json`, verify that the entire runner family has stopped.
