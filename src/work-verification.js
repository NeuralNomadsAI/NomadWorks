// IDs are local to a work item. Retired criteria remain available for interpreting
// old reports, and append-only findings keep retest chains auditable.
export function replaceCriteria(previous, requested) {
  let highest = previous.reduce((max, c) => Math.max(max, Number(c.id.slice(3))), 0);
  const kept = new Set();
  const active = requested.map(({ id, text }) => {
    if (!id) return { id: `AC-${++highest}`, text, revision: 1, retired: false };
    const old = previous.find(c => c.id === id && !c.retired);
    if (!old || kept.has(id)) throw new Error(`Unknown, retired or repeated criterion: ${id}`);
    kept.add(id);
    return { ...old, text, revision: old.revision + Number(text !== old.text) };
  });
  return [...active, ...previous.filter(c => !kept.has(c.id)).map(c => ({ ...c, retired: true }))];
}

export function addVerification(item, { ac_ids, retest_of, ...result }, stamp) {
  const active = item.criteria.filter(c => !c.retired);
  let ids = ac_ids ?? [];
  if (retest_of) {
    const prior = item.verification.find(f => f.id === retest_of);
    if (!prior || prior.author !== stamp.author || item.verification.some(f => f.retest_of === retest_of)) {
      throw new Error("Retest your own latest finding in that chain.");
    }
    const original = prior.criteria.map(c => c.id).filter(id => active.some(c => c.id === id));
    ids = ac_ids ?? original;
    if (original.some(id => !ids.includes(id))) throw new Error("Retest all still-active criteria of the original finding.");
  }
  const criteria = ids.map(id => {
    const criterion = active.find(c => c.id === id);
    if (!criterion) throw new Error(`Unknown or retired criterion on ${item.id}: ${id}`);
    return { id, revision: criterion.revision };
  });
  item.verification.push({ ...stamp, id: `F-${item.verification.length + 1}`, ...result, criteria, ...(retest_of && { retest_of }) });
}

export function coverage(item) {
  return item.criteria.filter(c => !c.retired).map(({ id, text, revision }) => {
    const reviewers = {};
    for (const f of item.verification) {
      const snapshot = f.criteria.find(c => c.id === id);
      if (snapshot) reviewers[f.author] = { finding_id: f.id, verdict: snapshot.revision === revision ? f.verdict : "needs_recheck",
        ...(f.observed_verdict && { observed_verdict: f.observed_verdict }),
        ...(f.evidence && { evidence: f.evidence }) };
    }
    return { id, text, revision, reviewers };
  });
}

export function latestFindings(item) {
  const retested = new Set(item.verification.map(f => f.retest_of));
  return item.verification.filter(f => !retested.has(f.id));
}
