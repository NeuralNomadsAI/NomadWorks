import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeEach, afterEach, expect, test } from "@jest/globals";
import YAML from "yaml";
import { workTools } from "../src/work-tools.js";
import { readWork, updateWork } from "../src/work-artifacts.js";
import { discussionDir } from "../src/work-layout.js";
import { nomadworks_validate_logic } from "../src/validate_logic.js";

let root, dir;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "work-items-")));
  dir = path.join(root, "repo");
  fs.mkdirSync(dir);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function call(name, args, agent = "product_manager", teamMode = "full") {
  const tool = workTools[`nomadworks_work_${name}`];
  if (!tool) {
    const { id, ...fields } = args;
    return call("update", { id, operations: [{ action: name, ...fields }] }, agent, teamMode);
  }
  return JSON.parse(tool.execute(args, { agent, worktree: dir, teamMode }));
}
const task = { kind: "task", title: "Export", complexity: "standard", track: "technical", slice: "logic" };
const create = args => call("create", args);

test("one ordered update can satisfy a gate, advance and return the resulting handoff", () => {
  const { id, path: file } = create({ ...task, scope: "CSV only" });
  const reference = `${path.posix.dirname(file)}/discussions/roundtables/ROUNDTABLE-001.md`;
  fs.mkdirSync(path.dirname(path.join(dir, reference)), { recursive: true });
  fs.writeFileSync(path.join(dir, reference), "Reviewed.");
  const operations = [
    { action: "transition", to: "pre_task_sync" },
    { action: "add_reference", path: reference },
    { action: "update_brief", objective: "Export all rows" },
    { action: "set_criteria", criteria: [{ text: "Rows stay in order" }] },
    { action: "set_execution_plan", text: "Implement then verify" },
    { action: "assign", assigned_to: "developer", reason: "Ready for export" },
    { action: "transition", to: "ready" }
  ];
  expect(call("update", { id, operations })).toMatchObject({
    operations_applied: 7, status: "ready", assigned_to: "developer", blockers: [],
    next_stage: "in_progress", can_advance: true, criteria: [{ id: "AC-1" }]
  });
  expect(call("get", { id, parts: ["scope", "notes", "history"] })).toMatchObject({
    scope: "CSV only", tree_read_complete: true, coverage: [{ id: "AC-1" }], status: "ready",
    notes: [{ text: "Ready for export" }], history: [{ to: "pre_task_sync" }, { to: "ready" }]
  });
});

test("a failed action rolls back mixed edits, including earlier transitions and verification IDs", () => {
  const { id, path: file } = create(task);
  const original = fs.readFileSync(path.join(dir, file), "utf8");
  const note = { action: "add_note", text: "Testing" };
  const result = { action: "add_result", reports: [{ finding: "Checked", verdict: "pass" }] };
  const advance = { action: "transition", to: "pre_task_sync" };
  for (const [agent, operations, error] of [
    ["product_manager", [advance, { action: "transition", to: "ready" }], /operations\[1\].*objective/],
    ["qa_engineer", [result, advance], /operations\[1\].*No access/],
    ["developer", [note, { ...note, author: "qa_engineer" }], /operations\[1\].*Unexpected field author/],
    ["product_manager", [note, { action: "unknown" }], /operations\[1\].*Unknown/],
    ["product_manager", [], /fewer than 1/]
  ]) {
    expect(() => call("update", { id, operations }, agent)).toThrow(error);
    expect(fs.readFileSync(path.join(dir, file), "utf8")).toBe(original);
  }
  expect(call("update", { id, operations: [note, result, { action: "add_report", reports: [{ summary: "Test added" }] }] }, "qa_engineer"))
    .toMatchObject({ operations_applied: 3, finding_ids: ["F-1"], report_count: 2 });
});

test.each([
  ["add_report", "qa_engineer", "implementation_reports",
    [{ summary: "Added empty-input test", evidence: "empty.log" }, { summary: "Added escaping test" }]],
  ["add_review", "ui_ux_designer", "visual_reviews",
    [{ finding: "Heading fits", verdict: "good" }, { finding: "Empty state clipped", verdict: "needs_fix_now", evidence: "empty.png" }]],
  ["add_result", "tech_lead", "verification",
    [{ finding: "Empty case recorded", ac_ids: ["AC-1"], verdict: "pass", observed_verdict: "fail" },
      { finding: "Separate issue", verdict: "unverified", evidence: "issue.log" }]]
])("%s accepts an ordered batch and rejects malformed submissions without writing", (name, agent, field, reports) => {
  const { id, path: relative } = create({ ...task, criteria: [{ text: "Record empty output" }] });
  const file = path.join(dir, relative);
  const before = fs.readFileSync(file, "utf8");
  for (const invalid of [[], [reports[0], {}], [reports[0], { ...reports[1], author: "product_manager" }]]) {
    expect(() => call(name, { id, reports: invalid }, agent)).toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  }
  expect(() => call(name, { id, reports }, "business_analyst")).toThrow(/No access/);
  const saved = call(name, { id, reports }, agent);
  expect(saved).toMatchObject({ id, report_count: 2 });
  const entries = readWork(dir, id)[field];
  expect(entries).toHaveLength(2);
  for (const [index, { ac_ids, ...report }] of reports.entries()) {
    expect(entries[index]).toMatchObject({ ...report, author: agent, at: expect.any(String) });
    if (ac_ids) expect(entries[index].criteria).toEqual(ac_ids.map(id => ({ id, revision: 1 })));
  }
  if (field === "verification") expect(saved.finding_ids).toEqual(["F-1", "F-2"]);
});

