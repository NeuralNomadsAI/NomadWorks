import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@jest/globals";
import { workflowOwnership } from "../src/workflow.js";

test("new implementation waits for PMA disposition and a quiet family, including after archiving", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomadworks-owner-")));
  try {
    const owner = workflowOwnership(dir);
    const write = (relative, id, disposition) => {
      const file = path.join(dir, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `---\nid: ${id}\ntrack: implementation\npma_disposition: ${disposition}\n---\n`);
    };
    write("tasks/todo/one.md", "ONE", "null");
    write("tasks/todo/two.md", "TWO", "null");
    let busy = true;
    const ctx = { session: {
      get: async ({ sessionID }) => ({ time: { idle: 2, busy: sessionID === "leaf" && busy ? 3 : 1 } }),
      list: async ({ parentID }) => ({ data: parentID === "runner" ? [{ id: "leaf" }] : [] })
    } };
    const event = n => ({ tool: "subagent", id: n, agent: "product_manager", sessionID: "pma", input: { prompt: `Task File: tasks/todo/${n}.md` } });
    await owner.before(event("one"), ctx);
    owner.after({ ...event("one"), status: "completed", result: { metadata: { sessionID: "runner" } } });
    fs.unlinkSync(path.join(dir, "tasks/todo/one.md"));
    await expect(owner.before(event("two"), ctx)).rejects.toThrow(/reserved/);
    write("tasks/done/one.md", "ONE", "accepted");
    await expect(owner.before(event("two"), ctx)).rejects.toThrow(/reserved/);
    busy = false;
    await owner.before(event("two"), ctx);
    owner.after({ ...event("two"), status: "error" });
    await owner.before(event("two"), ctx); // failed launch rolled back
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});
