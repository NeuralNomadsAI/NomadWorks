import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@jest/globals";
import { createWork, updateWork } from "../src/work-artifacts.js";
import { workflowOwnership } from "../src/workflow.js";

test("technical runners, including standalone QA, wait for PMA disposition and a quiet family", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomadworks-owner-")));
  try {
    const owner = workflowOwnership(dir);
    const task = { kind: "task", title: "Test", track: "technical", complexity: "standard", slice: "logic" };
    const one = createWork(dir, task);
    const two = createWork(dir, { ...task, title: "Retest export and add coverage if needed", slice: "qa" });
    let busy = true;
    const ctx = { session: {
      get: async ({ sessionID }) => ({ time: { idle: 2, busy: sessionID === "leaf" && busy ? 3 : 1 } }),
      list: async ({ parentID }) => ({ data: parentID === "runner" ? [{ id: "leaf" }] : [] })
    } };
    const event = n => ({ tool: "subagent", id: n, agent: "product_manager", sessionID: "pma", input: { prompt: `Task ID: ${n}` } });
    await owner.before(event(one.id), ctx);
    owner.after({ ...event(one.id), status: "completed", result: { metadata: { sessionID: "runner" } } });
    await expect(owner.before(event(two.id), ctx)).rejects.toThrow(/reserved/);
    updateWork(dir, one.id, item => Object.assign(item, { status: "done", pma_disposition: "accepted" }));
    await expect(owner.before(event(two.id), ctx)).rejects.toThrow(/reserved/);
    busy = false;
    await owner.before(event(two.id), ctx);
    owner.after({ ...event(two.id), status: "error" });
    await owner.before(event(two.id), ctx); // failed launch rolled back
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});