test("a late invalid retest rolls back earlier batch entries and does not consume finding IDs", () => {
  const { id, path: relative } = create({ ...task, criteria: [{ text: "Export CSV" }] });
  const verify = reports => call("add_result", { id, reports }, "qa_engineer");
  verify([{ finding: "Missing row", ac_ids: ["AC-1"], verdict: "fail" }]);
  const fixed = { finding: "Row present", retest_of: "F-1", verdict: "pass" };
  const file = path.join(dir, relative);
  const before = fs.readFileSync(file, "utf8");
  expect(() => verify([fixed, fixed])).toThrow(/reports\[1\].*latest finding/);
  expect(fs.readFileSync(file, "utf8")).toBe(before);
  expect(verify([fixed, { finding: "Unicode intact", verdict: "pass" }]).finding_ids).toEqual(["F-2", "F-3"]);
  const status = call("get", { id });
  expect(status.outstanding_findings).toEqual([]);
  expect(status.coverage[0].reviewers.qa_engineer).toMatchObject({ finding_id: "F-2", verdict: "pass" });
});

// Record the actual sync reference at the work item's current stage.
function publishSync(id, number) {
  const relative = `${discussionDir("roundtables", id)}/ROUNDTABLE-00${number}.md`;
  fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
  fs.writeFileSync(path.join(dir, relative), "Reviewed");
  call("add_reference", { id, path: relative });
}

test.each([false, true])("QA can complete a standalone technical retest with a failed product observation (authored tests: %s)", wroteTests => {
  const { id } = create({ ...task, slice: "qa", complexity: "complex", objective: "Retest the released CLI",
    criteria: [{ text: "Record output for an empty list" }] });
  const advance = to => call("transition", { id, to });
  advance("pre_task_sync");
  publishSync(id, 1);
  advance("ready"); // no SCR and no implementation design required
  advance("in_progress");
  expect(() => advance("in_verification")).toThrow(/implementation report or a verification result/);
  if (wroteTests) {
    call("add_report", { id, reports: [{ summary: "Added an empty-input regression test" }] }, "qa_engineer");
    advance("in_verification"); // a report is enough to review but not to accept
    expect(() => advance("post_task_sync")).toThrow(/AC-1/);
  }
  call("add_result", { id, reports: [{ ac_ids: ["AC-1"], finding: "Expected []; observed null", evidence: "empty-input.log",
    verdict: "pass", observed_verdict: "fail" }] }, "qa_engineer");
  if (!wroteTests) advance("in_verification");
  const state = call("get", { id });
  expect(state.coverage[0].reviewers.qa_engineer).toMatchObject({ verdict: "pass", observed_verdict: "fail" });
  advance("post_task_sync");
  publishSync(id, 2);
  advance("awaiting_acceptance");
  expect(() => call("transition", { id, to: "done" }, "qa_engineer")).toThrow(/No access/);
  advance("done");
  expect(readWork(dir, id).implementation_reports.map(r => r.author)).toEqual(wroteTests ? ["qa_engineer"] : []);
});

test("failed or unrelated verification permits handoff, but cannot satisfy a fix criterion", () => {
  const scr = create({ kind: "scr", title: "Correct empty export" });
  call("transition_scr", { id: scr.id, to: "review" });
  call("transition_scr", { id: scr.id, to: "approved", reason: "PO approved the fix" });
  const { id } = create({ ...task, parent_id: scr.id, objective: "Correct export output", criteria: [{ text: "Empty list exports []" }] });
  call("transition", { id, to: "pre_task_sync" });
  publishSync(id, 1);
  for (const to of ["ready", "in_progress"]) call("transition", { id, to });
  const verify = args => call("add_result", { id, reports: [args] }, "qa_engineer");
  verify({ finding: "Text mode still works", verdict: "pass" });
  call("transition", { id, to: "in_verification" });
  expect(() => call("transition", { id, to: "post_task_sync" })).toThrow(/AC-1/);
  verify({ ac_ids: ["AC-1"], finding: "Returned null", verdict: "fail", observed_verdict: "fail" });
  expect(() => call("transition", { id, to: "post_task_sync" })).toThrow(/Retest F-2/);
});

test("old v2 technical records normalize on read and persist only on mutation; new inputs expose three tracks", () => {
  const record = create(task);
  const file = path.join(dir, record.path);
  const legacy = YAML.stringify({ ...readWork(dir, record.id), track: "implementation" });
  fs.writeFileSync(file, legacy);
  expect(call("list", { track: "technical" }).items.map(i => i.id)).toEqual([record.id]);
  expect(readWork(dir, record.id).track).toBe("technical");
  expect(fs.readFileSync(file, "utf8")).toBe(legacy);
  const child = create({ kind: "subtask", parent_id: record.id, slice: "qa", title: "CLI checks" });
  expect(child.track).toBe("technical");
  expect(call("update_brief", { id: record.id, title: "New name" }).track).toBe("technical");
  expect(YAML.parse(fs.readFileSync(file, "utf8")).track).toBe("technical");
  expect(workTools.nomadworks_work_create.input.properties.track.enum).toEqual(["technical", "investigation", "spec"]);
  expect(() => create({ ...task, track: "implementation" })).toThrow();
});

