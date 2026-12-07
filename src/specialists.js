export const specialistRoles = ["business_analyst", "technical_architect", "developer", "qa_engineer", "tech_lead", "ui_ux_designer"];
const deny = action => ({ action, resource: "*", effect: "deny" });

// OpenCode 2.3.2: native.execute announces the new child via progress
// before admitting its prompt. The native report is enqueued in the parent's
// inbox before the next model step. Don't synthesize a second notification.
export function specialistBarrier(ctx, lifetime, title) {
  const pending = new Map();
  const stream = new AbortController();
  const resuming = new Set();
  const backgroundCalls = new Set();
  const callKey = c => JSON.stringify([c.sessionID, c.messageID, c.id]);
  // Stop Discussion is an asynchronous plugin operation, not a model choice
  // about how to delegate. Use the installed native tool with its normal checks.
  async function inBackground(call, fn) {
    const key = callKey(call);
    backgroundCalls.add(key);
    try { return await fn(); } finally { backgroundCalls.delete(key); }
  }
  function notice(event) {
    if (event.type === "session.execution.interrupted" || event.type === "session.execution.failed") {
      const slot = pending.get(event.data.sessionID);
      if (!slot) return;
      const interrupted = event.type === "session.execution.interrupted";
      const report = interrupted ? `Specialist execution interrupted (${event.data.reason}).`
        : event.data.error?.message || "Specialist execution failed.";
      // A terminal report may also arrive in the parent inbox. The first
      // resolution wins; neither path interrupts the other specialists.
      slot.resolve({ state: interrupted ? "cancelled" : "error", report });
      return;
    }
    if (event.type !== "session.inbox.enqueued") return;
    const item = event.data.item;
    if (item.type !== "synthetic") return;
    const { metadata, text } = item.payload;
    if (metadata?.source !== "subagent" || typeof text !== "string") return;
    const slot = pending.get(metadata.childID);
    if (!slot || slot.parent !== event.data.sessionID || !["completed", "error", "cancelled"].includes(metadata.state)) return;
    // Native metadata says "completed" even when the report header says
    // "running" (e.g. background shell work). Wait for a terminal report.
    const header = `sessionID="${metadata.childID}" state="${metadata.state}"`;
    if (!text.startsWith(`<subagent ${header}`) && !text.startsWith(`<background-result kind="subagent" ${header}`)) return;
    slot.resolve({ sessionID: metadata.childID, state: metadata.state, report: text });
  }
  function register(editor, managedAgents) {
    editor.update("subagent", tool => {
      const launch = tool.execute;
      tool.execute = async (input, call) => {
        const { agent, description, prompt, sessionID } = input;
        if (!managedAgents.has(agent) || !managedAgents.has(call.agent)) return launch(input, call);
        const parent = call.sessionID;
        const leaf = specialistRoles.includes(agent) || call.agent === "roundtable_host";
        // A caller with a parent is about to launch (or resume) a grandchild
        // or deeper descendant. No ancestor walk or role-based timing guess.
        const blocking = !backgroundCalls.has(callKey(call)) && Boolean((await ctx.session.get({ sessionID: parent })).parentID);
        if (!blocking && !leaf) return launch(input, call);
        async function launchChild(signal, bind) {
          let announced;
          return launch({ ...input, description: title(agent, description),
            prompt: leaf && call.agent !== "roundtable_host" ? `${prompt}\nReturn your own final report in ordinary text. Do not delegate or leave background work running.` : prompt }, {
            ...call, signal,
            async progress(update) {
              if (announced || typeof update.sessionID !== "string") return call.progress(update);
              announced = update.sessionID;
              bind?.(announced);
              await call.progress(update);
              if (!leaf) return;
              const session = await ctx.session.get({ sessionID: announced });
              if (session.parentID !== parent || session.agent !== agent) throw new Error("Unexpected native child identity.");
              // Leaf restrictions apply in either timing mode. Don't apply
              // them to a blocking orchestrator, which still needs children.
              const required = ["subagent", "nomadworks_stop_discussion"].map(deny);
              await ctx.session.update({ sessionID: announced, permissions: [
                ...(session.permissions || []).filter(r => !required.some(d => d.action === r.action && d.resource === r.resource && d.effect === r.effect)),
                ...required
              ] });
            }
          });
        }
        if (!blocking) return launchChild(call.signal);
        const signal = AbortSignal.any([call.signal, lifetime, stream.signal]);
        if (sessionID) {
          const target = await ctx.session.get({ sessionID });
          if (target.parentID !== parent || target.agent !== agent) throw new Error("Resume only your own child with its original role.");
          if (!target.time?.idle || target.time.busy > target.time.idle || pending.has(sessionID) || resuming.has(sessionID)) {
            throw new Error("That specialist is still working. Wait for its result before resuming.");
          }
          resuming.add(sessionID);
        }
        const result = Promise.withResolvers();
        let child;
        const abort = () => result.resolve({ state: "aborted", report: stream.signal.aborted
          ? "OpenCode event stream closed; specialist wait aborted." : "Specialist wait was interrupted." });
        signal.addEventListener("abort", abort, { once: true });
        try {
          signal.throwIfAborted();
          const receipt = await launchChild(signal, id => {
            child = id;
            pending.set(child, { parent, resolve: result.resolve });
          });
          if (!child) throw new Error("Native subagent did not announce its child session.");
          const outcome = await result.promise;
          // output is the native launch receipt (its schema requires status:
          // "running"). content is the terminal result shown to the runner.
          return { ...receipt, content: `${outcome.state}: ${outcome.report}` };
        } catch (error) {
          if (child && !signal.aborted) await ctx.session.interrupt({ sessionID: child, resume: false }).catch(console.error);
          throw error;
        } finally {
          if (sessionID) resuming.delete(sessionID);
          signal.removeEventListener("abort", abort);
          if (child) {
            pending.delete(child);
            if (signal.aborted) await ctx.session.interrupt({ sessionID: child, resume: false }).catch(console.error);
          }
        }
      };
    });
  }
  return { notice, register, inBackground, streamClosed: () => stream.abort() };
}
