import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, expect, jest, test } from "@jest/globals";
import YAML from "yaml";
import { isPass, nextTurn, roundtables } from "../src/roundtable.js";
import { createWork, readWork } from "../src/work-artifacts.js";
import { workTools } from "../src/work-tools.js";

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
  const ctx = { session: { get }, permission: { assert: permission },
    tool: { list: async () => [{ id: "subagent", execute: launch }] } };
  const catalog = () => Object.fromEntries([...participants, "roundtable_host"].map(name => [name, { mode: "subagent" }]));
  const load = () => roundtables(ctx, dir, { inBackground: (_, run) => run() }, catalog);
  const read = id => YAML.parse(fs.readFileSync(path.join(dir, `.nomadworks/runtime/roundtables/${id}.yaml`), "utf8"));
  return { dir, load, read, permission, launch, get };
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

test("six-round limit, same native participants, incremental prompts and verified summary", async () => {
  const f = fixture();
  const table = f.load();
  const id = await table.start(start, call);
  expect(id).toBe("ROUNDTABLE-001");
  expect(f.permission).toHaveBeenCalledTimes(2);
  await expect(table.hostStep({ id }, { ...hostCall, sessionID: "other" })).rejects.toThrow(/Only this/);
  expect(await table.hostStep({ id }, hostCall)).toContain("Round limit reached (6)");
  const turns = f.launch.mock.calls.slice(1).map(([input]) => input);
  expect(turns).toHaveLength(12);
  expect(turns[0].prompt).toContain("No earlier contributions");
  expect(turns[1].prompt).toContain("#### Turn 1 — tech_lead\n\n> [Agent Message] From: tech_lead To: roundtable_host\n> Reply from tech_lead");
  for (const input of turns.slice(0, 2)) expect(input.prompt).toContain(start.topic);
  for (const input of turns.slice(2)) {
    expect(input.prompt).not.toContain(start.topic);
    expect(input.prompt).not.toContain("Speaking order:");
    expect(input.prompt).toContain("## New specialist replies since your last turn");
  }
  expect(turns[2].sessionID).toBe("tech_lead");
  expect(turns[2].prompt).toContain("Reply from qa_engineer");
  expect(turns[2].prompt).not.toContain("Reply from tech_lead");
  expect(turns[8].prompt).not.toContain("There will be no further rounds");
  expect(turns[10].prompt).toContain("There will be no further rounds");
  const summary = "# Summary\nNo consensus.";
  expect(await table.hostStep({ id, summary }, hostCall)).toContain("completed");
  const state = f.read(id);
  expect(state.phase).toBe("complete");
  expect(fs.readFileSync(path.join(f.dir, state.summaryPath), "utf8")).toBe(
    `# ${id}\n\n- **Participants (speaking order):** tech_lead, qa_engineer\n- **Rounds:** 6\n- **Ended because:** Round limit reached (6).\n\n## Original brief\n\n${start.topic}\n\n## Outcome\n\n${summary}`);
  await expect(table.start({ action: "resume", resume_id: id }, call)).rejects.toThrow(/completed/);
  // Process stopped after publishing the file but before marking it complete.
  fs.writeFileSync(path.join(f.dir, `.nomadworks/runtime/roundtables/${id}.yaml`), YAML.stringify({ ...state, phase: "summary" }));
  const count = f.launch.mock.calls.length;
  expect(await f.load().hostStep({ id }, hostCall)).toContain("completed");
  expect(f.launch).toHaveBeenCalledTimes(count);
});

