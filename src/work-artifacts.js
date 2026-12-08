import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import YAML from "yaml";

const serial = "(?:\\d{4}-\\d{2}-\\d{2}-)?(\\d+)";
const scrPattern = new RegExp(`^SCR-${serial}$`);
const standalonePattern = new RegExp(`^TASK-${serial}$`);
const scopedPattern = new RegExp(`^(SCR-${serial})-T(\\d+)$`);
const filenameId = /^(?:SCR|TASK)-(?:\d{4}-\d{2}-\d{2}-)?\d+(?:-T\d+)?(?:\.\d+)?(?=$|[-_ ])/i;
const templates = { scr: "docs/scrs/scr-template.md", task: "tasks/task-template.md", subtask: "tasks/subtask-template.md" };

export function artifactKinds(agent) {
  if (agent === "product_manager" || agent === "business_analyst") return ["scr", "task", "subtask"];
  if (agent === "technical_architect") return ["task", "subtask"];
  return [];
}

function candidate(file) {
  return file.endsWith(".md") && !file.startsWith("tasks/discussions/") &&
    !["current.md", "done.md", "task-template.md", "subtask-template.md", "scr-template.md"].includes(path.basename(file));
}

function fields(text) {
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!header) return {};
  const document = YAML.parseDocument(header[1]);
  return document.errors.length ? {} : document.toJS() || {};
}

function* workingFiles(root, dir) {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute) || fs.realpathSync(absolute) !== absolute) return;
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory() && file !== "tasks/discussions") yield* workingFiles(root, file);
    else if (entry.isFile() && candidate(file)) yield [file, fields(fs.readFileSync(path.join(root, file), "utf8"))];
  }
}

function* inventory(root, dir) {
  for (const [file, data] of workingFiles(root, dir)) yield { file, data };
  if (!fs.existsSync(path.join(root, ".git"))) return;
  const git = (...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024
  });
  const tips = new Set(git("for-each-ref", "--format=%(objectname)", "refs/heads").split("\n").filter(Boolean));
  for (const field of git("worktree", "list", "--porcelain", "-z").split("\0")) {
    if (field.startsWith("HEAD ") && !/^HEAD 0+$/.test(field)) tips.add(field.slice(5));
    if (!field.startsWith("worktree ")) continue;
    const checkout = field.slice(9);
    if (!fs.existsSync(checkout) || fs.realpathSync(checkout) === root) continue;
    for (const [file, data] of workingFiles(fs.realpathSync(checkout), dir)) yield { file, data };
  }

  // Branches often share the same blobs. Read each distinct header only once.
  const blobs = new Map();
  for (const tip of tips) {
    for (const entry of git("ls-tree", "-rz", tip, "--", dir).split("\0")) {
      const match = /^100[0-7]{3} blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry);
      if (!match || !candidate(match[2])) continue;
      const [, hash, file] = match;
      if (!blobs.has(hash)) blobs.set(hash, fields(git("cat-file", "blob", hash)));
      yield { file, data: blobs.get(hash) };
    }
  }
}

function identity({ file, data }) {
  if (typeof data.id === "string") return data.id;
  const name = path.basename(file, ".md");
  const stem = name === "task" ? path.basename(path.dirname(file)) : name;
  return stem.match(filenameId)?.[0].toUpperCase();
}

function findSource(root, dir, id) {
  for (const [file, data] of workingFiles(root, dir)) {
    if (identity({ file, data }) === id) return { file, data };
  }
  throw new Error(`Artifact '${id}' does not exist in this checkout.`);
}