test("status always includes every descendant, including beyond a list page, without pooling evidence or changing gates", () => {
  const scr = create({ kind: "scr", title: "Export" });
  const parent = create({ ...task, parent_id: scr.id, criteria: [{ text: "Parent criterion" }] });
  const sibling = create({ ...task, parent_id: scr.id });
  const outside = create(task);
  const slice = id => create({ kind: "subtask", parent_id: id, title: "A slice", slice: "qa", criteria: [{ text: "Child criterion" }] });
  slice(outside.id);
  const children = Array.from({ length: 21 }, () => slice(parent.id));
  const child = children.at(-1);
  call("add_result", { id: parent.id, reports: [{ finding: "Pass", verdict: "pass", ac_ids: ["AC-1"] }] }, "tech_lead");
  call("add_result", { id: child.id, reports: [{ finding: "Broken export", verdict: "fail", ac_ids: ["AC-1"] }] }, "qa_engineer");
  call("add_review", { id: child.id, reports: [{ finding: "Clipped heading", verdict: "needs_fix_now" }] }, "ui_ux_designer");
  call("add_report", { id: child.id, reports: [{ summary: "Delivered" }] }, "developer");
  call("transition", { id: child.id, to: "blocked", reason: "Needs sample input" });
  const status = id => call("get", { id }, "qa_engineer");
  const report = status(scr.id);
  expect(report.tree_read_complete).toBe(true);
  expect(report.read_errors).toEqual([]);
  expect(report.children.map(n => n.id)).toEqual([parent.id, sibling.id]);
  const branch = report.children[0];
  expect(branch.children.map(n => n.id)).toEqual(children.map(c => c.id));
  expect(status(parent.id).children).toEqual(branch.children);
  expect(branch.can_advance).toBe(true);
  expect(branch.coverage[0].reviewers).toEqual({ tech_lead: { finding_id: "F-1", verdict: "pass" } });
  expect(branch.outstanding_findings).toEqual([]);
  expect(branch.children.at(-1)).toMatchObject({
    id: child.id, status: "blocked", children: [], implementation_report_count: 1,
    verification_roles: ["qa_engineer"], coverage: [{ id: "AC-1", reviewers: { qa_engineer: { verdict: "fail" } } }],
    visual_reviews: [{ verdict: "needs_fix_now" }], outstanding_findings: [{ id: "F-1", finding: "Broken export" }]
  });
  expect(status(child.id).children).toEqual([]);
  expect(status(outside.id).children).toHaveLength(1);
  expect(() => call("get", { id: parent.id, scope: "subtree" })).toThrow();
});

test("missing parents and unreadable children mark a tree incomplete without hiding readable records", () => {
  const scr = create({ kind: "scr", title: "Export" });
  const first = create({ ...task, parent_id: scr.id });
  const second = create({ ...task, parent_id: scr.id });
  const slice = parent_id => create({ kind: "subtask", parent_id, title: "Slice", slice: "qa" });
  const orphan = slice(first.id);
  const broken = slice(second.id);
  const good = slice(second.id);
  fs.unlinkSync(path.join(dir, first.path));
  fs.writeFileSync(path.join(dir, broken.path), "broken: [");
  fs.mkdirSync(path.join(dir, path.dirname(second.path), `subtasks/${second.id}.bad`));
  const result = call("get", { id: scr.id });
  expect(result.tree_read_complete).toBe(false);
  expect(result.read_errors.map(e => e.id).sort()).toEqual([first.id, broken.id, `${second.id}.bad`].sort());
  expect(result.children[0]).toMatchObject({ id: first.id, status: null, children: [{ id: orphan.id, status: "todo" }] });
  expect(result.children[1].children).toMatchObject([{ id: broken.id, status: null }, { id: good.id, status: "todo" }]);
});

test("stable criterion IDs survive reorder, wording changes, removal and replacement without stale credit", () => {
  const { id, criteria } = create({ ...task, criteria: [{ text: "Headers" }, { text: "Rows" }] });
  const [a, b] = criteria.map(({ id, text }) => ({ id, text }));
  const set = entries => call("set_criteria", { id, criteria: entries }).criteria;
  const get = () => call("get", { id, parts: ["coverage"] }).coverage;
  const qa = args => call("add_result", { id, reports: [{ finding: "Checked export", verdict: "pass", ...args }] }, "qa_engineer");
  qa({ ac_ids: [a.id, b.id], evidence: "tests.log" });
  expect(set([b, a]).map(c => [c.id, c.revision])).toEqual([["AC-2", 1], ["AC-1", 1]]);
  expect(get()[0].reviewers.qa_engineer).toEqual({ finding_id: "F-1", verdict: "pass", evidence: "tests.log" });
  set([{ ...b, text: "Quoted rows" }, a]);
  expect(get().map(c => c.reviewers.qa_engineer.verdict)).toEqual(["needs_recheck", "pass"]);
  set([a, { text: "UTF-8" }]);
  const snapshot = readWork(dir, id);
  for (const invalid of [[a, a], [b], [{ id: "AC-10", text: "Unknown" }], [{ text: " " }]]) {
    expect(() => set(invalid)).toThrow();
  }
  for (const invalid of [[b.id], ["AC-99"], [a.id, a.id]]) expect(() => qa({ ac_ids: invalid })).toThrow();
  expect(readWork(dir, id)).toEqual(snapshot);
  expect(snapshot.criteria.at(-1)).toMatchObject({ id: b.id, retired: true, revision: 2 });
  expect(snapshot.verification[0].criteria).toEqual([{ id: a.id, revision: 1 }, { id: b.id, revision: 1 }]);
  expect(get().map(c => c.id)).toEqual(["AC-1", "AC-3"]);
  set([]);
  expect(set([{ text: "New" }])[0].id).toBe("AC-4");
});

