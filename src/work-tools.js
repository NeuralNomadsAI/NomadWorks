import path from "node:path";
import { array, choice, criterionID, findingID, idField, kinds, object, routing, scrStates, taskStates, text, validator, verdict, visualVerdict, workFields } from "./work-schema.js";
import { createWork, listWork, readWork, summary, updateWork } from "./work-artifacts.js";
import { addVerification, replaceCriteria } from "./work-verification.js";
import { isTablePath, nextStage, syncStage, workStatus, workTreeStatus } from "./work-status.js";
import { describeTools, readHelp } from "./tool-help.js";

const prefix = "nomadworks_work_";
const roles = {
  product_manager: ["define", "coordinate", "decision", "scr"],
  workflow_runner: ["coordinate", "decision", "scr"],
  business_analyst: ["define", "decision", "scr"],
  technical_architect: ["define", "design"],
  tech_lead: ["design", "implement", "verify"],
  developer: ["implement"],
  qa_engineer: ["implement", "verify"],
  ui_ux_designer: ["visual"]
};
export const isWorkTool = name => name.startsWith(prefix);
const hasGroup = (agent, group) => group === "common" || (Object.hasOwn(roles, agent) && roles[agent].includes(group));
export function canUseWorkTool(agent, name) {
  return Object.hasOwn(workTools, name) && (name !== `${prefix}create` || hasGroup(agent, "define"));
}

const nextTask = {
  todo: ["pre_task_sync"], pre_task_sync: ["ready"], ready: ["in_progress"], in_progress: ["in_verification"],
  in_verification: ["post_task_sync", "in_progress"], post_task_sync: ["awaiting_acceptance", "in_verification", "in_progress"],
  awaiting_acceptance: ["done", "in_verification", "in_progress"],
  done: ["todo", "pre_task_sync", "in_progress", "in_verification"],
  abandoned: ["todo", "pre_task_sync", "in_progress", "in_verification"]
};
const nextScr = { proposed: ["review"], review: ["proposed", "approved"], approved: ["review", "implemented"], implemented: [] };

function transition(item, { to, reason }, stamp, ctx) {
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
  if (isScr && to === "approved" && !reason) throw new Error("Approval requires a reason citing the Product Owner's approval.");
  if (!isScr && from !== "blocked" && to === nextStage(item)) {
    const { blockers } = workStatus(item, ctx);
    if (blockers.length) throw new Error(blockers.map(b => `${b.owner}: ${b.action}`).join("\n"));
  }
  item.status = to;
  if (!isScr) {
    item.blocked_from = to === "blocked" ? from : null;
    item.pma_disposition = to === "done" ? "accepted" : to === "abandoned" ? "abandoned" : null;
  }
  item.history.push({ ...stamp, from, to, ...(reason ? { reason } : {}) });
}

const { actions: actionHelp, ...help } = readHelp(new URL("../src/work-tools.help.yaml", import.meta.url));
const actions = {};