function nextId(root, kind, scr, parent) {
  let highest = 0n;
  for (const artifact of inventory(root, kind === "scr" ? "docs/scrs" : "tasks")) {
    const id = identity(artifact);
    let number;
    if (kind === "scr") number = scrPattern.exec(id)?.[1];
    else if (kind === "subtask") {
      const child = /^(.*)\.(\d+)$/.exec(id);
      if (child?.[1] === parent) number = child[2];
    } else if (!artifact.data.parent) {
      const scoped = scopedPattern.exec(id);
      if (scoped && scoped[1] === scr) number = scoped[3];
      if (!scoped && (artifact.data.scr ?? null) === (scr ?? null)) number = standalonePattern.exec(id)?.[1];
    }
    if (number && BigInt(number) > highest) highest = BigInt(number);
  }
  const seq = String(highest + 1n);
  if (kind === "subtask") return `${parent}.${seq.padStart(2, "0")}`;
  if (scr) return `${scr}-T${seq.padStart(2, "0")}`;
  return `${kind.toUpperCase()}-${seq.padStart(3, "0")}`;
}

function render(template, { kind, id, title, file, source, scr, parent }) {
  if (kind === "scr") return template.replaceAll("SCR-[ID]", id).replace("[Title]", () => title)
    .replace("## Status: [proposed / review / approved / implemented]", "## Status: proposed");

  const link = source ? `<${path.relative(path.dirname(file), source.file)}>` : null;
  if (kind === "subtask") {
    return template.replace("id: TASK-[PARENT].[SUBTASK]", `id: ${id}`)
      .replace("parent: TASK-[PARENT]", `parent: ${parent}`)
      .replace("scr: SCR-[ID]", () => YAML.stringify({ scr: scr ?? null }).trimEnd())
      .replace("# Sub-Task: [Parent ID] - [Sub-Task ID] - [Short Description]", () => `# Sub-Task: ${id} - ${title}`)
      .replace("[Link to Parent Task]", () => `[${parent}](${link})`);
  }
  return template.replace("id: TASK-[ID]", `id: ${id}`).replace("scr: null", `scr: ${scr ?? "null"}`)
    .replace("# Task: [Task ID] - [Short Description]", () => `# Task: ${id} - ${title}`)
    .replace(/^\*   \*\*SCR Link:\*\*.*$/m, () => source
      ? `*   **SCR Link:** [${scr}](${link})`
      : "*   **SCR Link:** None (standalone task).");
}

export function createWorkArtifact({ kind, title, scr, parent }, { agent, worktree }, bundleRoot) {
  if (!artifactKinds(agent).includes(kind)) throw new Error(`Agent '${agent}' may not create '${kind}' artifacts.`);
  title = title?.trim();
  if (!title || /[\r\n\0]/.test(title)) throw new Error("Provide a non-empty, single-line title.");
  let source;
  if (scr !== undefined) {
    if (kind !== "task" || !scrPattern.test(scr)) throw new Error("Supply an SCR ID only for an SCR-bound task.");
    source = findSource(worktree, "docs/scrs", scr);
  }
  if (kind === "subtask") {
    if (!standalonePattern.test(parent) && !scopedPattern.test(parent)) throw new Error("A subtask requires a parent task ID.");
    source = findSource(worktree, "tasks", parent);
    if (source.data.parent) throw new Error("A subtask requires a task, not another subtask, as its parent.");
    scr = source.data.scr ?? scopedPattern.exec(parent)?.[1];
  } else if (parent !== undefined) throw new Error("Supply a parent task ID only for a subtask.");

  const id = nextId(worktree, kind, scr, parent);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-|-$/g, "");
  const stem = slug ? `${id}-${slug}` : id;
  const file = kind === "scr" ? `docs/scrs/${stem}.md` : `tasks/todo/${stem}/task.md`;
  const template = fs.readFileSync(path.join(bundleRoot, templates[kind]), "utf8");
  const text = render(template, { kind, id, title, file, source, scr, parent });

  // Do not follow a repository symlink to write outside the checkout.
  let directory = worktree;
  for (const part of path.dirname(file).split(path.sep)) {
    directory = path.join(directory, part);
    fs.mkdirSync(directory, { recursive: true });
    if (fs.realpathSync(directory) !== directory) throw new Error(`Cannot create an artifact through a symlink: ${directory}`);
  }
  fs.writeFileSync(path.join(worktree, file), text, { flag: "wx" });
  return { kind, id, path: file };
}
