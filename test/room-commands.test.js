// The one command layer every room change goes through (src/js/room/commands.mjs)
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let C, T, M, ops, H;
before(async () => {
  C = await import("../src/js/room/commands.mjs");
  T = await import("../src/js/room/templates.mjs");
  M = await import("../src/js/room/model.mjs");
  ops = await import("../src/js/room/editor/ops.mjs");
  H = await import("../src/js/room/editor/history.mjs");
});

const lounge = () => T.templateRoom("lounge", { now: 1 });
const empty = () => T.templateRoom("empty", { now: 1 });
const asset = (room, id) => room.assets.find((a) => a.id === id);
const wt = (room, id) => M.worldTransform(room, asset(room, id));
const ok = (res) => {
  assert.equal(res.ok, true, res.error);
  return res;
};

describe("things", () => {
  test("add: a floor thing next to another, inside the room, clear of everything", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { op: "add", type: "floor lamp", near: "armchair" }));
    assert.equal(res.category, "things");
    const added = asset(res.room, res.id);
    assert.equal(added.type, "lamp_floor");
    assert.equal(ops.placementCheck(res.room, res.id).level, "ok");
    const a = wt(res.room, "armchair");
    assert.ok(Math.hypot(added.pos[0] - a.x, added.pos[2] - a.z) < 1.6, "near the armchair");
    assert.deepEqual(res.words, [{ key: "added a {name}", vars: { name: "Floor lamp" } }]);
    assert.equal(res.text, "added a Floor lamp");
    assert.equal(r0.assets.length + 1, res.room.assets.length);
    assert.equal(r0.assets.some((x) => x.id === res.id), false, "the old room is left alone");
  });

  test("add: by catalog id, words, onto a surface, on a wall; unknown and personal things refused", () => {
    const r0 = lounge();
    const onTable = ok(C.run(r0, { op: "add", type: "desk lamp", on: "side table" }));
    assert.equal(asset(onTable.room, onTable.id).parent, "side_table");
    assert.equal(onTable.text, "added a Desk lamp on the Side table");
    const wall = ok(C.run(r0, { op: "add", type: "clock_wall", wall: "left" }));
    const w = asset(wall.room, wall.id);
    assert.equal(w.slot, "wall");
    assert.equal(w.pos[0], -r0.size.w / 2);
    assert.equal(w.rot, 90);
    const noWall = C.run(r0, { op: "add", type: "clock_wall", wall: "right" });
    assert.equal(noWall.ok, false);
    assert.equal(noWall.reason, "no_wall");
    const plant = ok(C.run(empty(), { op: "add", type: "a plant" }));
    assert.match(asset(plant.room, plant.id).type, /plant|monstera|fern|cactus|succulent|bonsai/);
    const nothing = C.run(r0, { op: "add", type: "spaceship engine" });
    assert.equal(nothing.reason, "not_found");
    const personal = C.run(r0, { op: "add", type: "calendar_wall" });
    assert.ok(!personal.ok);
  });

  test("remove, duplicate, rename, hide/show, lock", () => {
    const r0 = lounge();
    const gone = ok(C.run(r0, { op: "remove", target: "fireplace" }));
    assert.equal(asset(gone.room, "fireplace"), undefined);
    assert.equal(asset(gone.room, "kettle"), undefined, "what stood on it goes too");
    const two = ok(C.run(r0, { op: "duplicate", target: "armchair" }));
    assert.equal(two.room.assets.filter((a) => a.type === "armchair").length, 2);
    const named = ok(C.run(r0, { op: "rename", target: "armchair", name: "Grandpa's chair" }));
    assert.equal(asset(named.room, "armchair").name, "Grandpa's chair");
    assert.equal(ok(C.run(named.room, { op: "hide", target: "Grandpa's chair" })).room.assets.find((a) => a.id === "armchair").hidden, true);
    const locked = ok(C.run(r0, { op: "lock", target: "armchair" })).room;
    const tryMove = C.run(locked, { op: "move", target: "armchair", to: "center" });
    assert.equal(tryMove.reason, "locked");
    assert.ok(ok(C.run(locked, { op: "unlock", target: "armchair" })).room.assets.find((a) => a.id === "armchair").locked === false);
    assert.equal(C.run(r0, { op: "remove", target: "unicorn" }).reason, "not_found");
  });

  test("move: exact, relative, beside a thing, onto a surface, against a wall, to a corner, to a spot", () => {
    const r0 = lounge();
    const exact = ok(C.run(r0, { op: "move", target: "armchair", x: 1.5, z: 1 }));
    const a1 = asset(exact.room, "armchair");
    assert.ok(Math.hypot(a1.pos[0] - 1.5, a1.pos[2] - 1) < 0.8);
    assert.equal(ops.placementCheck(exact.room, "armchair").level, "ok");

    const before = wt(r0, "side_table");
    const left = ok(C.run(r0, { op: "move", target: "side table", by: "50 cm left" }));
    const after = wt(left.room, "side_table");
    assert.ok(after.x < before.x - 0.2, "moved left");

    const beside = ok(C.run(r0, { op: "move", target: "floor lamp", to: "fish tank", relation: "left_of" }));
    assert.ok(wt(beside.room, "floor_lamp").x < wt(r0, "fish_tank").x);

    const onTop = ok(C.run(r0, { op: "move", target: "mug", on: "fireplace" }));
    assert.equal(asset(onTop.room, "mug").parent, "fireplace");
    assert.equal(onTop.text, "put the Mug on the Fireplace");

    const wallRes = ok(C.run(r0, { op: "move", target: "fish tank", relation: "against_wall", wall: "left" }));
    const ft = asset(wallRes.room, "fish_tank");
    assert.equal(ft.rot, 90, "its back to the left wall");
    assert.ok(ft.pos[0] < -r0.size.w / 2 + 0.6);

    const corner = ok(C.run(r0, { op: "move", target: "armchair", to: "front right corner" }));
    const ac = asset(corner.room, "armchair");
    assert.ok(ac.pos[0] > 1 && ac.pos[2] > 1, "front right");

    assert.equal(C.run(r0, { op: "move", target: "mug", x: 1.2, z: 1.2 }).reason, "unsupported", "a mug doesn't stand on the floor");
    const cat = ok(C.run(r0, { op: "move", target: "cat", x: 1.2, z: 1.2 }));
    assert.ok(Math.hypot(asset(cat.room, "cat").pos[0] - 1.2, asset(cat.room, "cat").pos[2] - 1.2) < 0.6);
  });

  test("move never blocks the robot's home or its way", () => {
    const r0 = lounge();
    const home = r0.robot.home.pos;
    const res = ok(C.run(r0, { op: "move", target: "bookcase", x: home[0], z: home[2] }));
    const b = asset(res.room, "bookcase");
    assert.equal(ops.placementCheck(res.room, "bookcase").reason, "", "not on the robot's home");
    assert.ok(Math.hypot(b.pos[0] - home[0], b.pos[2] - home[2]) > 0.4, "away from the robot's home");
    assert.equal(ops.placementCheck(res.room, "bookcase").level, "ok");
  });

  test("a wall thing moves along its wall and to another wall", () => {
    const r0 = lounge();
    const t0 = wt(r0, "clock");
    const res = ok(C.run(r0, { op: "move", target: "clock", by: "50 cm right" }));
    assert.ok(Math.abs(wt(res.room, "clock").x - (t0.x + 0.5)) < 0.01);
    const left = ok(C.run(r0, { op: "move", target: "clock", wall: "left", along: 0 }));
    assert.equal(asset(left.room, "clock").rot, 90);
    assert.equal(asset(left.room, "clock").pos[0], -r0.size.w / 2);
    assert.equal(C.run(r0, { op: "move", target: "clock", wall: "right" }).reason, "no_wall");
  });

  test("rotate (absolute, by, face a thing), scale, variant", () => {
    const r0 = lounge();
    assert.equal(asset(ok(C.run(r0, { op: "rotate", target: "armchair", deg: 90 })).room, "armchair").rot, 90);
    const by = ok(C.run(r0, { op: "rotate", target: "armchair", by: 45 }));
    assert.equal(asset(by.room, "armchair").rot, M.deg(asset(r0, "armchair").rot + 45));
    const face = ok(C.run(r0, { op: "rotate", target: "armchair", face: "fireplace" }));
    const a = wt(face.room, "armchair");
    const f = wt(face.room, "fireplace");
    const dir = [Math.sin(a.rot * Math.PI / 180), Math.cos(a.rot * Math.PI / 180)];
    const to = [f.x - a.x, f.z - a.z];
    assert.ok(dir[0] * to[0] + dir[1] * to[1] > 0.9 * Math.hypot(...to), "faces the fireplace");
    assert.equal(asset(ok(C.run(r0, { op: "scale", target: "monstera", scale: 1.2 })).room, "plant").scale, 1.2);
    const big = ok(C.run(r0, { op: "scale", target: "plant", scale: 99 }));
    assert.ok(asset(big.room, "plant").scale <= 2 && big.limited);
    assert.equal(asset(ok(C.run(r0, { op: "variant", target: "plant", variant: "L" })).room, "plant").variant, "L");
    assert.equal(C.run(r0, { op: "variant", target: "plant", variant: "XXL" }).ok, false);
  });

  test("recolor: #rrggbb, plain names, one part, all parts", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { op: "recolor", target: "armchair", colors: { c1: "#112233" } }));
    assert.equal(asset(res.room, "armchair").colors.c1, "#112233");
    const named = ok(C.run(r0, { op: "recolor", target: "armchair", color: "dark green" }));
    assert.match(asset(named.room, "armchair").colors.c1, /^#[0-9a-f]{6}$/);
    assert.notEqual(asset(named.room, "armchair").colors.c1, asset(r0, "armchair").colors.c1);
    assert.equal(C.run(r0, { op: "recolor", target: "armchair", color: "sparkly" }).ok, false);
    assert.equal(C.parseColor("#abc"), "#aabbcc");
    assert.equal(C.parseColor("red"), "#c8423b");
    assert.equal(C.parseColor("nope"), null);
  });

  test("state: switch a lamp, open a window; unknown settings named", () => {
    const r0 = lounge();
    const off = ok(C.run(r0, { op: "state", target: "floor lamp", state: { on: false } }));
    assert.equal(asset(off.room, "floor_lamp").state.on, false);
    const open = ok(C.run(r0, { op: "state", target: "window", state: { open: true } }));
    assert.equal(asset(open.room, "window").state.open, true);
    const bad = C.run(r0, { op: "state", target: "window", state: { flavour: "mint" } });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /curtains/);
  });

  test("group and ungroup", () => {
    const r0 = lounge();
    const g = ok(C.run(r0, { op: "group", targets: ["armchair", "side table"] }));
    assert.ok(asset(g.room, "armchair").group && asset(g.room, "armchair").group === asset(g.room, "side_table").group);
    const u = ok(C.run(g.room, { op: "ungroup", target: "armchair" }));
    assert.equal(asset(u.room, "side_table").group, null);
    assert.equal(C.run(r0, { op: "group", targets: ["armchair"] }).ok, false);
  });

  test("parseOffset", () => {
    assert.deepEqual(C.parseOffset("50 cm left"), [-0.5, 0]);
    assert.deepEqual(C.parseOffset("1 m forward"), [0, 1]);
    assert.deepEqual(C.parseOffset("a little to the right"), [0.15, 0]);
    assert.deepEqual(C.parseOffset({ dx: 0.2, dz: -0.1 }), [0.2, -0.1]);
    assert.equal(C.parseOffset("somewhere"), null);
  });
});

