import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "@jest/globals";
import { createWorkArtifact } from "../src/work-artifacts.js";

const bundle = fileURLToPath(new URL("../", import.meta.url));
const roots = [];
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "work-artifacts-")));
  roots.push(root);
  const worktree = path.join(root, "repo");
  fs.mkdirSync(worktree);
  return {
    root, worktree,
    create: (kind, scr, parent) => createWorkArtifact({ kind, title: "New work", scr, parent }, { agent: "product_manager", worktree }, bundle),
    git: (...args) => execFileSync("git", args, { cwd: worktree, stdio: "pipe" }),
    write(relative, content = "") {
      const target = path.join(worktree, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
  };
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

test("counts committed branch-only and uncommitted worktree artifacts without allocating in either", () => {
  const f = fixture();
  f.git("init", "-b", "main");
  f.git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "base");
  f.git("switch", "-c", "archived");
  f.write("docs/scrs/done/archived-proposal.md", "---\nid: SCR-2025-01-01-098\n---\n");
  f.git("add", "docs");
  f.git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "proposal");
  f.git("switch", "main");
  const other = path.join(f.root, "other checkout");
  f.git("worktree", "add", "--detach", other);
  fs.mkdirSync(path.join(other, "tasks/done"), { recursive: true });
  fs.writeFileSync(path.join(other, "tasks/done/TASK-2026-12-07-045-prior.md"), "# Old task");
  fs.writeFileSync(path.join(other, "tasks/done/TASK-045.07-prior-slice.md"), "# Archived slice");
  f.write("tasks/done/TASK-045-duplicate.md");
  f.write("tasks/todo/TASK-800-bound.md", "---\nid: TASK-800\nscr: SCR-001\n---\n");
  expect(f.create("scr").id).toBe("SCR-099");
  expect(f.create("task").id).toBe("TASK-046");
  const subtask = f.create("subtask", undefined, "TASK-045");
  expect(subtask.id).toBe("TASK-045.08");
  expect(fs.readFileSync(path.join(f.worktree, subtask.path), "utf8")).toContain("scr: null\n");
  expect(() => f.create("task", "SCR-2025-01-01-098")).toThrow(/does not exist in this checkout/);
});

test("a subtask requires a local top-level task and inherits rather than accepts an SCR", () => {
  const f = fixture();
  const task = f.create("task");
  expect(() => f.create("subtask")).toThrow(/requires a parent task/);
  expect(() => f.create("subtask", undefined, "TASK-002")).toThrow(/does not exist/);
  expect(() => f.create("subtask", "SCR-001", task.id)).toThrow(/only for an SCR-bound task/);
  const subtask = f.create("subtask", undefined, task.id);
  expect(() => f.create("subtask", undefined, subtask.id)).toThrow(/requires a parent task/);
  expect(() => f.create("task", undefined, task.id)).toThrow(/only for a subtask/);
});
test("sequences tasks within their parent SCR, excluding subtasks and other scopes", () => {
  const f = fixture();
  f.write("docs/scrs/SCR-2024-10-01-007-older.md");
  f.write("docs/scrs/SCR-012-next.md");
  f.write("tasks/done/old/task.md", "---\nid: TASK-2023-01-02-021\nscr: SCR-2024-10-01-007\n---\n");
  f.write("tasks/done/TASK-099-subtask.md", "---\nid: TASK-099\nscr: SCR-2024-10-01-007\nparent: TASK-021\n---\n");
  expect(f.create("task", "SCR-2024-10-01-007").id).toBe("SCR-2024-10-01-007-T22");
  expect(f.create("task", "SCR-2024-10-01-007").id).toBe("SCR-2024-10-01-007-T23");
  expect(f.create("task", "SCR-012").id).toBe("SCR-012-T01");
  expect(f.create("task").id).toBe("TASK-001");
  expect(f.create("scr").id).toBe("SCR-013");
});

test("never overwrites an occupied target or creates through a symlink", () => {
  const f = fixture();
  const prior = "---\nid: SCR-000\n---\nKeep me";
  f.write("docs/scrs/SCR-001-new-work.md", prior);
  expect(() => f.create("scr")).toThrow(/EEXIST/);
  expect(fs.readFileSync(path.join(f.worktree, "docs/scrs/SCR-001-new-work.md"), "utf8")).toBe(prior);
  fs.symlinkSync(f.root, path.join(f.worktree, "tasks"));
  expect(() => f.create("task")).toThrow(/symlink/);
  expect(fs.existsSync(path.join(f.root, "todo"))).toBe(false);
});
