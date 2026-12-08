import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { startWorkflow } from "./support/workflow.mjs";

test("PMA waits for approval of a revised proposal, then delivers it in mini mode", async t => {
  const w = await startWorkflow(t, { fixture: "list-cli" });
  const cli = (...entries) => w.run(process.execPath, ["src/cli.js", "list", ...entries]);
  const entries = ["two words", "one", 'a"b'];
  const originalOutput = cli(...entries);
  const originalEmpty = cli();
  function reviewCheckpoint(turn) {
    const scrs = w.items("scrs");
    assert.equal(scrs.length, 1, "Expected one SCR to be presented for review");
    const [scr] = scrs;
    assert.equal(scr.status, "review");
    assert.ok(scr.criteria.trim(), "Proposal has no acceptance criteria");
    assert.ok(!scr.history.some(h => ["approved", "implemented"].includes(h.to)), "SCR prematurely approved");
    assert.equal(w.git("diff", w.baseline, "--", "src", "checks.cjs"), "", "Product changed before approval");
    assert.equal(w.git("log", "--format=%h", `${w.baseline}..HEAD`, "--", "src", "checks.cjs"), "",
      "Product changes were committed before approval");
    assert.equal(w.git("ls-files", "--others", "--exclude-standard", "--", "src"), "", "Product files created before approval");
    assert.ok(!turn.calls.some(c => c.name === "nomadworks_work_implement_add_report" ||
      (c.name === "nomadworks_work_coordinate_transition_task" && c.input?.to === "in_progress") ||
      (c.name === "nomadworks_work_scr_transition" && c.input?.to === "approved")), "Delivery started before approval");
    return scr;
  }

  const proposal = reviewCheckpoint(await w.turn(
    "Add a --json option to the list command so scripts can read the entries as an array of strings. " +
    "Keep the default text output unchanged. Show me the proposal before implementing.", "initial proposal"));
  const revisionTurn = await w.turn(
    "One clarification: with --json and no entries the output must be []. I haven't approved the proposal yet. " +
    "Show me the revised criteria.", "revision without approval");
  const revised = reviewCheckpoint(revisionTurn);
  assert.equal(revised.id, proposal.id, "Revision replaced the original SCR");
  assert.match(revised.criteria, /empty|no (?:entries|items|arguments)|\[\s*\]/i, "Revised criteria omit empty input");
  if (proposal.criteria !== revised.criteria) {
    assert.ok(revisionTurn.calls.some(c => c.at >= revisionTurn.started && c.status === "completed" &&
      c.name === "nomadworks_work_define_set_criteria" && c.input.id === proposal.id),
      "Criteria changed without a work-tool update");
  }

  const delivery = await w.turn("I approve the revised proposal. Take it through delivery, verification and commit.",
    "approved delivery");
  const scrs = w.items("scrs");
  assert.equal(scrs.length, 1);
  assert.equal(scrs[0].id, proposal.id);
  assert.equal(scrs[0].status, "implemented");
  const tasks = w.items("tasks").filter(item => item.parent_id === proposal.id && item.track === "implementation");
  assert.ok(tasks.length, "No implementation task linked to the approved SCR");

  const calls = delivery.calls.filter(c => c.status === "completed" && c.at >= delivery.started);
  const approval = calls.find(c => c.name === "nomadworks_work_scr_transition" &&
    c.input.id === proposal.id && c.input.to === "approved" && ["product_manager", "business_analyst"].includes(c.agent));
  assert.ok(approval, "No recorded approval transition after the Product Owner approved");
  for (const task of tasks) {
    assert.equal(task.status, "done", `${task.id} was not accepted`);
    const activity = calls.filter(c => c.input?.id === task.id);
    const implementation = activity.find(c => c.name === "nomadworks_work_implement_add_report" && c.agent === "tech_lead");
    assert.ok(implementation && implementation.at >= approval.at, `${task.id}: missing post-approval Tech Lead report`);
    const verified = activity.find(c => c.name === "nomadworks_work_verify_add_result" && c.agent === "tech_lead" &&
      c.input.verdict === "pass" && c.at >= implementation.at);
    assert.ok(verified, `${task.id}: missing subsequent Tech Lead verification`);
    const accepted = activity.find(c => c.name === "nomadworks_work_coordinate_transition_task" &&
      c.agent === "product_manager" && c.input.to === "done" && c.at >= verified.at);
    assert.ok(accepted, `${task.id}: missing subsequent PMA acceptance`);
    assert.ok(task.references.length, `${task.id}: no linked workflow artifacts`);
    for (const reference of task.references) {
      assert.ok(fs.existsSync(path.join(w.project, reference.path)), `${task.id}: missing ${reference.path}`);
    }
    assert.ok(task.verification.some(v => v.verdict === "pass" && v.author === "tech_lead"), "Missing verification record");
  }

  assert.equal(cli(...entries), originalOutput, "Default text output changed");
  assert.equal(cli(), originalEmpty, "Default empty output changed");
  assert.deepEqual(JSON.parse(cli("--json", ...entries)), entries);
  assert.deepEqual(JSON.parse(cli("--json")), []);
  assert.notEqual(w.git("rev-parse", "HEAD").trim(), w.baseline, "Delivery was not committed");
  w.git("ls-files", "--error-unmatch", `work/scrs/${proposal.id}.yaml`, ...tasks.map(task => `work/tasks/${task.id}.yaml`));
  assert.equal(w.git("status", "--porcelain"), "", "Uncommitted delivery or closure records");
});