test("exploratory failures survive unrelated passes; only a linked retest resolves the original finding", () => {
  const { id } = create({ ...task, criteria: [{ text: "Produces CSV" }, { text: "Quotes cells" }] });
  const result = (args, agent = "qa_engineer") => call("add_result", { id, reports: [{ finding: "Checked", verdict: "pass", ...args }] }, agent);
  const status = () => call("get", { id }, "developer");
  result({ ac_ids: ["AC-1", "AC-2"], verdict: "fail" });
  result({ ac_ids: ["AC-1"], evidence: "lead.log" }, "tech_lead");
  expect(status().coverage[0].reviewers).toMatchObject({ qa_engineer: { verdict: "fail" }, tech_lead: { verdict: "pass" } });
  expect(result({ verdict: "unverified", finding: "Existing Unicode import looks wrong" }).finding_ids).toEqual(["F-3"]);
  result({ ac_ids: [] });
  expect(status().outstanding_findings.map(f => f.id)).toEqual(["F-1", "F-3"]);
  for (const [args, agent] of [[{ retest_of: "F-1" }, "tech_lead"], [{ retest_of: "F-99" }], [{ retest_of: "F-1", ac_ids: ["AC-1"] }]]) {
    expect(() => result(args, agent)).toThrow();
  }
  result({ retest_of: "F-1" });
  expect(status().coverage[1].reviewers.qa_engineer.verdict).toBe("pass");
  expect(status().outstanding_findings.map(f => f.id)).toEqual(["F-3"]);
  result({ retest_of: "F-3", verdict: "fail" });
  expect(() => result({ retest_of: "F-3" })).toThrow(/latest/);
  result({ retest_of: "F-6" });
  expect(status().outstanding_findings).toEqual([]);
  expect(status().coverage[0].reviewers.qa_engineer.finding_id).toBe("F-5");
});

test("approval alone requires nonblank free-text reason and failures leave no history", () => {
  const { id } = create({ kind: "scr", title: "Proposal" });
  call("transition_scr", { id, to: "review" });
  for (const reason of [undefined, "", " \n"]) {
    expect(() => call("transition_scr", { id, to: "approved", reason })).toThrow();
  }
  expect(call("get", { id })).toMatchObject({ status: "review", next_owner: "Product Owner" });
  expect(readWork(dir, id).history).toHaveLength(1);
  call("transition_scr", { id, to: "approved", reason: "PO approved in today's review" }, "business_analyst");
  call("transition_scr", { id, to: "implemented" }, "workflow_runner");
  expect(call("get", { id })).toMatchObject({ next_stage: null, next_action: null, can_advance: false });
});

test("mini verification accepts Tech Lead coverage, but still reports an unrelated QA failure", () => {
  const { id } = create({ ...task, complexity: "tiny" });
  supplyDeliveryEvidence(id);
  const status = () => call("get", { id }, "business_analyst", "mini");
  const move = to => call("transition", { id, to }, "product_manager", "mini");
  for (const state of ["pre_task_sync", "ready", "in_progress", "in_verification"]) move(state);
  expect(status()).toMatchObject({ next_stage: "post_task_sync", can_advance: true, outstanding_findings: [] });
  call("add_result", { id, reports: [{ verdict: "fail", finding: "Regression" }] }, "qa_engineer");
  expect(status().blockers).toEqual([{ owner: "qa_engineer", action: "Retest F-2 (fail): Regression" }]);
  expect(() => move("post_task_sync")).toThrow(/Retest F-2/);
  call("transition", { id, to: "blocked", reason: "Waiting for sample input" });
  expect(status()).toMatchObject({ blocked_from: "in_verification", reason: "Waiting for sample input", can_advance: false });
  move("in_verification");
  move("in_progress"); // unresolved evidence must never prevent a correction
  move("abandoned");
  expect(status()).toMatchObject({ disposition: "abandoned", next_stage: null });
});

test.each(["investigation", "spec"])("%s work does not need an implementation report or implementation signoffs", track => {
  const parent = track === "spec" ? create({ kind: "scr", title: "Proposal" }).id : null;
  const { id } = create({ ...task, track, ...(parent && { parent_id: parent }), objective: "Research", criteria: [{ text: "Report findings" }] });
  const move = to => call("transition", { id, to });
  move("pre_task_sync");
  const relative = `${discussionDir("roundtables", id)}/ROUNDTABLE-001.md`;
  fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
  fs.writeFileSync(path.join(dir, relative), "Agreed");
  call("add_reference", { id, path: relative });
  for (const state of ["ready", "in_progress", "in_verification", "post_task_sync"]) move(state);
  expect(call("get", { id }).blockers.map(b => b.action)).toEqual(["Link a published post-task sync summary."]);
});

