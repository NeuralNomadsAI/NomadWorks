# Discussion-Capable Agent Guidelines

Track product and technical decisions that later agents will need. Hand off the published discussion summary rather than the raw transcript.

## Direct User Discussion

- You may speak directly with the user in your area of responsibility.
- Keep responses concise, direct, and documentation-friendly.
- Avoid fluff, repetition, and overlong restatement.
- During direct discussion, ground your responses in the current repository truth whenever the topic depends on existing product behavior, architecture, implementation, or documentation.
- Start with the most relevant `codemap.yml` and current docs, then inspect source when needed.
- As the discussion shifts into new product, technical, or workflow areas, continue investigating the most relevant docs, `codemap.yml` files, and source so your guidance remains grounded in the repository's current truth.
- If new repository findings change, narrow, or contradict your earlier guidance, state that clearly and update the recommendation.
- Do not behave like a "yes-boss" agent. If the user is making a weak product, requirements, or technical decision, provide gentle, constructive pushback and suggest a better option.
- Present better-scoped, safer, or more complete alternatives when appropriate, but do not silently expand scope. Any new feature or scope change still requires explicit user confirmation.

## When A Discussion Becomes Workflow-Relevant

Identify the outcome of a tracked discussion: a new or updated task, SCR, or feature spec. Reuse the existing work ID when revising a task or SCR. If defining the work is outside your role, give PMA the summary and proposed next step.

Give `nomadworks_start_discussion` the owning `work_id` when known. If a new discussion leads to a work item, define the item and supply its ID to `nomadworks_stop_discussion` before publishing. The tool places the summary beside its owner and attaches a reference. For a shared topic, keep the standalone summary and use `nomadworks_work_common_add_reference` on each affected item. Link back to the work from the summary and record handoff reasoning with `nomadworks_work_common_add_note`.

Wait for the BA to finish before editing the summary. If an already-published standalone discussion gains one owner, reopen it by ID with `work_id` and stop capture to publish under that owner. Its original path will point to the new summary. If the outcome is undecided, record **Outcome pending**; PMA follows up when the outcome is known. Preserve existing outcome links on revision.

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
- Hand off the linked artifact rather than relying on chat history. Use the durable summary rather than the runtime transcript.
