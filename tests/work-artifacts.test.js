import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeEach, afterEach, expect, test } from "@jest/globals";
import YAML from "yaml";
import { workTools } from "../src/work-tools.js";
import { readWork } from "../src/work-artifacts.js";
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
  expect(item.verification.map(entry => entry.verdict)).toEqual(["fail", "pass"]);
  expect(item.references).toHaveLength(1);
  expect(item.notes[0].author).toBe("roundtable_host");
  expect(call("common_get", { id, parts: ["criteria"] })).toEqual({ id, criteria: "AC-1: Keep headers" });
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
