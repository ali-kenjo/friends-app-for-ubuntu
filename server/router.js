// Which cloud AI answers a message: the chosen brain, with optional fallback to the next enabled cloud AI.
// plan() decides, execute() runs the plan. Both are free of HTTP and files, so they're tested alone (test/router.test.js).

class RouteError extends Error {}

// ---------- Deciding ----------
// input: { settings, preferId, deps }
//   deps: { chosen(preferId), others(kind, exceptId) }
// Returns { mode: "fixed", steps: [{ kind, brain, reason }] }
function plan(input) {
  const { settings, preferId = null, deps } = input;
  const chosen = deps.chosen(preferId);
  if (!chosen) return { mode: "fixed", steps: [] };
  const steps = [{ kind: chosen.kind || "cloud", brain: chosen, reason: "The AI you chose" }];
  // "If it fails, try the next one" (Settings → Answers)
  if (settings?.routing?.fallback === "same-kind" && deps.others) {
    for (const other of deps.others(chosen.kind || "cloud", chosen.id)) {
      steps.push({ kind: other.kind || "cloud", brain: other, reason: "The AI you chose didn't answer, so the next one was tried" });
    }
  }
  return { mode: "fixed", steps };
}

// ---------- Running a plan ----------
// io: {
//   run(step, { signal, started }) → Promise   the AI call. It must call started() before anything visible happens.
//   emit(event)                                {type:"route", ...} for the page
//   signal                                     the request's (stop button)
// }
// Resolves { step, ttftMs }; rejects with the error to show.
async function execute(routePlan, io) {
  if (!routePlan.steps.length) throw new RouteError("NO_BRAIN");
  const errors = [];
  const describe = (step) => ({
    type: "route",
    mode: routePlan.mode,
    kind: step.kind,
    brainId: step.brain.id,
    name: step.brain.name,
    model: step.brain.model,
    reason: step.reason,
  });

  async function attempt(step) {
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    io.signal?.addEventListener("abort", stop, { once: true });
    const t0 = Date.now();
    let visible = false;
    let ttftMs = 0;
    const started = () => {
      if (ctl.signal.aborted) return false;
      if (!visible) {
        visible = true;
        ttftMs = Date.now() - t0;
      }
      return true;
    };
    try {
      await io.run(step, { signal: ctl.signal, started });
      return { ok: true, visible, step, ttftMs };
    } catch (err) {
      return { ok: false, visible, err, step };
    } finally {
      io.signal?.removeEventListener("abort", stop);
    }
  }

  for (let i = 0; i < routePlan.steps.length; i++) {
    const step = routePlan.steps[i];
    io.emit?.(describe(step));
    const r = await attempt(step);
    if (r.ok && r.visible) return { step, ttftMs: r.ttftMs };
    if (io.signal?.aborted) throw r.err || Object.assign(new Error("Stopped."), { name: "AbortError" });
    if (r.visible) throw r.err; // part of the answer is on screen: another AI can't continue it
    errors.push(
      r.ok
        ? "The AI sent an empty reply."
        : `${routePlan.steps.length > 1 ? `${step.brain.name}: ` : ""}${r.err?.message || "It failed."}`
    );
  }
  throw new Error(errors.length > 1 ? errors.join(" ") : errors[0] || "No AI could answer.");
}

module.exports = { plan, execute, RouteError };
