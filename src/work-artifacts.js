import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import YAML from "yaml";
import { kinds, validateWork } from "./work-schema.js";
import { directory, localIds, siblingIds, workPath, workFolder } from "./work-layout.js";
import { replaceCriteria } from "./work-verification.js";

function itemPath(root, id) {
  directory(root, workFolder(id));
  return path.join(root, workPath(id));
}

export function readWork(root, id) {
  const file = itemPath(root, id);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) throw new Error(`No ${id} in this checkout.`);
  if (!stat.isFile()) throw new Error(`Expected a regular work file: ${file}`);
  try {
    const item = YAML.parse(fs.readFileSync(file, "utf8"), { maxAliasCount: 0 });
    // Old v2 records keep their IDs and history. A read is side-effect free;
    // the next successful mutation writes the canonical spelling.
    if (item?.schema_version === 2 && item.track === "implementation") item.track = "technical";
    return validateWork(item, id);
  } catch (error) {
    throw new Error(`Invalid work item ${file}: ${error.message}`);
  }
}

// Only allocation looks outside the caller's checkout. Filenames encode the
// sequence, so visiting refs needs no checkouts, history walk or blob reads.
function* visibleIds(root, kind, parent) {
  yield* siblingIds(root, kind, parent);
  if (!fs.existsSync(path.join(root, ".git"))) return;
  const git = (...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024
  });
  const tips = new Set(git("for-each-ref", "--format=%(objectname)", "refs/heads").trim().split("\n").filter(Boolean));
  for (const field of git("worktree", "list", "--porcelain", "-z").split("\0")) {
    if (field.startsWith("HEAD ") && !/^HEAD 0+$/.test(field)) tips.add(field.slice(5));
    if (field.startsWith("worktree ")) {
      const checkout = field.slice(9);
      if (checkout !== root && fs.existsSync(checkout)) yield* siblingIds(checkout, kind, parent);
    }
  }
  const dir = `${parent ? workFolder(parent) : "nomadworks"}/${kind}s/`;
  for (const tip of tips) {
    for (const folder of git("ls-tree", "-d", "-z", "--name-only", tip, dir).split("\0")) {
      if (folder.startsWith(dir)) yield folder.slice(dir.length);
    }
  }
}

export function summary(item) {
  const { id, kind, title, status, parent_id, assigned_to, complexity, track, slice } = item;
  return { id, kind, title, status, parent_id, assigned_to, complexity, track, slice,
    path: workPath(id) };
}

export function createWork(root, args) {
  const { kind, title, parent_id = null } = args;
  const parent = parent_id ? readWork(root, parent_id) : null;
  if (kind === "subtask" && parent?.kind !== "task") throw new Error("A subtask requires a parent task.");
  if (kind === "task" && parent && parent.kind !== "scr") throw new Error("A task's parent must be an SCR.");
  if (kind === "scr" && parent) throw new Error("An SCR has no parent.");
  const prefix = parent ? `${parent.id}${kind === "subtask" ? "." : "-T"}` : `${kind.toUpperCase()}-`;
  let highest = 0n;
  for (const candidate of visibleIds(root, kind, parent_id)) {
    if (!candidate.startsWith(prefix)) continue;
    const suffix = candidate.slice(prefix.length);
    const match = /^(?:\d{4}-\d{2}-\d{2}-)?(\d+)$/.exec(suffix);
    if (match && BigInt(match[1]) > highest) highest = BigInt(match[1]);
  }
  const id = prefix + String(highest + 1n).padStart(parent ? 2 : 3, "0");
  const item = {
    schema_version: 2, id, kind, parent_id, title, status: kind === "scr" ? "proposed" : "todo",
    assigned_to: null, objective: args.objective ?? "", scope: args.scope ?? "", criteria: replaceCriteria([], args.criteria ?? []),
    technical_plan: "", execution_plan: "", notes: [], references: [], implementation_reports: [],
    verification: [], visual_reviews: [], decisions: [], history: []
  };
  if (kind !== "scr") {
    // No invented routing: tasks must supply all three; slices inherit
    // complexity and track, but specify their own work surface.
    Object.assign(item, { complexity: args.complexity ?? parent?.complexity, track: args.track ?? parent?.track,
      slice: args.slice, blocked_from: null, pma_disposition: null });
  } else if (args.complexity || args.track || args.slice) throw new Error("Routing is for tasks and subtasks.");
  validateWork(item, id);
  const collection = directory(root, path.posix.dirname(workFolder(id)), true);
  // Publish the complete folder in one rename. A concurrent creator cannot
  // replace a nonempty folder and readers cannot observe half a record.
  const tmp = fs.mkdtempSync(path.join(root, "nomadworks", ".create-"));
  try {
    fs.writeFileSync(path.join(tmp, `${kind}.yaml`), YAML.stringify(item), { flag: "wx" });
    fs.renameSync(tmp, path.join(collection, id));
  } finally {
    fs.rmSync(tmp, { force: true, recursive: true });
  }
  return { ...summary(item), criteria: item.criteria };
}

export function updateWork(root, id, edit, result = summary) {
  const file = itemPath(root, id);
  const lock = `${file}.lock`;
  const fd = fs.openSync(lock, "wx");
  let published = false;
  try {
    const item = readWork(root, id);
    if (edit(item) !== false) {
      validateWork(item, id);
      fs.writeFileSync(fd, YAML.stringify(item));
      fs.renameSync(lock, file);
      published = true;
    }
    return result(item);
  } finally {
    fs.closeSync(fd);
    // After rename another writer may already own the lock name.
    if (!published) fs.unlinkSync(lock);
  }
}

export function listWork(root, args) {
  const limit = args.limit ?? 20;
  const items = [];
  const ids = (args.kind ? [args.kind] : kinds).flatMap(kind => [...localIds(root, kind)]).sort();
  const query = args.query?.toLowerCase();
  for (const id of ids) {
    if (args.cursor && id <= args.cursor) continue;
    const item = readWork(root, id);
    if (["status", "parent_id", "assigned_to", "complexity", "track", "slice"].some(
      key => args[key] !== undefined && args[key] !== item[key])) continue;
    if (query && !`${id} ${item.title}`.toLowerCase().includes(query)) continue;
    if (items.length === limit) return { items, next_cursor: items.at(-1).id };
    items.push(summary(item));
  }
  return { items };
}
