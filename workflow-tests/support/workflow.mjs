import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { model, modelName, startService } from "./opencode.mjs";
import { writeWorkflowReport } from "./report.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

export function recordedToolCalls(part, agent, session) {
  const common = { agent, session, at: part.time.ran ?? part.time.created };
  const nested = part.name === "execute" ? part.state.metadata?.toolCalls ?? [] : [];
  // Code Mode can complete the wrapper normally but flag a failed program,
  // including lookup errors before any nested call was made.
  const programFailed = part.name === "execute" && part.state.metadata?.error === true;
  const status = programFailed ? "error" : part.state.status;
  const text = () => (part.state.content ?? []).filter(p => p.type === "text").map(p => p.text).join("\n");
  const error = part.state.error?.message || (programFailed ? text() : undefined);
  const calls = [{ name: part.name, status, input: part.state.input, ...(error && { error }) },
    ...nested.map(call => ({ name: call.tool, status: call.status, input: call.input ?? {} }))];
  return calls.map(call => {
    // A batch has one combined return value; don't attribute it to one tool.
    if (call.name === "nomadworks_validate" && call.status === "completed" &&
        status === "completed" && nested.length <= 1) {
      call.result = text();
    }
    return { ...common, ...call };
  });
}

export async function startWorkflow(t, { fixture, teamMode = "mini", initialized = true, timeoutSeconds = 1200 }) {
  const seconds = Number(process.env.WORKFLOW_TIMEOUT_SECONDS ?? timeoutSeconds);
  assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds < 86400, "Invalid WORKFLOW_TIMEOUT_SECONDS");
  const signal = AbortSignal.any([t.signal, AbortSignal.timeout(seconds * 1000)]);
  const artifacts = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomadworks-workflow-")));
  const outputs = path.join(artifacts, "outputs");
  fs.mkdirSync(outputs);
  let lastStage = "setup";
  let lastReply;
  t.after(() => writeWorkflowReport({ artifacts, name: t.name, model: modelName,
    passed: t.passed, error: t.error, stage: lastStage, reply: lastReply }));
  console.info(`Workflow: ${t.name}\nModel: ${modelName}\nArtifacts: ${artifacts}`);
  const project = path.join(artifacts, "project");
  fs.cpSync(path.join(root, "workflow-tests/fixtures", fixture), project, { recursive: true });
  if (initialized) {
    fs.mkdirSync(path.join(project, ".nomadworks"), { recursive: true });
    fs.writeFileSync(path.join(project, ".nomadworks/nomadworks.yaml"), YAML.stringify({
      enabled: true, team_mode: teamMode, defaults: { model: modelName }, features: { debug_dumps: false }
    }));
  }
  fs.writeFileSync(path.join(project, "opencode.json"), JSON.stringify({
    plugins: [root], model: modelName, experimental: { subagent_depth: teamMode === "mini" ? 2 : 3 }
  }, null, 2));
  const run = (exe, args) => execFileSync(exe, args, { cwd: project, timeout: 15000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const git = (...args) => run("git", args);
  git("init", "-q");
  git("config", "user.name", "Workflow Test");
  git("config", "user.email", "workflow@example.invalid");
  git("config", "commit.gpgsign", "false");
  const { api, pages } = await startService(t, project, artifacts, signal);
  // The HTTP listener is ready before the location's plugin catalog.
  const startupDeadline = Date.now() + 45000;
  while (!(await api("agent")).data.some(a => a.id === "product_manager")) {
    assert.ok(Date.now() < startupDeadline, "Local plugin did not register PMA; see service.log");
    await delay(250, undefined, { signal });
  }
  const models = (await api("model")).data;
  assert.ok(models.some(m => m.providerID === model.providerID && m.id === model.id && m.enabled),
    `${modelName} unavailable. Connect OpenCode Go or set OPENCODE_API_KEY.`);
  git("add", ".");
  git("commit", "-qm", "Fixture baseline");
  const baseline = git("rev-parse", "HEAD").trim();
  const pma = (await api("session", { location: { directory: project }, agent: "product_manager", model })).data.id;
  let checkpoint = 0;

  function items(kind) {
    const dir = path.join(project, "work", kind);
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith(".yaml"))
      .map(n => YAML.parse(fs.readFileSync(path.join(dir, n), "utf8"))) : [];
  }

  async function trace(sessions) {
    const calls = [];
    const replies = [];
    for (const session of sessions) {
      const messages = await pages(`session/${session.id}/message`, { order: "asc" });
      for (const message of messages) {
        if (message.type !== "assistant") continue;
        assert.equal(`${message.model.providerID}/${message.model.id}`, modelName, `Unexpected model for ${message.agent}`);
        for (const part of message.content) {
          if (part.type === "tool") calls.push(...recordedToolCalls(part, message.agent, session.id));
          if (part.type === "text") replies.push({ session: session.id, at: message.time.created, text: part.text });
        }
      }
    }
    return { calls: calls.sort((a, b) => a.at - b.at), replies,
      sessions: sessions.map(({ id, parentID, agent }) => ({ id, parentID, agent })) };
  }

  // A turn ends at a user-facing PMA response, after its
  // specialists settle. A launch receipt or a single idle child is not a turn.
  async function turn(requestText, stage) {
    const text = `${requestText}\n\nThis session is unattended. Do not ask the user questions in chat or open a question form. ` +
      `Use reasonable defaults for minor details and note your assumptions. If you need a decision or approval, ` +
      `state what is pending and end your reply. Proceed past an approval gate only after explicit approval.`;
    lastStage = stage;
    ++checkpoint;
    console.info(`  ${checkpoint}. ${stage}`);
    const started = Date.now();
    const record = path.join(artifacts, `${checkpoint}-turn.json`);
    fs.writeFileSync(record, JSON.stringify({ pma, text, stage, started }, null, 2));
    await api(`session/${pma}/prompt`, { text });
    let lastActivity;
    for (;;) {
      if (signal.aborted) throw new Error(`Timed out waiting for ${stage}; see ${artifacts}`);
      const sessions = await pages("session", { directory: project });
      const parent = sessions.find(s => s.id === pma);
      const sessionIDs = new Set(sessions.map(s => s.id));
      const permissions = (await api("permission/request")).data;
      const request = permissions.find(r => sessionIDs.has(r.sessionID));
      assert.ok(!request, `Permission requested during ${stage}: ${request?.action}. See ${artifacts}`);
      const forms = (await api("form")).data;
      const form = forms.find(f => sessionIDs.has(f.sessionID) && f.metadata?.kind === "question");
      if (form) {
        fs.writeFileSync(record, JSON.stringify({ pma, text, stage, started, form }, null, 2));
        throw new Error(`Unexpected question during unattended ${stage}: ${form.fields.map(f => f.description || f.title).join("; ")}`);
      }
      const failed = sessions.find(s => ["failed", "interrupted"].includes(s.outcome));
      if (failed) {
        fs.writeFileSync(path.join(artifacts, "failure.json"), JSON.stringify(await trace(sessions), null, 2));
        throw new Error(`${failed.agent} execution ${failed.outcome} during ${stage}; see ${artifacts}`);
      }
      const busy = sessions.some(s => s.time.busy > (s.time.idle ?? 0));
      const activity = JSON.stringify(sessions.map(s => [s.id, s.time.updated, s.outcome]));
      if (!busy && parent?.time.idle >= started && activity === lastActivity) {
        const result = await trace(sessions);
        const reply = result.replies.findLast(r => r.session === pma && r.at >= started && r.text.trim());
        if (reply) {
          lastReply = reply.text;
          fs.writeFileSync(record, JSON.stringify({ pma, text, stage, started, ...result }, null, 2));
          return { ...result, started };
        }
      }
      lastActivity = activity;
      await delay(1000, undefined, { signal });
    }
  }
  return { turn, items, project, outputs, baseline, git, run };
}
