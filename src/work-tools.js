import path from "node:path";
import { array, choice, idField, kinds, object, routing, scrStates, taskStates, text, validator, verdict, visualVerdict, workFields } from "./work-schema.js";
import { createWork, listWork, readWork, summary, updateWork } from "./work-artifacts.js";

const prefix = "nomadworks_work_";
const roles = {
  product_manager: ["define", "coordinate", "decision", "scr"],
  workflow_runner: ["coordinate", "decision", "scr"],
  business_analyst: ["define", "decision", "scr"],
  technical_architect: ["define", "design"],
  tech_lead: ["design", "implement", "verify"],
  developer: ["implement"],
  qa_engineer: ["verify"],
  ui_ux_designer: ["visual"]
};
export const isWorkTool = name => name.startsWith(prefix);
export function workGroups(agent) {
  return ["common", ...(Object.hasOwn(roles, agent) ? roles[agent] : [])].map(group => `${prefix}${group}_*`);
}
export function canUseWorkTool(agent, name) {
  return workGroups(agent).some(pattern => name.startsWith(pattern.slice(0, -1)));
}

const nextTask = {
  todo: ["pre_task_sync"], pre_task_sync: ["ready"], ready: ["in_progress"], in_progress: ["in_verification"],
  in_verification: ["post_task_sync", "in_progress"], post_task_sync: ["awaiting_acceptance", "in_verification", "in_progress"],
  awaiting_acceptance: ["done", "in_verification", "in_progress"],
  done: ["todo", "pre_task_sync", "in_progress", "in_verification"],
  abandoned: ["todo", "pre_task_sync", "in_progress", "in_verification"]
};
const nextScr = { proposed: ["review"], review: ["proposed", "approved"], approved: ["review", "implemented"], implemented: [] };

function transition(item, { to, reason }, stamp) {
  const from = item.status;
  if (from === to) return false;
  const isScr = item.kind === "scr";
  const terminal = ["done", "abandoned"];
  if (!isScr && stamp.author !== "product_manager" && (terminal.includes(to) || terminal.includes(from))) {
    throw new Error("Only PMA may accept, abandon, or reopen a task or subtask.");
  }
  let allowed;
  if (isScr) allowed = nextScr[from];
  else if (from === "blocked") allowed = [item.blocked_from, "abandoned"];
  else if (terminal.includes(from)) allowed = nextTask[from];
  else allowed = [...nextTask[from], "blocked", "abandoned"];
  if (!allowed.includes(to)) throw new Error(`Cannot transition ${item.id} from ${from} to ${to}. Allowed: ${allowed.join(", ") || "none"}.`);
  item.status = to;
  if (!isScr) {
    item.blocked_from = to === "blocked" ? from : null;
    item.pma_disposition = to === "done" ? "accepted" : to === "abandoned" ? "abandoned" : null;
  }
  item.history.push({ ...stamp, from, to, ...(reason ? { reason } : {}) });
}

