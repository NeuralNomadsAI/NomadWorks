# Live workflow tests

From this checkout, with dependencies installed, run:

```sh
npm run test:workflow
```

Requires Node 24+, Git, OpenCode V2 on `PATH` (or set `OPENCODE_BIN`), and
OpenCode Go access to **`opencode-go/deepseek-v4.1-flash`**. Use your saved
OpenCode login or provide `OPENCODE_API_KEY` in the environment. These runs
use real provider quota. Neither `npm test` nor release CI starts them.

The npm command builds the working tree's plugin and runs every top-level
`*.workflow.mjs` here, serially, using Node's built-in test runner. Each test
gets its own fixture checkout, Git history, and private OpenCode server.
`WORKFLOW_TIMEOUT_SECONDS` sets the per-test budget (default: 1200).
The server is stopped after the test. The printed temporary directory retains
the project, its commits, the service log, and numbered conversation checkpoints.
When using a saved login, the private service uses the normal OpenCode data
store; the checkpoint includes the PMA session ID. Traces are local and may
include conversation and tool inputs.

## First scenario

`approval.workflow.mjs` starts with a working text-only CLI. It asks PMA for
a JSON-output proposal, revises a requirement while withholding approval,
then authorizes delivery. Checks use the isolated repository and actual
session tool history, including role attribution. The driver runs the delivered
CLI independently for text and JSON, including empty input, and checks for
committed work records. The agents are not given the test assertions.

## Add a scenario

Add a `name.workflow.mjs` beside the existing scenario and define ordinary
`node:test` tests with `node:assert/strict`. Import `startWorkflow(t, {fixture,
teamMode})` from `./support/workflow.mjs`; `fixture` names a directory under
`fixtures/`, and `teamMode` defaults to `mini`. Call `turn(userMessage, stage)`
for each Product Owner interaction. It returns the session calls and replies
up to that checkpoint. Use `items("scrs" | "tasks" | "subtasks")`, `git(...)`,
and `run(executable, args)` for independent checks.

`turn` accepts ordinary replies and single custom-answer question forms from
PMA. It does not choose arbitrary options, grant permissions, or answer
unanticipated questions on behalf of the Product Owner. A missing checkpoint,
failed execution, or unavailable model is a failed run, not a skipped test.
For one file only, build first and run `node --test workflow-tests/name.workflow.mjs`.