function buildWorkTools() {
  const tools = {};
  function register(suffix, properties, required, execute, validationSchema) {
    const name = prefix + suffix;
    const input = object(properties, required);
    const valid = validator.compile(validationSchema ?? input);
    tools[name] = { input, execute(args, context) {
      if (!canUseWorkTool(context.agent, name)) throw new Error(`No access to ${name} for ${context.agent}.`);
      if (!valid(args)) throw new Error(validator.errorsText(valid.errors));
      return JSON.stringify(execute(args, context));
    } };
  }
  function mutation(group, action, properties, required, edit) {
    const input = object(properties, required);
    actions[action] = { group, input, valid: validator.compile(input), edit };
  }
  function append(group, action, field, properties, required) {
    mutation(group, action, properties, required, (item, args, stamp) => { item[field].push({ ...stamp, ...args }); });
  }
  function reportBatch(group, action, properties, required, addReport) {
    const reports = { ...array(object(properties, required)), minItems: 1 };
    mutation(group, action, { reports }, ["reports"], (item, args, stamp) => {
      for (const [index, report] of args.reports.entries()) {
        try {
          addReport(item, report, stamp);
        } catch (error) {
          throw new Error(`reports[${index}]: ${error.message}`, { cause: error });
        }
      }
    });
  }
  function patch(item, args) {
    if (!Object.keys(args).length) throw new Error("Supply at least one field to update.");
    Object.assign(item, args);
  }
  register("list", {
    kind: choice(...kinds), status: choice(...taskStates, ...scrStates), parent_id: idField, assigned_to: text,
    ...routing, query: text, limit: { type: "integer", minimum: 1, maximum: 100 }, cursor: idField
  }, [], (args, ctx) => listWork(ctx.worktree, args));
  register("get", {
    id: idField, parts: { ...array(choice(...Object.keys(workFields), "coverage", "all")), minItems: 1, uniqueItems: true }
  }, ["id"], ({ id, parts }, ctx) => {
    const item = readWork(ctx.worktree, id);
    const details = parts?.includes("all") ? item : Object.fromEntries((parts ?? []).map(key => [key, item[key] ?? null]));
    return { ...summary(item), ...details, ...workTreeStatus(item, ctx) };
  });
  register("create", {
    kind: choice(...kinds), title: text, parent_id: idField, ...routing, objective: text, scope: text, criteria: array(object({ text }))
  }, ["kind", "title"], (args, ctx) => {
    if (args.kind === "scr" && ctx.agent === "technical_architect") throw new Error("Only PMA or BA creates SCRs.");
    return createWork(ctx.worktree, args);
  });
  mutation("define", "update_brief", { title: text, objective: text, scope: text }, [], patch);
  mutation("define", "update_routing", routing, [], (item, args) => {
    if (item.kind === "scr") throw new Error("Routing applies to tasks and subtasks.");
    patch(item, args);
  });
  mutation("define", "set_criteria",
    { criteria: array(object({ id: criterionID, text }, ["text"])) }, ["criteria"],
    (item, { criteria }) => { item.criteria = replaceCriteria(item.criteria, criteria); });
  for (const [group, field] of [["design", "technical_plan"], ["coordinate", "execution_plan"]]) {
    mutation(group, `set_${field}`, { text }, ["text"], (item, args) => { item[field] = args.text; });
  }
  mutation("coordinate", "assign", { assigned_to: text, reason: text },
    ["assigned_to"], (item, args, stamp) => {
      item.assigned_to = args.assigned_to;
      if (args.reason) item.notes.push({ ...stamp, text: args.reason });
    });
  append("common", "add_note", "notes", { text }, ["text"]);
  mutation("common", "add_reference", {
    path: text, label: text
  }, ["path"], (item, args, stamp) => {
    const reference = path.posix.normalize(args.path.replaceAll("\\", "/"));
    if (path.win32.isAbsolute(args.path) || ["..", "."].includes(reference) || reference.startsWith("../")) {
      throw new Error("Supply a path relative to the repository root.");
    }
    if (item.references.some(ref => ref.path === reference)) return false;
    const stage = isTablePath(reference, item.id) && syncStage(item);
    item.references.push({ ...stamp, ...args, path: reference, ...(stage && { sync_stage: stage }) });
  });
  reportBatch("implement", "add_report", { summary: text, evidence: text }, ["summary"],
    (item, report, stamp) => item.implementation_reports.push({ ...stamp, ...report }));
  reportBatch("verify", "add_result",
    { finding: text, verdict, observed_verdict: verdict, evidence: text, ac_ids: { ...array(criterionID), uniqueItems: true }, retest_of: findingID },
    ["finding", "verdict"], addVerification);
  reportBatch("visual", "add_review", { finding: text, verdict: visualVerdict, evidence: text }, ["finding", "verdict"],
    (item, report, stamp) => item.visual_reviews.push({ ...stamp, ...report }));
  append("decision", "record_decision", "decisions",
    { decision: text, reason: text, decided_by: text }, ["decision", "reason", "decided_by"]);
  mutation("coordinate", "transition",
    { to: choice(...taskStates), reason: text }, ["to"], (item, args, stamp, ctx) => {
      if (item.kind === "scr") throw new Error("Use transition_scr for an SCR.");
      return transition(item, args, stamp, ctx);
    });
  mutation("scr", "transition_scr",
    { to: choice(...scrStates), reason: text }, ["to"], (item, args, stamp) => {
      if (item.kind !== "scr") throw new Error("Expected an SCR.");
      if (stamp.author === "workflow_runner" && args.to !== "implemented") throw new Error("Runner may only mark an SCR implemented.");
      return transition(item, args, stamp);
    });
  const variants = Object.entries(describeTools(actions, actionHelp)).map(([action, { input, description }]) =>
    object({ action: { ...choice(action), description }, ...input.properties }, ["action", ...input.required]));
  // Validate the envelope here, then dispatch by action for a precise error
  // instead of listing mismatches against every unrelated union variant.
  const envelope = { id: idField, operations: { type: "array", minItems: 1 } };
  register("update", { ...envelope, operations: { ...envelope.operations, items: { anyOf: variants } } },
    ["id", "operations"], update, object(envelope));
  return describeTools(tools, help);
}

function update({ id, operations }, ctx) {
  let receipt;
  return updateWork(ctx.worktree, id, item => {
    const stamp = { author: ctx.agent, at: new Date().toISOString() };
    const firstFinding = item.verification.length;
    let applied = 0, reports = 0;
    for (const [index, operation] of operations.entries()) {
      const { action, ...args } = operation ?? {};
      try {
        if (typeof action !== "string" || !Object.hasOwn(actions, action)) throw new Error("Unknown update action.");
        const { group, valid, edit } = actions[action];
        if (!hasGroup(ctx.agent, group)) throw new Error(`No access to ${action} for ${ctx.agent}.`);
        if (!valid(args)) {
          const extra = valid.errors.find(e => e.keyword === "additionalProperties");
          throw new Error(extra ? `Unexpected field ${extra.params.additionalProperty} at ${extra.instancePath || "operation"}.`
            : validator.errorsText(valid.errors));
        }
        if (edit(item, args, stamp, ctx) !== false) applied++;
        reports += args.reports?.length ?? 0;
      } catch (error) {
        throw new Error(`${id} operations[${index}] (${action}): ${error.message} No changes saved.`, { cause: error });
      }
    }
    // Compute the response while rollback is still possible, before publication.
    receipt = { ...summary(item), ...workStatus(item, ctx), operations_applied: applied };
    if (reports) receipt.report_count = reports;
    if (item.verification.length > firstFinding) receipt.finding_ids = item.verification.slice(firstFinding).map(f => f.id);
    if (operations.some(op => op.action === "set_criteria")) receipt.criteria = item.criteria;
    return applied > 0;
  }, () => receipt);
}

export const workTools = buildWorkTools();

// Never mutate the shared tool definition: different roles can run concurrently.
export function updateInputFor(agent) {
  const input = structuredClone(workTools.nomadworks_work_update.input);
  const items = input.properties.operations.items;
  items.anyOf = items.anyOf.filter(({ properties }) => {
    const [action] = properties.action.enum;
    if (!hasGroup(agent, actions[action].group)) return false;
    if (agent === "workflow_runner") {
      if (action === "transition_scr") properties.to.enum = ["implemented"];
      if (action === "transition") properties.to.enum = taskStates.filter(s => !["done", "abandoned"].includes(s));
    }
    return true;
  });
  return input;
}