test("validator rejects inconsistent stable IDs, future revisions, dangling citations and invalid retest history", () => {
  const { id, path: relative } = create({ ...task, criteria: [{ text: "Readable" }] });
  call("add_result", { id, reports: [{ finding: "Checked", verdict: "pass", ac_ids: ["AC-1"] }] }, "tech_lead");
  const original = readWork(dir, id);
  for (const corrupt of [
    item => item.criteria.push(item.criteria[0]), item => { item.verification[0].id = "F-2"; },
    item => { item.verification[0].criteria[0].revision = 9; }, item => { item.verification[0].criteria[0].id = "AC-99"; },
    item => { item.verification[0].retest_of = "F-1"; }
  ]) {
    const item = structuredClone(original);
    corrupt(item);
    fs.writeFileSync(path.join(dir, relative), YAML.stringify(item));
    expect(() => call("get", { id })).toThrow(/Invalid work item/);
  }
});

test("get_status previews exactly the missing forward gates through a full complex lifecycle", () => {
  const scr = create({ kind: "scr", title: "Export" });
  const { id } = create({ ...task, complexity: "complex", parent_id: scr.id });
  const status = (teamMode = "full") => call("get", { id }, "qa_engineer", teamMode);
  const advance = to => call("transition", { id, to });
  const expectBlocked = pattern => {
    const s = status();
    expect(s).toMatchObject({ can_advance: false });
    expect(s.blockers.map(b => b.action).join("\n")).toMatch(pattern);
    const before = readWork(dir, id);
    expect(() => advance(s.next_stage)).toThrow(s.blockers.map(b => `${b.owner}: ${b.action}`).join("\n"));
    expect(readWork(dir, id)).toEqual(before);
  };
  const table = n => {
    const file = `${discussionDir("roundtables", id)}/ROUNDTABLE-00${n}.md`;
    call("add_reference", { id, path: file });
    return () => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), "Reviewed");
    };
  };
  expect(status()).toMatchObject({ next_stage: "pre_task_sync", can_advance: true });
  advance("pre_task_sync");
  expectBlocked(/objective/);
  call("update_brief", { id, objective: "Produce JSON" });
  call("set_criteria", { id, criteria: [{ text: "Preserve order" }] });
  const publish = table(1);
  expectBlocked(/pre-task sync/);
  publish();
  expectBlocked(/approved parent SCR/);
  call("transition_scr", { id: scr.id, to: "review" });
  call("transition_scr", { id: scr.id, to: "approved", reason: "PO approved" });
  expectBlocked(/technical plan/);
  const child = create({ kind: "subtask", parent_id: id, slice: "logic", title: "Serializer" });
  call("set_technical_plan", { id: child.id, text: "Use JSON encoding" }, "technical_architect");
  expect(status("mini").blockers).toContainEqual(expect.objectContaining({ action: expect.stringMatching(/Rescope complex/) }));
  advance("ready");
  advance("in_progress");
  expectBlocked(/implementation report/);
  call("add_report", { id, reports: [{ summary: "JSON export complete" }] }, "developer");
  advance("in_verification");
  expectBlocked(/AC-1/);
  const check = (agent, args) => call("add_result", { id, reports: [{ finding: "Export", verdict: "pass", ...args }] }, agent);
  check("tech_lead", { ac_ids: ["AC-1"] });
  expectBlocked(/passing verification result/);
  check("qa_engineer", { finding: "Non-AC regression suite passed" });
  check("qa_engineer", { verdict: "fail", finding: "Regression in text export" });
  expectBlocked(/Retest F-3/);
  check("qa_engineer", { retest_of: "F-3" });
  advance("post_task_sync");
  expectBlocked(/post-task sync/);
  table(2)();
  advance("awaiting_acceptance");
  expect(status()).toMatchObject({ next_owner: "product_manager", next_stage: "done", can_advance: true });
  call("set_criteria", { id, criteria: [{ id: "AC-1", text: "Preserve order and duplicates" }] });
  expectBlocked(/AC-1/);
  advance("in_verification");
  for (const role of ["tech_lead", "qa_engineer"]) check(role, { ac_ids: ["AC-1"] });
  advance("post_task_sync");
  advance("awaiting_acceptance");
  advance("done");
  expect(status()).toMatchObject({ disposition: "accepted", next_action: null, next_stage: null });
});

// Supply the evidence prerequisites independently of the state-machine tests;
// those tests exercise every edge, including correction and same-state no-ops.
function supplyDeliveryEvidence(id) {
  call("update_brief", { id, objective: "Export all entries" });
  call("set_criteria", { id, criteria: [{ text: "Preserve order" }] });
  call("add_report", { id, reports: [{ summary: "Implemented" }] }, "developer");
  call("add_result", { id, reports: [{ finding: "Ordered", verdict: "pass", ac_ids: ["AC-1"], evidence: "test.log" }] }, "tech_lead");
  for (const [index, stage] of ["pre_task_sync", "post_task_sync"].entries()) {
    const relative = `${discussionDir("roundtables", id)}/ROUNDTABLE-00${index + 1}.md`;
    fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
    fs.writeFileSync(path.join(dir, relative), "Reviewed.");
    updateWork(dir, id, item => item.references.push({ path: relative, sync_stage: stage, author: "product_manager", at: new Date().toISOString() }));
  }
}

