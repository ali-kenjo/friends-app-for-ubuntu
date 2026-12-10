// The robot writes on the board in the room (src/js/room/board-performer.mjs): where it stands, which way it faces,
// how long the writing waits for the walk, when it doesn't walk, the hand on the board, skipping.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let P, T, ops, M, B;
before(async () => {
  P = await import("../src/js/room/board-performer.mjs");
  T = await import("../src/js/room/templates.mjs");
  ops = await import("../src/js/room/editor/ops.mjs");
  M = await import("../src/js/room/model.mjs");
  B = await import("../src/js/room/boards.mjs");
});
const room = () => {
  let r = T.templateRoom("empty", { now: 1 });
  const res = ops.addAsset(r, "whiteboard", { pos: [1.5, 0, -1.4] });
  return M.sanitizeRoom(B.chooseBoard(res.room, res.id));
};

describe("the board performer's plan", () => {
  test("it walks to the board's stand point, facing it; the writing waits for the walk (capped)", () => {
    const r = room();
    const p = P.planWriting(r, { pos: [-1.5, 1], speed: 0.9 });
    assert.equal(p.walk, true);
    assert.ok(p.lead > 1000 && p.lead <= P.MAX_LEAD_MS, `lead ${p.lead}`);
    const wb = r.assets.find((a) => a.type === "whiteboard");
    const toBoard = Math.atan2(wb.pos[0] - p.at[0], wb.pos[2] - p.at[1]) * 180 / Math.PI;
    assert.ok(Math.abs(p.facing - toBoard) < 1e-6);
    const far = P.planWriting({ ...r, size: { ...r.size } }, { pos: [-6, 5], speed: 0.2 });
    assert.equal(far.lead, P.MAX_LEAD_MS);
  });

  test("no walk: Low graphics, reduced motion, already there, no board; busy: after what you asked", () => {
    const r = room();
    assert.equal(P.planWriting(r, { pos: [-1.5, 1] }, { level: "low" }).walk, false);
    assert.equal(P.planWriting(r, { pos: [-1.5, 1] }, { reducedMotion: true }).walk, false);
    const at = P.planWriting(r, { pos: [-1.5, 1] }).at;
    assert.equal(P.planWriting(r, { pos: at }).reason, "there");
    assert.equal(P.planWriting(T.templateRoom("empty", { now: 1 }), { pos: [0, 0] }).reason, "no_board");
    const busy = P.planWriting(r, { pos: [-1.5, 1], busy: true });
    assert.equal(busy.after, true);
    assert.equal(busy.lead, P.MAX_LEAD_MS);
  });

  test("the pen on the board → the hand; skipping in three languages", () => {
    assert.deepEqual(P.tipToHand({ x: 0, y: 0 }), { x: -1, y: 1 });
    assert.deepEqual(P.tipToHand({ x: 800, y: 500 }), { x: 0, y: 0 });
    assert.equal(P.tipToHand(null), null);
    for (const w of ["skip", "Just do it!", "überspringen", "schneller", "تخطى", "أسرع"]) assert.ok(P.isSkip(w), w);
    for (const w of ["skip the intro and tell me", "hello"]) assert.ok(!P.isSkip(w), w);
  });
});
