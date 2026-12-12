import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { readWork, updateWork } from "./work-artifacts.js";
import { directory, discussionDir, publishedSummaries } from "./work-layout.js";
import { syncStage } from "./work-status.js";

const host = "roundtable_host";
// Checkpoints created before round limits were recorded used five rounds.
const roundLimit = record => record.roundLimit ?? 5;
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
    // Quote every line, including blank lines and Markdown headings, so a
    // participant's own formatting stays inside their attributed response.
    const quoted = turn.reply.split(/\r?\n/).map(line => line ? `> ${line}` : ">").join("\n");
    lines.push(`#### Turn ${turn.position} — ${turn.agent}`, quoted);
  }
  return lines.join("\n\n");
}

export function nextTurn(record) {
  const { participants, turns } = record;
  const round = Math.floor(turns.length / participants.length) + 1;
  const offset = turns.length % participants.length;
  if (round > roundLimit(record) || (round > 2 && offset === 0 &&
    !record.questions?.some(q => q.round === round) &&
    turns.slice(-participants.length).every(t => isPass(t.reply, t.agent)))) return null;
  return { round, position: offset + 1, agent: participants[offset] };
}

function questionsFor(record, round) {
  const questions = (record.questions ?? []).filter(q => round === undefined || q.round === round);
  if (!questions.length) return "";
  return "\n\n## Follow-up questions\n\n" + questions.map(({ round, question }) =>
    `**Round ${round}:** ${question}`).join("\n\n");
}

function promptFor(record, turn) {
  const first = turn.round === 1;
  const previous = record.turns.findLastIndex(t => t.agent === turn.agent);
  const name = first ? "opening" : turn.round === roundLimit(record) ? "final" : "followup";
  const values = {
    pass_marker: pass, topic: record.topic, id: record.id, order: record.participants.join(" → "),
    round: turn.round, position: turn.position, signature: `[Agent Message] From: ${turn.agent} To: ${host}`,
    history: history(record.turns.slice(previous + 1)) || "No earlier contributions. You are the first speaker."
  };
  const questions = questionsFor(record, turn.round);
  return `[Agent Message] From: ${host} To: ${turn.agent}\n\n` +
    fs.readFileSync(path.join(prompts, `${name}.txt`), "utf8").replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]) +
    (questions ? `${questions}\n\nAddress each new question from the caller in this turn.` : "");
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
const completed = record => `${record.id} completed. Summary: ${record.summaryPath}`;
const digest = text => createHash("sha256").update(text).digest("hex");