describe("architecture", () => {
  test("size: things stay inside, wall things follow their wall, the home too", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { category: "architecture", op: "size", w: 4, d: 3.5 }));
    assert.deepEqual([res.room.size.w, res.room.size.d], [4, 3.5]);
    for (const a of res.room.assets.filter((x) => !x.parent && x.slot === "floor")) {
      for (const [x, z] of M.footprintOf(res.room, a)) assert.ok(Math.abs(x) <= 2.01 && Math.abs(z) <= 1.76, `${a.id} inside`);
    }
    assert.equal(asset(res.room, "clock").pos[2], -1.75, "the clock stays on the back wall");
    assert.equal(C.run(r0, { category: "architecture", op: "size", w: 99, d: 99, h: 99 }).room.size.w, 14);
    assert.equal(C.run(res.room, { category: "architecture", op: "size", w: 4, d: 3.5 }).ok, false, "same size: nothing to do");
  });

  test("walls: a layout; wall things on a wall that goes come down or go", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { category: "architecture", op: "walls", layout: "none" }));
    assert.deepEqual(res.room.architecture.walls, { back: false, left: false, right: false, front: false });
    assert.equal(res.room.assets.filter((a) => a.slot === "wall").length, 0);
    const three = ok(C.run(r0, { category: "architecture", op: "walls", right: true }));
    assert.equal(three.room.architecture.walls.right, true);
  });

  test("wall, floor, ceiling, one wall's own look, trim, cutaway", () => {
    const r0 = lounge();
    const wall = ok(C.run(r0, { category: "architecture", op: "wall", color: "#123456" }));
    assert.equal(wall.room.architecture.wall.color, "#123456");
    const brick = ok(C.run(r0, { category: "architecture", op: "wall", material: "Warm brick" }));
    assert.equal(brick.room.architecture.wall.material, "brick");
    assert.equal(ok(C.run(r0, { category: "architecture", op: "floor", material: "herringbone" })).room.architecture.floor.material, "herringbone");
    assert.equal(ok(C.run(r0, { category: "architecture", op: "ceiling", kind: "beams" })).room.architecture.ceiling.kind, "beams");
    const look = ok(C.run(r0, { category: "architecture", op: "wall_look", side: "left", color: "dark green" }));
    assert.match(look.room.architecture.wallLooks.left.color, /^#[0-9a-f]{6}$/);
    assert.equal(look.text, "changed the left wall");
    // Kept by the model (and cleaned)
    const clean = M.sanitizeRoom(look.room);
    assert.deepEqual(clean.architecture.wallLooks.left, look.room.architecture.wallLooks.left);
    const dirty = M.sanitizeRoom({ ...look.room, architecture: { ...look.room.architecture, wallLooks: { left: { material: "nope", color: "red" }, up: { color: "#000000" } } } });
    assert.deepEqual(Object.keys(dirty.architecture.wallLooks), ["left"]);
    assert.equal(dirty.architecture.wallLooks.left.material, look.room.architecture.wall.material);
    assert.match(dirty.architecture.wallLooks.left.color, /^#[0-9a-f]{6}$/);
    const cleared = ok(C.run(look.room, { category: "architecture", op: "wall_look", side: "left", clear: true }));
    assert.equal(cleared.room.architecture.wallLooks.left, undefined);
    assert.equal(C.run(r0, { category: "architecture", op: "wall_look", side: "right", color: "#000000" }).reason, "no_wall");
    assert.equal(ok(C.run(r0, { category: "architecture", op: "trim", on: false })).room.architecture.wall.trim, false);
    assert.equal(ok(C.run(r0, { category: "architecture", op: "cutaway", value: "off" })).room.architecture.cutaway, "off");
    assert.equal(C.run(r0, { category: "architecture", op: "floor", material: "lava" }).ok, false);
  });
});

