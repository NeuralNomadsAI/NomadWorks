import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeEach, afterEach, expect, test } from "@jest/globals";
import YAML from "yaml";
import { workTools } from "../src/work-tools.js";
import { readWork, updateWork } from "../src/work-artifacts.js";
import { nomadworks_validate_logic } from "../src/validate_logic.js";

let root, dir;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "work-items-")));
  dir = path.join(root, "repo");
  fs.mkdirSync(dir);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function call(name, args, agent = "product_manager") {
  return JSON.parse(workTools[`nomadworks_work_${name}`].execute(args, { agent, worktree: dir }));
}
const task = { kind: "task", title: "Export", complexity: "standard", track: "implementation", slice: "logic" };
const create = args => call("define_create", args);

test("creates all three kinds at permanent paths with valid work-specific routing and ancestry", () => {
  const scr = create({ kind: "scr", title: "Résumé: #1" });
  const first = create({ ...task, parent_id: scr.id, criteria: "Quoted: 'a:b'\nSecond criterion." });
  const child = create({ kind: "subtask", title: "CSV tests", parent_id: first.id, slice: "qa" });
  expect(child).toMatchObject({ path: "work/subtasks/SCR-001-T01.01.yaml", complexity: "standard", track: "implementation", slice: "qa" });
  expect(create({ ...task, parent_id: scr.id }).id).toBe("SCR-001-T02");
  expect(create(task).id).toBe("TASK-001");
  expect(() => create({ ...task, kind: "subtask", parent_id: child.id })).toThrow(/parent task/);
  expect(() => create({ ...task, parent_id: "SCR-003" })).toThrow(/No SCR-003/);
  expect(() => create({ kind: "task", title: "Incomplete" })).toThrow(/complexity/);
  call("define_update_brief", { id: first.id, title: "Renamed" });
  expect(readWork(dir, first.id).criteria).toBe("Quoted: 'a:b'\nSecond criterion.");
  expect(fs.existsSync(path.join(dir, first.path))).toBe(true);
});

test("allocation sees local branches and other worktrees; listing never does", () => {
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "base");
  git("switch", "-c", "archived");
  const scr = create({ kind: "scr", title: "Earlier" });
  const original = path.join(dir, scr.path);
  fs.renameSync(original, path.join(path.dirname(original), "SCR-2024-01-15-042.yaml"));
  git("add", "work");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "archive");
  git("switch", "main");
  const other = path.join(root, "other checkout");
  git("worktree", "add", "--detach", other);
  fs.mkdirSync(path.join(other, "work/tasks"), { recursive: true });
  fs.writeFileSync(path.join(other, "work/tasks/TASK-2026-12-07-075.yaml"), "");
  expect(create({ kind: "scr", title: "Today" }).id).toBe("SCR-043");
  expect(create(task).id).toBe("TASK-076");
  expect(call("common_list", {}).items).toHaveLength(2);
});