function endReason(record) {
  return record.turns.at(-1).round === roundLimit(record) ? `Round limit reached (${roundLimit(record)}).` : "Full round of passes.";
}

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

  function create(topic, participants, caller, work) {
    fs.mkdirSync(dir, { recursive: true });
    const files = [...fs.readdirSync(dir), ...Array.from(publishedSummaries(worktree, "roundtables"), file => path.basename(file))];
    let highest = files.reduce((max, name) => {
      const match = /^ROUNDTABLE-(\d+)\.(?:yaml|md)$/.exec(name);
      return match && BigInt(match[1]) > max ? BigInt(match[1]) : max;
    }, 0n);
    for (;;) {
      const id = `ROUNDTABLE-${String(++highest).padStart(3, "0")}`;
      const record = { id, topic, participants, caller, roundLimit: 6, phase: "discussion", host: null,
        sessions: {}, turns: [], summaryPath: `${discussionDir("roundtables", work?.work_id)}/${id}.md`, ...work };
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
    if (!["product_manager", "workflow_runner"].includes(call.agent)) throw new Error("Only PMA or Workflow Runner may manage a round table.");
    if (!catalog()[host]) throw new Error("Round tables require an enabled host.");
    if (input.action === "add_question") {
      if (!input.roundtable_id || typeof input.question !== "string" || !input.question.trim() ||
          input.topic !== undefined || input.participants !== undefined || input.work_id !== undefined || input.resume_id !== undefined)
        throw new Error("add_question requires only roundtable_id and a nonempty question.");
      const current = read(input.roundtable_id);
      if (current.caller !== call.sessionID) throw new Error("Add questions from the original caller.");
      if (current.phase !== "discussion" || !current.host) throw new Error("Questions require an open discussion.");
      // The current speaker's turn is not yet recorded. Never change a round midway.
      const round = Math.floor(current.turns.length / current.participants.length) + 2;
      (current.questions ??= []).push({ round, question: input.question.trim() });
      current.roundLimit = Math.max(roundLimit(current), round);
      write(current);
      return `${current.id}: question queued for round ${round}.`;
    }
    if (input.roundtable_id !== undefined || input.question !== undefined)
      throw new Error("roundtable_id and question are only for add_question.");
    let record;
    if (input.action === "start") {
      if (input.resume_id !== undefined || !input.topic?.trim()) throw new Error("Start requires a topic and participants, without an ID.");
      await authorize(input.participants, call);
      const item = input.work_id === undefined ? null : readWork(worktree, input.work_id);
      record = create(input.topic, input.participants, call.sessionID, item && {
        work_id: item.id, sync_stage: syncStage(item), caller_agent: call.agent
      });
    } else if (input.action === "resume" && input.topic === undefined && input.participants === undefined && input.work_id === undefined) {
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

  async function conduct(record, call) {
    const tool = await native();
    // The caller can update the checkpoint during any await. Refresh before
    // each synchronous mutation so speaker progress never overwrites questions.
    record = read(record.id);
    for (let turn = nextTurn(record); turn; turn = nextTurn(record)) {
      const sessionID = Object.hasOwn(record.sessions, turn.agent) && record.sessions[turn.agent];
      const result = await tool.execute({ agent: turn.agent, description: `${record.id}: ${turn.agent}`,
        prompt: promptFor(record, turn), ...(sessionID ? { sessionID } : {}) }, {
        ...call, async progress(update) {
          if (update.sessionID && !sessionID) {
            record = read(record.id);
            record.sessions[turn.agent] = update.sessionID;
            write(record);
          }
          // Participant IDs belong in the checkpoint, not in the host launch receipt.
        }
      });
      record = read(record.id);
      record.turns.push({ ...turn, reply: reportText(result) });
      write(record);
    }
    record.phase = "summary";
    write(record);
    const questions = questionsFor(record);
    const instruction = questions ? " Include the outcome or unresolved points for each follow-up question." : "";
    return `Summarize the outcome only.${instruction} The plugin adds the discussion details. ${endReason(record)}\n\n## Brief\n${record.topic}${questions}\n\n${history(record.turns)}`;
  }

  function finish(record) {
    if (record.work_id) {
      updateWork(worktree, record.work_id, item => {
        if (item.references.some(ref => ref.path === record.summaryPath)) return false;
        item.references.push({ path: record.summaryPath, author: record.caller_agent, at: new Date().toISOString(),
          ...(record.sync_stage && { sync_stage: record.sync_stage }) });
      });
    }
    record.phase = "complete";
    write(record);
    return completed(record);
  }

  async function hostStep({ id, summary }, call) {
    const record = read(id);
    if (call.agent !== host || record.host !== call.sessionID) throw new Error("Only this discussion's native host may conduct it.");
    if (record.phase === "complete") return completed(record);
    const key = file(id);
    if (conducting.has(key)) throw new Error("Host operation already active.");
    conducting.add(key);
    try {
      const folder = discussionDir("roundtables", record.work_id);
      const target = path.join(directory(worktree, folder), `${id}.md`);
      // Reconcile a crash between publishing the final file and checkpointing
      // completion. Never replace a summary someone has independently edited.
      if (record.phase === "summary" && fs.existsSync(target)) {
        if (!record.summaryDigest || digest(fs.readFileSync(target)) !== record.summaryDigest)
          throw new Error("Existing summary does not match the saved publication.");
        return finish(record);
      }
      if (summary === undefined) return await conduct(record, call);
      if (record.phase !== "summary" || !summary.trim()) throw new Error("Summary is not ready.");
      directory(worktree, folder, true);
      const document = [
        `# ${id}`, "",
        ...(record.work_id ? [`- **Work item:** ${record.work_id}`] : []),
        `- **Participants (speaking order):** ${record.participants.join(", ")}`,
        `- **Rounds:** ${record.turns.at(-1).round}`,
        `- **Ended because:** ${endReason(record)}`, "",
        "## Original brief", "", record.topic + questionsFor(record), "",
        "## Outcome", "", summary
      ].join("\n");
      record.summaryDigest = digest(document);
      write(record);
      atomicWrite(target, document, true);
      if (fs.readFileSync(target, "utf8") !== document) throw new Error("Summary verification failed.");
      return finish(record);
    } catch (error) {
      console.error(`[NomadWorks] ${id}:`, error.message);
      return resumeMessage(id);
    } finally {
      conducting.delete(key);
    }
  }
  return { start, hostStep };
}
