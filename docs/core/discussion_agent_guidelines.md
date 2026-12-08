# Discussion-Capable Agent Guidelines

These rules apply to agents who can talk directly with the user as discussion partners.

Supported discussion-capable agents:

- `product_manager`
- `business_analyst`
- `tech_lead`

Discussion transcript tools:

- `nomadworks_start_discussion(title, previous_message_count)`
- `nomadworks_stop_discussion()`

Discussion lifecycle:

- While a discussion is active, NomadWorks captures the raw transcript in `.nomadworks/runtime/discussions/`.
- `nomadworks_stop_discussion()` freezes capture and launches `business_analyst` as your native background child. It returns the child ID, not a completed summary. Do not start a second BA or poll. OpenCode reports back here when the BA finishes. NomadWorks verifies the summary in `tasks/discussions/` and archives the transcript; a failed, cancelled, missing or unchanged summary leaves the transcript active for retry.
- The archived workflow-facing summary is the artifact later agents should read. The raw transcript is archived in runtime after summarization.

## Direct User Discussion

- You may speak directly with the user in your area of responsibility.
- Keep responses concise, direct, and documentation-friendly.
- Avoid fluff, repetition, and overlong restatement.
- During direct discussion, ground your responses in the current repository truth whenever the topic depends on existing product behavior, architecture, implementation, or documentation.
- Start with the most relevant `codemap.yml` and current docs, then inspect source when needed.
- As the discussion shifts into new product, technical, or workflow areas, continue investigating the most relevant docs, `codemap.yml` files, and source so your guidance remains grounded in the repository's current truth.
- If new repository findings change, narrow, or contradict your earlier guidance, state that clearly and update the recommendation.
- When starting a tracked discussion, use `previous_message_count` as a number.
- `previous_message_count` means the number of earlier user and assistant messages from the current session that should be included in the discussion before live capture starts.
- Use `0` when no earlier discussion messages need to be included.
- Do not behave like a "yes-boss" agent. If the user is making a weak product, requirements, or technical decision, provide gentle, constructive pushback and suggest a better option.
- Present better-scoped, safer, or more complete alternatives when appropriate, but do not silently expand scope. Any new feature or scope change still requires explicit user confirmation.

## When A Discussion Becomes Workflow-Relevant

Every tracked discussion should lead to an identifiable outcome: a new or updated task, SCR, or feature spec. Reuse the existing file when revising work. For a new SCR or task, PMA or BA uses `nomadworks_create_work_artifact`; a Technical Architect defining a technical task can create it directly. If Tech Lead identifies the need in discussion, hand the summary to the agent who will define the work.

The author adds a **Source discussion** link in the outcome file and a **Led to** link in the discussion summary. List each outcome if there is more than one. For a task handoff, also record the reasoning in its `Discussion Record`, assign the next agent, and track the task under `Active Discussions` in `tasks/current.md`.

If the BA is still writing the summary, use the target path returned by Stop Discussion for the source link. Wait for successful summarization before editing the summary itself. If the outcome is not yet decided, record **Outcome pending** rather than inventing a destination; PMA follows up when the outcome is known. When reopening or revising a summary, preserve its existing outcome links.

Start a discussion when the user begins discussing new work, feature changes, implementation direction, requirements, or decisions that may need to be preserved for a later task or SCR.

### Start A Discussion Examples

- `product_manager`: "I want to add a new billing retry feature."
- `business_analyst`: "Help me define the acceptance criteria for this feature."
- `tech_lead`: "What is the best technical approach for implementing this new workflow?"
- Any discussion-capable agent: "We need to decide between these two options before we move forward."

### Do Not Start A Discussion Examples

- "What does PMA mean?"
- "Where is `nomadworks.yaml`?"
- "What does this command do?"
- "Can you explain this error message?"

## Handoff Rule

- Direct discussion is allowed.
- Orchestration still belongs to PMA.
- Hand off the linked artifact rather than relying on chat history. A registry entry helps agents find active work; it does not replace the source link in the artifact itself.