test("creates all three kinds at permanent paths with valid work-specific routing and ancestry", () => {
  const scr = create({ kind: "scr", title: "Résumé: #1" });
  const first = create({ ...task, parent_id: scr.id, criteria: [{ text: "Quoted: 'a:b'\nSecond criterion." }] });
  const child = create({ kind: "subtask", title: "CSV tests", parent_id: first.id, slice: "qa" });
  expect(child).toMatchObject({ path: "nomadworks/scrs/SCR-001/tasks/SCR-001-T01/subtasks/SCR-001-T01.01/subtask.yaml", complexity: "standard", track: "technical", slice: "qa" });
  expect(create({ ...task, parent_id: scr.id }).id).toBe("SCR-001-T02");
  expect(create(task).id).toBe("TASK-001");
  expect(() => create({ ...task, kind: "subtask", parent_id: child.id })).toThrow(/parent task/);
  expect(() => create({ ...task, parent_id: "SCR-003" })).toThrow(/No SCR-003/);
  expect(() => create({ kind: "task", title: "Incomplete" })).toThrow(/complexity/);
  call("update_brief", { id: first.id, title: "Renamed" });
  expect(readWork(dir, first.id).criteria).toEqual([{ id: "AC-1", revision: 1, retired: false, text: "Quoted: 'a:b'\nSecond criterion." }]);
  expect(fs.existsSync(path.join(dir, first.path))).toBe(true);
});

test("allocation sees local branches and other worktrees; listing never does", () => {
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "base");
  git("switch", "-c", "archived");
  const scr = create({ kind: "scr", title: "Earlier" });
  const original = path.join(dir, scr.path);
  fs.renameSync(path.dirname(original), path.join(dir, "nomadworks/scrs/SCR-2024-01-15-042"));
  git("add", "nomadworks");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "archive");
  git("switch", "main");
  const other = path.join(root, "other checkout");
  git("worktree", "add", "--detach", other);
  fs.mkdirSync(path.join(other, "nomadworks/tasks/TASK-2026-12-07-075"), { recursive: true });
  fs.writeFileSync(path.join(other, "nomadworks/tasks/TASK-2026-12-07-075/task.yaml"), "");
  expect(create({ kind: "scr", title: "Today" }).id).toBe("SCR-043");
  expect(create(task).id).toBe("TASK-076");
  expect(call("list", {}).items).toHaveLength(2);
});

