import fs from "node:fs";
import path from "node:path";
import { idKind, ids, workParentID } from "./work-schema.js";

export function workFolder(id) {
  const kind = idKind(id);
  const parent = workParentID(id);
  return `${parent ? workFolder(parent) : "nomadworks"}/${kind}s/${id}`;
}

export const workPath = id => `${workFolder(id)}/${idKind(id)}.yaml`;
export const discussionDir = (type, owner) => `${owner ? workFolder(owner) : "nomadworks"}/discussions/${type}`;

// Walk only structural directories. Never follow a symlink into another
// checkout or interpret evidence, discussions or arbitrary YAML as work.
export function directory(root, relative, create = false) {
  let dir = root;
  for (const part of relative.split("/")) {
    dir = path.join(dir, part);
    if (create) fs.mkdirSync(dir, { recursive: true });
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error(`Expected a directory, not a file or symlink: ${dir}`);
  }
  return dir;
}

export function* siblingIds(root, kind, parent, onInvalid) {
  const collection = `${parent ? workFolder(parent) : "nomadworks"}/${kind}s`;
  let entries;
  try {
    entries = fs.readdirSync(directory(root, collection), { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return;
    if (!onInvalid) throw error;
    onInvalid(parent ?? collection, error);
    return;
  }
  const pattern = new RegExp(ids[kind].pattern);
  for (const entry of entries) {
    const id = entry.name;
    if (entry.isFile() && !pattern.test(id) && !id.endsWith(".yaml")) continue;
    if (!entry.isDirectory() || !pattern.test(id) || workParentID(id) !== parent) {
      const error = new Error(`Unexpected work entry: ${collection}/${id}`);
      if (!onInvalid) throw error;
      onInvalid(id, error);
    } else yield id;
  }
}

export function* localIds(root, kind, parent = null, onInvalid) {
  if (kind === "subtask" && (!parent || idKind(parent) === "scr")) {
    for (const task of localIds(root, "task", parent, onInvalid)) {
      yield* siblingIds(root, kind, task, onInvalid);
    }
    return;
  }
  yield* siblingIds(root, kind, parent, onInvalid);
  if (kind === "task" && !parent) {
    for (const scr of siblingIds(root, "scr", null, onInvalid)) yield* siblingIds(root, kind, scr, onInvalid);
  }
}

export function* publishedSummaries(root, type) {
  function* files(owner) {
    const relative = discussionDir(type, owner);
    const dir = directory(root, relative);
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md")) yield `${relative}/${entry.name}`;
    }
  }
  yield* files();
  for (const kind of ["scr", "task", "subtask"]) {
    for (const owner of localIds(root, kind)) yield* files(owner);
  }
}
