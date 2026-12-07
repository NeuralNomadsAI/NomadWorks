import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, expect, jest, test } from "@jest/globals";
import YAML from "yaml";
import { isPass, nextTurn, roundtables } from "../src/roundtable.js";

const marker = "nomadworks_roundtable_nothing_further_to_add";
const participants = ["tech_lead", "qa_engineer"];
const call = { agent: "product_manager", sessionID: "pma", progress: async () => {} };
const hostCall = { agent: "roundtable_host", sessionID: "host" };
const start = { action: "start", topic: "Review export", participants };
const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "roundtable-"));
  dirs.push(dir);
  const get = jest.fn(async () => ({ outcome: "failed", time: { busy: 1, idle: 2 } }));
  const permission = jest.fn();
  const launch = jest.fn(async (input, { progress }) => {
    await progress({ sessionID: input.agent === "roundtable_host" ? "host" : input.agent });
    return { content: `completed: <subagent example="1">\n[Agent Message] From: ${input.agent} To: roundtable_host\nReply from ${input.agent}\n</subagent>` };
  });
  const ctx = { session: { get, context: jest.fn() }, permission: { assert: permission },
    tool: { list: async () => [{ id: "subagent", execute: launch }] } };
  const catalog = () => Object.fromEntries([...participants, "roundtable_host"].map(name => [name, { mode: "subagent" }]));
  const load = () => roundtables(ctx, dir, { inBackground: (_, run) => run() }, catalog);
  const read = id => YAML.parse(fs.readFileSync(path.join(dir, `.nomadworks/runtime/roundtables/${id}.yaml`), "utf8"));
  return { dir, ctx, load, read, permission, launch, get };
}

test("checks the entire body independently of a valid speaker's signature", () => {
  const signed = "[Agent Message] From: tech_lead To: roundtable_host\r\n";
  expect(isPass(` ${signed}\n${marker} \n`, "tech_lead")).toBe(true);
  expect(isPass(`${signed}Still blocked.\n${marker}`, "tech_lead")).toBe(false);
  expect(isPass(marker.toUpperCase(), "tech_lead")).toBe(false);
  expect(isPass("", "tech_lead")).toBe(false);
});

test("an opening round of passes always invites a second round", () => {
  const turns = participants.map(agent => ({ agent, reply: marker }));
  expect(nextTurn({ participants, turns })).toEqual({ round: 2, position: 1, agent: "tech_lead" });
  expect(nextTurn({ participants, turns: [...turns, ...turns] })).toBeNull();
});

test("five-round limit, same native participants, incremental prompts and verified summary", async () => {
  const f = fixture();
  const table = f.load();
  const id = await table.start(start, call);
  expect(id).toBe("ROUNDTABLE-001");
  expect(f.permission).toHaveBeenCalledTimes(2);
  await expect(table.hostStep({ id }, { ...hostCall, sessionID: "other" })).rejects.toThrow(/Only this/);
  expect(await table.hostStep({ id }, hostCall)).toContain("Five-round limit reached");
  const turns = f.launch.mock.calls.slice(1).map(([input]) => input);
  expect(turns).toHaveLength(10);
  expect(turns[0].prompt).toContain("No earlier contributions");
  expect(turns[1].prompt).toContain("Reply from tech_lead");
  expect(turns[2].sessionID).toBe("tech_lead");
  expect(turns[2].prompt).toContain("Reply from qa_engineer");
  expect(turns[2].prompt).not.toContain("Reply from tech_lead");
  expect(turns[8].prompt).toContain("There will be no further rounds");
  const summary = "# Summary\nNo consensus.";
  expect(await table.hostStep({ id, summary }, hostCall)).toContain("completed");
  const state = f.read(id);
  expect(state.phase).toBe("complete");
  expect(fs.readFileSync(path.join(f.dir, state.summaryPath), "utf8")).toBe(summary);
  await expect(table.start({ action: "resume", resume_id: id }, call)).rejects.toThrow(/completed/);
  // Process stopped after publishing the file but before marking it complete.
  fs.writeFileSync(path.join(f.dir, `.nomadworks/runtime/roundtables/${id}.yaml`), YAML.stringify({ ...state, phase: "summary" }));
  const count = f.launch.mock.calls.length;
  expect(await f.load().hostStep({ id }, hostCall)).toContain("completed");
  expect(f.launch).toHaveBeenCalledTimes(count);
});

test("simultaneous starts allocate distinct IDs without reusing a published summary", async () => {
  const f = fixture();
  const published = path.join(f.dir, "tasks/discussions/roundtables");
  fs.mkdirSync(published, { recursive: true });
  fs.writeFileSync(path.join(published, "ROUNDTABLE-099.md"), "# Earlier table");
  const table = f.load();
  const ids = await Promise.all([table.start(start, call), table.start(start, call)]);
  expect(ids.sort()).toEqual(["ROUNDTABLE-100", "ROUNDTABLE-101"]);
});

test("an interrupted attempt is recovered by turn reference without reusing a previous answer", async () => {
  const f = fixture();
  const table = f.load();
  const id = await table.start(start, call);
  f.launch.mockImplementationOnce(async (_, { progress }) => {
    await progress({ sessionID: "tech_lead" });
    return { content: "error: stream lost" };
  });
  expect(await table.hostStep({ id }, hostCall)).toContain('"resume_id"');
  const { pending } = f.read(id);
  f.get.mockResolvedValue({ outcome: "succeeded", time: { busy: 1, idle: 2 } });
  f.ctx.session.context.mockResolvedValue([
    { type: "assistant", time: { completed: 1 }, content: [{ type: "text", text: "Wrong old answer" }] },
    { type: "user", text: `Turn reference: ${pending.key}\n\nReview` },
    { type: "assistant", time: { completed: 2 }, content: [{ type: "text", text: "Recovered answer" }] }
  ]);
  const restarted = f.load();
  expect(await restarted.start({ action: "resume", resume_id: id }, call)).toBe(id);
  expect(f.launch.mock.lastCall[0].sessionID).toBe("host");
  await restarted.hostStep({ id }, hostCall);
  expect(f.read(id).turns[0].reply).toBe("Recovered answer");
  expect(f.launch.mock.calls[3][0].agent).toBe("qa_engineer");
  const calls = f.launch.mock.calls.length;
  await restarted.hostStep({ id }, hostCall);
  expect(f.launch).toHaveBeenCalledTimes(calls); // summary retry never repeats the discussion
});

test("rejects conflicting parameters, unavailable participants, unauthorized launches and live resumes", async () => {
  const f = fixture();
  const table = f.load();
  await expect(table.start({ ...start, resume_id: "ROUNDTABLE-050" }, call)).rejects.toThrow(/without an ID/);
  await expect(table.start({ ...start, participants: ["tech_lead", "unknown"] }, call)).rejects.toThrow(/Unavailable/);
  f.permission.mockRejectedValueOnce(new Error("denied"));
  await expect(table.start(start, call)).rejects.toThrow("denied");
  expect(f.launch).not.toHaveBeenCalled();
  const id = await table.start(start, call);
  f.get.mockResolvedValue({ time: { busy: 3, idle: 2 } });
  await expect(table.start({ action: "resume", resume_id: id }, call)).rejects.toThrow(/active/);
  expect(f.launch).toHaveBeenCalledTimes(1);
});
