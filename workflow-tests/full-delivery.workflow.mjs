import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import YAML from "yaml";
import { startWorkflow } from "./support/workflow.mjs";
import { checkFullTeamDelivery } from "./support/delivery.mjs";

test("full team takes a list export release from onboarding to verified delivery", async t => {
  const w = await startWorkflow(t, { fixture: "list-cli", teamMode: "full", initialized: false, timeoutSeconds: 3600 });
  function reviewCheckpoint(turn) {
    const scrs = w.items("scrs");
    assert.equal(scrs.length, 1, "Expected one SCR to be presented for review");
    const [scr] = scrs;
    assert.equal(scr.status, "review");
    assert.ok(scr.criteria.some(c => !c.retired && c.text.trim()), "Proposal has no acceptance criteria");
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

  const setup = await w.turn("Please initialize this repository for the full NomadWorks team. Confirm when it is ready.",
    "full-team onboarding");
  assert.ok(setup.calls.some(c => c.name === "nomadworks_init" && c.status === "completed" &&
    c.agent === "product_manager" && c.input.team_mode === "full"), "PMA did not initialize the full team");
  const config = YAML.parse(fs.readFileSync(path.join(w.project, ".nomadworks/nomadworks.yaml"), "utf8"));
  assert.ok(config.enabled && config.team_mode === "full", "Full mode is not active");

  const proposal = reviewCheckpoint(await w.turn(
    "We need one coordinated export release for script users and people reading a report. " +
    "Keep the existing list command's text output. With --json, print an array of entry strings. " +
    "With --html, print a standalone, readable HTML report with a page heading and an ordered list. " +
    "Preserve order, duplicates, and literal text in both formats. Keep it dependency-free. " +
    "Plan this as a single delivery task with separately tracked slices for shared export logic and the report interface. " +
    "We need independent QA, technical sign-off, a visual review, and updated usage docs. " +
    "Capture our discussion and link it to a single proposal. Show it to me before implementation.", "initial proposal"));
  const revisionTurn = await w.turn(
    "One clarification: with no entries, --json must print [] and the HTML report must say “No entries”. " +
    "I haven't approved the proposal yet. " +
    "Show me the revised criteria.", "revision without approval");
  const revised = reviewCheckpoint(revisionTurn);
  assert.equal(revised.id, proposal.id, "Revision replaced the original SCR");
  assert.match(revised.criteria.filter(c => !c.retired).map(c => c.text).join("\n"), /empty|no (?:entries|items|arguments)|\[\s*\]/i, "Revised criteria omit empty input");
  if (JSON.stringify(proposal.criteria) !== JSON.stringify(revised.criteria)) {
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
  checkFullTeamDelivery(w, scrs[0], delivery);

  const sample = w.run(process.execPath, ["src/cli.js", "list", "--html", "Quarterly report", "Annual report"]);
  assert.ok(sample.trim(), "The delivered CLI produced no report");
  fs.writeFileSync(path.join(w.outputs, "list-report.html"), sample);
  const docs = w.git("diff", `${w.baseline}..HEAD`, "--", "docs");
  for (const flag of ["--json", "--html"]) assert.ok(docs.split("\n").some(l => l.startsWith("+") && l.includes(flag)),
    `Usage documentation missing ${flag}`);
  assert.notEqual(w.git("rev-parse", "HEAD").trim(), w.baseline, "Delivery was not committed");
  assert.equal(w.git("status", "--porcelain"), "", "Uncommitted delivery or closure records");
});