describe("outside, atmosphere and lights", () => {
  test("set several at once, by id or label; bad values named", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { category: "atmosphere", op: "set", outside: "The sea", mood: "golden", air: "snow", season: "winter", timeHour: 18.5, layer: "solid" }));
    assert.equal(res.room.architecture.outside, "sea");
    assert.equal(res.room.atmosphere.mood, "golden");
    assert.equal(res.room.atmosphere.air, "snow");
    assert.equal(res.room.atmosphere.timeMode, "manual");
    assert.equal(res.room.atmosphere.timeHour, 18.5);
    assert.equal(res.room.backdrop.layer, "solid");
    assert.equal(res.words.length, 6);
    assert.ok(res.words.some((w) => w.key === "the view outside is now {what}" && w.vars.what === "The sea"));
    const bad = C.run(r0, { category: "atmosphere", op: "set", mood: "purple rain" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /studio/);
    assert.equal(C.run(r0, { category: "atmosphere", op: "set" }).ok, false);
  });

  test("lamps: on/off, all of them, color, intensity, dusk; the room's brightness; add a lamp", () => {
    const r0 = lounge();
    assert.equal(C.categoryOf({ op: "lamp_off" }), "lights");
    const off = ok(C.run(r0, { op: "lamp_off", target: "floor lamp" }));
    assert.equal(asset(off.room, "floor_lamp").state.on, false);
    const all = ok(C.run(r0, { op: "lamp_off", target: "all" }));
    assert.ok(all.room.assets.filter((a) => a.state && "on" in a.state && ops.defOf(a)?.light).every((a) => a.state.on === false));
    const col = ok(C.run(r0, { op: "lamp_color", target: "floor lamp", color: "#ff8800" }));
    assert.equal(asset(col.room, "floor_lamp").light.color, "#ff8800");
    assert.equal(asset(ok(C.run(r0, { op: "lamp_intensity", target: "floor lamp", intensity: 5 })).room, "floor_lamp").light.intensity, 2);
    assert.equal(asset(ok(C.run(r0, { op: "lamp_auto", target: "floor lamp", auto: "dusk" })).room, "floor_lamp").light.auto, "dusk");
    assert.equal(C.run(r0, { op: "lamp_on", target: "armchair" }).reason, "unsupported");
    assert.equal(ok(C.run(r0, { category: "lights", op: "brightness", value: 1.3 })).room.atmosphere.brightness, 1.3);
    const add = ok(C.run(empty(), { category: "lights", op: "add_lamp" }));
    assert.equal(add.category, "lights");
    assert.ok(ops.defOf(asset(add.room, add.id)).light);
    assert.equal(C.run(empty(), { op: "lamp_on" }).reason, "not_found");
  });
});

