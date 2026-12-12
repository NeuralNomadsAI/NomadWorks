import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { workPath } from "../../src/work-layout.js";

// Keep session, time and result on each operation so evidence checks also
// cover actions embedded in a mixed handoff batch.
export function expandUpdates(calls) {
  return calls.flatMap(c => c.name === "nomadworks_work_update" && Array.isArray(c.input?.operations)
    ? c.input.operations.map(op => ({ ...c, action: op.action, input: { ...op, id: c.input.id } }))
    : [c]);
}

// Check a full-team delivery using its public history and durable artifacts.
// Work can be recorded on the parent or on individual slices. Do not require
// one particular task numbering scheme, transcript, or order among reviewers.
export function checkFullTeamDelivery(w, scr, turn) {
  const completed = expandUpdates(turn.calls.filter(c => c.status === "completed"));
  const approval = completed.find(c => c.action === "transition_scr" &&
    c.input.id === scr.id && c.input.to === "approved" && c.at >= turn.started &&
    ["product_manager", "business_analyst"].includes(c.agent));
  assert.ok(approval, `${scr.id}: missing approval transition after the Product Owner's message`);
  const tasks = w.items("tasks").filter(item => item.parent_id === scr.id);
  const complex = tasks.filter(item => item.track === "technical" && item.complexity === "complex");
  assert.ok(complex.length, `${scr.id}: no complex delivery task`);
  const taskIDs = new Set(tasks.map(task => task.id));
  const slices = w.items("subtasks").filter(item => taskIDs.has(item.parent_id));
  assert.ok(slices.some(item => complex.some(task => task.id === item.parent_id)),
    `${scr.id}: no subtask under a complex task`);

  const work = [...tasks, ...slices];
  const sessions = new Map(turn.sessions.map(session => [session.id, session]));
  const pma = turn.sessions.find(s => !s.parentID && s.agent === "product_manager");
  assert.ok(pma, "Missing root PMA session");
  const runnerIDs = new Set(turn.sessions.filter(s => s.parentID === pma.id && s.agent === "workflow_runner").map(s => s.id));
  assert.ok(runnerIDs.size, "PMA did not delegate to Workflow Runner");

  function linkedPaths(items, pattern) {
    return [...new Set(items.flatMap(item => item.references.map(ref => ref.path)))].filter(p => pattern.test(p));
  }
  function publishedTables(items, callers) {
    return linkedPaths(items, /\/discussions\/roundtables\/ROUNDTABLE-\d+\.md$/).map(file => {
      const id = path.basename(file, ".md");
      return completed.find(c => c.name === "nomadworks_roundtable_host" && c.agent === "roundtable_host" &&
        c.input.id === id && c.input.summary?.trim() && callers.has(sessions.get(c.session)?.parentID));
    }).filter(Boolean);
  }
  for (const item of [scr, ...work]) {
    for (const { path: reference } of item.references) {
      assert.ok(fs.existsSync(path.join(w.project, reference)), `${item.id}: missing reference ${reference}`);
    }
    w.git("ls-files", "--error-unmatch", workPath(item.id));
  }
  for (const name of ["nomadworks_start_discussion", "nomadworks_stop_discussion"]) {
    assert.ok(completed.some(c => c.name === name && c.session === pma.id), `Missing ${name} for the Product Owner discussion`);
  }
  const discussions = linkedPaths([scr], /\/discussions\/product-owner\/DISCUSSION-[^/]+\.md$/);
  assert.ok(discussions.some(file => fs.readFileSync(path.join(w.project, file), "utf8").includes(scr.id)),
    `${scr.id}: expected a linked discussion summary that points back to the proposal`);
  assert.ok(publishedTables([scr], new Set([pma.id])).some(c => c.at <= approval.at),
    `${scr.id}: missing published pre-spec roundtable`);

  for (const item of work) {
    assert.equal(item.status, "done", `${item.id}: unfinished delivery work`);
    assert.equal(item.pma_disposition, "accepted", `${item.id}: missing acceptance`);
    assert.ok(completed.some(c => c.action === "transition" &&
      c.session === pma.id && c.input.id === item.id && c.input.to === "done" && c.at >= approval.at),
      `${item.id}: missing PMA closure`);
  }

  for (const task of complex) {
    const family = [task, ...slices.filter(s => s.parent_id === task.id)];
    const ids = new Set(family.map(item => item.id));
    const activity = completed.filter(c => c.at >= approval.at && ids.has(c.input?.id));
    function specialistCall(action, role, condition = () => true) {
      const call = activity.find(c => c.action === action && c.agent === role &&
        runnerIDs.has(sessions.get(c.session)?.parentID) && condition(c));
      assert.ok(call, `${task.id}: missing ${role} ${action} for this delivery`);
      return call;
    }
    assert.ok(activity.some(c => c.action === "set_execution_plan" && runnerIDs.has(c.session)),
      `${task.id}: Runner did not record an execution plan`);
    const start = activity.find(c => c.action === "transition" && c.input.to === "in_progress");
    assert.ok(start, `${task.id}: missing start of implementation`);
    assert.ok(activity.some(c => c.action === "set_technical_plan" && c.agent === "technical_architect" &&
      c.at <= start.at && family.some(item => item.id === c.input.id && item.technical_plan.trim())),
      `${task.id}: missing recorded architecture plan before implementation`);
    const implementation = specialistCall("add_report", "developer");
    const passed = c => c.at >= implementation.at && c.input.reports.some(r => r.verdict === "pass");
    const qa = specialistCall("add_result", "qa_engineer", passed);
    const lead = specialistCall("add_result", "tech_lead", passed);
    const accepted = activity.find(c => c.action === "transition" && c.session === pma.id &&
      c.input.id === task.id && c.input.to === "done" && c.at >= Math.max(qa.at, lead.at));
    assert.ok(accepted, `${task.id}: missing acceptance after independent checks`);
    function readAfter(write, field, session) {
      return activity.some(c => c.session === session && c.name === "nomadworks_work_get" &&
        c.input.id === write.input.id && c.at >= write.at && c.at <= accepted.at &&
        c.input.parts?.some(p => p === field || p === "all"));
    }
    for (const check of [qa, lead]) {
      assert.ok(readAfter(check, "verification", sessions.get(check.session).parentID),
        `${check.input.id}: Runner did not read the recorded ${check.agent} findings`);
    }
    const handoff = activity.find(c => runnerIDs.has(c.session) && c.action === "add_note" &&
      c.input.id === task.id && c.at >= Math.max(qa.at, lead.at) && c.at <= accepted.at &&
      task.notes.some(n => n.author === "workflow_runner" && n.text === c.input.text));
    assert.ok(handoff && readAfter(handoff, "notes", pma.id), `${task.id}: PMA did not read the runner's recorded handoff`);
    const tables = publishedTables(family, runnerIDs);
    assert.ok(tables.some(c => c.at >= approval.at && c.at <= implementation.at), `${task.id}: missing linked pre-task sync`);
    assert.ok(tables.some(c => c.at >= Math.max(qa.at, lead.at) && c.at <= accepted.at), `${task.id}: missing linked post-task sync`);
  }
  const reviewed = work.some(item => {
    const review = item.visual_reviews.at(-1);
    if (review?.author !== "ui_ux_designer" || !["good", "future_enhancement"].includes(review.verdict)) return false;
    const closed = completed.findLast(c => c.session === pma.id && c.action === "transition" &&
      c.input.id === item.id && c.input.to === "done");
    return completed.some(c => c.action === "add_review" && c.agent === review.author &&
      c.input.id === item.id && c.input.reports.some(r => r.finding === review.finding && r.verdict === review.verdict) &&
      c.at >= approval.at && c.at <= closed.at);
  });
  assert.ok(reviewed, "Missing recorded UI/UX finding before PMA acceptance");
  for (const role of ["business_analyst", "technical_architect", "tech_lead", "ui_ux_designer"]) {
    assert.ok(turn.sessions.some(s => s.agent === role && sessions.get(s.parentID)?.agent === "roundtable_host"),
      `Missing ${role} participation in the roundtables`);
  }
  assert.ok(completed.some(c => c.name === "nomadworks_validate" && c.result?.startsWith("PASS:") && c.at >= approval.at),
    "Missing successful repository validation during delivery");
}
