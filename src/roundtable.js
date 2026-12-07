import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const host = "roundtable_host";
const limit = 5;
const pass = "nomadworks_roundtable_nothing_further_to_add";
const idPattern = /^ROUNDTABLE-\d{3,}$/;
const prompts = fileURLToPath(new URL("../templates/roundtable/", import.meta.url));
const launches = new Set();
const conducting = new Set();

export function isPass(reply, agent) {
  const text = reply.trim();
  const newline = text.indexOf("\n");
  const signature = `[Agent Message] From: ${agent} To: ${host}`;
  return text === pass || (newline >= 0 && text.slice(0, newline).trimEnd() === signature
    && text.slice(newline + 1).trim() === pass);
}

function history(turns) {
  const lines = [];
  let round;
  for (const turn of turns) {
    if (turn.round !== round) {
      round = turn.round;
      lines.push(`### Round ${round}`);
    }
    lines.push(`#### Turn ${turn.position} — ${turn.agent}`, turn.reply);
  }
  return lines.join("\n\n");
}

export function nextTurn(record) {
  const { participants, turns } = record;
  const round = Math.floor(turns.length / participants.length) + 1;
  const offset = turns.length % participants.length;
  if (round > limit || (round > 2 && offset === 0 &&
    turns.slice(-participants.length).every(t => isPass(t.reply, t.agent)))) return null;
  return { round, position: offset + 1, agent: participants[offset] };
}

function promptFor(record, turn) {
  const first = turn.round === 1;
  const previous = record.turns.findLastIndex(t => t.agent === turn.agent);
  const name = first ? "opening" : turn.round === limit ? "final" : "followup";
  const details = [
    `Round table: ${record.id}; round ${turn.round}, turn ${turn.position} of ${record.participants.length}`,
    `Speaking order: ${record.participants.join(" → ")}`,
    `Begin your reply: [Agent Message] From: ${turn.agent} To: ${host}`
  ];
  const values = {
    pass_marker: pass, topic: record.topic, turn_details: details.join("\n"),
    history: history(record.turns.slice(previous + 1)) || "No earlier contributions. You are the first speaker."
  };
  return `[Agent Message] From: ${host} To: ${turn.agent}\nTurn reference: ${turn.key}\n\n` +
    fs.readFileSync(path.join(prompts, `${name}.txt`), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]);
}

function atomicWrite(file, text, exclusive = false) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { flag: "wx" });
    if (exclusive) fs.linkSync(tmp, file);
    else fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const resumeMessage = id => `${id} did not complete. To resume: nomadworks_roundtable({"action":"resume","resume_id":"${id}"})`;
const summaryPath = id => `tasks/discussions/roundtables/${id}.md`;
const completed = record => `${record.id} completed. Summary: ${summaryPath(record.id)}`;
const digest = text => createHash("sha256").update(text).digest("hex");

// The native report wraps the ordinary assistant reply. Remove only its envelope.
function reportText(result) {
  const match = /^completed: <(subagent|background-result)\b[^>]*>\r?\n([\s\S]*)\r?\n<\/\1>\s*$/.exec(result.content);
  if (!match || !match[2].trim()) throw new Error("Missing completed specialist reply.");
  return match[2];
}

