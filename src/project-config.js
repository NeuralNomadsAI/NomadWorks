import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { applyEdits, modify, parse } from "jsonc-parser";

const minimumRunnerDepth = 3; // PMA → Workflow Runner → round-table host → specialist

export function ensureWorkflowIgnores(root) {
  const file = path.join(root, ".gitignore");
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error(`Expected a regular .gitignore file in ${root}`);
  const content = stat ? fs.readFileSync(file, "utf8") : "";
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const rules = new Set(content.split(/\r?\n/).map(line => line.replace(/^\//, "")));
  const missing = [".nomadworks/runtime/", "nomadworks/**/evidence/"].filter(rule => !rules.has(rule));
  if (missing.length) fs.appendFileSync(file,
    (content && !content.endsWith("\n") ? eol : "") + missing.join(eol) + eol);
}

// OpenCode takes the entire experimental block from the highest-priority
// document defining it. Edit that project document rather than shadowing it.
export function ensureRunnerDepth(root, directory = root) {
  const dirs = [root];
  const relative = path.relative(root, directory);
  if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
    for (const segment of relative.split(path.sep)) dirs.push(path.join(dirs.at(-1), segment));
  }
  let target, fallback;
  for (const hidden of ["", ".opencode"]) {
    for (const dir of dirs) {
      for (const name of ["opencode.json", "opencode.jsonc"]) {
        const file = path.join(dir, hidden, name);
        if (!fs.existsSync(file)) continue;
        const original = fs.readFileSync(file, "utf8");
        const errors = [];
        const config = parse(original, errors, { allowTrailingComma: true });
        if (errors.length || !config || Array.isArray(config) || typeof config !== "object") {
          throw new Error(`Cannot set runner depth: invalid configuration in ${file}`);
        }
        const candidate = { file, original, config };
        if (dir === root && !hidden) fallback = candidate;
        if (Object.hasOwn(config, "experimental")) target = candidate;
      }
    }
  }
  const { file, original, config } = target ?? fallback ?? {
    file: path.join(root, "opencode.jsonc"), original: '{\n  "$schema": "https://opencode.ai/config.json"\n}\n', config: {}
  };
  if (config.experimental !== undefined && (!config.experimental || Array.isArray(config.experimental) || typeof config.experimental !== "object")) {
    throw new Error(`Cannot edit non-object experimental block in ${file}`);
  }
  const depth = config.experimental?.subagent_depth;
  if (Number.isInteger(depth) && depth >= minimumRunnerDepth) return;
  const text = applyEdits(original, modify(original, ["experimental", "subagent_depth"], minimumRunnerDepth, {
    formattingOptions: { insertSpaces: !/^\t/m.test(original), tabSize: 2, eol: original.includes("\r\n") ? "\r\n" : "\n" }
  }));
  if (!target && !fallback) {
    fs.writeFileSync(file, text, { flag: "wx" });
    return;
  }
  const dest = fs.realpathSync(file);
  const tmp = `${dest}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode: fs.statSync(dest).mode, flag: "wx" });
    if (fs.readFileSync(dest, "utf8") !== original) throw new Error(`Configuration changed during depth update: ${file}`);
    fs.renameSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