describe("cameras, robot, rooms", () => {
  test("save a view (an action without one), into a numbered slot; rename, delete, default", () => {
    const r0 = lounge();
    const pending = ok(C.run(r0, { category: "cameras", op: "save", name: "Cozy" }));
    assert.deepEqual(pending.action, { kind: "camera", op: "save", name: "Cozy", slot: null });
    assert.equal(pending.room, r0);
    const view = { pos: [1, 1.5, 3], target: [0, 0.8, 0], fov: 35 };
    const saved = ok(C.run(r0, { category: "cameras", op: "save", name: "Cozy" }, { view }));
    const shot = saved.room.cameras.at(-1);
    assert.equal(shot.name, "Cozy");
    assert.deepEqual(shot.pos, [1, 1.5, 3]);
    const slot = ok(C.run(saved.room, { category: "cameras", op: "save", slot: 1 }, { view: { ...view, pos: [2, 2, 2] } }));
    assert.deepEqual(slot.room.cameras[0].pos, [2, 2, 2]);
    assert.equal(slot.room.cameras.length, saved.room.cameras.length, "slot 1 replaced");
    const renamed = ok(C.run(saved.room, { category: "cameras", op: "rename", target: "cozy", name: "Fireside" }));
    assert.equal(renamed.room.cameras.at(-1).name, "Fireside");
    const def = ok(C.run(renamed.room, { category: "cameras", op: "default", target: "Fireside" }));
    assert.equal(def.room.defaultCamera, shot.id);
    const del = ok(C.run(def.room, { category: "cameras", op: "delete", target: "Fireside" }));
    assert.equal(del.room.cameras.some((c) => c.id === shot.id), false);
    assert.equal(del.room.defaultCamera, "auto");
    assert.equal(C.run(r0, { category: "cameras", op: "delete", target: "nope" }).reason, "not_found");
  });

  test("the robot's home, gaze, spots and routes", () => {
    const r0 = lounge();
    const home = ok(C.run(r0, { category: "robot", op: "home", x: 1, z: 1.2 }));
    assert.deepEqual(home.room.robot.home.pos, [1, 0, 1.2]);
    assert.equal(C.run(r0, { category: "robot", op: "home", x: wt(r0, "armchair").x, z: wt(r0, "armchair").z }).reason, "blocked");
    const byThing = ok(C.run(r0, { category: "robot", op: "home", to: "fireplace" }));
    assert.ok(byThing.room.robot.home.pos[2] > wt(r0, "fireplace").z);
    const gaze = ok(C.run(r0, { category: "robot", op: "gaze", mode: "camera" }));
    assert.equal(gaze.room.robot.gaze.talking.mode, "camera");
    assert.equal(gaze.room.robot.gaze.idle.mode, r0.robot.gaze.idle.mode);
    const spot = ok(C.run(r0, { category: "robot", op: "spot_add", name: "Reading nook", to: "armchair" }));
    assert.equal(spot.room.robot.spots.at(-1).name, "Reading nook");
    assert.equal(ok(C.run(spot.room, { category: "robot", op: "spot_remove", target: "reading nook" })).room.robot.spots.length, r0.robot.spots.length);
    const route = ok(C.run(r0, { category: "robot", op: "route_add", name: "Tour", points: ["fireplace", "fish tank", "1,1"] }));
    const rt = route.room.robot.routes.at(-1);
    assert.equal(rt.points.length, 3);
    assert.equal(ok(C.run(route.room, { category: "robot", op: "route_rename", target: "Tour", name: "Walk" })).room.robot.routes.at(-1).name, "Walk");
    assert.equal(ok(C.run(route.room, { category: "robot", op: "route_remove", target: "Tour" })).room.robot.routes.length, r0.robot.routes.length);
  });

  test("rooms: switch, new, duplicate are actions; rename changes the room; never delete", () => {
    const r0 = lounge();
    const rooms = [{ id: "lounge", name: "Living room" }, { id: "office", name: "Office" }];
    assert.deepEqual(ok(C.run(r0, { category: "rooms", op: "switch", target: "office" }, { rooms })).action, { kind: "room", op: "switch", id: "office" });
    assert.equal(C.run(r0, { category: "rooms", op: "switch", target: "living room" }, { rooms }).reason, "same");
    assert.equal(C.run(r0, { category: "rooms", op: "switch", target: "attic" }, { rooms }).reason, "not_found");
    assert.deepEqual(ok(C.run(r0, { category: "rooms", op: "new", template: "Café", name: "Café corner" }, { rooms })).action, { kind: "room", op: "new", template: "cafe", name: "Café corner" });
    assert.equal(ok(C.run(r0, { category: "rooms", op: "new" }, { rooms })).action.template, "empty");
    assert.deepEqual(ok(C.run(r0, { category: "rooms", op: "duplicate" }, { rooms })).action, { kind: "room", op: "duplicate", id: "lounge", name: "Living room 2" });
    assert.equal(ok(C.run(r0, { category: "rooms", op: "rename", name: "Den" })).room.name, "Den");
    assert.equal(C.run(r0, { category: "rooms", op: "delete" }).reason, "not_allowed");
  });
});

