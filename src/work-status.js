import fs from "node:fs";
import path from "node:path";
import { localIds, discussionDir } from "./work-layout.js";
import { readWork } from "./work-artifacts.js";
import { coverage, latestFindings } from "./work-verification.js";
import { workParentID } from "./work-schema.js";

const forward = {
  todo: "pre_task_sync", pre_task_sync: "ready", ready: "in_progress", in_progress: "in_verification",
  in_verification: "post_task_sync", post_task_sync: "awaiting_acceptance", awaiting_acceptance: "done",
  proposed: "review", review: "approved", approved: "implemented"
};
const actions = {
  todo: "Start the pre-task roundtable.", pre_task_sync: "Review the sync outcome and mark ready.",
  ready: "Assign the execution owner and begin work.", in_progress: "Hand the recorded work or test results to review.",
  in_verification: "Start the post-task review roundtable.", post_task_sync: "Review the sync outcome and request PMA acceptance.",
  awaiting_acceptance: "PMA decision needed: review the evidence and commit the closure record if accepted.",
  proposed: "Submit the proposal for review.", review: "Obtain PO approval and cite it in the transition reason.",
  approved: "Mark implemented after checking delivery.", blocked: "Resolve the recorded blocker and resume the saved stage."
};

export function syncStage(item) {
  if (item.kind === "scr") return "pre_spec_sync";
  if (["todo", "pre_task_sync"].includes(item.status)) return "pre_task_sync";
  if (["in_verification", "post_task_sync"].includes(item.status)) return "post_task_sync";
}
export function isTablePath(file, owner) {
  const folder = path.posix.dirname(file);
  return (folder === discussionDir("roundtables", owner) || folder === discussionDir("roundtables")) &&
    /^ROUNDTABLE-\d+\.md$/.test(path.posix.basename(file));
}

export function nextStage(item) {
  return item.status === "blocked" ? item.blocked_from : forward[item.status] ?? null;
}

function hasSummary(root, items, stage) {
  return items.some(item => item.references.some(ref => ref.sync_stage === stage && isTablePath(ref.path, item.id) &&
    fs.statSync(path.join(root, ref.path), { throwIfNoEntry: false })?.isFile()));
}

function readiness(item, root, teamMode, missing) {
  if (!item.objective.trim()) missing("business_analyst", "Record the objective.");
  if (!item.criteria.some(c => !c.retired)) missing("business_analyst", "Define testable acceptance criteria.");
  const parent = item.kind === "subtask" ? readWork(root, item.parent_id) : item;
  const related = item === parent ? [item] : [item, parent];
  if (!hasSummary(root, related, "pre_task_sync")) missing("coordinator", "Link a published pre-task sync summary.");
  if (item.track === "spec" && !parent.parent_id) missing("product_manager", "Define this work under an SCR.");
  if (parent.parent_id && ["spec", "technical"].includes(item.track)) {
    const scr = readWork(root, parent.parent_id);
    if (item.track === "technical" && !["approved", "implemented"].includes(scr.status)) {
      missing("product_manager", "Provide an approved parent SCR.");
    }
  }
  if (item.complexity !== "complex") return;
  if (teamMode === "mini") missing("product_manager", "Rescope complex work or switch to full team mode.");
  if (item.track !== "technical" || !parent.parent_id || related.some(r => r.technical_plan.trim())) return;
  const childHasPlan = item.kind === "task" && [...localIds(root, "subtask", item.id)].some(id =>
    readWork(root, id).technical_plan.trim());
  if (!childHasPlan) missing("technical_architect", "Record the agreed technical plan on the task or its relevant slice.");
}

// Index descendant filenames before reading records so a missing or invalid
// intermediate task cannot hide its subtasks. IDs encode their validated parent.
export function workTreeStatus(root, ctx) {
  const children = new Map();
  const errors = [];
  function link(parent, child) {
    if (!children.has(parent)) children.set(parent, new Set());
    children.get(parent).add(child);
  }
  const kinds = root.kind === "scr" ? ["task", "subtask"] : root.kind === "task" ? ["subtask"] : [];
  for (const kind of kinds) {
    try {
      const invalid = (id, error) => errors.push({ id, message: error.message });
      for (const id of localIds(ctx.worktree, kind, root.id, invalid)) {
        const parent = workParentID(id);
        link(parent, id);
        if (parent !== root.id) link(root.id, parent);
      }
    } catch (error) {
      errors.push({ id: root.id, message: `Cannot list all ${kind} records: ${error.message}` });
    }
  }

  function visit(id) {
    let node = { id, status: null };
    try {
      const item = id === root.id ? root : readWork(ctx.worktree, id);
      node = { id, kind: item.kind, title: item.title, status: item.status,
        implementation_report_count: item.implementation_reports.length,
        verification_roles: [...new Set(item.verification.map(f => f.author))],
        visual_reviews: item.visual_reviews };
      Object.assign(node, workStatus(item, ctx));
    } catch (error) {
      errors.push({ id, message: error.message });
    }
    node.children = [...(children.get(id) ?? [])].sort().map(visit);
    return node;
  }
  const result = visit(root.id);
  return { ...result, tree_read_complete: errors.length === 0, read_errors: errors };
}

