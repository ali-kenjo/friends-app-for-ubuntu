// The free camera's math (src/js/room/freecam.mjs): orbit, pan, dolly towards the pointer, fly, turn, focus,
// easing, bounds (floor, walls, open sides, open air, ceiling), ready-made views, no allocation per frame.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let F, T;
before(async () => {
  F = await import("../src/js/room/freecam.mjs");
  T = await import("../src/js/room/templates.mjs");
});
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const pos = (cam, which = "goal") => F.positionOf(cam[which]);

describe("free camera", () => {
  test("setFromView: position and target round-trip; the view is drawn from there without a jump", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [2, 1.5, 4], [0, 0.8, 0], 30);
    const p = pos(cam);
    assert.ok(near(p[0], 2) && near(p[1], 1.5) && near(p[2], 4));
    const out = { position: [0, 0, 0], target: [0, 0, 0] };
    F.view(cam, out);
    assert.ok(near(out.position[0], 2) && near(out.target[1], 0.8));
    assert.equal(out.fov, 30);
    assert.ok(out.near > 0 && out.far >= 40);
  });

  test("orbit turns around the target; invert Y flips up and down; pitch is limited", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    F.orbit(cam, 100, 0);
    assert.ok(cam.goal.yaw < 0, "dragging right swings the camera to the left");
    assert.ok(near(cam.goal.dist, 4));
    const p0 = cam.goal.pitch;
    F.orbit(cam, 0, 50);
    assert.ok(cam.goal.pitch > p0);
    F.orbit(cam, 0, 50, { invertY: true });
    assert.ok(near(cam.goal.pitch, p0));
    F.orbit(cam, 0, 100000);
    assert.equal(cam.goal.pitch, F.LIMITS.maxPitch);
  });

  test("pan moves the target with the pointer, in the picture's plane", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    F.pan(cam, 100, 0);
    assert.ok(cam.goal.target[0] < 0, "drag right: the room follows right, the target goes left");
    assert.ok(near(cam.goal.target[2], 0));
    F.pan(cam, 0, 100);
    assert.ok(cam.goal.target[1] > 1, "drag down: the target goes up");
  });

  test("dolly: closer and further within limits; towards a point keeps it in place", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    F.dolly(cam, -1);
    assert.ok(cam.goal.dist < 4);
    F.dolly(cam, 2, { invertZoom: true });
    assert.ok(cam.goal.dist < 3.6, "inverted: positive steps come closer");
    for (let i = 0; i < 200; i++) F.dolly(cam, 1);
    assert.equal(cam.goal.dist, F.LIMITS.maxDist);
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    const point = [1, 0.6, 0];
    const dir = (from) => {
      const v = [point[0] - from[0], point[1] - from[1], point[2] - from[2]];
      const l = Math.hypot(...v);
      return v.map((x) => x / l);
    };
    const d0 = dir(pos(cam));
    F.dolly(cam, -3, { toward: point });
    assert.ok(cam.goal.target[0] > 0 && cam.goal.target[0] < 1, "the target slid towards the point");
    // The point is in the same direction from the camera as before: it stays under the pointer
    const d1 = dir(pos(cam));
    for (let i = 0; i < 3; i++) assert.ok(near(d0[i], d1[i], 1e-9));
  });

  test("dolly against a wall or at the closest: the lens widens or narrows instead", () => {
    const cam = F.createFreeCam();
    F.setBounds(cam, { minX: -2, maxX: 2, minZ: -2, maxZ: 2, minY: 0.15, maxY: 3, radius: 0, span: 4 });
    F.setFromView(cam, [0, 1, 1.995], [0, 1, 0], 34); // (its back to the wall)
    const fov0 = cam.goal.fov;
    F.dolly(cam, 2);
    assert.ok(cam.goal.fov > fov0, "wider");
    for (let i = 0; i < 40 && cam.goal.dist > F.LIMITS.minDist + 1e-6; i++) F.dolly(cam, -1);
    const fov1 = cam.goal.fov;
    F.dolly(cam, -2);
    assert.ok(cam.goal.fov < fov1, "narrower");
  });

  test("fly: forward is where the camera looks, along the floor; Shift faster, Alt slower; Q/E down and up", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    F.fly(cam, 1, 0, 0, 1);
    assert.ok(cam.goal.target[2] < -1.7 && near(cam.goal.target[0], 0));
    const a = cam.goal.target[2];
    F.fly(cam, 1, 0, 0, 0.1, { fast: true });
    const fastStep = a - cam.goal.target[2];
    const b = cam.goal.target[2];
    F.fly(cam, 1, 0, 0, 0.1, { slow: true });
    const slowStep = b - cam.goal.target[2];
    assert.ok(fastStep > slowStep * 5);
    F.fly(cam, 0, 1, 0, 0.5);
    assert.ok(cam.goal.target[0] > 0, "D goes right");
    const y = cam.goal.target[1];
    F.fly(cam, 0, 0, 1, 0.5);
    assert.ok(cam.goal.target[1] > y);
  });

  test("turn: the camera stays where it is and looks elsewhere", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    const p0 = pos(cam);
    F.turn(cam, 0.5, 0.1);
    const p1 = pos(cam);
    for (let i = 0; i < 3; i++) assert.ok(near(p0[i], p1[i], 1e-9));
    assert.notDeepEqual(cam.goal.target, [0, 1, 0]);
  });

  test("focus frames a thing; goTo eases or cuts; step eases and settles", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    F.focus(cam, [1, 0.5, -1], 0.4);
    assert.deepEqual(cam.goal.target, [1, 0.5, -1]);
    assert.ok(cam.goal.dist > 0.8 && cam.goal.dist < 3);
    assert.ok(F.step(cam, 1 / 60), "still moving");
    for (let i = 0; i < 600 && F.step(cam, 1 / 60); i++);
    assert.ok(near(cam.cur.target[0], 1, 1e-3));
    F.goTo(cam, [3, 2, 3], [0, 0.5, 0], 40, { cut: true });
    assert.ok(near(F.positionOf(cam.cur)[0], 3, 1e-6), "cut: there at once");
    assert.equal(F.step(cam, 1 / 60), false);
  });

  test("bounds: above the floor, inside walls, back out through open sides, within an open-air radius, under a ceiling", () => {
    const room = T.templateRoom("lounge", { now: 1 }); // walls back and left
    const b = F.roomBounds(room);
    const cam = F.createFreeCam();
    F.setBounds(cam, b);
    F.setFromView(cam, [0, 1.2, 3], [0, 0.8, 0], 30);
    // Fly far left (there's a wall): stopped inside
    F.fly(cam, 0, -1, 0, 20);
    assert.ok(pos(cam)[0] >= b.minX - 1e-6);
    // Back out of the open front: allowed (up to 6 m)
    F.setFromView(cam, [0, 1.2, 3], [0, 0.8, 0], 30);
    F.dolly(cam, 6);
    assert.ok(pos(cam)[2] > room.size.d / 2, "it stepped back through the open front");
    assert.ok(pos(cam)[2] <= b.maxZ + 1e-6);
    // Never under the floor
    F.orbit(cam, 0, -100000);
    assert.ok(pos(cam)[1] >= b.minY - 1e-6);
    // An open-air room: within a radius
    const air = { ...room, architecture: { ...room.architecture, walls: { back: false, left: false, right: false, front: false }, openAir: true } };
    const ab = F.roomBounds(air);
    assert.ok(ab.radius > 0);
    F.setBounds(cam, ab);
    F.fly(cam, 1, 0, 0, 100);
    assert.ok(Math.hypot(pos(cam)[0], pos(cam)[2]) <= ab.radius + 1e-6);
    // A ceiling caps the height
    const roof = { ...room, architecture: { ...room.architecture, ceiling: { kind: "flat", color: "#ffffff" } } };
    assert.ok(F.roomBounds(roof).maxY < room.size.h);
  });

  test("avoid: the camera swings round so the robot isn't between it and what it shows", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 0.8, 0], 30);
    assert.equal(F.avoid(cam, [0, 2], 0.45), true);
    const p = F.positionOf(cam.goal);
    // The obstacle is now off the line from the camera to the target
    const dx = -p[0];
    const dz = -p[2];
    const t = Math.max(0, Math.min(1, ((0 - p[0]) * dx + (2 - p[2]) * dz) / (dx * dx + dz * dz)));
    assert.ok(Math.hypot(p[0] + dx * t, p[2] + dz * t - 2) > 0.45);
    const before = cam.goal.yaw;
    assert.equal(F.avoid(cam, [5, 5], 0.45), true, "nothing in the way: unchanged");
    assert.equal(cam.goal.yaw, before);
  });

  test("ready-made views and the goal view to save", () => {
    const room = T.templateRoom("lounge", { now: 1 });
    for (const v of [F.wholeRoom(room), F.fromAbove(room), F.eyeLevel([0, 0, 0.15], 0)]) {
      assert.ok(v.pos.every(Number.isFinite) && v.target.every(Number.isFinite) && v.fov > 0);
    }
    const cam = F.createFreeCam();
    F.setFromView(cam, [1, 1, 3], [0, 0.5, 0], 33);
    const g = F.goalView(cam);
    assert.deepEqual(g.pos, [1, 1, 3]);
    assert.deepEqual(g.target, [0, 0.5, 0]);
    assert.equal(g.fov, 33);
  });

  test("a frame allocates nothing: step and view write into what they're given", () => {
    const cam = F.createFreeCam();
    F.setFromView(cam, [0, 1, 4], [0, 1, 0], 30);
    F.orbit(cam, 50, 10);
    const out = { position: [0, 0, 0], target: [0, 0, 0] };
    const keep = { pos: out.position, target: out.target, cur: cam.cur, curTarget: cam.cur.target };
    for (let i = 0; i < 10; i++) {
      F.step(cam, 1 / 60);
      F.view(cam, out);
    }
    assert.equal(out.position, keep.pos);
    assert.equal(out.target, keep.target);
    assert.equal(cam.cur, keep.cur);
    assert.equal(cam.cur.target, keep.curTarget);
  });
});