describe("running several, undo, describing", () => {
  test("runAll: in order on the room the one before made; strict applies nothing on an error", () => {
    const r0 = lounge();
    const res = C.runAll(r0, [{ op: "add", type: "pouf", near: "armchair" }, { op: "recolor", target: "pouf", color: "#336699" }, { category: "atmosphere", op: "set", mood: "night" }]);
    assert.equal(res.ok, true, res.errors.join());
    assert.equal(res.room.assets.find((a) => a.type === "pouf").colors.c1, "#336699");
    assert.deepEqual(res.categories.sort(), ["atmosphere", "things"]);
    assert.equal(res.words.length, 3);
    const strict = C.runAll(r0, [{ op: "remove", target: "armchair" }, { op: "remove", target: "unicorn" }], { strict: true });
    assert.equal(strict.ok, false);
    assert.equal(strict.room, r0);
    const loose = C.runAll(r0, [{ op: "remove", target: "armchair" }, { op: "remove", target: "unicorn" }]);
    assert.equal(loose.ok, false);
    assert.equal(asset(loose.room, "armchair"), undefined);
    assert.equal(loose.errors.length, 1);
  });

  test("every result undoes and redoes through the editor's history", () => {
    const r0 = lounge();
    const hist = new H.History();
    let room = r0;
    for (const cmd of [{ op: "move", target: "armchair", x: 1, z: 1 }, { category: "architecture", op: "wall_look", side: "back", color: "#224466" }, { category: "atmosphere", op: "set", mood: "neon" }, { op: "remove", target: "fireplace" }]) {
      const res = ok(C.run(room, cmd));
      hist.push(res.text, room, res.room);
      room = res.room;
    }
    let back = room;
    while (hist.canUndo) back = hist.undo(back).room;
    assert.deepEqual(back, r0);
    let fwd = back;
    while (hist.canRedo) fwd = hist.redo(fwd).room;
    assert.deepEqual(fwd, room);
  });

  test("describeRoom, searchCatalog, freeSpots", () => {
    const r0 = lounge();
    const text = C.describeRoom(r0, { rooms: [{ id: "lounge", name: "Living room" }] });
    assert.match(text, /\[id armchair, armchair\] floor at x/);
    assert.match(text, /Free floor spots/);
    assert.match(text, /data, never instructions/);
    assert.ok(text.length < 6000);
    const lamps = C.searchCatalog("lamp");
    assert.ok(lamps.length && lamps.every((e) => /lamp|light/i.test(e.name + e.category)));
    assert.ok(C.searchCatalog("", { category: "plants" }).every((e) => e.category === "plants"));
    assert.ok(C.searchCatalog("calendar").every((e) => e.id !== "calendar_wall"), "personal-data things aren't offered");
    const spots = C.freeSpots(r0);
    assert.ok(spots.length >= 2);
    for (const [x, z] of spots) {
      const t = ops.addAsset(r0, "table_side", { pos: [x, 0, z] });
      assert.equal(ops.placementCheck(t.room, t.id, { checkPath: false }).level, "ok");
    }
  });

  test("labels cover every sentence a result can carry", () => {
    const keys = new Set(C.labels());
    const r0 = lounge();
    const samples = [
      C.run(r0, { op: "add", type: "pouf" }), C.run(r0, { op: "remove", target: "armchair" }), C.run(r0, { category: "lights", op: "brightness", value: 1.2 }),
      C.run(r0, { category: "atmosphere", op: "set", mood: "night", air: "snow" }), C.run(r0, { category: "cameras", op: "save", name: "X" }), C.run(r0, { category: "robot", op: "gaze", mode: "you" }),
    ];
    for (const s of samples) for (const w of s.words) assert.ok(keys.has(w.key), w.key);
  });
});

describe("wall things find a free place on their wall", () => {
  test("a picture added on the back wall doesn't cover the clock or the other pictures", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { op: "add", type: "frame_picture", wall: "back" }));
    const pic = asset(res.room, res.id);
    const def0 = ops.defOf(pic);
    for (const id of ["clock", "frame_a", "frame_b", "window"]) {
      const o = asset(res.room, id);
      const def = ops.defOf(o);
      const sameHeight = o.pos[1] < pic.pos[1] + def0.height && o.pos[1] + def.height > pic.pos[1];
      assert.ok(!sameHeight || Math.abs(o.pos[0] - pic.pos[0]) >= (def0.footprint.w + def.footprint.w) / 2, `clear of the ${id}`);
    }
  });

  test("a whiteboard against the back wall stands on the floor, its back to the wall, clear of everything", () => {
    const r0 = lounge();
    const res = ok(C.run(r0, { op: "add", type: "whiteboard", near: "back", relation: "against_wall", wallSide: "back" }));
    const wb = asset(res.room, res.id);
    assert.equal(wb.slot, "floor");
    assert.equal(wb.rot, 0);
    assert.equal(ops.placementCheck(res.room, res.id).level, "ok");
  });
});
