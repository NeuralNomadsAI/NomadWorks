import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readWork } from "./work-artifacts.js";

// This file records task ownership, not execution status. Native child reports
// (including failure/cancellation) never release the worktree.
export function workflowOwnership(worktree) {
  const dir = path.join(worktree, ".nomadworks", "runtime");
  const file = path.join(dir, "implementation.json");
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  };
  const callKey = event => JSON.stringify([event.sessionID, event.messageID, event.id]);
  function closed(owner) {
    return ["accepted", "abandoned"].includes(readWork(worktree, owner.taskID).pma_disposition);
  }
  async function before(event, ctx) {
    if (event.agent !== "product_manager") throw new Error("Only PMA may delegate to Workflow Runner.");
    const owner = read();
    if (owner?.runner && owner.runner === event.input.sessionID && owner.parent === event.sessionID) {
      if (closed(owner)) throw new Error("Reopen the work item before resuming a closed implementation.");
      return;
    }
    const taskID = /^Task ID:[ \t]*(\S+)[ \t]*$/mi.exec(event.input.prompt)?.[1];
    if (!taskID) throw new Error("Include a separate 'Task ID: <id>' line in the Workflow Runner prompt.");
    const item = readWork(worktree, taskID);
    if (item.kind === "scr") throw new Error("Expected a task or subtask ID, not an SCR.");
    if (item.pma_disposition) throw new Error("Reopen the task before launching implementation.");
    // Even a technical retest can add tests: reserve before dispatch, not
    // after seeing which evidence the specialist ends up recording.
    if (item.track !== "technical") return;
    if (owner) {
      if (!owner.runner || !closed(owner) || !(await familyIdle(ctx, owner.runner))) {
        throw new Error(`Implementation reserved for ${owner.taskID}. PMA must review the task and its runner family must finish first.`);
      }
      // Another launch may have reclaimed this file during the family lookup.
      if (JSON.stringify(read()) !== JSON.stringify(owner)) throw new Error("Implementation ownership changed; retry launch.");
      fs.unlinkSync(file);
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ parent: event.sessionID, taskID, call: callKey(event) }), { flag: "wx" });
  }
  function after(event) {
    if (event.tool !== "subagent") return;
    const owner = read();
    if (!owner?.call || owner.call !== callKey(event)) return;
    if (event.status === "error") { fs.unlinkSync(file); return; }
    const runner = event.result?.metadata?.sessionID ?? event.result?.output?.sessionID;
    if (!runner) return; // Unconfirmed launch: do not release the checkout.
    const tmp = `${file}.${randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...owner, runner }));
    fs.renameSync(tmp, file);
  }
  return { before, after };
}

async function familyIdle(ctx, id) {
  const session = await ctx.session.get({ sessionID: id });
  if (!session?.time?.idle || session.time.busy > session.time.idle) return false;
  let cursor;
  do {
    const page = await ctx.session.list(cursor ? { cursor, limit: 100 } : { parentID: id, limit: 100 });
    for (const child of page.data) if (!(await familyIdle(ctx, child.id))) return false;
    cursor = page.cursor?.next;
  } while (cursor);
  return true;
}

// Old releases created independent roots. A quiet old runner may still own
// busy specialists, so inspect the whole family before admitting a new run.
export async function busyLegacyRunners(ctx, directory) {
  const sessions = new Map();
  let cursor;
  do {
    const page = await ctx.session.list(cursor ? { cursor, limit: 100 } : { directory, limit: 100 });
    for (const session of page.data) sessions.set(session.id, session);
    cursor = page.cursor?.next;
  } while (cursor);
  const roots = new Set();
  for (const session of sessions.values()) {
    if (!(session.time?.busy > (session.time?.idle ?? 0))) continue;
    let root = session;
    while (root?.parentID) root = sessions.get(root.parentID);
    const old = root?.metadata?.nomadworksWorkflow;
    if (old && (old.track ?? "implementation") === "implementation" && root.agent === "workflow_runner") roots.add(root.id);
  }
  return [...roots];
}
