import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "@jest/globals";
import { ensureRunnerDepth } from "../src/project-config.js";

const roots = [];
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomadworks-depth-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })));

test("edits the winning project experimental block, preserving comments, trailing commas, and higher depths", () => {
  const root = project();
  const base = path.join(root, "opencode.json");
  const config = path.join(root, ".opencode", "opencode.jsonc");
  fs.mkdirSync(path.dirname(config));
  fs.writeFileSync(base, '{"experimental":{"subagent_depth":1}}');
  const original = '{\r\n  // user preference\r\n  "experimental": {"todo": true, "subagent_depth": 1,},\r\n}\r\n';
  fs.writeFileSync(config, original);
  ensureRunnerDepth(root);
  expect(fs.readFileSync(config, "utf8")).toBe(original.replace(": 1", ": 2"));
  expect(JSON.parse(fs.readFileSync(base)).experimental.subagent_depth).toBe(1);
  const higher = original.replace(": 1", ": 4");
  fs.writeFileSync(config, higher);
  const inode = fs.statSync(config).ino;
  ensureRunnerDepth(root);
  expect(fs.readFileSync(config, "utf8")).toBe(higher);
  expect(fs.statSync(config).ino).toBe(inode);
});

test("does not replace a broken config or shadow it with a new file", () => {
  const root = project();
  const file = path.join(root, "opencode.json");
  fs.writeFileSync(file, '{"experimental":');
  expect(() => ensureRunnerDepth(root)).toThrow(/invalid configuration/);
  expect(fs.readFileSync(file, "utf8")).toBe('{"experimental":');
  expect(fs.existsSync(path.join(root, "opencode.jsonc"))).toBe(false);
});
