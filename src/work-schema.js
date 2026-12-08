import Ajv from "ajv";

// This schema describes the parsed YAML value. The same field definitions
// are used in tool inputs and in the schema shipped with the package.
export const text = { type: "string", minLength: 1, pattern: "\\S" };
export const choice = (...values) => ({ type: "string", enum: values });
export const object = (properties, required = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false
});
export const array = items => ({ type: "array", items });
export const kinds = ["scr", "task", "subtask"];
export const routing = {
  complexity: choice("tiny", "standard", "complex"),
  track: choice("technical", "investigation", "spec"),
  slice: choice("foundation", "core", "logic", "ui", "polish", "qa", "docs")
};
export const taskStates = ["todo", "pre_task_sync", "ready", "in_progress", "in_verification", "post_task_sync",
  "awaiting_acceptance", "done", "blocked", "abandoned"];
export const scrStates = ["proposed", "review", "approved", "implemented"];
export const verdict = choice("pass", "fail", "unverified");
export const visualVerdict = choice("good", "needs_fix_now", "future_enhancement");
const serial = "(?:\\d{4}-\\d{2}-\\d{2}-)?\\d+";
const scr = `SCR-${serial}`;
const task = `(?:TASK-${serial}|${scr}-T\\d+)`;
const subtask = `${task}\\.\\d+`;
const pattern = source => ({ type: "string", pattern: `^${source}$` });
export const ids = { scr: pattern(scr), task: pattern(task), subtask: pattern(subtask) };
export const idField = pattern(`(?:${scr}|${task}|${subtask})`);
export function idKind(id) {
  for (const kind of kinds) if (typeof id === "string" && new RegExp(ids[kind].pattern).test(id)) return kind;
  throw new Error(`Invalid work ID: ${id}`);
}

const nullable = schema => ({ anyOf: [schema, { type: "null" }] });
const prose = { type: "string" };
const entry = (properties, required) => array(object({ author: text, at: text, ...properties },
  ["author", "at", ...(required ?? Object.keys(properties))]));
export const criterionID = pattern("AC-[1-9]\\d*");
export const findingID = pattern("F-[1-9]\\d*");
const revision = { type: "integer", minimum: 1 };
const criterionVersion = { id: criterionID, revision };
export const workFields = {
  schema_version: { const: 2 }, id: idField, kind: choice(...kinds), parent_id: nullable(idField),
  title: text, status: choice(...taskStates, ...scrStates), assigned_to: nullable(text),
  ...routing, pma_disposition: nullable(choice("accepted", "abandoned")), blocked_from: nullable(choice(...taskStates)),
  objective: prose, scope: prose, criteria: array(object({ ...criterionVersion, text, retired: { type: "boolean" } })), technical_plan: prose, execution_plan: prose,
  notes: entry({ text }), references: entry({ path: text, label: text, sync_stage: choice("pre_spec_sync", "pre_task_sync", "post_task_sync") }, ["path"]),
  implementation_reports: entry({ summary: text, evidence: text }, ["summary"]),
  verification: entry({ id: findingID, finding: text, verdict, observed_verdict: verdict, evidence: text, criteria: array(object(criterionVersion)), retest_of: findingID },
    ["id", "finding", "verdict", "criteria"]),
  visual_reviews: entry({ finding: text, verdict: visualVerdict, evidence: text }, ["finding", "verdict"]),
  decisions: entry({ decision: text, reason: text, decided_by: text }),
  history: entry({ from: text, to: text, reason: text }, ["from", "to"])
};
const taskOnly = [...Object.keys(routing), "pma_disposition", "blocked_from"];
export const workSchema = {
  $schema: "http://json-schema.org/draft-07/schema#", title: "NomadWorks work item v2",
  ...object(workFields, Object.keys(workFields).filter(key => !taskOnly.includes(key))),
  allOf: kinds.map(kind => ({
    if: { properties: { kind: { const: kind } } },
    then: {
      properties: {
        id: ids[kind], status: choice(...(kind === "scr" ? scrStates : taskStates)),
        parent_id: kind === "scr" ? { type: "null" } : kind === "task" ? nullable(ids.scr) : ids.task
      },
      ...(kind === "scr" ? { not: { anyOf: taskOnly.map(key => ({ required: [key] })) } } : { required: taskOnly })
    }
  }))
};
export const validator = new Ajv({ allErrors: true, strictRequired: false });
const validWork = validator.compile(workSchema);
export function workParentID(id) {
  if (id.includes(".")) return id.split(".")[0];
  return id.match(/^(SCR-.+)-T\d+$/)?.[1] ?? null;
}
export function validateWork(item, id) {
  if (!validWork(item)) throw new Error(`${id}: ${validator.errorsText(validWork.errors)}`);
  if (item.id !== id || item.kind !== idKind(id)) throw new Error(`${id}: stored ID or kind does not match its path.`);
  const parent = workParentID(id);
  if (item.parent_id !== parent) throw new Error(`${id}: parent_id must be ${parent}.`);
  const criteria = new Map(item.criteria.map(c => [c.id, c.revision]));
  if (criteria.size !== item.criteria.length) throw new Error(`${id}: duplicate criterion ID.`);
  const findings = new Map();
  const retested = new Set();
  for (const f of item.verification) {
    if (f.id !== `F-${findings.size + 1}`) throw new Error(`${id}: invalid finding sequence at ${f.id}.`);
    const cited = new Set();
    for (const c of f.criteria) {
      if (!criteria.has(c.id) || c.revision > criteria.get(c.id) || cited.has(c.id)) {
        throw new Error(`${id}: invalid criterion citation on ${f.id}.`);
      }
      cited.add(c.id);
    }
    if (f.retest_of && (findings.get(f.retest_of)?.author !== f.author || retested.has(f.retest_of))) {
      throw new Error(`${id}: invalid retest on ${f.id}.`);
    }
    if (f.retest_of) retested.add(f.retest_of);
    findings.set(f.id, f);
  }
  if (item.kind !== "scr") {
    const disposition = { done: "accepted", abandoned: "abandoned" }[item.status] ?? null;
    if (item.pma_disposition !== disposition) throw new Error(`${id}: inconsistent PMA disposition.`);
    const resumable = taskStates.filter(state => !["done", "abandoned", "blocked"].includes(state));
    if (item.status === "blocked" ? !resumable.includes(item.blocked_from) : item.blocked_from !== null) {
      throw new Error(`${id}: invalid blocked_from state.`);
    }
  }
  return item;
}
