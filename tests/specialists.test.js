import { expect, jest, test } from "@jest/globals";
import { specialistBarrier } from "../src/specialists.js";

function setup() {
  const lifetime = new AbortController();
  const childReady = Promise.withResolvers();
  let parent = "runner", target = "developer";
  const ctx = { session: {
    get: async ({ sessionID }) => ({
      runner: { id: "runner", agent: "workflow_runner", parentID: "pma" },
      deeper: { id: "deeper", agent: "custom_coordinator", parentID: "runner" },
      pma: { id: "pma", agent: "product_manager" },
      child: { id: "child", agent: target, parentID: parent, time: { busy: 1, idle: 2 }, permissions: [{ action: "shell", resource: "git push *", effect: "ask" }] }
    })[sessionID],
    update: jest.fn(async () => {}),
    interrupt: jest.fn(async () => {})
  } };
  const barrier = specialistBarrier(ctx, lifetime.signal, (_, t) => t);
  const receipt = { metadata: { sessionID: "child", status: "running" },
    output: { sessionID: "child", status: "running", output: "Started" }, content: "Started" };
  const launch = jest.fn(async (args, call) => {
    parent = call.sessionID;
    target = args.agent;
    await call.progress({ ...receipt.metadata, sessionID: args.sessionID || "child" });
    childReady.resolve();
    return receipt;
  });
  const tool = { execute: launch };
  barrier.register({ update: (id, fn) => { expect(id).toBe("subagent"); fn(tool); } }, new Set(["product_manager", "workflow_runner", "developer", "custom_coordinator", "custom_reviewer"]));
  const progress = jest.fn(async () => {});
  const call = (agent = "workflow_runner", extra = {}, callerID = agent === "product_manager" ? "pma" : "runner") => tool.execute({ agent: "developer", prompt: "Review task", description: "Review", ...extra },
    { agent, sessionID: callerID, signal: new AbortController().signal, progress });
  const notice = (parent, childID, state, header = state) => barrier.notice({
    type: "session.inbox.enqueued", data: { sessionID: parent, item: { type: "synthetic", payload: {
      text: `<subagent sessionID="${childID}" state="${header}" description="Review">\nResult\n</subagent>`,
      metadata: { source: "subagent", childID, state }
    } } }
  });
  return { call, notice, event: barrier.notice, streamClosed: barrier.streamClosed, ctx, ready: childReady.promise, lifetime, progress, launch, receipt };
}

test.each(["completed", "error", "cancelled"])("returns the native %s report only for this runner and leaf", async state => {
  const f = setup();
  let resolved = false;
  const work = f.call().then(r => { resolved = true; return r; });
  await f.ready;
  expect(f.ctx.session.update.mock.calls[0][0].permissions).toEqual(expect.arrayContaining([
    { action: "shell", resource: "git push *", effect: "ask" },
    { action: "subagent", resource: "*", effect: "deny" },
    { action: "nomadworks_stop_discussion", resource: "*", effect: "deny" }
  ]));
  f.notice("other", "child", state);
  f.notice("runner", "other", state);
  f.notice("runner", "child", "completed", "running");
  await new Promise(resolve => setImmediate(resolve));
  expect(resolved).toBe(false);
  f.notice("runner", "child", state);
  expect(await work).toEqual({ ...f.receipt, content: `${state}: <subagent sessionID="child" state="${state}" description="Review">\nResult\n</subagent>` });
  expect(f.progress).toHaveBeenCalledWith(f.receipt.metadata);
  expect(f.ctx.session.interrupt).not.toHaveBeenCalled();
});

test("PMA receives the original background receipt for Workflow Runner", async () => {
  const f = setup();
  expect(await f.call("product_manager", { agent: "workflow_runner" })).toBe(f.receipt);
  expect(f.ctx.session.update).not.toHaveBeenCalled();
});

test("the same caller role and target return immediately at root and wait at deeper lineage", async () => {
  const f = setup();
  expect(await f.call("custom_coordinator", {}, "pma")).toBe(f.receipt);
  expect(f.ctx.session.update).toHaveBeenCalledTimes(1); // background developer is still a leaf
  let settled = false;
  const work = f.call("custom_coordinator", {}, "deeper").then(r => { settled = true; return r; });
  await new Promise(resolve => setImmediate(resolve));
  expect(settled).toBe(false);
  f.notice("deeper", "child", "completed");
  expect((await work).content).toMatch(/^completed:/);
});

test("unrelated agents retain native behavior even when called from a nested session", async () => {
  const f = setup();
  expect(await f.call("workflow_runner", { agent: "external" })).toBe(f.receipt);
  expect(await f.call("external", {}, "deeper")).toBe(f.receipt);
  expect(f.ctx.session.update).not.toHaveBeenCalled();
});

test("unload interrupts a pending runner wait", async () => {
  const f = setup();
  const work = f.call();
  await f.ready;
  f.lifetime.abort();
  expect((await work).content).toMatch(/^aborted:/);
  expect(f.ctx.session.interrupt).toHaveBeenCalledWith({ sessionID: "child", resume: false });
});

test.each([
  ["session.execution.interrupted", { reason: "user" }, "cancelled: Specialist execution interrupted (user)."],
  ["session.execution.failed", { error: { message: "provider unavailable" } }, "error: provider unavailable"]
])("%s settles only the affected child without a native report", async (type, detail, content) => {
  const f = setup();
  const get = f.ctx.session.get;
  f.ctx.session.get = input => get(input.sessionID === "sibling" ? { sessionID: "child" } : input);
  const first = f.call();
  await f.ready;
  let siblingDone = false;
  const sibling = f.call("workflow_runner", { sessionID: "sibling" }).then(r => { siblingDone = true; return r; });
  await new Promise(resolve => setImmediate(resolve));
  f.event({ type, data: { sessionID: "child", ...detail } });
  expect((await first).content).toBe(content);
  f.notice("runner", "child", "cancelled"); // late report for the old slot
  expect(siblingDone).toBe(false);
  expect(f.ctx.session.interrupt).not.toHaveBeenCalled();
  f.notice("runner", "sibling", "completed");
  expect((await sibling).content).toMatch(/^completed:/);
});

test("loss of the event subscription cannot strand a wait", async () => {
  const f = setup();
  const work = f.call();
  await f.ready;
  f.streamClosed();
  expect((await work).content).toMatch(/^aborted: OpenCode event stream closed/);
  expect(f.ctx.session.interrupt).toHaveBeenCalledWith({ sessionID: "child", resume: false });
});

test("passes native model and continuation fields and does not overwrite another pending wait", async () => {
  const f = setup();
  const args = { sessionID: "child", model: "fixture/tester" };
  const work = f.call("workflow_runner", args);
  await f.ready;
  expect(f.launch.mock.calls[0][0]).toMatchObject(args);
  await expect(f.call("workflow_runner", args)).rejects.toThrow(/still working/);
  f.notice("runner", "child", "completed");
  expect((await work).metadata.sessionID).toBe("child");
});