function buildWorkTools() {
  const tools = {};
  function register(suffix, description, properties, required, execute) {
    const name = prefix + suffix;
    const input = object(properties, required);
    const valid = validator.compile(input);
    tools[name] = { description, input, execute(args, context) {
      if (!canUseWorkTool(context.agent, name)) throw new Error(`No access to ${name} for ${context.agent}.`);
      if (!valid(args)) throw new Error(validator.errorsText(valid.errors));
      return JSON.stringify(execute(args, context));
    } };
  }
  function mutation(suffix, description, properties, required, edit) {
    register(suffix, description, { id: idField, ...properties }, ["id", ...required], ({ id, ...args }, ctx) =>
      updateWork(ctx.worktree, id, item => edit(item, args, { author: ctx.agent, at: new Date().toISOString() })));
  }
  function append(suffix, description, field, properties, required) {
    mutation(suffix, description, properties, required, (item, args, stamp) => { item[field].push({ ...stamp, ...args }); });
  }
  function patch(item, args) {
    if (!Object.keys(args).length) throw new Error("Supply at least one field to update.");
    Object.assign(item, args);
  }
  register("common_list", "List current-checkout work by filter. Pass next_cursor as cursor with the same filters.", {
    kind: choice(...kinds), status: choice(...taskStates, ...scrStates), parent_id: idField, assigned_to: text,
    ...routing, query: text, limit: { type: "integer", minimum: 1, maximum: 100 }, cursor: idField
  }, [], (args, ctx) => listWork(ctx.worktree, args));
  register("common_get", "Read a work item by ID. Defaults to its summary; request named parts or 'all'.", {
    id: idField, parts: { ...array(choice(...Object.keys(workFields), "all")), minItems: 1, uniqueItems: true }
  }, ["id"], ({ id, parts }, ctx) => {
    const item = readWork(ctx.worktree, id);
    if (!parts) return summary(item);
    if (parts.includes("all")) return item;
    return { id, ...Object.fromEntries(parts.map(key => [key, item[key] ?? null])) };
  });
  register("define_create", "Create YAML work. SCR: PMA/BA. Task: supply routing, optionally parent_id=SCR. Subtask: parent_id=task and slice; inherits track and complexity.", {
    kind: choice(...kinds), title: text, parent_id: idField, ...routing, objective: text, criteria: text
  }, ["kind", "title"], (args, ctx) => {
    if (args.kind === "scr" && ctx.agent === "technical_architect") throw new Error("Only PMA or BA creates SCRs.");
    return createWork(ctx.worktree, args);
  });
  mutation("define_update_brief", "Update only the supplied definition fields.", { title: text, objective: text, scope: text }, [], patch);
  mutation("define_update_routing", "Update only supplied task/subtask routing fields.", routing, [], (item, args) => {
    if (item.kind === "scr") throw new Error("Routing applies to tasks and subtasks.");
    patch(item, args);
  });
  for (const [suffix, field] of [["define_set_criteria", "criteria"], ["design_set_technical_plan", "technical_plan"],
    ["coordinate_set_execution_plan", "execution_plan"]]) {
    mutation(suffix, `Replace ${field} with Markdown text.`, { text }, ["text"], (item, args) => { item[field] = args.text; });
  }
  mutation("coordinate_assign", "Assign work; optionally append the reason as a handoff note.", { assigned_to: text, reason: text },
    ["assigned_to"], (item, args, stamp) => {
      item.assigned_to = args.assigned_to;
      if (args.reason) item.notes.push({ ...stamp, text: args.reason });
    });
  append("common_add_note", "Append an attributed note.", "notes", { text }, ["text"]);
  mutation("common_add_reference", "Link a reference once, including a roundtable summary. Supply a repository-relative path.", {
    path: text, label: text
  }, ["path"], (item, args, stamp) => {
    const reference = path.posix.normalize(args.path.replaceAll("\\", "/"));
    if (path.win32.isAbsolute(args.path) || ["..", "."].includes(reference) || reference.startsWith("../")) {
      throw new Error("Supply a path relative to the repository root.");
    }
    if (item.references.some(ref => ref.path === reference)) return false;
    item.references.push({ ...stamp, ...args, path: reference });
  });
  append("implement_add_report", "Append implementation results and optional evidence.", "implementation_reports",
    { summary: text, evidence: text }, ["summary"]);
  append("verify_add_result", "Append an independent finding or retest.", "verification",
    { finding: text, verdict, evidence: text }, ["finding", "verdict"]);
  append("visual_add_review", "Append a visual finding based on visual evidence.", "visual_reviews",
    { finding: text, verdict: visualVerdict, evidence: text }, ["finding", "verdict"]);
  append("decision_record", "Record a decision and who actually made it.", "decisions",
    { decision: text, reason: text, decided_by: text }, ["decision", "reason", "decided_by"]);
  mutation("coordinate_transition_task", "Transition a task/subtask from its current state. Only PMA may accept, abandon or reopen.",
    { to: choice(...taskStates), reason: text }, ["to"], (item, args, stamp) => {
      if (item.kind === "scr") throw new Error("Use the SCR transition tool.");
      return transition(item, args, stamp);
    });
  mutation("scr_transition", "Transition an SCR. Record the source of PO approval in reason. Runner may only mark delivery implemented.",
    { to: choice(...scrStates), reason: text }, ["to"], (item, args, stamp) => {
      if (item.kind !== "scr") throw new Error("Expected an SCR.");
      if (stamp.author === "workflow_runner" && args.to !== "implemented") throw new Error("Runner may only mark an SCR implemented.");
      return transition(item, args, stamp);
    });
  return tools;
}

export const workTools = buildWorkTools();