test("separate updates preserve prose and attributed evidence, references link only once", () => {
  const { id } = create(task);
  call("set_criteria", { id, criteria: [{ text: "Keep headers" }] }, "business_analyst");
  call("set_technical_plan", { id, text: "Stream" }, "technical_architect");
  call("set_execution_plan", { id, text: "Build then test" }, "workflow_runner");
  call("add_report", { id, reports: [{ summary: "CSV ready" }] }, "developer");
  call("add_result", { id, reports: [
    { finding: "Missing header", verdict: "fail" }, { finding: "Header present", verdict: "pass", evidence: "test.log" }
  ] }, "qa_engineer");
  call("add_review", { id, reports: [{ finding: "Readable", verdict: "good" }] }, "ui_ux_designer");
  call("record_decision", { id, decision: "Use CSV", reason: "PO request", decided_by: "Product Owner" }, "business_analyst");
  for (let i = 0; i < 2; i++) call("add_reference", { id, path: "discussions/table.md" });
  call("add_note", { id, text: "reviewed" }, "roundtable_host");
  const item = readWork(dir, id);
  expect(item.technical_plan).toBe("Stream");
  expect(item.execution_plan).toBe("Build then test");
  const stamp = author => ({ author, at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
  expect(item.implementation_reports).toEqual([{ ...stamp("developer"), summary: "CSV ready" }]);
  expect(item.verification).toEqual([
    { ...stamp("qa_engineer"), id: "F-1", criteria: [], finding: "Missing header", verdict: "fail" },
    { ...stamp("qa_engineer"), id: "F-2", criteria: [], finding: "Header present", verdict: "pass", evidence: "test.log" }
  ]);
  expect(item.visual_reviews).toEqual([{ ...stamp("ui_ux_designer"), finding: "Readable", verdict: "good" }]);
  expect(item.decisions).toEqual([{ ...stamp("business_analyst"), decision: "Use CSV", reason: "PO request",
    decided_by: "Product Owner" }]);
  expect(item.references).toHaveLength(1);
  expect(item.notes[0].author).toBe("roundtable_host");
  expect(call("get", { id, parts: ["criteria"] })).toMatchObject({ id, criteria: [{ id: "AC-1", text: "Keep headers", revision: 1, retired: false }] });
});

test("routing updates change only supplied fields and reject invalid edits without writing", () => {
  const parent = create(task);
  const child = create({ kind: "subtask", title: "Verify", parent_id: parent.id, slice: "qa" });
  for (const record of [parent, child]) {
    const before = readWork(dir, record.id);
    const change = args => call("update_routing", { id: record.id, ...args }, "technical_architect");
    change({ track: "investigation" });
    const expected = { ...before, track: "investigation" };
    expect(readWork(dir, record.id)).toEqual(expected);
    for (const invalid of [{}, { slice: "invalid" }, { kind: "scr" }]) {
      expect(() => change(invalid)).toThrow();
      expect(readWork(dir, record.id)).toEqual(expected);
    }
  }
  const scr = create({ kind: "scr", title: "Export spec" });
  expect(() => call("update_routing", { id: scr.id, slice: "docs" })).toThrow(/tasks and subtasks/);
});

test("closing or reopening a parent does not advance, close or reopen its subtasks", () => {
  const parent = create({ ...task, complexity: "tiny" });
  const child = create({ kind: "subtask", title: "Verify", parent_id: parent.id, slice: "qa" });
  const sibling = create({ kind: "subtask", title: "Docs", parent_id: parent.id, slice: "docs" });
  supplyDeliveryEvidence(parent.id);
  supplyDeliveryEvidence(child.id);
  const move = (id, to) => call("transition", { id, to, reason: "Lifecycle check" });
  const delivery = ["pre_task_sync", "ready", "in_progress", "in_verification", "post_task_sync", "awaiting_acceptance"];
  for (const stage of delivery) move(parent.id, stage);
  move(parent.id, "done");
  expect(call("list", { parent_id: parent.id, status: "todo" }).items.map(i => i.id)).toEqual([child.id, sibling.id]);
  for (const stage of delivery) move(child.id, stage);
  expect(() => call("transition", { id: child.id, to: "done" }, "workflow_runner")).toThrow(/Only PMA/);
  move(child.id, "done");
  move(parent.id, "in_verification");
  expect(readWork(dir, child.id)).toMatchObject({ parent_id: parent.id, status: "done", pma_disposition: "accepted" });
  expect(() => call("transition", { id: child.id, to: "in_progress" }, "workflow_runner")).toThrow(/Only PMA/);
  move(child.id, "in_progress");
  expect(call("get", { id: child.id, parts: ["all"] })).toMatchObject({
    status: "in_progress", pma_disposition: null, history: [...delivery, "done", "in_progress"].map(to =>
      expect.objectContaining({ author: "product_manager", reason: "Lifecycle check", to }))
  });
  expect(readWork(dir, parent.id).status).toBe("in_verification");
  expect(readWork(dir, sibling.id)).toMatchObject({ status: "todo", history: [] });
});

test("a competing process cannot overwrite an active writer; retry preserves both notes", () => {
  const { id } = create(task);
  const module = new URL("../src/work-tools.js", import.meta.url).href;
  const writer = `
    import { workTools } from ${JSON.stringify(module)};
    const [worktree, id] = process.argv.slice(1);
    try {
      workTools.nomadworks_work_update.execute({ id, operations: [{ action: "add_note", text: "second" }] }, { worktree, agent: "qa_engineer" });
      console.log("written");
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      console.log("locked");
    }
  `;
  const compete = () => execFileSync(process.execPath, ["--input-type=module", "-e", writer, dir, id], { encoding: "utf8" }).trim();
  updateWork(dir, id, item => {
    item.notes.push({ author: "developer", at: new Date().toISOString(), text: "first" });
    expect(compete()).toBe("locked");
    expect(readWork(dir, id).notes).toEqual([]); // uncommitted changes aren't visible
  });
  expect(compete()).toBe("written");
  expect(readWork(dir, id).notes.map(note => note.text)).toEqual(["first", "second"]);
});

test("bounded pagination filters by metadata with stable cursors", () => {
  for (let i = 0; i < 3; i++) create(task);
  call("assign", { id: "TASK-002", assigned_to: "developer" });
  const page = call("list", { query: "EXPORT", slice: "logic", limit: 2 });
  expect(page.next_cursor).toBe("TASK-002");
  expect(call("list", { cursor: page.next_cursor }).items.map(item => item.id)).toEqual(["TASK-003"]);
  expect(call("list", { assigned_to: "developer" }).items).toHaveLength(1);
  expect(() => call("list", { limit: 101 })).toThrow();
});

test("task state machine supports blocking, resuming, correction, acceptance and reopening in place", () => {
  const { id } = create({ ...task, complexity: "tiny" });
  supplyDeliveryEvidence(id);
  const move = to => call("transition", { id, to });
  expect(() => move("done")).toThrow(/Cannot transition/);
  for (const state of ["pre_task_sync", "blocked"]) move(state);
  expect(() => move("in_progress")).toThrow(/Cannot transition/);
  for (const state of ["pre_task_sync", "ready", "in_progress", "in_verification", "post_task_sync", "in_progress",
    "in_verification", "post_task_sync", "awaiting_acceptance", "done", "done"]) move(state);
  expect(readWork(dir, id).history.filter(event => event.to === "done")).toHaveLength(1);
  expect(readWork(dir, id).pma_disposition).toBe("accepted");
  move("in_progress");
  expect(readWork(dir, id).pma_disposition).toBeNull();
  move("abandoned");
  expect(readWork(dir, id).pma_disposition).toBe("abandoned");
});

test("SCR transitions use their own lifecycle; the runner can mark delivery implemented only", () => {
  const { id } = create({ kind: "scr", title: "Spec" });
  const move = (to, agent) => call("transition_scr", { id, to, reason: "PO decision" }, agent);
  expect(() => move("approved")).toThrow(/Cannot transition/);
  move("review", "business_analyst");
  expect(() => move("approved", "workflow_runner")).toThrow(/only mark/);
  move("approved", "business_analyst");
  move("implemented", "workflow_runner");
  expect(readWork(dir, id).history[1].reason).toBe("PO decision");
});

const taskTransitions = {
  todo: ["pre_task_sync", "blocked", "abandoned"],
  pre_task_sync: ["ready", "blocked", "abandoned"],
  ready: ["in_progress", "blocked", "abandoned"],
  in_progress: ["in_verification", "blocked", "abandoned"],
  in_verification: ["post_task_sync", "in_progress", "blocked", "abandoned"],
  post_task_sync: ["awaiting_acceptance", "in_verification", "in_progress", "blocked", "abandoned"],
  awaiting_acceptance: ["done", "in_verification", "in_progress", "blocked", "abandoned"],
  blocked: ["in_verification", "abandoned"], // seeded below as blocked during verification
  done: ["todo", "pre_task_sync", "in_progress", "in_verification"],
  abandoned: ["todo", "pre_task_sync", "in_progress", "in_verification"]
};

test.each(Object.keys(taskTransitions))("task transitions from %s obey stage and role boundaries", from => {
  const { id, path: relative } = create({ ...task, complexity: "tiny" });
  supplyDeliveryEvidence(id);
  const file = path.join(dir, relative);
  const disposition = { done: "accepted", abandoned: "abandoned" };
  const original = YAML.stringify({ ...readWork(dir, id), status: from, pma_disposition: disposition[from] ?? null,
    blocked_from: from === "blocked" ? "in_verification" : null });
  for (const agent of ["product_manager", "workflow_runner"]) {
    for (const to of Object.keys(taskTransitions)) {
      fs.writeFileSync(file, original);
      const move = () => call("transition", { id, to, reason: "Reviewed" }, agent);
      if (from === to) {
        expect(move().status).toBe(from);
        expect(fs.readFileSync(file, "utf8")).toBe(original);
      } else if (!taskTransitions[from].includes(to) || (agent === "workflow_runner" && (disposition[from] || disposition[to]))) {
        expect(move).toThrow();
        expect(fs.readFileSync(file, "utf8")).toBe(original);
      } else {
        expect(move().status).toBe(to);
        expect(readWork(dir, id)).toMatchObject({ status: to, pma_disposition: disposition[to] ?? null,
          blocked_from: to === "blocked" ? from : null,
          history: [{ author: agent, from, to, reason: "Reviewed" }] });
      }
    }
  }
});

const scrTransitions = { proposed: ["review"], review: ["proposed", "approved"], approved: ["review", "implemented"], implemented: [] };

test.each(Object.keys(scrTransitions))("SCR transitions from %s obey stage and role boundaries", from => {
  const { id, path: relative } = create({ kind: "scr", title: "Export proposal" });
  const file = path.join(dir, relative);
  const original = YAML.stringify({ ...readWork(dir, id), status: from });
  for (const agent of ["business_analyst", "product_manager", "workflow_runner"]) {
    for (const to of Object.keys(scrTransitions)) {
      fs.writeFileSync(file, original);
      const move = () => call("transition_scr", { id, to, reason: "Reviewed" }, agent);
      if ((agent === "workflow_runner" && to !== "implemented") || (from !== to && !scrTransitions[from].includes(to))) {
        expect(move).toThrow();
        expect(fs.readFileSync(file, "utf8")).toBe(original);
      } else if (from === to) {
        expect(move().status).toBe(from);
        expect(fs.readFileSync(file, "utf8")).toBe(original);
      } else {
        move();
        expect(readWork(dir, id)).toMatchObject({ status: to, history: [{ from, to, author: agent, reason: "Reviewed" }] });
      }
    }
  }
});

test("invalid YAML, schema, identity, symlinks and concurrent writes cannot overwrite work", async () => {
  const { id, path: relative } = create(task);
  const file = path.join(dir, relative);
  const item = readWork(dir, id);
  const original = fs.readFileSync(file, "utf8");
  const note = () => call("add_note", { id, text: "Hello" });
  fs.writeFileSync(`${file}.lock`, "busy");
  expect(note).toThrow(/EEXIST/);
  expect(fs.readFileSync(file, "utf8")).toBe(original);
  fs.unlinkSync(`${file}.lock`);
  for (const invalid of ["id: [", YAML.stringify({ ...item, id: "TASK-005" }), YAML.stringify({ ...item, criteria: "invalid" }),
    YAML.stringify({ ...item, schema_version: 9 }), YAML.stringify({ ...item, unknown: true })]) {
    fs.writeFileSync(file, invalid);
    expect(note).toThrow(/Invalid work item/);
    expect(fs.readFileSync(file, "utf8")).toBe(invalid);
  }
  fs.writeFileSync(path.join(dir, "codemap.yml"), "scope: repo\n");
  expect((await nomadworks_validate_logic(dir)).errors.join(" ")).toContain("Invalid work item");
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(dir, "codemap.yml"), file);
  expect(note).toThrow(/regular work file/);
  expect(() => call("get", { id: "../TASK-001" })).toThrow();
});
