// Cloud-only AI router: chooses the active cloud AI and optionally falls back through other enabled cloud AIs.
const { test, describe } = require("node:test");
const assert = require("node:assert");
const router = require("../server/router");
const settingsModule = require("../server/settings");

const cloudA = { id: 1, name: "Gemini", kind: "cloud", provider: "gemini", model: "gemini-3.8-flash" };
const cloudB = { id: 2, name: "Groq", kind: "cloud", provider: "openai", model: "llama-3.3-70b" };

const settingsWith = (routing = {}) => {
  const s = settingsModule.sanitize({});
  s.routing = { ...s.routing, ...routing };
  return s;
};
const depsWith = ({ chosen = cloudA, others = [cloudB] } = {}) => ({
  chosen: () => chosen,
  others: (_kind, skipId) => others.filter((b) => b && b.id !== skipId),
});

describe("Choosing the cloud AI", () => {
  test("fixed mode uses the chosen cloud AI without fallback when fallback is off", () => {
    const p = router.plan({ settings: settingsWith({ fallback: "off" }), deps: depsWith() });
    assert.deepStrictEqual(p.steps.map((s) => s.brain.id), [1]);
    assert.strictEqual(p.mode, "fixed");
    assert.deepStrictEqual(router.plan({ settings: settingsWith(), deps: depsWith({ chosen: null, others: [] }) }).steps, []);
  });

  test("same-kind fallback chains the remaining cloud AIs in order", () => {
    const p = router.plan({ settings: settingsWith({ fallback: "same-kind" }), deps: depsWith() });
    assert.deepStrictEqual(p.steps.map((s) => s.brain.id), [1, 2]);
    assert.ok(p.steps.every((s) => s.kind === "cloud"));
  });
});

describe("Running the cloud plan", () => {
  test("the first cloud AI answers and emits its route event", async () => {
    const events = [];
    const runs = [];
    const plan = router.plan({ settings: settingsWith({ fallback: "same-kind" }), deps: depsWith() });
    const out = await router.execute(plan, {
      run: async (step, ctl) => {
        runs.push(step.brain.name);
        ctl.started();
        return "ok";
      },
      emit: (e) => events.push(e),
    });
    assert.strictEqual(out.step.brain.name, "Gemini");
    assert.deepStrictEqual(runs, ["Gemini"]);
    assert.strictEqual(events[0].type, "route");
    assert.strictEqual(events[0].kind, "cloud");
    assert.strictEqual(events[0].name, "Gemini");
  });

  test("a failure before output falls back to the next cloud AI", async () => {
    const events = [];
    const runs = [];
    const plan = router.plan({ settings: settingsWith({ fallback: "same-kind" }), deps: depsWith() });
    const out = await router.execute(plan, {
      run: async (step, ctl) => {
        runs.push(step.brain.name);
        if (step.brain.id === 1) throw new Error("rate limited");
        ctl.started();
        return "backup ok";
      },
      emit: (e) => events.push(e),
    });
    assert.strictEqual(out.step.brain.name, "Groq");
    assert.deepStrictEqual(runs, ["Gemini", "Groq"]);
    assert.deepStrictEqual(events.map((e) => e.name), ["Gemini", "Groq"]);
  });

  test("an answer that has already started is never replaced", async () => {
    const plan = router.plan({ settings: settingsWith({ fallback: "same-kind" }), deps: depsWith() });
    await assert.rejects(
      router.execute(plan, {
        run: async (step, ctl) => {
          if (step.brain.id === 1) {
            ctl.started();
            throw new Error("stream broke");
          }
          assert.fail("must not run fallback after output started");
        },
        emit() {},
      }),
      /stream broke/
    );
  });

  test("if every cloud AI fails, the error mentions both", async () => {
    const plan = router.plan({ settings: settingsWith({ fallback: "same-kind" }), deps: depsWith() });
    await assert.rejects(
      router.execute(plan, {
        run: async (step) => {
          throw new Error(step.brain.id === 1 ? "quota used up" : "service unavailable");
        },
        emit() {},
      }),
      (err) => /quota used up/.test(err.message) && /service unavailable/.test(err.message)
    );
  });
});
