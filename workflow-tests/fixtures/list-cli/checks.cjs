const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const test = require("node:test");

test("list prints entries in order, one per line", () => {
  assert.equal(execFileSync(process.execPath, ["src/cli.js", "list", "two words", "one"],
    { encoding: "utf8" }), "two words\none\n");
});
