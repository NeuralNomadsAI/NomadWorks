import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import YAML from "yaml";
import { afterEach, expect, jest, test } from "@jest/globals";
import plugin from "../src/index.js";

const fixtures = [];
const turn = () => new Promise(resolve => setImmediate(resolve));
const assistant = (id, text) => ({
  id, type: "assistant", agent: "workflow_runner", time: { completed: 2 },
  content: [{ type: "reasoning", text: "private reasoning" }, { type: "text", text }]
});

async function fixture(teamMode, config = "", installedPlugin = plugin) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomadworks-v2-")));
  const location = { directory };
  if (teamMode) {
    fs.mkdirSync(path.join(directory, ".nomadworks"));
    fs.writeFileSync(path.join(directory, ".nomadworks", "nomadworks.yaml"),
      `enabled: true\nteam_mode: ${teamMode}\ndefaults:\n  model: openai/gpt-example#test\n${config}`);
  }
  const sessions = new Map([["pma", { id: "pma", agent: "product_manager", location }]]);
  const messages = new Map();
  const waits = new Map();
  const pendingEvents = [];
  const hooks = {};
  let wake;
  let agentTransform, toolTransform;
  let tools, agents, defaultAgent, subscriptionSignal;
  let sequence = 0;
  const ctx = {
    storage: { get: async () => undefined, set: async () => {} },
    location,
    agent: {
      async transform(fn) { agentTransform = fn; await this.reload(); },
      async reload() {
        agents = new Map([
          ["build", { id: "build", permissions: [] }],
          ["title", { id: "title", hidden: true, permissions: [{ action: "*", resource: "*", effect: "deny" }] }]
        ]);
        agentTransform({
          list: () => [...agents.values()],
          remove: id => agents.delete(id),
          default: id => { defaultAgent = id; },
          update(id, edit) {
            const agent = agents.get(id) || { id, permissions: [] };
            edit(agent);
            agents.set(id, agent);
          }
        });
      }
    },
    tool: {
      async hook(name, fn) { hooks[name] = fn; },
      async list() { return [...tools].map(([id, t]) => ({ ...t, id })); },
      async transform(fn) { toolTransform = fn; await this.reload(); },
      async reload() {
        tools = new Map([["subagent", { name: "subagent", execute: async (input, context) => {
          const child = await ctx.session.create({ parentID: context.sessionID, agent: input.agent, location });
          await context.progress({ sessionID: child.id });
          await ctx.session.prompt({ sessionID: child.id, text: input.prompt });
          return { metadata: { sessionID: child.id } };
        } }]]);
        toolTransform({ update: (id, fn) => { if (tools.has(id)) fn(tools.get(id)); }, add: tool => tools.set(tool.name, tool) });
      }
    },
    session: {
      async hook(name, fn) { hooks[`session.${name}`] = fn; },
      list: jest.fn(async () => ({ data: [...sessions.values()], cursor: {} })),
      get: jest.fn(async ({ sessionID }) => sessions.get(sessionID)),
      update: jest.fn(async ({ sessionID, permissions }) => { sessions.get(sessionID).permissions = permissions; }),
      create: jest.fn(async input => {
        const session = { ...input, id: `child-${++sequence}` };
        sessions.set(session.id, session);
        return session;
      }),
      prompt: jest.fn(async ({ sessionID, text }) => {
        const message = { id: `prompt-${++sequence}`, type: "user", text };
        messages.set(sessionID, [...(messages.get(sessionID) || []), message]);
        return { id: message.id };
      }),
      context: jest.fn(async ({ sessionID }) => messages.get(sessionID) || []),
      wait: jest.fn(({ sessionID }, { signal } = {}) => new Promise((resolve, reject) => {
        waits.set(sessionID, resolve);
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }))
    },
    event: {
      async *subscribe({ signal }) {
        subscriptionSignal = signal;
        signal.addEventListener("abort", () => wake?.(), { once: true });
        while (!signal.aborted) {
          if (pendingEvents.length) yield pendingEvents.shift();
          else await new Promise(resolve => { wake = resolve; });
        }
      }
    }
  };
  const cleanup = await installedPlugin.setup(ctx);
  fixtures.push({ directory, cleanup });
  return {
    directory, ctx, sessions, messages, hooks,
    get agents() { return agents; },
    get tools() { return tools; },
    get defaultAgent() { return defaultAgent; },
    get subscriptionSignal() { return subscriptionSignal; },
    cleanup,
    execute: (name, args, sessionID = "pma") =>
      tools.get(name).execute(args, { sessionID, progress: async () => {}, agent: sessions.get(sessionID)?.agent }),
    async emit(type, data) {
      pendingEvents.push({ type, data, location });
      wake?.();
      await turn();
    },
    async finish(sessionID, outcome, summary) {
      sessions.get(sessionID).outcome = outcome;
      if (summary) messages.get(sessionID).push(assistant(`reply-${++sequence}`, summary));
      waits.get(sessionID)?.();
      await turn();
    }
  };
}