function verification(item, mode, rows, findings, missing) {
  for (const f of findings) {
    if (f.verdict !== "pass") missing(f.author, `Retest ${f.id} (${f.verdict}): ${f.finding}`);
  }
  if (item.track !== "technical") return;
  const reviewOwner = mode === "mini" ? "tech_lead" : "qa_engineer";
  if (!rows.length) missing("business_analyst", "Define testable acceptance criteria.");
  for (const row of rows) {
    if (!Object.values(row.reviewers).some(result => result.verdict === "pass")) {
      missing(reviewOwner, `Record a current passing result for ${row.id}.`);
    }
  }
  // Independent sign-offs and AC coverage answer different questions. A
  // reviewer can sign off exploratory checks without duplicating another's tests.
  // Change delivery retains its independent sign-offs. Standalone checks can
  // satisfy their criteria with QA evidence, even if QA also authored tests.
  if (!item.id.startsWith("SCR-")) return;
  const roles = mode === "full" && item.complexity === "complex" ? ["qa_engineer", "tech_lead"] : ["tech_lead"];
  for (const role of roles) {
    const covered = rows.some(row => row.reviewers[role]?.verdict === "pass");
    const exploratoryPass = findings.some(f => f.author === role && f.verdict === "pass" && !f.criteria.length);
    if (!covered && !exploratoryPass) {
      missing(role, "Record a passing verification result for this work.");
    }
  }
}

// Evaluate the expected forward step only. Correction, block, resume, reopen and
// abandonment use their lifecycle edges rather than a forward-delivery gate.
export function workStatus(item, { worktree, teamMode = "full" }) {
  const rows = coverage(item);
  const findings = latestFindings(item);
  const next = nextStage(item);
  const coordinator = teamMode === "full" && item.complexity === "complex" && item.track === "technical"
    ? "workflow_runner" : "product_manager";
  const blockers = [];
  const missing = (owner, action) => blockers.push({ owner: owner === "coordinator" ? coordinator : owner, action });
  if (item.status === "blocked") missing(item.assigned_to ?? coordinator, item.history.at(-1)?.reason ?? "Resolve the recorded blocker.");
  if (["pre_task_sync", "ready"].includes(item.status)) readiness(item, worktree, teamMode, missing);
  if (["in_progress", "in_verification", "post_task_sync", "awaiting_acceptance"].includes(item.status) &&
      item.track === "technical" && !item.implementation_reports.length && !item.verification.length) {
    missing(item.assigned_to ?? coordinator, "Record an implementation report or a verification result.");
  }
  if (["in_verification", "post_task_sync", "awaiting_acceptance"].includes(item.status)) {
    verification(item, teamMode, rows, findings, missing);
  }
  if (["post_task_sync", "awaiting_acceptance"].includes(item.status)) {
    const related = item.kind === "subtask" ? [item, readWork(worktree, item.parent_id)] : [item];
    if (!hasSummary(worktree, related, "post_task_sync")) missing("coordinator", "Link a published post-task sync summary.");
  }
  const decisionOwner = { awaiting_acceptance: "product_manager", review: "Product Owner" };
  const owner = blockers[0]?.owner ?? decisionOwner[item.status] ?? coordinator;
  return {
    id: item.id, status: item.status, assigned_to: item.assigned_to, next_stage: next, blockers,
    can_advance: next !== null && !blockers.length, next_owner: next ? owner : null,
    next_action: item.status === "blocked" ? actions.blocked : blockers[0]?.action ?? actions[item.status] ?? null,
    ...(item.status === "blocked" && { blocked_from: item.blocked_from, reason: item.history.at(-1)?.reason ?? null }),
    ...(item.pma_disposition && { disposition: item.pma_disposition }), coverage: rows,
    outstanding_findings: findings.filter(f => f.verdict !== "pass")
  };
}
