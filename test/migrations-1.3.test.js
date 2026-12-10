// 1.3 settings: "What the robot may change" (robot.permissions, robot.confirmOwn) from every older settings file.
// A 1.2 file's "AI may rearrange" (robot.ai.rearrange) becomes the row for things; the other rows start at "Ask first".
const { test, describe, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-migrate-1.3-"));
process.env.FRIENDS_DATA_DIR = tempDir;
process.env.KEYRING_BACKEND = "file";
process.env.LOG_LEVEL = "error";

const fixture = (v) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", `settings-${v}.json`), "utf8"));
const ALL_ASK = { things: "ask", architecture: "ask", atmosphere: "ask", lights: "ask", cameras: "ask", whiteboard: "ask", rooms: "ask", robot: "ask" };

describe("1.3 settings from older files", () => {
  const settings = require("../server/settings");
  after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  for (const v of ["0.6", "0.7", "0.8", "1.0", "1.0-assets"]) {
    test(`${v}: every row starts at "Ask first", own changes aren't confirmed`, () => {
      const s = settings.sanitize(fixture(v));
      assert.deepEqual(s.robot.permissions, ALL_ASK);
      assert.equal(s.robot.confirmOwn, false);
      assert.deepEqual(s.robot.camera, { free: true, sensitivity: 1, flySpeed: 1, invertY: false, invertZoom: false, robotMoves: "allowed" });
    });
  }

  test("where it looks: 1.2's Follow my face carries over; followFace follows the choice", () => {
    for (const v of ["0.6", "0.7", "0.8", "1.0", "1.2"]) {
      const f = fixture(v);
      const s = settings.sanitize(f);
      assert.equal(s.robot.gaze, f.robot?.followFace === true ? "face" : "you", v);
    }
    const on = settings.sanitize({ robot: { followFace: true } });
    assert.equal(on.robot.gaze, "face");
    const natural = settings.sanitize({ robot: { gaze: "natural", followFace: true } });
    assert.equal(natural.robot.gaze, "natural");
    assert.equal(natural.robot.followFace, false);
  });

  test("the camera's settings: kept when valid, limited, defaults otherwise", () => {
    const s = settings.sanitize({ robot: { camera: { free: false, sensitivity: 9, flySpeed: "0.1", invertY: "yes", invertZoom: true } } });
    assert.deepEqual(s.robot.camera, { free: false, sensitivity: 3, flySpeed: 0.25, invertY: false, invertZoom: true, robotMoves: "allowed" });
    assert.deepEqual(settings.sanitize(fixture("1.2")).robot.camera, { free: true, sensitivity: 1, flySpeed: 1, invertY: false, invertZoom: false, robotMoves: "allowed" });
  });

  test("rooms: schema 1 → 2 (a wall's own finish, the remembered free view)", async () => {
    const model = await import("../src/js/room/model.mjs");
    const old = { schema: 1, id: "old", name: "Old", architecture: { walls: { back: true } }, assets: [] };
    const up = model.sanitizeRoom(model.migrateRoom(old));
    assert.equal(up.schema, 2);
    assert.deepEqual(up.architecture.wallLooks, {});
    assert.equal(up.freeView, null);
    const kept = model.sanitizeRoom({ ...up, freeView: { pos: [1, 2, 3], target: [0, 0.5, 0], fov: 40 } });
    assert.deepEqual(kept.freeView, { pos: [1, 2, 3], target: [0, 0.5, 0], fov: 40 });
    assert.equal(model.sanitizeRoom({ ...up, freeView: { pos: "nope" } }).freeView, null);
    // A newer room keeps a note
    assert.match(model.migrateRoom({ schema: 99 }).notes.at(-1), /newer Friends/);
  });

  test("1.2: AI may rearrange → the row for things (off, ask first, allowed), the rest ask first", () => {
    const f = fixture("1.2");
    assert.equal(f.robot.permissions, undefined, "the fixture is a 1.2 file");
    assert.equal(f.robot.ai.rearrange, "allowed");
    assert.deepEqual(settings.sanitize(f).robot.permissions, { ...ALL_ASK, things: "allowed" });
    for (const rearrange of ["off", "ask"]) {
      const s = settings.sanitize({ ...f, robot: { ...f.robot, ai: { ...f.robot.ai, rearrange } } });
      assert.deepEqual(s.robot.permissions, { ...ALL_ASK, things: rearrange });
    }
  });

  test("1.2 on disk: the helper starts, writes the rows once, and later keeps them as they are", () => {
    fs.writeFileSync(path.join(tempDir, "settings.json"), JSON.stringify(fixture("1.2")));
    let s = settings.reload();
    assert.equal(s.robot.permissions.things, "allowed");
    // Saved with the rows, then the old switch changes: the rows aren't read from it again
    settings.set({ ...s, robot: { ...s.robot, permissions: { ...s.robot.permissions, lights: "off" } } });
    const onDisk = JSON.parse(fs.readFileSync(path.join(tempDir, "settings.json"), "utf8"));
    assert.equal(onDisk.robot.permissions.lights, "off");
    assert.equal(onDisk.robot.confirmOwn, false);
    s = settings.set({ ...settings.get(), robot: { ...settings.get().robot, ai: { ...settings.get().robot.ai, rearrange: "off" } } });
    assert.equal(s.robot.permissions.things, "allowed");
    assert.equal(s.robot.permissions.lights, "off");
  });

  test("bad values fall back per row; a patch changes one row", () => {
    const s = settings.sanitize({ robot: { permissions: { things: "always", lights: "allowed", hacker: "allowed" }, confirmOwn: "yes" } });
    assert.deepEqual(s.robot.permissions, { ...ALL_ASK, lights: "allowed" });
    assert.equal(s.robot.confirmOwn, false);
    settings.set(settings.sanitize({}));
    const patched = settings.patch({ robot: { permissions: { rooms: "off" }, confirmOwn: true, changeStyle: "instant" } });
    assert.deepEqual(patched.robot.permissions, { ...ALL_ASK, rooms: "off" });
    assert.equal(patched.robot.confirmOwn, true);
    assert.equal(patched.robot.changeStyle, "instant");
    assert.equal(settings.sanitize({ robot: { changeStyle: "invalid" } }).robot.changeStyle, "show");
    // Whiteboard folder defaults & validation (1.3, B.5)
    const wb = settings.sanitize(fixture("1.2")).whiteboard;
    assert.equal(wb.filesFolder, "");
    assert.equal(wb.filesAutoSave, "auto");
    assert.deepEqual(wb.filesFormats, { md: true, pdf: true, png: true, svg: false });
    assert.equal(wb.filesHistory, "daily");
    const wbBad = settings.sanitize({ whiteboard: { filesFolder: "bad\0path", filesAutoSave: "nope", filesHistory: "hourly", filesFormats: { md: false, svg: true } } }).whiteboard;
    assert.equal(wbBad.filesFolder, "");
    assert.equal(wbBad.filesAutoSave, "auto");
    assert.equal(wbBad.filesHistory, "daily");
    assert.deepEqual(wbBad.filesFormats, { md: false, pdf: true, png: true, svg: true });
  });
});