afterEach(async () => {
  for (const { directory, cleanup } of fixtures.splice(0)) {
    cleanup();
    await turn();
    fs.rmSync(directory, { force: true, recursive: true });
  }
});

test.each(["mini", "full"])("init reloads the catalogs for %s mode", async mode => {
  const f = await fixture();
  expect(f.defaultAgent).toBe("product_manager");
  expect([...f.agents.keys()]).toEqual(["title", "product_manager"]);
  expect(f.tools.has("nomadflow_run_workflow")).toBe(false);
  expect((await f.execute("nomadworks_init", { team_mode: mode })).content).toContain(`'${mode}'`);
  expect(f.agents.has("business_analyst")).toBe(true);
  expect(f.agents.has("workflow_runner")).toBe(mode === "full");
  expect(fs.existsSync(path.join(f.directory, "opencode.jsonc"))).toBe(mode === "full");
  if (mode === "full") {
    expect(JSON.parse(fs.readFileSync(path.join(f.directory, "opencode.jsonc"))).experimental.subagent_depth).toBe(3);
    const allow = action => ({ action, resource: "*", effect: "allow" });
    expect(f.agents.get("product_manager").permissions).toContainEqual(allow("subagent"));
    expect(f.agents.get("workflow_runner").permissions).not.toContainEqual(allow("subagent"));
  }
  expect(f.tools.has("nomadworks_work_get")).toBe(true);
  expect(fs.existsSync(path.join(f.directory, "tasks/current.md"))).toBe(false);
  f.cleanup();
  expect(f.subscriptionSignal.aborted).toBe(true);
});

test("bundled specialist prompts only name work tools available to that role", async () => {
  const f = await fixture("full");
  for (const role of ["business_analyst", "technical_architect", "developer", "qa_engineer", "tech_lead", "ui_ux_designer", "roundtable_host"]) {
    const prompt = f.agents.get(role).system;
    const event = { agent: role, tools: Object.fromEntries([...f.tools.keys()].map(name => [name, {}])) };
    f.hooks["session.context"](event);
    const namedTools = prompt.match(/\bnomadworks_work_[a-z_]+\b/g) ?? [];
    for (const name of namedTools) expect(event.tools).toHaveProperty(name);
    if (role === "roundtable_host") expect(namedTools).toEqual([]);
    else expect(namedTools).toContain("nomadworks_work_get");
  }
});