export function roundtables(ctx, worktree, barrier, catalog) {
  const dir = path.join(worktree, ".nomadworks/runtime/roundtables");
  function file(id) {
    if (!idPattern.test(id)) throw new Error("Invalid round-table ID.");
    return path.join(dir, `${id}.yaml`);
  }
  const read = id => {
    const record = YAML.parse(fs.readFileSync(file(id), "utf8"));
    if (record?.id !== id) throw new Error("Round-table checkpoint does not match the requested ID.");
    return record;
  };
  const write = r => atomicWrite(file(r.id), YAML.stringify(r));
  const native = async () => {
    const tool = (await ctx.tool.list()).find(t => t.id === "subagent");
    if (!tool) throw new Error("Native subagent is unavailable.");
    return tool;
  };

  function create(topic, participants, caller) {
    fs.mkdirSync(dir, { recursive: true });
    const published = path.join(worktree, "tasks/discussions/roundtables");
    const files = [...fs.readdirSync(dir), ...(fs.existsSync(published) ? fs.readdirSync(published) : [])];
    let highest = files.reduce((max, name) => {
      const match = /^ROUNDTABLE-(\d+)\.(?:yaml|md)$/.exec(name);
      return match && BigInt(match[1]) > max ? BigInt(match[1]) : max;
    }, 0n);
    for (;;) {
      const id = `ROUNDTABLE-${String(++highest).padStart(3, "0")}`;
      const record = { id, topic, participants, caller, phase: "discussion", host: null,
        sessions: {}, turns: [], pending: null, summaryPath: summaryPath(id) };
      try {
        fs.writeFileSync(file(id), YAML.stringify(record), { flag: "wx" });
        return record;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
  }

  async function authorize(participants, call) {
    if (!Array.isArray(participants) || participants.length < 2 || new Set(participants).size !== participants.length)
      throw new Error("Specify at least two distinct participating specialists in speaking order.");
    const agents = catalog();
    for (const agent of participants) {
      const definition = Object.hasOwn(agents, agent) && agents[agent];
      if (!definition || !/^[a-z][a-z0-9_-]*$/.test(agent) || definition.hidden ||
          definition.mode === "primary" || ["workflow_runner", "product_manager", host].includes(agent))
        throw new Error(`Unavailable round-table specialist: ${agent}`);
      await ctx.permission.assert({ sessionID: call.sessionID, agent: call.agent,
        action: "subagent", resources: [agent], source: { type: "tool", messageID: call.messageID, id: call.id } });
    }
  }

  async function start(input, call) {
    if (!["product_manager", "workflow_runner"].includes(call.agent) || !catalog()[host])
      throw new Error("Round tables require an enabled host and a PMA or Workflow Runner caller.");
    let record;
    if (input.action === "start") {
      if (input.resume_id !== undefined || !input.topic?.trim()) throw new Error("Start requires a topic and participants, without an ID.");
      await authorize(input.participants, call);
      record = create(input.topic, input.participants, call.sessionID);
    } else if (input.action === "resume" && input.topic === undefined && input.participants === undefined) {
      record = read(input.resume_id);
      if (record.caller !== call.sessionID) throw new Error("Resume from the original caller.");
      if (record.phase === "complete") throw new Error(completed(record));
      await authorize(record.participants, call);
    } else throw new Error("Resume requires only resume_id.");

    const key = file(record.id);
    if (launches.has(key) || conducting.has(key)) throw new Error("Round table already active.");
    launches.add(key);
    try {
      record = read(record.id);
      if (record.phase === "complete") throw new Error(completed(record));
      if (record.host) {
        for (const id of [record.host, ...Object.values(record.sessions)]) {
          const session = await ctx.session.get({ sessionID: id });
          if (!session?.time?.idle || session.time.busy > session.time.idle) throw new Error("Round table still active.");
        }
      }
      const prompt = `Host ${record.id}. Call nomadworks_roundtable_host with id ${record.id}. On failure return exactly: ${resumeMessage(record.id)}`;
      try {
        const tool = await native();
        // Hard cancellation has no assistant reply. Native failure reports
        // include this description, so they carry the same recovery identity.
        const description = `${record.id}: ${record.topic.slice(0, 60)} (if interrupted: resume_id=${record.id})`;
        await barrier.inBackground(call, () => tool.execute({ agent: host, description,
          prompt, ...(record.host ? { sessionID: record.host } : {}) }, {
          ...call, async progress(update) {
            if (update.sessionID && !record.host) {
              record.host = update.sessionID;
              write(record);
            }
            await call.progress(update);
          }
        }));
        if (!record.host) throw new Error("Native launch did not identify the host.");
      } catch (error) {
        console.error(`[NomadWorks] ${record.id} host launch:`, error.message);
        return resumeMessage(record.id);
      }
      return record.id;
    } finally {
      launches.delete(key);
    }
  }

  async function recoverReply(record, turn) {
    const sessionID = Object.hasOwn(record.sessions, turn.agent) && record.sessions[turn.agent];
    if (!sessionID) return null;
    const session = await ctx.session.get({ sessionID });
    if (session.outcome !== "succeeded") return null;
    const messages = await ctx.session.context({ sessionID });
    const boundary = messages.findLastIndex(m => m.type === "user" && m.text?.includes(`Turn reference: ${turn.key}\n`));
    if (boundary < 0 || messages.slice(boundary + 1).some(m => m.type === "user")) return null;
    const last = messages.slice(boundary + 1).findLast(m => m.type === "assistant");
    if (!last?.time?.completed || last.error) return null;
    return last.content.filter(p => p.type === "text").map(p => p.text).join("\n") || null;
  }

  async function conduct(record, call) {
    const tool = await native();
    for (let turn = nextTurn(record); turn; turn = nextTurn(record)) {
      let reply;
      if (record.pending) {
        turn = record.pending;
        reply = await recoverReply(record, turn);
      } else {
        turn.key = randomUUID();
        record.pending = turn;
        write(record);
      }
      if (!reply) {
        const sessionID = Object.hasOwn(record.sessions, turn.agent) && record.sessions[turn.agent];
        const result = await tool.execute({ agent: turn.agent, description: `${record.id}: ${turn.agent}`,
          prompt: promptFor(record, turn), ...(sessionID ? { sessionID } : {}) }, {
          ...call, async progress(update) {
            if (update.sessionID && !sessionID) {
              record.sessions[turn.agent] = update.sessionID;
              write(record);
            }
            // Participant IDs belong in the checkpoint, not in the host launch receipt.
          }
        });
        reply = reportText(result);
      }
      record.turns.push({ ...turn, reply });
      record.pending = null;
      write(record);
    }
    record.phase = "summary";
    write(record);
    return `Summarize ${record.id}. ${record.turns.at(-1).round === limit ? "Five-round limit reached." : "Full round of passes."}\n\n## Brief\n${record.topic}\n\n${history(record.turns)}`;
  }

  async function hostStep({ id, summary }, call) {
    const record = read(id);
    if (call.agent !== host || record.host !== call.sessionID) throw new Error("Only this discussion's native host may conduct it.");
    if (record.phase === "complete") return completed(record);
    const key = file(id);
    if (conducting.has(key)) throw new Error("Host operation already active.");
    conducting.add(key);
    try {
      const target = path.join(worktree, summaryPath(id));
      // Reconcile a crash between publishing the final file and checkpointing
      // completion. Never replace a summary someone has independently edited.
      if (record.phase === "summary" && fs.existsSync(target)) {
        if (!record.summaryDigest || digest(fs.readFileSync(target)) !== record.summaryDigest)
          throw new Error("Existing summary does not match the saved publication.");
        record.phase = "complete";
        write(record);
        return completed(record);
      }
      if (summary === undefined) return await conduct(record, call);
      if (record.phase !== "summary" || !summary.trim()) throw new Error("Summary is not ready.");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      record.summaryDigest = digest(summary);
      write(record);
      atomicWrite(target, summary, true);
      if (fs.readFileSync(target, "utf8") !== summary) throw new Error("Summary verification failed.");
      record.phase = "complete";
      write(record);
      return completed(record);
    } catch (error) {
      console.error(`[NomadWorks] ${id}:`, error.message);
      return resumeMessage(id);
    } finally {
      conducting.delete(key);
    }
  }
  return { start, hostStep };
}