test("live questions reach every speaker next round despite passes, and appear in the summary", async () => {
  const f = fixture();
  const table = f.load();
  const id = await table.start(start, call);
  const add = question => f.load().start({ action: "add_question", roundtable_id: id, question }, call);
  const prompts = [];
  f.launch.mockImplementation(async (input, { progress }) => {
    prompts.push(input);
    if (prompts.length === 1) await add("Which formats?");
    await progress({ sessionID: input.agent });
    if (prompts.length === 2) await add("Which clients?");
    if (prompts.length === 4) expect(await add("Any risks?")).toContain("round 3");
    return { content: `completed: <subagent>\n${marker}\n</subagent>` };
  });
  const transcript = await table.hostStep({ id }, hostCall);
  expect(prompts).toHaveLength(6);
  for (const [index, { prompt, sessionID, agent }] of prompts.entries()) {
    if (index >= 2) expect(sessionID).toBe(agent);
    if (index === 2 || index === 3) expect(prompt).toMatch(/Which formats\?[\s\S]*Which clients\?/);
    else expect(prompt).not.toContain("Which");
    expect(prompt.includes("Any risks?")).toBe(index >= 4);
  }
  expect(transcript).toContain("Any risks?");
  await expect(add("Too late?")).rejects.toThrow(/open discussion/);
  await table.hostStep({ id, summary: "Still unresolved." }, hostCall);
  const document = fs.readFileSync(path.join(f.dir, f.read(id).summaryPath), "utf8");
  expect(document).toMatch(/Review export[\s\S]*Which formats\?[\s\S]*Which clients\?[\s\S]*Any risks\?[\s\S]*Still unresolved/);
  await expect(add("Again?")).rejects.toThrow(/open discussion/);
});

test("runner follow-up during the final turn survives interruption and extends the table once", async () => {
  const f = fixture();
  const runner = { ...call, agent: "workflow_runner", sessionID: "runner" };
  const table = f.load();
  const id = await table.start(start, runner);
  const add = { action: "add_question", roundtable_id: id, question: "What about legacy exports?" };
  await expect(table.start(add, call)).rejects.toThrow(/original caller/);
  await expect(table.start({ ...add, question: " " }, runner)).rejects.toThrow(/nonempty/);
  await expect(table.start({ ...add, topic: "Replace" }, runner)).rejects.toThrow(/requires only/);
  const launch = f.launch.getMockImplementation();
  f.launch.mockImplementation(async (input, context) => {
    if (input.prompt.includes("Round 6, turn 2")) {
      expect(await table.start(add, runner)).toContain("round 7");
      return { content: "error: interrupted" };
    }
    return launch(input, context);
  });
  expect(await table.hostStep({ id }, hostCall)).toContain("resume_id");
  f.launch.mockImplementation(launch);
  const restarted = f.load();
  await restarted.start({ action: "resume", resume_id: id }, runner);
  expect(await restarted.hostStep({ id }, hostCall)).toContain("Round limit reached (7)");
  expect(f.read(id).turns).toHaveLength(14);
  for (const [input] of f.launch.mock.calls.slice(-2)) {
    expect(input.prompt).toContain(add.question);
    expect(input.sessionID).toBe(input.agent);
  }
});

test("simultaneous starts allocate distinct IDs without reusing a published summary", async () => {
  const f = fixture();
  const published = path.join(f.dir, "nomadworks/tasks/TASK-024/discussions/roundtables");
  fs.mkdirSync(published, { recursive: true });
  fs.writeFileSync(path.join(published, "ROUNDTABLE-099.md"), "# Earlier table");
  const table = f.load();
  const ids = await Promise.all([table.start(start, call), table.start(start, call)]);
  expect(ids.sort()).toEqual(["ROUNDTABLE-100", "ROUNDTABLE-101"]);
});