test("init preserves existing ignore rules and keeps only runtime and evidence out of Git", async () => {
  const f = await fixture();
  const file = path.join(f.directory, ".gitignore");
  fs.writeFileSync(file, "# project rules\r\nbuild/");
  const init = () => f.execute("nomadworks_init", { team_mode: "mini" });
  await init();
  await init();
  expect(fs.readFileSync(file, "utf8")).toBe("# project rules\r\nbuild/\r\n.nomadworks/runtime/\r\nnomadworks/**/evidence/\r\n");
  const git = (...args) => execFileSync("git", args, { cwd: f.directory, encoding: "utf8" });
  git("init", "-q");
  const tracked = ["nomadworks/tasks/TASK-001/task.yaml",
    "nomadworks/scrs/SCR-001/tasks/SCR-001-T01/subtasks/SCR-001-T01.01/subtask.yaml",
    "nomadworks/tasks/TASK-001/discussions/product-owner/DISCUSSION-001-foo.md",
    "src/evidence/input.txt", ".nomadworks/nomadworks.yaml"];
  const ignored = [".nomadworks/runtime/state", ...tracked.slice(0, 2).map(p => `${path.posix.dirname(p)}/evidence/output.log`)];
  expect(git("check-ignore", "--no-index", ...tracked, ...ignored).trim().split("\n")).toEqual(ignored);
});

test.each(["start", "stop", "reopen"])("publishes an owned discussion with the same ID and a work reference (bind at %s)", async when => {
  const f = await fixture("full");
  const owner = JSON.parse((await f.execute("nomadworks_work_create", { kind: "scr", title: "Export" })).content);
  const id = "DISCUSSION-001";
  const filename = `${id}-export.md`;
  const original = path.join(f.directory, "nomadworks/discussions/product-owner", filename);
  const relative = `nomadworks/scrs/${owner.id}/discussions/product-owner/${filename}`;
  const target = path.join(f.directory, relative);
  if (when === "reopen") {
    fs.mkdirSync(path.dirname(original), { recursive: true });
    fs.writeFileSync(original, "# Existing published summary");
  }
  const start = when === "reopen" ? { existing_discussion_id: id } : { title: "Export" };
  f.messages.set("pma", [{ id: "user", type: "user", text: "Export data" }]);
  await f.execute("nomadworks_start_discussion", { ...start, previous_message_count: when === "reopen" ? 0 : 1,
    ...(when !== "stop" && { work_id: owner.id }) });
  const stop = await f.execute("nomadworks_stop_discussion", when === "stop" ? { work_id: owner.id } : {});
  expect(stop.content).toContain(relative);
  expect(f.messages.get("child-1")[0].text).toContain(`[${owner.id}](../../scr.yaml)`);
  fs.writeFileSync(target, `Agreed. See [${owner.id}](../../scr.yaml).`);
  await f.emit("session.execution.succeeded", { sessionID: "child-1" });
  const item = JSON.parse((await f.execute("nomadworks_work_get", { id: owner.id, parts: ["references"] })).content);
  expect(item.references.map(ref => ref.path)).toEqual([relative]);
  if (when === "reopen") expect(fs.readFileSync(original, "utf8")).toContain(path.relative(path.dirname(original), target));
  const reopened = await f.execute("nomadworks_start_discussion", { existing_discussion_id: id, previous_message_count: 0 });
  expect(reopened.content).toContain(`Final Summary Target: ${relative}`);
});

