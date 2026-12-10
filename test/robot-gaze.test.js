// Where the robot looks (src/js/robot/gaze.mjs): the camera's position from the robot's head, in the animator's
// units, only while it listens or talks, the face around the camera's direction, and the 1.2 setting carried over.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let G;
before(async () => (G = await import("../src/js/robot/gaze.mjs")));
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;

describe("gaze", () => {
  test("the camera straight in front, to a side, above, behind; the robot's own turn counts", () => {
    const r = { x: 0, z: 0, yaw: 0, headY: 1 };
    let a = G.relativeAngles(r, [0, 1, 3]);
    assert.ok(near(a.yaw, 0) && near(a.pitch, 0));
    a = G.relativeAngles(r, [3, 1, 3]);
    assert.ok(near(a.yaw, Math.PI / 4));
    a = G.relativeAngles(r, [0, 4, 3]);
    assert.ok(near(a.pitch, Math.PI / 4));
    a = G.relativeAngles(r, [0, 1, -3]);
    assert.ok(near(Math.abs(a.yaw), Math.PI));
    // Turned 90° to the right: the camera in front of the room is now to its left (+x seen from it is -z)
    a = G.relativeAngles({ ...r, yaw: 90 }, [3, 1, 0]);
    assert.ok(near(a.yaw, 0, 1e-9), "facing +x, a camera at +x is straight ahead");
  });

  test("the animator's units are limited, and a reused object is written into", () => {
    const out = { x: 0, y: 0 };
    assert.equal(G.toAnimator({ yaw: 0.45, pitch: 0.3 }, out), out);
    assert.ok(near(out.x, 0.5) && near(out.y, 0.5));
    G.toAnimator({ yaw: 3, pitch: -2 }, out);
    assert.deepEqual(out, { x: 1.2, y: -1 });
  });

  test("only while listening or talking, never in natural", () => {
    for (const s of ["you", "face"]) {
      assert.equal(G.usesCamera(s, "talking"), true);
      assert.equal(G.usesCamera(s, "listening"), true);
      assert.equal(G.usesCamera(s, "idle"), false);
      assert.equal(G.usesCamera(s, "thinking"), false);
    }
    assert.equal(G.usesCamera("natural", "talking"), false);
    assert.deepEqual(G.youOnFloor("you", [1, 2, 3]), [1, 3]);
    assert.equal(G.youOnFloor("natural", [1, 2, 3]), null);
  });

  test("the face moves the look around the camera's direction", () => {
    assert.deepEqual(G.withFace({ x: 0.2, y: 0 }, null), { x: 0.2, y: 0 });
    const o = G.withFace({ x: 0.2, y: 0 }, { x: 1, y: 1 });
    assert.ok(near(o.x, 0.65) && near(o.y, 0.35));
  });

  test("the setting: valid ids kept; 1.2's Follow my face carried over", () => {
    assert.equal(G.sanitizeGaze("natural"), "natural");
    assert.equal(G.sanitizeGaze(undefined, true), "face");
    assert.equal(G.sanitizeGaze("stare", false), "you");
  });
});

describe("the body turns to the camera while it listens and talks", () => {
  const model = require("../src/js/room/model.mjs");
  const templates = require("../src/js/room/templates.mjs");
  const { RoomBehaviour } = require("../src/js/room/behaviour.mjs");
  const room = () => {
    const r = templates.templateRoom("empty", { size: "medium", walls: "three" });
    return model.sanitizeRoom({ ...r, size: { w: 6, d: 5, h: 2.7 }, robot: { ...r.robot, home: { pos: [0, 0, 0], facing: 0 }, states: { ...r.robot.states, listening: "turn", talking: "stay" } } });
  };
  const run = (b, s, ctx) => {
    for (let t = 0; t < s; t += 0.1) b.tick(0.1, { now: new Date(2026, 10, 16, 12), ...ctx });
    return b.out;
  };

  test("listening with the camera off to its right side: it turns to it, then back when the camera goes round", () => {
    const b = new RoomBehaviour({ random: () => 0.5 });
    b.setRoom(room());
    let out = run(b, 4, { state: "listening", you: [3, 0] });
    assert.ok(Math.abs(out.yaw - 90) < 3, `yaw ${out.yaw}`);
    out = run(b, 4, { state: "listening", you: [0, -3] });
    assert.ok(Math.abs(Math.abs(out.yaw) - 180) < 3, `yaw ${out.yaw}`);
  });

  test("without a camera position (Natural) it faces the front of the room as before", () => {
    const b = new RoomBehaviour({ random: () => 0.5 });
    b.setRoom(room());
    const out = run(b, 4, { state: "talking" });
    assert.ok(Math.abs(out.yaw) < 3, `yaw ${out.yaw}`);
  });
});

describe("drive mode: you steer the robot", () => {
  const model = require("../src/js/room/model.mjs");
  const templates = require("../src/js/room/templates.mjs");
  const ops = require("../src/js/room/editor/ops.mjs");
  const { RoomBehaviour } = require("../src/js/room/behaviour.mjs");

  test("it moves along the way you steer, turns to it, stops at furniture, and its own ideas wait", () => {
    let r = templates.templateRoom("empty", { size: "medium", walls: "three" });
    r = { ...r, size: { w: 6, d: 5, h: 2.7 }, robot: { ...r.robot, home: { pos: [0, 0, 0], facing: 0 }, autonomy: { ...r.robot.autonomy, preset: "curious" } } };
    r = ops.addAsset(r, "bookcase", { pos: [1.2, 0, 0], rot: 90 }).room;
    const b = new RoomBehaviour({ random: () => 0.5 });
    b.setRoom(model.sanitizeRoom(r));
    const ctx = { now: new Date(2026, 10, 16, 12), state: "idle" };
    for (let i = 0; i < 20; i++) {
      b.drive(0, -1, 0.05);
      b.tick(0.05, ctx);
    }
    assert.ok(b.pos[1] < -0.5, `went back: ${b.pos}`);
    assert.ok(Math.abs(Math.abs(b.out.yaw) - 180) < 30, `faces the way it goes: ${b.out.yaw}`);
    // To the right, into the bookcase: it stops before it
    for (let i = 0; i < 80; i++) {
      b.drive(1, 0, 0.05);
      b.tick(0.05, ctx);
    }
    assert.ok(b.pos[0] < 0.9, `stopped before the bookcase: ${b.pos}`);
    // Let go: it stays (no wandering for a moment), then it's itself again
    const at = [...b.pos];
    b.tick(0.3, ctx);
    assert.ok(Math.hypot(b.pos[0] - at[0], b.pos[1] - at[1]) < 0.05);
  });
});