test("resume retries the first unrecorded turn in the existing specialist session", async () => {
  const f = fixture();
  const table = f.load();
  const id = await table.start(start, call);
  f.launch.mockImplementationOnce(async (_, { progress }) => {
    await progress({ sessionID: "tech_lead" });
    return { content: "error: stream lost" };
  });
  expect(await table.hostStep({ id }, hostCall)).toContain('"resume_id"');
  expect(f.read(id).turns).toHaveLength(0);
  const restarted = f.load();
  expect(await restarted.start({ action: "resume", resume_id: id }, call)).toBe(id);
  expect(f.launch.mock.lastCall[0].sessionID).toBe("host");
  await restarted.hostStep({ id }, hostCall);
  expect(f.launch.mock.calls[3][0]).toMatchObject({ agent: "tech_lead", sessionID: "tech_lead" });
  expect(f.read(id).turns[0].reply).toContain("Reply from tech_lead");
  const calls = f.launch.mock.calls.length;
  await restarted.hostStep({ id }, hostCall);
  expect(f.launch).toHaveBeenCalledTimes(calls); // summary retry never repeats the discussion
});

test("rejects conflicting parameters, unavailable participants, unauthorized launches and live resumes", async () => {
  const f = fixture();
  const table = f.load();
  await expect(table.start(start, { ...call, agent: "developer" })).rejects.toThrow(/Only PMA or Workflow Runner/);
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

test("Workflow Runner can start and resume its own round table", async () => {
  const table = fixture().load();
  const runner = { ...call, agent: "workflow_runner", sessionID: "runner" };
  const id = await table.start(start, runner);
  const resume = { action: "resume", resume_id: id };
  await expect(table.start(resume, call)).rejects.toThrow(/original caller/);
  await expect(table.start(resume, runner)).resolves.toBe(id);
});

test("bound tables validate the exact work before launch and resume a failed link without replay or duplication", async () => {
  const f = fixture();
  const table = f.load();
  const task = createWork(f.dir, { kind: "task", title: "Export", complexity: "tiny", track: "technical", slice: "logic" });
  for (const work_id of ["TASK-900", "../TASK-001"]) {
    await expect(table.start({ ...start, work_id }, call)).rejects.toThrow();
  }
  expect(f.launch).not.toHaveBeenCalled();
  const id = await table.start({ ...start, work_id: task.id }, call);
  expect(f.read(id)).toMatchObject({ work_id: task.id, sync_stage: "pre_task_sync",
    summaryPath: `nomadworks/tasks/${task.id}/discussions/roundtables/${id}.md` });
  expect(readWork(f.dir, task.id).references).toEqual([]);
  await expect(table.start({ action: "resume", resume_id: id, work_id: task.id }, call)).rejects.toThrow(/only resume_id/);
  workTools.nomadworks_work_update.execute({ id: task.id, operations: [{ action: "transition", to: "pre_task_sync" }] }, { agent: "product_manager", worktree: f.dir });
  await table.hostStep({ id }, hostCall);
  const lock = path.join(f.dir, `${task.path}.lock`);
  fs.writeFileSync(lock, "");
  expect(await table.hostStep({ id, summary: "Agreed" }, hostCall)).toContain("resume_id");
  expect(f.read(id).phase).toBe("summary");
  const target = path.join(f.dir, f.read(id).summaryPath);
  const original = fs.readFileSync(target, "utf8");
  fs.unlinkSync(lock);
  fs.writeFileSync(target, "Independent edit");
  expect(await f.load().hostStep({ id }, hostCall)).toContain("resume_id");
  expect(readWork(f.dir, task.id).references).toEqual([]);
  fs.writeFileSync(target, original);
  await f.load().start({ action: "resume", resume_id: id }, call);
  const calls = f.launch.mock.calls.length;
  expect(await f.load().hostStep({ id }, hostCall)).toContain("completed");
  const state = f.read(id);
  fs.writeFileSync(path.join(f.dir, `.nomadworks/runtime/roundtables/${id}.yaml`), YAML.stringify({ ...state, phase: "summary" }));
  expect(await f.load().hostStep({ id }, hostCall)).toContain("completed");
  expect(f.launch).toHaveBeenCalledTimes(calls);
  expect(readWork(f.dir, task.id).references).toEqual([expect.objectContaining({
    path: state.summaryPath, sync_stage: "pre_task_sync", author: "product_manager"
  })]);
});
