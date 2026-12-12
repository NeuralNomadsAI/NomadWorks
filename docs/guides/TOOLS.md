# Plugin tools

This guide explains how to follow work through NomadWorks: who can change it, which artifacts to inspect, and what to do if a handoff stops. For exact arguments, OpenCode shows each agent the calling instructions for its permitted tools. Those instructions are also available here:

- [Work tools](../../src/work-tools.help.yaml) — SCRs, tasks, subtasks, verification and decisions.
- [Repository and discussion tools](../../src/index.help.yaml) — onboarding, validation, tracked discussions, roundtables and NomadWorks-specific delegation guidance.

### Agent access to plugin storage

`.nomadworks/` is for the plugin and human operators. Managed agents receive native read/edit deny rules for it. Use work tools to read and update YAML by ID. Published summaries and the assigned item's Git-ignored `evidence/` folder under `nomadworks/` are accessible to reviewers. The plugin rejects shell and search calls explicitly targeting the private directory. The discussion summarizer receives the captured conversation in its assignment.

These checks reduce accidental access; they are not filesystem isolation. OpenCode's host shell, recursive searches, and external tools can have independent filesystem access. If agents must have no route to private files, run agent-accessible execution and file services against an isolated workspace that excludes private storage, including accessible Git copies, and keep the trusted NomadWorks service outside that boundary.

## YAML work tools

All names in this table begin with `nomadworks_work_`. NomadWorks exposes its tools directly, not through Code Mode. Whole-action permission rules filter the tools before the model request; work-tool handlers also check the caller's role. Retained built-ins such as `build` get at most the common work tools. Managed agents get setup and discussion tools according to their agent definitions. To check discovery on a real OpenCode server, run `npm run build && python3 scripts/native-specialist-smoke.py --catalog`; it uses a local test model.

| Tools (without the prefix) | Who uses them | What to look for in a review |
| --- | --- | --- |
| `common_list`, `common_get`, `common_get_status` | All roles | List locates work in this checkout; get shows the stored record; status shows the selected item and its whole tree. An SCR includes tasks and their subtasks, a task includes its subtasks, and a leaf has no children. |
| `common_add_note`, `common_add_reference` | All roles | Notes preserve reasoning; references point to evidence, specs and discussions. A note saying “looks good” is not a verification result. |
| `define_create`, `define_update_brief`, `define_update_routing`, `define_set_criteria` | PMA, Business Analyst, Technical Architect | The brief defines scope; routing identifies the type of work; acceptance criteria define observable outcomes. Only PMA or BA creates an SCR. |
| `design_set_technical_plan` | Architect, Tech Lead | The agreed design, affected interfaces and constraints. |
| `coordinate_set_execution_plan`, `coordinate_assign`, `coordinate_transition_task` | PMA, Workflow Runner | The execution plan records sequence and handoffs. Assignment changes the owner; native delegation starts the work. A transition changes only the named item, not its children. Only PMA accepts, abandons or reopens it. |
| `implement_add_report` | Developer, Tech Lead, QA Engineer | What the author delivered, including new or changed tests. Look separately for verification results. |
| `verify_add_result` | QA Engineer, Tech Lead | Attributed findings, evidence and retests. Each reviewer's verdict remains visible. |
| `visual_add_review` | UI/UX Designer | A visual judgment based on screenshots or other visual evidence: acceptable, fix now or future enhancement. |
| `decision_record` | PMA, BA, Workflow Runner | What was decided, why, and by whom. The recorder and decision-maker can be different people. |
| `scr_transition` | PMA, BA, Workflow Runner | The proposal's review and approval history. Approval requires a free-text reason citing the PO. The runner can mark an approved SCR implemented, but cannot approve it. |

### Following a delivery record

Suppose the PO approves an export proposal, `SCR-046`. The BA might define its delivery task with `nomadworks_work_define_create`:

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

**Reading readiness.** Forward transitions use the same checks shown by `common_get_status`. A technical task enters review with either an implementation report or a verification result. To advance beyond verification it needs current passing coverage for every active task criterion and no unresolved findings. SCR-bound delivery also needs Tech Lead sign-off (and QA sign-off for complex full-team work). PMA judges whether the evidence supports acceptance. See [Workflow](WORKFLOW.md) for approval, correction and reopen paths.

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

For task handoffs, the native completion is a notification. PMA or Workflow Runner checks `common_get_status` on the parent and reads the expected fields with `common_get` on the affected IDs. For example, QA can reply “Recorded” after saving `verification`; a detailed chat verdict without an entry does not count. Runner records its closure recommendation in the delegated task’s notes for PMA.

For a blocking follow-up, continue the caller's own idle child under its original role. An interrupted or failed specialist call can return `cancelled` or `error` while its siblings continue. There is no NomadWorks timeout on the wait. Stopping the calling tool, unloading the plugin or losing its event stream can abort pending waits and request child interruption. Waits do not survive service restarts; inspect the execution state and existing work records before resuming.

### Worktree ownership

Only one managed implementation runner can own a shared worktree. Before another implementation starts, NomadWorks checks both the permanent item's PMA disposition and whether the runner and all descendants are idle. A blocker, missing item or quiet session alone does not release ownership. Reopen the same task for corrections. Before manually recovering a stale `.nomadworks/runtime/implementation.json`, verify that the entire runner family has stopped.