test("npm package registers the canonical help for every tool and every input property", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "nomadworks-packed-help-"));
  try {
    // Exercise the real prepack/build and npm files allowlist without touching
    // the developer's dist/ (which may be in use by an OpenCode session).
    const checkout = path.join(scratch, "checkout");
    for (const name of ["package.json", "scripts", "src", "agents", "Agents_Common.md", "docs", "policies", "templates"]) {
      fs.cpSync(path.join(root, name), path.join(checkout, name), { recursive: true });
    }
    fs.symlinkSync(path.join(root, "node_modules"), path.join(scratch, "node_modules"), "dir");
    execFileSync("npm", ["pack", "--offline", "--silent", "--pack-destination", scratch], { cwd: checkout });
    const archive = fs.readdirSync(scratch).find(name => name.endsWith(".tgz"));
    execFileSync("tar", ["-xzf", archive], { cwd: scratch });
    const installed = path.join(scratch, "package");
    const manifest = JSON.parse(fs.readFileSync(path.join(installed, "package.json"), "utf8"));
    const { default: packed } = await import(pathToFileURL(path.join(installed, manifest.exports["."])).href);
    const f = await fixture("full", "", packed);
    const help = {};
    for (const file of ["index.help.yaml", "work-tools.help.yaml"]) {
      const canonical = fs.readFileSync(path.join(root, "src", file), "utf8");
      expect(fs.readFileSync(path.join(installed, "src", file), "utf8")).toBe(canonical);
      Object.assign(help, YAML.parse(canonical));
    }
    const { actions, ...toolHelp } = help;
    expect([...f.tools.keys()].sort()).toEqual(Object.keys(toolHelp).sort());
    function parameterHelp(schema, prefix = "") {
      const parameters = {};
      for (const [key, property] of Object.entries(schema.properties)) {
        parameters[prefix + key] = property.description;
        if (property.items?.properties) Object.assign(parameters, parameterHelp(property.items, `${prefix}${key}[].`));
      }
      return parameters;
    }
    for (const [name, tool] of f.tools) {
      if (name === "subagent") continue;
      expect(tool.description).toBe(help[name].description);
      expect(parameterHelp(tool.input)).toEqual(help[name].parameters ?? {});
    }
    const variants = f.tools.get("nomadworks_work_update").input.properties.operations.items.anyOf;
    expect(variants).toHaveLength(Object.keys(actions).length);
    for (const variant of variants) {
      const { action, ...parameters } = parameterHelp(variant);
      expect(actions[variant.properties.action.enum[0]]).toEqual({ description: action, parameters });
    }
    for (const [agent, audience] of [["product_manager", "coordinator"], ["qa_engineer", "specialist"]]) {
      const event = { agent, tools: Object.fromEntries(f.tools) };
      event.tools.subagent = { description: "Native delegation." };
      f.hooks["session.context"](event);
      expect(event.tools.subagent.description).toBe(`Native delegation.\n${help.subagent[audience]}`);
      expect(event.tools.nomadworks_work_get.description).toBe(help.nomadworks_work_get.description);
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("role-specific update schemas and execution enforce the same action boundaries", async () => {
  const f = await fixture("full");
  const prefix = "nomadworks_work_";
  const tools = Object.fromEntries([...f.tools.keys()].map(name => [name, {}]));
  const groups = {
    common: ["add_note", "add_reference"],
    define: ["update_brief", "set_criteria", "update_routing"],
    coordinate: ["assign", "set_execution_plan", "transition"],
    design: ["set_technical_plan"], implement: ["add_report"], verify: ["add_result"],
    visual: ["add_review"], decision: ["record_decision"], scr: ["transition_scr"]
  };
  const roles = {
    product_manager: ["define", "coordinate", "decision", "scr"],
    business_analyst: ["define", "decision", "scr"],
    workflow_runner: ["coordinate", "decision", "scr"],
    technical_architect: ["define", "design"], tech_lead: ["design", "implement", "verify"],
    developer: ["implement"], qa_engineer: ["implement", "verify"], ui_ux_designer: ["visual"],
    roundtable_host: [], custom_agent: []
  };
  const all = Object.keys(tools).filter(name => name.startsWith(prefix));
  expect(all.sort()).toEqual(["create", "get", "list", "update"].map(name => prefix + name));
  const { id } = JSON.parse((await f.execute(prefix + "create", { kind: "task", title: "Check access",
    track: "technical", complexity: "tiny", slice: "qa" })).content);
  for (const [agent, extraGroups] of Object.entries(roles)) {
    const allowed = all.filter(name => name !== prefix + "create" || extraGroups.includes("define"));
    const event = { agent, tools: { ...tools } };
    f.hooks["session.context"](event);
    expect(Object.keys(event.tools).filter(name => name.startsWith(prefix)).sort()).toEqual(allowed.sort());
    f.sessions.set(agent, { agent, location: { directory: f.directory } });
    const variants = event.tools[prefix + "update"].input.properties.operations.items.anyOf;
    const actions = ["common", ...extraGroups].flatMap(group => groups[group]);
    expect(variants.map(v => v.properties.action.enum[0]).sort()).toEqual(actions.sort());
    for (const action of Object.values(groups).flat().filter(name => !actions.includes(name))) {
      await expect(f.execute(prefix + "update", { id, operations: [{ action }] }, agent)).rejects.toThrow(/No access/);
    }
    for (const denied of all.filter(name => !allowed.includes(name))) {
      await expect(f.execute(denied, {}, agent)).rejects.toThrow(`No access to ${denied} for ${agent}`);
    }
  }
  const args = { kind: "scr", title: "Export history" };
  await expect(f.execute(prefix + "create", args, "technical_architect")).rejects.toThrow(/Only PMA or BA/);
  const scr = JSON.parse((await f.execute(prefix + "create", args, "business_analyst")).content);
  expect(scr.path).toBe("nomadworks/scrs/SCR-001/scr.yaml");
  const task = JSON.parse((await f.execute(prefix + "create", { kind: "task", title: "Write CSV", parent_id: scr.id,
    complexity: "standard", track: "technical", slice: "logic" }, "technical_architect")).content);
  expect(task.id).toBe("SCR-001-T01");
  await f.execute(prefix + "update", { id: task.id, operations: [
    { action: "add_reference", path: "nomadworks/discussions/roundtables/ROUNDTABLE-001.md" }
  ] });
  expect((await f.execute(prefix + "get", { id: task.id, parts: ["references"] })).content).toContain("ROUNDTABLE-001");
});

test("NomadWorks tools are direct-only, and work tools reject invalid input or a mismatched checkout", async () => {
  const f = await fixture("full");
  const name = "nomadworks_work_get";
  for (const [id, tool] of f.tools) {
    if (id.startsWith("nomadworks_")) expect(tool.options.codemode).toBe(false);
  }
  await expect(f.execute(name, { id: "TASK-001", parts: ["acceptance"] })).rejects.toThrow(/allowed values/);
  await expect(f.execute(name, { id: "TASK-001" })).rejects.toThrow(/No TASK-001/);
  f.sessions.set("outside", { agent: "qa_engineer", location: { directory: path.dirname(f.directory) } });
  await expect(f.execute(name, { id: "TASK-001" }, "outside")).rejects.toThrow(/outside the plugin's current worktree/);
});

test("specialists cannot launch a child even if the native tool is visible", async () => {
  const f = await fixture("full");
  for (const agent of ["business_analyst", "technical_architect", "developer", "qa_engineer", "tech_lead", "ui_ux_designer"]) {
    const event = { agent, tools: { subagent: { description: "Native tool" } } };
    f.hooks["session.context"](event);
    expect(event.tools.subagent.description).toContain("cannot launch");
    await expect(f.hooks["execute.before"]({ agent, tool: "subagent", input: { agent: "developer" } }))
      .rejects.toThrow("specialists do not delegate");
  }
});

test.each(["product_manager", "workflow_runner"])("%s advances a QA handoff only on the work record", async caller => {
  const f = await fixture("full");
  const parent = caller === "product_manager" ? "pma" : "runner";
  const location = { directory: f.directory };
  f.sessions.set("runner", { id: "runner", agent: "workflow_runner", parentID: "pma", location });
  const work = async (tool, args, session = parent) =>
    JSON.parse((await f.execute(`nomadworks_work_${tool}`, args, session)).content);
  const { id, path: record } = await work("create", { kind: "task", title: "Retest export",
    objective: "Verify empty export", complexity: "standard", track: "technical", slice: "qa",
    criteria: [{ text: "Empty export returns []" }] }, "pma");
  const move = to => work("update", { id, operations: [{ action: "transition", to }] });
  await move("pre_task_sync");
  const sync = `${path.posix.dirname(record)}/discussions/roundtables/ROUNDTABLE-001.md`;
  fs.mkdirSync(path.join(f.directory, path.dirname(sync)), { recursive: true });
  fs.writeFileSync(path.join(f.directory, sync), "Check the empty list.");
  await work("update", { id, operations: [{ action: "add_reference", path: sync }, { action: "transition", to: "ready" }] });
  await move("in_progress");

  async function qaRound(reply, recordFinding) {
    const announced = Promise.withResolvers();
    const launch = f.tools.get("subagent").execute({ agent: "qa_engineer", description: "Verify export",
      prompt: `Record verification for ${id}, AC-1.` }, { agent: caller, sessionID: parent,
      signal: new AbortController().signal, progress: ({ sessionID }) => announced.resolve(sessionID) });
    const child = await announced.promise;
    if (recordFinding) await work("update", { id, operations: [{ action: "add_result", reports: [
      { finding: "Empty export returned []", verdict: "pass", ac_ids: ["AC-1"], evidence: "Observed [] on stdout" }
    ] }] }, child);
    await f.emit("session.inbox.enqueued", { sessionID: parent, item: { type: "synthetic", payload: {
      metadata: { source: "subagent", childID: child, state: "completed" },
      text: `<subagent sessionID="${child}" state="completed">\n${reply}\n</subagent>`
    } } });
    await launch;
    expect(f.messages.get(child)[0].text).toBe(`Record verification for ${id}, AC-1.\nDo not delegate or leave background work running.`);
    return work("get", { id, parts: ["verification"] });
  }

  expect((await qaRound("All tests passed, AC-1 verified.", false)).verification).toEqual([]);
  await expect(move("in_verification")).rejects.toThrow(/record an implementation report or a verification result/i);
  expect((await qaRound("Recorded.", true)).verification).toMatchObject([{ author: "qa_engineer", verdict: "pass" }]);
  await move("in_verification");
  expect(await work("get", { id })).toMatchObject({ tree_read_complete: true, can_advance: true,
    coverage: [{ id: "AC-1", reviewers: { qa_engineer: { verdict: "pass" } } }] });
  await move("post_task_sync");
});

test("managed agents receive final private-file denies and reject explicitly targeted searches and commands", async () => {
  const f = await fixture("full", 'agents:\n  developer:\n    permissions:\n      - {action: read, resource: "*", effect: allow}\n');
  for (const role of ["product_manager", "developer", "business_analyst", "roundtable_host"]) {
    const { system, permissions } = f.agents.get(role);
    expect(system).toContain("Treat `.nomadworks/` as plugin-private");
    expect(permissions.slice(-8)).toEqual(["read", "edit"].flatMap(action =>
      [".nomadworks", ".nomadworks/*", "*/.nomadworks", "*/.nomadworks/*"].map(resource => ({ action, resource, effect: "deny" }))));
  }
  const before = (tool, input) => f.hooks["execute.before"]({ agent: "developer", tool, input });
  for (const [tool, input] of [
    ["shell", { command: "ls -l '.nomadworks'" }],
    ["shell", { command: "pwd", workdir: path.join(f.directory, ".nomadworks/runtime") }],
    ["glob", { pattern: "**/.nomadworks/generated/**" }],
    ["grep", { pattern: ".*", path: ".nomadworks" }]
  ]) await expect(before(tool, input)).rejects.toThrow(/plugin-private/);
  await expect(before("grep", { path: "docs", pattern: ".nomadworks" })).resolves.toBeUndefined();
  await expect(before("shell", { command: "node --test checks.cjs" })).resolves.toBeUndefined();
});

test.each(["mini", "full"])("describes lineage timing without agent configuration in %s mode", async mode => {
  const f = await fixture(mode);
  expect(f.tools.has("nomadworks_run_specialist")).toBe(false);
  const event = { agent: "product_manager", tools: { subagent: { description: "Native background tool" } } };
  f.hooks["session.context"](event);
  expect(event.tools.subagent.description).toContain("root sessions receive a background receipt");
  if (mode === "full") {
    const runner = { agent: "workflow_runner", tools: { subagent: { description: "Native background tool" } } };
    f.hooks["session.context"](runner);
    expect(runner.tools.subagent.description).toBe(event.tools.subagent.description);
  }
});

test.each(["summary", "active transcript", "archived transcript", "registry"])("allocates above the highest ID in the %s, independent of title", async source => {
  const f = await fixture("mini");
  const file = {
    summary: "nomadworks/tasks/TASK-090/discussions/product-owner/DISCUSSION-099-other-title.md",
    "active transcript": ".nomadworks/runtime/discussions/DISCUSSION-099-transcript.md",
    "archived transcript": ".nomadworks/runtime/discussions/archive/DISCUSSION-099-transcript-2.md",
    registry: ".nomadworks/runtime/discussions.json"
  }[source];
  const target = path.join(f.directory, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, source === "registry" ? JSON.stringify({ active: { other: { id: "DISCUSSION-099" } } }) : "prior");
  const start = await f.execute("nomadworks_start_discussion", { title: "New topic", previous_message_count: 0 });
  expect(start.content).toContain("nomadworks/discussions/product-owner/DISCUSSION-100-new-topic.md");
});

test("refuses to reopen an ambiguous legacy ID", async () => {
  const f = await fixture("mini");
  const dir = path.join(f.directory, "nomadworks/discussions/product-owner");
  fs.mkdirSync(dir, { recursive: true });
  for (const title of ["first", "second"]) fs.writeFileSync(path.join(dir, `DISCUSSION-001-${title}.md`), title);
  const result = await f.execute("nomadworks_start_discussion", { existing_discussion_id: "DISCUSSION-001", previous_message_count: 0 });
  expect(result.content).toContain("ambiguous");
  expect(fs.existsSync(path.join(f.directory, ".nomadworks/runtime/discussions/DISCUSSION-001-transcript.md"))).toBe(false);
});

test.each([false, true])("stopping an empty discussion cleans it up without summarizing (reopened: %s)", async reopened => {
  const f = await fixture("mini");
  const id = "DISCUSSION-001";
  const summary = path.join(f.directory, "nomadworks/discussions/product-owner", `${id}-empty.md`);
  const runtime = path.join(f.directory, ".nomadworks/runtime/discussions");
  fs.mkdirSync(runtime, { recursive: true });
  if (reopened) {
    fs.mkdirSync(path.dirname(summary), { recursive: true });
    fs.writeFileSync(summary, "Prior summary");
  }
  const args = reopened ? { existing_discussion_id: id } : { title: "Empty" };
  await f.execute("nomadworks_start_discussion", { ...args, previous_message_count: 0 });
  expect(fs.existsSync(path.join(runtime, `${id}-transcript.md`))).toBe(true);
  const result = await f.execute("nomadworks_stop_discussion", {});
  expect(result.content).toContain("to summarize");
  expect(result.content).toContain("deleted");
  expect(f.ctx.session.create).not.toHaveBeenCalled();
  expect(fs.readdirSync(runtime)).toEqual([]);
  expect((await f.execute("nomadworks_stop_discussion", {})).content).toContain("No active discussion");
  if (reopened) expect(fs.readFileSync(summary, "utf8")).toBe("Prior summary");
  else expect(fs.existsSync(summary)).toBe(false);
});

test("records answered question forms once in the active discussion", async () => {
  const f = await fixture("mini");
  await f.execute("nomadworks_start_discussion", { title: "Exports", previous_message_count: 0 });
  const transcript = path.join(f.directory, ".nomadworks/runtime/discussions/DISCUSSION-001-transcript.md");
  const original = fs.readFileSync(transcript, "utf8");
  const fields = [{ key: "formats", description: "Which formats?" }, { key: "reason", description: "Why?" }];
  const get = jest.fn(async ({ formID }) => ({ metadata: { kind: formID }, fields }));
  f.ctx.session.form = { get };
  const reply = { sessionID: "pma", id: "question", answer: { formats: ["CSV", "JSON"], reason: "For import" } };
  await f.emit("form.created", reply);
  await f.emit("form.cancelled", reply);
  await f.emit("form.replied", { ...reply, sessionID: "other" });
  expect(get).not.toHaveBeenCalled();
  await f.emit("form.replied", { ...reply, id: "other-form" });
  expect(fs.readFileSync(transcript, "utf8")).toBe(original);
  await f.emit("form.replied", reply);
  await f.emit("form.replied", reply);
  const text = fs.readFileSync(transcript, "utf8");
  expect(text.match(/Which formats\?/g)).toHaveLength(1);
  expect(text).toContain("**User answered:** CSV, JSON");
  expect(text).toContain("**Question:** Why?\n**User answered:** For import");
});

test("backfills, records completed discussion text once, and only archives a verified summary", async () => {
  const f = await fixture("mini");
  f.messages.set("pma", [{ id: "earlier", type: "user", text: "Earlier context" }]);
  const start = await f.execute("nomadworks_start_discussion", { title: "Test discussion", previous_message_count: 1 });
  expect(start.content).toContain("Backfilled messages: 1");
  const transcript = path.join(f.directory, ".nomadworks/runtime/discussions/DISCUSSION-001-transcript.md");
  f.messages.get("pma").push(assistant("step-message", "A visible reply."));
  await f.emit("session.step.ended", { sessionID: "pma", assistantMessageID: "step-message" });
  await f.emit("session.step.ended", { sessionID: "pma", assistantMessageID: "step-message" });
  await f.emit("session.inbox.delivered", { sessionID: "pma", inboxID: "earlier" });
  expect(fs.readFileSync(transcript, "utf8").match(/A visible reply\./g)).toHaveLength(1);
  expect(fs.readFileSync(transcript, "utf8").match(/Earlier context/g)).toHaveLength(1);
  const missing = await f.execute("nomadworks_stop_discussion", {});
  await turn();
  expect(missing.content).toContain("Summary requested");
  expect(missing.content).toContain("Target path: nomadworks/discussions/product-owner/DISCUSSION-001-test-discussion.md");
  expect(missing.content).toContain("Status: In progress. You’ll receive an update in this session");
  expect(missing.content).toContain("If your next step depends on the summary, you can wait for that update.");
  expect(f.sessions.get("child-1").parentID).toBe("pma");
  const brief = f.messages.get("child-1")[0].text;
  expect(brief).toContain("Earlier context");
  expect(brief).toContain("A visible reply.");
  expect(brief).not.toContain(".nomadworks/runtime/");
  expect(brief).not.toContain("appended_message_ids:");
  expect((await f.execute("nomadworks_stop_discussion", {})).content).toBe(missing.content);
  await f.emit("session.execution.succeeded", { sessionID: "child-1" });
  expect(fs.existsSync(transcript)).toBe(true);
  const close = await f.execute("nomadworks_stop_discussion", {});
  await turn();
  const summarizer = [...f.sessions.values()].at(-1);
  expect(summarizer.agent).toBe("business_analyst");
  const archive = path.join(path.dirname(transcript), "archive");
  fs.mkdirSync(archive, { recursive: true });
  const previous = path.join(archive, path.basename(transcript));
  fs.writeFileSync(previous, "Earlier archived transcript");
  fs.writeFileSync(path.join(f.directory, "nomadworks/discussions/product-owner/DISCUSSION-001-test-discussion.md"), "Verified summary");
  expect(close.content).toContain("Summary requested");
  await f.emit("session.execution.succeeded", { sessionID: summarizer.id });
  expect(f.ctx.session.wait).not.toHaveBeenCalled();
  expect(fs.existsSync(transcript)).toBe(false);
  expect(fs.readFileSync(previous, "utf8")).toBe("Earlier archived transcript");
  expect(fs.readFileSync(path.join(archive, "DISCUSSION-001-transcript-2.md"), "utf8")).toContain("A visible reply.");
});
