// The AI's room tools (server/room-tools.js): offered in every mode (A.3), gated by "What the robot may change"
// (A.4), the user's own requests made, the robot's own ideas following the row, "no" remembered, actions for the
// page (switch room, save the camera's view), the room in detail and the catalog search.
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-room-tools-"));
process.env.FRIENDS_DATA_DIR = tempDir;
process.env.KEYRING_BACKEND = "file";
process.env.LOG_LEVEL = "error";

const ROOM_TOOLS = ["catalog_search", "room_architecture", "room_atmosphere", "room_camera", "room_describe", "room_lights", "room_robot", "room_switch", "room_things"];
const CATEGORIES = ["things", "architecture", "atmosphere", "lights", "cameras", "whiteboard", "rooms", "robot"];

describe("The AI's room tools", () => {
  let settings, rooms, tools, roomTools, live, roomId;
  before(() => {
    settings = require("../server/settings");
    rooms = require("../server/rooms");
    tools = require("../server/tools");
    roomTools = require("../server/room-tools");
    live = require("../server/live");
    const doc = rooms.create({ template: "lounge", name: "Living room" });
    roomId = doc.id;
    rooms.create({ template: "cafe", name: "Café corner" });
    const base = settings.get();
    settings.set({ ...base, robot: { ...base.robot, room: { layoutId: roomId } } });
  });
  after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const withPerms = (perms, extra = {}) => {
    const s = settings.get();
    return settings.set({ ...s, robot: { ...s.robot, permissions: { ...s.robot.permissions, ...perms }, ...extra } });
  };
  const run = async (name, args, extra = {}) => {
    const events = [];
    const asked = [];
    const result = await tools.run(name, args, {
      settings: settings.get(),
      onRobot: (e) => events.push(e),
      onActivity: () => {},
      confirm: async (summary, details) => (asked.push({ summary, details }), extra.answer ?? true),
      ...extra,
    });
    return { result, events, asked };
  };
  const room = () => rooms.get(roomId);
  const asset = (id) => room().assets.find((a) => a.id === id);

  describe("offered in every mode (A.3)", () => {
    const names = (list) => list.map((t) => t.name);
    const variants = () => {
      const s = settings.get();
      const out = [];
      for (const gestures of [true, false]) {
        for (const level of ["off", "ask", "allowed"]) {
          out.push({ ...s, robot: { ...s.robot, aiGestures: { voice: gestures, chat: gestures }, ai: { ...s.robot.ai, rearrange: level, move: gestures }, permissions: Object.fromEntries(CATEGORIES.map((c) => [c, level])) } });
        }
      }
      return out;
    };

    test("chat and voice declarations: robot on screen or not, every body switch, every permission", () => {
      for (const s of variants()) {
        for (const voice of [false, true]) {
          for (const robot of [false, true]) {
            const offered = names(tools.declarations(s, { voice, robot, workspace: false }));
            for (const n of ROOM_TOOLS) assert.ok(offered.includes(n), `${n} (voice ${voice}, robot ${robot}, gestures ${s.robot.aiGestures.voice}, ${s.robot.permissions.things})`);
            assert.ok(!offered.includes("room_edit"), "room_edit is accepted, not offered");
            // The body tools still need the robot on screen and the body switch
            assert.equal(offered.includes("robot_go_to"), robot && s.robot.aiGestures[voice ? "voice" : "chat"] && s.robot.ai.move !== false);
          }
        }
      }
    });

    test("Gemini Live: every model kind (async, blocking, extended thinking), robot on screen or not; normal tools, not NON_BLOCKING", () => {
      const fakeClient = Object.assign(new EventEmitter(), { readyState: 1, send() {} });
      const kinds = { "gemini-3.8-live": true, "gemini-2.5-flash-native-audio-preview-12-2025": true, "gemini-3.1-flash-live-preview": false, "gemini-3.8-live-extended-thinking": true };
      for (const s of variants()) {
        settings.set(s);
        for (const [model, async] of Object.entries(kinds)) {
          for (const robot of [false, true]) {
            const session = new live.LiveSession(fakeClient);
            session.robot = robot;
            const setup = session.setup(model);
            const decl = setup.tools.find((t) => t.functionDeclarations)?.functionDeclarations || [];
            for (const n of ROOM_TOOLS) {
              const d = decl.find((t) => t.name === n);
              assert.ok(d, `${n} on ${model}, robot ${robot}`);
              assert.equal(d.behavior, undefined, `${n} is a normal tool on ${model}`);
            }
            // Body tools only on models that keep talking, with the robot on screen and its switch on
            assert.equal(decl.some((t) => t.name === "robot_go_to"), async && robot && s.robot.aiGestures.voice === true && s.robot.ai.move !== false, `${model} robot ${robot}`);
            session.close?.();
          }
        }
      }
      withPerms(Object.fromEntries(CATEGORIES.map((c) => [c, "ask"])), { aiGestures: { voice: true, chat: false }, ai: { ...settings.get().robot.ai, move: true, rearrange: "ask" } });
    });

    test("'What the AI knows of the room: nothing' leaves out room_describe only", () => {
      const s = settings.get();
      const none = { ...s, robot: { ...s.robot, ai: { ...s.robot.ai, context: "none" } } };
      const offered = names(tools.declarations(none, { voice: true, robot: false }));
      assert.ok(!offered.includes("room_describe"));
      assert.ok(offered.includes("room_things"));
    });

    test("the tool declarations stay small", () => {
      const size = JSON.stringify(roomTools.declarations(settings.get())).length;
      // ~4 characters a token: recorded in DECISIONS (D11)
      assert.ok(size < 12000, `${size} characters`);
    });
  });

  describe("permissions (A.4): the robot's own ideas follow the row, the user's requests are made", () => {
    // One representative change per category, and how to see it happened
    const cases = {
      things: { tool: "room_things", args: { changes: [{ op: "recolor", asset: "armchair", color: "#123456" }] }, done: () => asset("armchair").colors.c1 === "#123456", undo: (r) => r },
      architecture: { tool: "room_architecture", args: { changes: [{ op: "floor", material: "herringbone" }] }, done: () => room().architecture.floor.material === "herringbone" },
      atmosphere: { tool: "room_atmosphere", args: { mood: "neon" }, done: () => room().atmosphere.mood === "neon" },
      lights: { tool: "room_lights", args: { changes: [{ op: "off", lamp: "floor lamp" }] }, done: () => asset("floor_lamp").state.on === false },
      robot: { tool: "room_robot", args: { op: "gaze", mode: "camera" }, done: () => room().robot.gaze.talking.mode === "camera" },
    };
    let pristine;
    before(() => (pristine = room()));
    const reset = () => rooms.save(roomId, pristine);

    for (const [category, c] of Object.entries(cases)) {
      test(`${category}: off / ask (no, yes) / allowed for the robot's own idea; the user's own request always`, async () => {
        reset();
        withPerms({ [category]: "off" });
        let r = await run(c.tool, { ...c.args, by_user: false });
        assert.match(r.result.error, /may not change/);
        assert.ok(!c.done());
        withPerms({ [category]: "ask" });
        r = await run(c.tool, { ...c.args, by_user: false }, { answer: false, declined: new Set() });
        assert.match(r.result.error, /said no/);
        assert.equal(r.asked.length, 1);
        assert.match(r.asked[0].summary, /^The robot would like to change the room/);
        assert.equal(r.asked[0].details.type, "room");
        assert.ok(!c.done());
        r = await run(c.tool, { ...c.args, by_user: false });
        assert.equal(r.result.ok, true, r.result.error);
        assert.ok(c.done());
        reset();
        withPerms({ [category]: "allowed" });
        r = await run(c.tool, { ...c.args, by_user: false });
        assert.equal(r.asked.length, 0);
        assert.ok(c.done());
        // The user asked: made even when the row is off, without asking
        reset();
        withPerms({ [category]: "off" });
        r = await run(c.tool, { ...c.args, by_user: true }, { userText: "please change that for me" });
        assert.equal(r.result.ok, true, r.result.error);
        assert.equal(r.asked.length, 0);
        assert.ok(c.done());
        const changed = r.events.find((e) => e.roomChanged)?.roomChanged;
        assert.equal(changed.byUser, true);
        assert.equal(changed.category, category);
        reset();
        withPerms({ [category]: "ask" });
      });
    }

    test("'Confirm my own changes too': the user's request asks first where the row says Ask first", async () => {
      withPerms({ things: "ask" }, { confirmOwn: true });
      const r = await run("room_things", { changes: [{ op: "recolor", asset: "armchair", color: "#654321" }], by_user: true }, { userText: "make the armchair brown" });
      assert.equal(r.asked.length, 1);
      assert.match(r.asked[0].summary, /^Change the room/);
      withPerms({ things: "allowed" }, { confirmOwn: true });
      const r2 = await run("room_things", { changes: [{ op: "recolor", asset: "armchair", color: "#654322" }], by_user: true }, { userText: "make the armchair brown" });
      assert.equal(r2.asked.length, 0);
      withPerms({ things: "ask" }, { confirmOwn: false });
    });

    test("by_user is only believed when the user's words read like a request (en, de, ar)", async () => {
      withPerms({ things: "off" });
      const args = { changes: [{ op: "recolor", asset: "armchair", color: "#0f0f0f" }], by_user: true };
      for (const userText of ["", "what a nice day", "I love this room"]) {
        const r = await run("room_things", args, { userText });
        assert.match(r.result.error || "", /may not change/, JSON.stringify(userText));
      }
      for (const userText of ["paint the armchair black", "Mach den Sessel schwarz", "غيّر لون الكرسي إلى الأسود", "move it", "stell den Sessel ans Fenster", "حرك الكرسي"]) {
        const r = await run("room_things", args, { userText });
        assert.equal(r.result.ok, true, `${userText}: ${r.result.error}`);
      }
      withPerms({ things: "ask" });
    });

    test("a change the user turned down isn't tried again in the same conversation", async () => {
      reset();
      withPerms({ things: "ask" });
      const declined = new Set();
      const args = { changes: [{ op: "remove", asset: "cat" }], by_user: false };
      let r = await run("room_things", args, { answer: false, declined });
      assert.match(r.result.error, /said no/);
      r = await run("room_things", args, { answer: true, declined });
      assert.match(r.result.error, /already said no/);
      assert.equal(r.asked.length, 0);
      assert.ok(asset("cat"), "still there");
      // Another change is asked as usual
      r = await run("room_things", { changes: [{ op: "remove", asset: "mug" }], by_user: false }, { answer: true, declined });
      assert.equal(r.result.ok, true);
    });
  });

  describe("what the tools do", () => {
    test("several changes at once; mistakes refused as a whole with a sentence", async () => {
      withPerms({ things: "allowed" });
      let r = await run("room_things", { changes: [{ op: "add", type: "pouf", to: "armchair", relation: "next_to" }, { op: "rename", asset: "pouf", name: "Footrest" }], by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      assert.ok(room().assets.some((a) => a.name === "Footrest"));
      assert.match(r.result.done, /added a Knit floor pouf, named the Knit floor pouf Footrest/);
      const before = JSON.stringify(room().assets);
      r = await run("room_things", { changes: [{ op: "remove", asset: "Footrest" }, { op: "move", asset: "unicorn", to: "left" }], by_user: false });
      assert.match(r.result.error, /nothing called "unicorn"/);
      assert.equal(JSON.stringify(room().assets), before, "nothing applied");
      r = await run("room_things", { changes: [{ op: "state", asset: "window", setting: "open", value: "true" }], by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      assert.equal(asset("window").state.open, true);
    });

    test("architecture and lights through their tools", async () => {
      withPerms({ architecture: "allowed", lights: "allowed" });
      let r = await run("room_architecture", { changes: [{ op: "size", width: 7, depth: 5 }, { op: "wall_look", side: "left", color: "dark green" }], by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      assert.equal(room().size.w, 7);
      assert.ok(room().architecture.wallLooks.left);
      r = await run("room_lights", { changes: [{ op: "color", lamp: "floor lamp", color: "#ff9900" }, { op: "room_brightness", value: 1.3 }], by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      assert.equal(asset("floor_lamp").light.color, "#ff9900");
      assert.equal(room().atmosphere.brightness, 1.3);
    });

    test("cameras: saving the view is an action the page completes", async () => {
      withPerms({ cameras: "allowed" });
      const r = await run("room_camera", { op: "save_view", name: "Cozy corner", by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      const action = r.events.find((e) => e.roomAction)?.roomAction;
      assert.equal(action.kind, "camera");
      assert.equal(action.op, "save");
      assert.equal(action.name, "Cozy corner");
      assert.ok(!r.events.some((e) => e.roomChanged), "the room itself didn't change yet");
    });

    test("rooms: switch, new and copy (made by the helper, switched by the page); never delete", async () => {
      withPerms({ rooms: "allowed" });
      let r = await run("room_switch", { op: "switch", room: "café corner", by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      const sw = r.events.find((e) => e.roomAction).roomAction;
      assert.equal(sw.op, "switch");
      assert.equal(rooms.get(sw.id).name, "Café corner");
      const count = rooms.list().rooms.length;
      r = await run("room_switch", { op: "new", template: "library", name: "Reading room", by_user: false });
      assert.equal(r.result.ok, true, r.result.error);
      assert.equal(rooms.list().rooms.length, count + 1);
      const made = rooms.get(r.events.find((e) => e.roomAction).roomAction.id);
      assert.equal(made.name, "Reading room");
      assert.equal(made.template, "library");
      r = await run("room_switch", { op: "duplicate", by_user: false });
      assert.equal(rooms.list().rooms.length, count + 2);
      r = await run("room_switch", { op: "delete", by_user: true }, { userText: "delete this room" });
      assert.ok(r.result.error);
      assert.equal(rooms.list().rooms.length, count + 2);
    });

    test("room_describe and catalog_search", async () => {
      let r = await run("room_describe", {});
      assert.match(r.result.room, /\[id armchair, armchair\]/);
      assert.match(r.result.room, /Rooms: .*"Café corner"/);
      r = await run("catalog_search", { query: "reading lamp" });
      assert.ok(r.result.things.some((t) => t.light));
      const s = settings.get();
      const none = { ...s, robot: { ...s.robot, ai: { ...s.robot.ai, context: "none" } } };
      const hidden = await tools.run("room_describe", {}, { settings: none });
      assert.match(hidden.error, /keeps the room's details/);
    });

    test("the room block tells the AI each row", () => {
      withPerms({ things: "allowed", architecture: "off", atmosphere: "ask", lights: "allowed", cameras: "ask", whiteboard: "ask", rooms: "off", robot: "ask" });
      const block = require("../server/core/ai/room-context").formatPromptBlock(undefined, { settings: settings.get() });
      assert.match(block, /when the user asks for a change, make it \(by_user true\)/);
      assert.match(block, /you may change things in the room, lights/);
      assert.match(block, /leave walls, floor and ceiling, rooms alone unless the user asks/);
    });
  });
});

describe("Live: a quick command the page already did isn't done again", () => {
  test("a robot tool call for the same thing within 8 s is answered as done, without a robot event", () => {
    const { EventEmitter } = require("node:events");
    const live = require("../server/live");
    const sent = [];
    const client = Object.assign(new EventEmitter(), { readyState: 1, send: (d) => sent.push(String(d)) });
    const session = new live.LiveSession(client);
    session.toGemini = (msg) => sent.push(JSON.stringify({ gemini: msg }));
    session.fromPage(Buffer.from(JSON.stringify({ type: "handled", intent: "robot.go", text: "go to the sofa" })), false);
    assert.equal(session.alreadyHandled("robot_go_to"), true);
    assert.equal(session.alreadyHandled("robot_use"), false);
    session.answerRobot([{ id: "c1", name: "robot_go_to", args: { target: "sofa" } }]);
    const answer = JSON.parse(sent.find((x) => x.includes('"gemini"'))).gemini.toolResponse.functionResponses[0];
    assert.equal(answer.response.ok, true);
    assert.match(answer.response.note, /already did this/);
    assert.ok(!sent.some((x) => x.includes('"type":"robot"')), "no second move on the page");
    // Later than 8 s: it's a new request
    session.handled.at -= 9000;
    assert.equal(session.alreadyHandled("robot_go_to"), false);
    session.close?.();
  });

  test("the prompt tells the AI the app does the quick commands itself (when they're on)", () => {
    const prompt = require("../server/prompt");
    const s = require("../server/settings").get();
    const offered = [{ name: "robot_go_to" }];
    const on = prompt.build(s, { voice: true, live: true, toolsOffered: offered });
    assert.match(on, /The app itself carries out short commands/);
    const off = prompt.build({ ...s, voice: { ...s.voice, quickCommands: false } }, { voice: true, live: true, toolsOffered: offered });
    assert.doesNotMatch(off, /The app itself carries out short commands/);
  });
});

describe("the AI moves the camera (room_camera view ops)", () => {
  const settings = require("../server/settings");
  const tools = require("../server/tools");
  const call = async (args, extra = {}) => {
    const events = [];
    const result = await tools.run("room_camera", args, { settings: settings.get(), onRobot: (e) => events.push(e), onScreen: true, filming: false, ...extra });
    return { result, events };
  };
  const setMoves = (robotMoves) => {
    const s = settings.get();
    settings.set({ ...s, robot: { ...s.robot, camera: { ...s.robot.camera, robotMoves } } });
  };

  test("a move becomes a page action; the user's request always, the robot's idea only when allowed and not filming", async () => {
    setMoves("allowed");
    let r = await call({ op: "zoom_in", amount: "lot", by_user: false });
    assert.equal(r.result.ok, true, r.result.error);
    assert.deepEqual(r.events[0].roomAction, { kind: "view", op: "zoom_in", amount: "lot", thing: "", shot: "" });
    r = await call({ op: "show_thing", thing: "fireplace", by_user: false });
    assert.equal(r.events[0].roomAction.thing, "fireplace");
    r = await call({ op: "whole_room", by_user: false }, { filming: true });
    assert.match(r.result.error, /filming/);
    setMoves("off");
    r = await call({ op: "from_above", by_user: false });
    assert.match(r.result.error, /may not move the camera/);
    assert.equal(r.events.length, 0);
    r = await call({ op: "from_above", by_user: true }, { userText: "show it from above please" });
    assert.equal(r.result.ok, true);
    r = await call({ op: "eye_level", by_user: true }, { userText: "eye level", onScreen: false });
    assert.match(r.result.error, /isn't on screen/);
    r = await call({ op: "show_thing", by_user: true }, { userText: "show me" });
    assert.match(r.result.error, /Which thing/);
    setMoves("allowed");
  });
});

describe("a board for the robot to write on (B.2)", () => {
  const settings = require("../server/settings");
  const rooms = require("../server/rooms");
  const tools = require("../server/tools");
  const setPerm = (whiteboard) => {
    const s = settings.get();
    settings.set({ ...s, robot: { ...s.robot, permissions: { ...s.robot.permissions, whiteboard } } });
  };
  const emptyRoom = () => {
    const doc = rooms.create({ template: "empty", name: "Bare" });
    const s = settings.get();
    settings.set({ ...s, robot: { ...s.robot, room: { layoutId: doc.id } } });
    return doc.id;
  };
  // (the board is put in alongside the writing: ensureBoard is awaited here to see what it did)
  const write = async (extra = {}) => {
    const events = [];
    const ctx = { settings: settings.get(), source: "voice", onScreen: true, userText: "tell me something", onRobot: (e) => events.push(e), onActivity: () => {}, onWhiteboard: () => {}, ...extra };
    const result = await tools.run("whiteboard_write_text", { text: "Hello" }, ctx);
    await require("../server/room-tools").ensureBoard(ctx);
    return { result, events };
  };

  test("allowed: a whiteboard is put in the room (on the back wall) and is its board", async () => {
    const id = emptyRoom();
    setPerm("allowed");
    const r = await write();
    const room = rooms.get(id);
    const wb = room.assets.find((a) => a.type === "whiteboard");
    assert.ok(wb, JSON.stringify(r.result));
    assert.equal(room.mainBoard, wb.id);
    assert.equal(wb.state.mirror, true);
    assert.ok(r.events.some((e) => e.roomChanged?.category === "whiteboard"));
    // A second write adds nothing
    await write();
    assert.equal(rooms.get(id).assets.filter((a) => a.type === "whiteboard").length, 1);
  });

  test("ask first: asked once; a no is remembered for the room; off: nothing; chat or no robot: nothing", async () => {
    let id = emptyRoom();
    setPerm("ask");
    let asked = 0;
    await write({ confirm: async () => (asked++, false) });
    assert.equal(asked, 1);
    assert.equal(rooms.get(id).noBoard, true);
    await write({ confirm: async () => (asked++, true) });
    assert.equal(asked, 1, "not asked again in that room");
    assert.equal(rooms.get(id).assets.length, 0);
    id = emptyRoom();
    setPerm("off");
    await write();
    assert.equal(rooms.get(id).assets.length, 0);
    setPerm("allowed");
    await write({ source: "chat" });
    await write({ onScreen: false });
    assert.equal(rooms.get(id).assets.length, 0);
    setPerm("ask");
  });
});
