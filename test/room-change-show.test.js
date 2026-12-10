// "Show it doing it" (src/js/room/change-show.mjs): the steps between the room before and after an AI change,
// carry or push, the room as shown after each step, the robot's route, and when it all just appears.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let S, T, ops, M;
before(async () => {
  S = await import("../src/js/room/change-show.mjs");
  T = await import("../src/js/room/templates.mjs");
  ops = await import("../src/js/room/editor/ops.mjs");
  M = await import("../src/js/room/model.mjs");
});
const add = (r, type, pos) => {
  const res = ops.addAsset(r, type, { pos });
  return { room: res.room, id: res.id };
};
function rooms() {
  let r = T.templateRoom("empty", { now: 1 });
  let x = add(r, "pouf", [-1, 0, 0.5]);
  const pouf = x.id;
  x = add(x.room, "sofa", [1, 0, -1]);
  const sofa = x.id;
  x = add(x.room, "lamp_floor", [0.5, 0, 1]);
  const plant = x.id;
  const before = M.sanitizeRoom(x.room);
  const after = JSON.parse(JSON.stringify(before));
  after.assets.find((a) => a.id === pouf).pos = [1.2, 0, 1.2];
  after.assets.find((a) => a.id === sofa).pos = [-0.5, 0, -1.2];
  after.assets = after.assets.filter((a) => a.id !== plant);
  after.atmosphere = { ...after.atmosphere, mood: "warm" };
  return { before, after: M.sanitizeRoom(after), pouf, sofa, plant };
}

describe("show it doing it: the steps", () => {
  test("a small thing is carried, a big one pushed; what's gone and the room's mood are steps too", () => {
    const { before, after, pouf, sofa, plant } = rooms();
    const steps = S.diffSteps(before, after);
    const by = Object.fromEntries(steps.map((s) => [s.id || s.kind, s]));
    assert.equal(by[pouf].kind, "carry");
    assert.deepEqual(by[pouf].to.map((v) => Math.round(v * 10) / 10), [1.2, 1.2]);
    assert.equal(by[sofa].kind, "push");
    assert.equal(by[plant].kind, "remove");
    assert.deepEqual(by.room.what, ["atmosphere"]);
  });

  test("a recolour or an added thing is a step it points at", () => {
    const { before } = rooms();
    const after = JSON.parse(JSON.stringify(before));
    const lamp = after.assets.find((a) => a.type === "lamp_floor");
    lamp.colors = Object.fromEntries(Object.keys(lamp.colors || {}).map((k) => [k, "#123456"]));
    const x = add(after, "pouf", [0, 0, 1.5]);
    const steps = S.diffSteps(before, M.sanitizeRoom(x.room));
    assert.ok(steps.some((s) => s.kind === "add" && s.id === x.id));
    assert.ok(steps.some((s) => s.kind === "change" && s.id === lamp.id), "the recolour");
  });

  test("applying the steps one by one ends at the room after", () => {
    const { before, after } = rooms();
    let shown = before;
    for (const s of S.diffSteps(before, after)) shown = S.applyStep(shown, after, s);
    const ids = (r) => r.assets.map((a) => `${a.id}@${a.pos.join(",")}`).sort();
    assert.deepEqual(ids(shown), ids(after));
    assert.deepEqual(shown.atmosphere, after.atmosphere);
  });

  test("the route: picks it up at its stand point (carry) or from behind (push), ends just short of where it goes", () => {
    const { before, after, pouf, sofa } = rooms();
    const steps = S.diffSteps(before, after);
    const carry = S.moveRoute(before, steps.find((s) => s.id === pouf));
    const push = S.moveRoute(before, steps.find((s) => s.id === sofa));
    const step = steps.find((s) => s.id === sofa);
    // Behind the sofa, on the far side from where it goes
    const back = [step.from[0] - push.pickup[0], step.from[1] - push.pickup[1]];
    assert.ok(back[0] * push.dir[0] + back[1] * push.dir[1] > 0.3);
    assert.ok(Math.hypot(push.drop[0] + push.dir[0] * push.hold - step.to[0], push.drop[1] + push.dir[1] * push.hold - step.to[1]) < 1e-6);
    assert.ok(carry.hold < push.hold);
  });

  test("it just appears (with a highlight): switched off, robot hidden, Low, reduced motion, too much at once", () => {
    const { before, after, pouf } = rooms();
    assert.equal(S.planShow(before, after).instant, false);
    for (const [opts, reason] of [[{ style: "instant" }, "style"], [{ visible: false }, "hidden"], [{ level: "low" }, "low"], [{ reducedMotion: true }, "reduced_motion"]]) {
      const p = S.planShow(before, after, opts);
      assert.equal(p.instant, true);
      assert.equal(p.reason, reason);
    }
    assert.equal(S.planShow(before, before).reason, "nothing");
    assert.ok(S.highlightIds(S.diffSteps(before, after)).includes(pouf));
    const many = JSON.parse(JSON.stringify(before));
    for (let i = 0; i < S.MAX_STEPS + 1; i++) many.assets.push({ ...before.assets[0], id: `extra${i}`, pos: [-2 + i * 0.3, 0, 2] });
    assert.equal(S.planShow(before, M.sanitizeRoom(many)).reason, "too_many");
  });
});