test("separate updates preserve prose and attributed evidence, references link only once", () => {
  const { id } = create(task);
  call("define_set_criteria", { id, text: "AC-1: Keep headers" }, "business_analyst");
  call("design_set_technical_plan", { id, text: "Stream" }, "technical_architect");
  call("coordinate_set_execution_plan", { id, text: "Build then test" }, "workflow_runner");
  call("implement_add_report", { id, summary: "CSV ready" }, "developer");
  call("verify_add_result", { id, finding: "Missing header", verdict: "fail" }, "qa_engineer");
  call("verify_add_result", { id, finding: "Header present", verdict: "pass", evidence: "test.log" }, "qa_engineer");
  call("visual_add_review", { id, finding: "Readable", verdict: "good" }, "ui_ux_designer");
  call("decision_record", { id, decision: "Use CSV", reason: "PO request", decided_by: "Product Owner" }, "business_analyst");
  for (let i = 0; i < 2; i++) call("common_add_reference", { id, path: "discussions/table.md" });
  call("common_add_note", { id, text: "reviewed" }, "roundtable_host");
  const item = readWork(dir, id);
  expect(item.technical_plan).toBe("Stream");
  expect(item.execution_plan).toBe("Build then test");
  const stamp = author => ({ author, at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
  expect(item.implementation_reports).toEqual([{ ...stamp("developer"), summary: "CSV ready" }]);
  expect(item.verification).toEqual([
    { ...stamp("qa_engineer"), finding: "Missing header", verdict: "fail" },
    { ...stamp("qa_engineer"), finding: "Header present", verdict: "pass", evidence: "test.log" }
  ]);
  expect(item.visual_reviews).toEqual([{ ...stamp("ui_ux_designer"), finding: "Readable", verdict: "good" }]);
  expect(item.decisions).toEqual([{ ...stamp("business_analyst"), decision: "Use CSV", reason: "PO request",
    decided_by: "Product Owner" }]);
  expect(item.references).toHaveLength(1);
  expect(item.notes[0].author).toBe("roundtable_host");
  expect(call("common_get", { id, parts: ["criteria"] })).toEqual({ id, criteria: "AC-1: Keep headers" });
});

test("routing updates change only supplied fields and reject invalid edits without writing", () => {
  const parent = create(task);
  const child = create({ kind: "subtask", title: "Verify", parent_id: parent.id, slice: "qa" });
  for (const record of [parent, child]) {
    const before = readWork(dir, record.id);
    const change = args => call("define_update_routing", { id: record.id, ...args }, "technical_architect");
    change({ track: "investigation" });
    const expected = { ...before, track: "investigation" };
    expect(readWork(dir, record.id)).toEqual(expected);
    for (const invalid of [{}, { slice: "invalid" }, { kind: "scr" }]) {
      expect(() => change(invalid)).toThrow();
      expect(readWork(dir, record.id)).toEqual(expected);
    }
  }
  const scr = create({ kind: "scr", title: "Export spec" });
  expect(() => call("define_update_routing", { id: scr.id, slice: "docs" })).toThrow(/tasks and subtasks/);
});

test("closing or reopening a parent does not advance, close or reopen its subtasks", () => {
  const parent = create(task);
  const child = create({ kind: "subtask", title: "Verify", parent_id: parent.id, slice: "qa" });
  const sibling = create({ kind: "subtask", title: "Docs", parent_id: parent.id, slice: "docs" });
  const move = (id, to) => call("coordinate_transition_task", { id, to, reason: "Lifecycle check" });
  const delivery = ["pre_task_sync", "ready", "in_progress", "in_verification", "post_task_sync", "awaiting_acceptance"];
  for (const stage of delivery) move(parent.id, stage);
  move(parent.id, "done");
  expect(call("common_list", { parent_id: parent.id, status: "todo" }).items.map(i => i.id)).toEqual([child.id, sibling.id]);
  for (const stage of delivery) move(child.id, stage);
  expect(() => call("coordinate_transition_task", { id: child.id, to: "done" }, "workflow_runner")).toThrow(/Only PMA/);
  move(child.id, "done");
  move(parent.id, "in_verification");
  expect(readWork(dir, child.id)).toMatchObject({ parent_id: parent.id, status: "done", pma_disposition: "accepted" });
  expect(() => call("coordinate_transition_task", { id: child.id, to: "in_progress" }, "workflow_runner")).toThrow(/Only PMA/);
  move(child.id, "in_progress");
  expect(call("common_get", { id: child.id, parts: ["all"] })).toMatchObject({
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
      workTools.nomadworks_work_common_add_note.execute({ id, text: "second" }, { worktree, agent: "qa_engineer" });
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
  call("coordinate_assign", { id: "TASK-002", assigned_to: "developer" });
  const page = call("common_list", { query: "EXPORT", slice: "logic", limit: 2 });
  expect(page.next_cursor).toBe("TASK-002");
  expect(call("common_list", { cursor: page.next_cursor }).items.map(item => item.id)).toEqual(["TASK-003"]);
  expect(call("common_list", { assigned_to: "developer" }).items).toHaveLength(1);
  expect(() => call("common_list", { limit: 101 })).toThrow();
});

test("task state machine supports blocking, resuming, correction, acceptance and reopening in place", () => {
  const { id } = create(task);
  const move = to => call("coordinate_transition_task", { id, to });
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
  const move = (to, agent) => call("scr_transition", { id, to, reason: "PO decision" }, agent);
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
  const { id, path: relative } = create(task);
  const file = path.join(dir, relative);
  const disposition = { done: "accepted", abandoned: "abandoned" };
  const original = YAML.stringify({ ...readWork(dir, id), status: from, pma_disposition: disposition[from] ?? null,
    blocked_from: from === "blocked" ? "in_verification" : null });
  for (const agent of ["product_manager", "workflow_runner"]) {
    for (const to of Object.keys(taskTransitions)) {
      fs.writeFileSync(file, original);
      const move = () => call("coordinate_transition_task", { id, to, reason: "Reviewed" }, agent);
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
      const move = () => call("scr_transition", { id, to, reason: "Reviewed" }, agent);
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
  const note = () => call("common_add_note", { id, text: "Hello" });
  fs.writeFileSync(`${file}.lock`, "busy");
  expect(note).toThrow(/EEXIST/);
  expect(fs.readFileSync(file, "utf8")).toBe(original);
  fs.unlinkSync(`${file}.lock`);
  for (const invalid of ["id: [", YAML.stringify({ ...item, id: "TASK-005" }), YAML.stringify({ ...item, criteria: [] }),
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
  expect(() => call("common_get", { id: "../TASK-001" })).toThrow();
});
