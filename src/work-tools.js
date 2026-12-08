import path from "node:path";
import { array, choice, criterionID, findingID, idField, kinds, object, routing, scrStates, taskStates, text, validator, verdict, visualVerdict, workFields } from "./work-schema.js";
import { createWork, listWork, readWork, summary, updateWork } from "./work-artifacts.js";
import { addVerification, coverage, replaceCriteria } from "./work-verification.js";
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

function buildWorkTools() {
  const tools = {};
  function register(suffix, properties, required, execute) {
    const name = prefix + suffix;
    const input = object(properties, required);
    const valid = validator.compile(input);
    tools[name] = { input, execute(args, context) {
      if (!canUseWorkTool(context.agent, name)) throw new Error(`No access to ${name} for ${context.agent}.`);
      if (!valid(args)) throw new Error(validator.errorsText(valid.errors));
      return JSON.stringify(execute(args, context));
    } };
  }
  function mutation(suffix, properties, required, edit, result) {
    register(suffix, { id: idField, ...properties }, ["id", ...required], ({ id, ...args }, ctx) =>
      updateWork(ctx.worktree, id, item => edit(item, args, { author: ctx.agent, at: new Date().toISOString() }, ctx), result));
  }
  function append(suffix, field, properties, required) {
    mutation(suffix, properties, required, (item, args, stamp) => { item[field].push({ ...stamp, ...args }); });
  }
  function reportBatch(suffix, properties, required, addReport, receipt = () => ({})) {
    const reports = { ...array(object(properties, required)), minItems: 1 };
    register(suffix, { id: idField, reports }, ["id", "reports"], ({ id, reports }, ctx) =>
      updateWork(ctx.worktree, id, item => {
        const stamp = { author: ctx.agent, at: new Date().toISOString() };
        for (const [index, report] of reports.entries()) {
          try {
            addReport(item, report, stamp);
          } catch (error) {
            throw new Error(`reports[${index}]: ${error.message}`, { cause: error });
          }
        }
      }, item => ({ ...summary(item), report_count: reports.length, ...receipt(item, reports.length) })));
  }
  function patch(item, args) {
    if (!Object.keys(args).length) throw new Error("Supply at least one field to update.");
    Object.assign(item, args);
  }
  register("common_list", {
    kind: choice(...kinds), status: choice(...taskStates, ...scrStates), parent_id: idField, assigned_to: text,
    ...routing, query: text, limit: { type: "integer", minimum: 1, maximum: 100 }, cursor: idField
  }, [], (args, ctx) => listWork(ctx.worktree, args));
  register("common_get", {
    id: idField, parts: { ...array(choice(...Object.keys(workFields), "coverage", "all")), minItems: 1, uniqueItems: true }
  }, ["id"], ({ id, parts }, ctx) => {
    const item = readWork(ctx.worktree, id);
    if (!parts) return summary(item);
    if (parts.includes("all")) return item;
    return { id, ...Object.fromEntries(parts.map(key => [key, key === "coverage" ? coverage(item) : item[key] ?? null])) };
  });
  register("common_get_status", { id: idField }, ["id"],
    ({ id }, ctx) => workTreeStatus(readWork(ctx.worktree, id), ctx));
  register("define_create", {
    kind: choice(...kinds), title: text, parent_id: idField, ...routing, objective: text, criteria: array(object({ text }))
  }, ["kind", "title"], (args, ctx) => {
    if (args.kind === "scr" && ctx.agent === "technical_architect") throw new Error("Only PMA or BA creates SCRs.");
    return createWork(ctx.worktree, args);
  });
  mutation("define_update_brief", { title: text, objective: text, scope: text }, [], patch);
  mutation("define_update_routing", routing, [], (item, args) => {
    if (item.kind === "scr") throw new Error("Routing applies to tasks and subtasks.");
    patch(item, args);
  });
  mutation("define_set_criteria",
    { criteria: array(object({ id: criterionID, text }, ["text"])) }, ["criteria"],
    (item, { criteria }) => { item.criteria = replaceCriteria(item.criteria, criteria); },
    item => ({ ...summary(item), criteria: item.criteria }));
  for (const [suffix, field] of [["design_set_technical_plan", "technical_plan"],
    ["coordinate_set_execution_plan", "execution_plan"]]) {
    mutation(suffix, { text }, ["text"], (item, args) => { item[field] = args.text; });
  }
  mutation("coordinate_assign", { assigned_to: text, reason: text },
    ["assigned_to"], (item, args, stamp) => {
      item.assigned_to = args.assigned_to;
      if (args.reason) item.notes.push({ ...stamp, text: args.reason });
    });
  append("common_add_note", "notes", { text }, ["text"]);
  mutation("common_add_reference", {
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
  reportBatch("implement_add_report", { summary: text, evidence: text }, ["summary"],
    (item, report, stamp) => item.implementation_reports.push({ ...stamp, ...report }));
  reportBatch("verify_add_result",
    { finding: text, verdict, observed_verdict: verdict, evidence: text, ac_ids: { ...array(criterionID), uniqueItems: true }, retest_of: findingID },
    ["finding", "verdict"], addVerification,
    (item, count) => ({ finding_ids: item.verification.slice(-count).map(f => f.id) }));
  reportBatch("visual_add_review", { finding: text, verdict: visualVerdict, evidence: text }, ["finding", "verdict"],
    (item, report, stamp) => item.visual_reviews.push({ ...stamp, ...report }));
  append("decision_record", "decisions",
    { decision: text, reason: text, decided_by: text }, ["decision", "reason", "decided_by"]);
  mutation("coordinate_transition_task",
    { to: choice(...taskStates), reason: text }, ["to"], (item, args, stamp, ctx) => {
      if (item.kind === "scr") throw new Error("Use the SCR transition tool.");
      return transition(item, args, stamp, ctx);
    });
  mutation("scr_transition",
    { to: choice(...scrStates), reason: text }, ["to"], (item, args, stamp) => {
      if (item.kind !== "scr") throw new Error("Expected an SCR.");
      if (stamp.author === "workflow_runner" && args.to !== "implemented") throw new Error("Runner may only mark an SCR implemented.");
      return transition(item, args, stamp);
    });
  return tools;
}

export const workTools = describeTools(buildWorkTools(), readHelp(new URL("../src/work-tools.help.yaml", import.meta.url)));
