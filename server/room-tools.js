// ---------- The AI's room tools (1.3) ----------
// Everything in the room can be changed by the AI through src/js/room/commands.mjs, the same command layer the
// page uses for your own changes: things, the walls/floor/ceiling, the outside and the atmosphere, lights,
// camera shots, the robot's home/spots/routes and whole rooms. They are not body tools: they're offered in
// every mode (chat and voice, any Live model, robot on screen or not) and gated only by Settings → Robot →
// "What the robot may change" (src/js/room/permissions.mjs). What the user asks for themselves is made
// (by_user, checked against what they actually said); the robot's own ideas follow the row: off, ask first,
// allowed. A change the user turned down isn't tried again in the same conversation.
// room_edit (1.1) is still accepted for one release and becomes room_things.
const rooms = require("./rooms");
const settingsStore = require("./settings");
const commands = require("../src/js/room/commands.mjs");
const permissions = require("../src/js/room/permissions.mjs");
const catalog = require("../src/js/room/catalog.mjs");
const C = require("../src/js/room/choices.mjs");
const boards = require("../src/js/room/boards.mjs");

const str = (description) => ({ type: "STRING", description });
const num = (description) => ({ type: "NUMBER", description });
const bool = (description) => ({ type: "BOOLEAN", description });
const fn = (name, description, properties, required = []) => ({ name, description, parameters: { type: "OBJECT", properties, required } });
const BY_USER = bool("true only when the user asked for exactly this change in their own words just now; false when it's your own idea");
const ids = (list) => list.map((x) => x.id).join(", ");

const TOOLS = {
  room_things: fn(
    "room_things",
    "Change things in the room: add, remove, duplicate, move, rotate, scale, recolor, rename, hide/show, switch a setting (state), group, lock. Use names or ids from the room (room_describe if you don't know them) and catalog ids (catalog_search). Left/right are as the user sees the room.",
    {
      changes: {
        type: "ARRAY",
        description: "The changes, in order",
        items: {
          type: "OBJECT",
          properties: {
            op: { type: "STRING", enum: ["add", "remove", "duplicate", "move", "rotate", "scale", "variant", "recolor", "rename", "hide", "show", "state", "group", "ungroup", "lock", "unlock"] },
            asset: str("The thing (name or id)"),
            assets: { type: "ARRAY", items: { type: "STRING" }, description: "For group, or to change several at once" },
            type: str("add: catalog id or name, e.g. 'pouf', 'lamp_floor'"),
            to: str("move/add: a thing, a spot, 'home', 'here' (in front of the camera), 'center', a corner ('back left corner'), 'left'/'right'/'front'/'back', or 'x,z' in meters"),
            relation: { type: "STRING", enum: ["next_to", "left_of", "right_of", "in_front_of", "behind", "on", "against_wall", "center", "corner"], description: "move/add: how it stands to `to`" },
            on: str("move/add: put it on this thing's top"),
            wall: str("move/add: back, left, right or front wall"),
            along: num("On a wall: meters from the wall's middle"),
            height: num("On a wall: meters up"),
            x: num("move: exact x in meters"),
            z: num("move: exact z in meters"),
            by: str("move: an offset like '50 cm left', '1 m forward'"),
            deg: num("rotate: absolute degrees (0 faces the user)"),
            turn_by: num("rotate: degrees to turn by"),
            face: str("rotate: a thing or 'you' to face"),
            scale: num("scale: 1 is its usual size"),
            size: str("variant: S, M or L"),
            color: str("recolor/add: #rrggbb or a plain color name"),
            part: str("recolor: which part (c1, c2, c3 or the part's name)"),
            name: str("rename: the new name"),
            setting: str("state: which setting, e.g. 'on', 'open', 'curtains'"),
            value: str("state: the new value, e.g. 'true', 'false'"),
          },
          required: ["op"],
        },
      },
      by_user: BY_USER,
    },
    ["changes", "by_user"]
  ),
  room_architecture: fn(
    "room_architecture",
    `Change the room itself: size, walls, how walls fade, the wall finish, the floor, the ceiling, one wall's own look, the skirting board. Wall materials: ${ids(C.WALL_MATERIALS)}. Floors: ${ids(C.FLOOR_MATERIALS)}. Ceilings: ${ids(C.CEILINGS)}. Wall layouts: ${ids(C.WALL_LAYOUTS)}.`,
    {
      changes: {
        type: "ARRAY",
        description: "The changes, in order",
        items: {
          type: "OBJECT",
          properties: {
            op: { type: "STRING", enum: ["size", "walls", "cutaway", "wall", "floor", "ceiling", "wall_look", "trim"] },
            width: num("size: meters (2–14)"),
            depth: num("size: meters (2–12)"),
            height: num("size: meters (2.2–5)"),
            layout: str("walls: a wall layout"),
            side: str("wall_look: back, left, right or front"),
            material: str("wall/floor/wall_look: a material"),
            kind: str("ceiling: a ceiling kind"),
            color: str("#rrggbb or a plain color name"),
            clear: bool("wall_look: back to the room's usual finish"),
            on: bool("trim: show the skirting board; cutaway: walls in front of the robot fade"),
          },
          required: ["op"],
        },
      },
      by_user: BY_USER,
    },
    ["changes", "by_user"]
  ),
  room_atmosphere: fn(
    "room_atmosphere",
    `Change the view outside and the atmosphere (give only what changes). Outside: ${ids(C.OUTSIDES)}. Moods: ${ids(C.MOODS)}. Seasons: ${ids(C.SEASONS)}. In the air: ${ids(C.AIRS)}. Behind the robot: ${ids(C.BACKDROP_LAYERS)}.`,
    {
      outside: str("The view outside"),
      mood: str("The light's mood"),
      time_mode: str("template, manual or clock"),
      hour: num("A fixed time of day, 0–24"),
      season: str("The season decorations"),
      air: str("What floats in the air"),
      air_amount: num("How much is in the air, 0.3–2"),
      behind_robot: str("What's drawn behind the robot"),
      by_user: BY_USER,
    },
    ["by_user"]
  ),
  room_lights: fn(
    "room_lights",
    "Lights: switch lamps on or off ('all' for every lamp), their color, brightness and 'on by itself at dusk'; add a lamp; the room's overall brightness.",
    {
      changes: {
        type: "ARRAY",
        description: "The changes, in order",
        items: {
          type: "OBJECT",
          properties: {
            op: { type: "STRING", enum: ["on", "off", "color", "brightness", "at_dusk", "add", "room_brightness"] },
            lamp: str("The lamp (name or id), or 'all'"),
            color: str("color: #rrggbb or a plain color name"),
            value: num("brightness: 0–2 for a lamp (1 usual); room_brightness: 0.5–1.5"),
            on: bool("at_dusk: true to switch on by itself at dusk"),
            type: str("add: which lamp (catalog id or name)"),
            near: str("add: next to which thing"),
          },
          required: ["op"],
        },
      },
      by_user: BY_USER,
    },
    ["changes", "by_user"]
  ),
  room_camera: fn(
    "room_camera",
    "The camera: move the view (zoom in/out, orbit, show the robot or a thing, the whole room, from above, eye level, follow the robot, reset, go to a shot), or manage shots (save the current view, rename, delete, the shot voice mode starts with; 'auto' frames the robot by itself). Short camera commands the user says are usually done by the app already.",
    {
      op: { type: "STRING", enum: ["zoom_in", "zoom_out", "orbit_left", "orbit_right", "orbit_up", "orbit_down", "show_robot", "show_thing", "whole_room", "from_above", "eye_level", "follow_robot", "stop_following", "reset_view", "go_to_shot", "save_view", "rename", "delete", "set_default"] },
      shot: str("The shot (name or number)"),
      thing: str("show_thing: the thing (name or id)"),
      amount: str("zoom/orbit: 'little', 'normal' or 'lot'"),
      name: str("save_view/rename: the name"),
      by_user: BY_USER,
    },
    ["op", "by_user"]
  ),
  room_robot: fn(
    "room_robot",
    `Your own place in the room: your home, where you look by default, your spots and routes. Gaze modes: ${ids(C.GAZE_MODES)}.`,
    {
      op: { type: "STRING", enum: ["home", "gaze", "add_spot", "remove_spot", "add_route", "remove_route", "rename_route"] },
      to: str("home/add_spot: a thing, a spot, 'here' (where you are) or 'x,z'"),
      facing: num("home: degrees (0 faces the user)"),
      mode: str("gaze: a gaze mode"),
      state: str("gaze: talking, listening, thinking or idle (leave out for talking and listening)"),
      target: str("gaze 'asset': the thing; remove_*/rename_route: which one"),
      name: str("The name"),
      points: { type: "ARRAY", items: { type: "STRING" }, description: "add_route: places in order (things, spots or 'x,z')" },
      by_user: BY_USER,
    },
    ["op", "by_user"]
  ),
  room_switch: fn(
    "room_switch",
    "Rooms: switch to another room, make a new one (from a template or empty), copy this one, or rename it. Rooms are never deleted by you.",
    {
      op: { type: "STRING", enum: ["switch", "new", "duplicate", "rename"] },
      room: str("switch: the room's name"),
      template: str("new: a template, e.g. 'empty', 'cafe', 'library', 'spaceship'"),
      name: str("new/duplicate/rename: the name"),
      by_user: BY_USER,
    },
    ["op", "by_user"]
  ),
  room_describe: fn("room_describe", "The room in detail: every thing with its id, position, size, turn, colors and settings; free floor spots; walls, floor, outside, atmosphere; shots; the other rooms. Call it before exact changes.", {}),
  catalog_search: fn(
    "catalog_search",
    `Find things to add to the room. Categories: ${catalog.CATEGORIES.map((c) => c.id).join(", ")}.`,
    { query: str("Words, e.g. 'reading lamp', 'plant', 'sofa'"), category: str("Optional category"), goes: str("Optional: floor, wall, surface or ceiling") }
  ),
};

const CATEGORY_OF_TOOL = { room_things: "things", room_architecture: "architecture", room_atmosphere: "atmosphere", room_lights: "lights", room_camera: "cameras", room_robot: "robot", room_switch: "rooms" };
const CHANGE_TOOLS = new Set(Object.keys(CATEGORY_OF_TOOL));
const ALIASES = new Set(["room_edit"]);
const isRoomTool = (name) => Object.hasOwn(TOOLS, name) || ALIASES.has(name);

// Offered in every mode (A.3): they are not body tools. Only "What the AI knows of the room: nothing"
// (robot.ai.context) leaves out room_describe.
function declarations(settings) {
  const list = Object.values(TOOLS);
  return settings.robot?.ai?.context === "none" ? list.filter((t) => t.name !== "room_describe") : list;
}

// ---------- Tool arguments → commands ----------
const STATE_VALUE = (v) => (v === "true" || v === "on" || v === "yes" ? true : v === "false" || v === "off" || v === "no" ? false : Number.isFinite(Number(v)) && v !== "" ? Number(v) : v);
function toCommands(name, args = {}) {
  const changes = Array.isArray(args.changes) ? args.changes.slice(0, 20) : [];
  if (name === "room_things" || name === "room_edit") {
    return changes.map((c) => {
      const cmd = { ...c, category: "things", target: c.asset, targets: Array.isArray(c.assets) && c.assets.length ? c.assets : undefined };
      if (c.op === "rotate" && Number.isFinite(Number(c.turn_by))) cmd.by = Number(c.turn_by);
      if (c.op === "variant") cmd.variant = c.size;
      if (c.op === "state" && c.setting) cmd.state = { [c.setting]: STATE_VALUE(c.value) };
      // room_edit (1.1): near for add, colors as c1/c2/c3
      if (c.near && !c.to) cmd.near = c.near;
      if (c.c1 || c.c2 || c.c3) cmd.colors = { c1: c.c1, c2: c.c2, c3: c.c3 };
      return cmd;
    });
  }
  if (name === "room_architecture") {
    return changes.map((c) => ({ ...c, category: "architecture", w: c.width, d: c.depth, h: c.height, value: c.op === "cutaway" ? (c.on === false ? "off" : "auto") : c.value }));
  }
  if (name === "room_atmosphere") {
    return [{ category: "atmosphere", op: "set", outside: args.outside, mood: args.mood, timeMode: args.time_mode, timeHour: args.hour, season: args.season, air: args.air, airAmount: args.air_amount, layer: args.behind_robot }];
  }
  if (name === "room_lights") {
    const OPS = { on: "lamp_on", off: "lamp_off", color: "lamp_color", brightness: "lamp_intensity", at_dusk: "lamp_auto", add: "add_lamp", room_brightness: "brightness" };
    return changes.map((c) => ({ category: "lights", op: OPS[c.op] || c.op, target: c.lamp, color: c.color, intensity: c.value, value: c.value, auto: c.on === false ? "manual" : "dusk", type: c.type, near: c.near }));
  }
  if (name === "room_camera") {
    const OPS = { save_view: "save", rename: "rename", delete: "delete", set_default: "default" };
    return [{ category: "cameras", op: OPS[args.op] || args.op, target: args.shot, name: args.name }];
  }
  if (name === "room_robot") {
    const OPS = { add_spot: "spot_add", remove_spot: "spot_remove", add_route: "route_add", remove_route: "route_remove", rename_route: "route_rename" };
    return [{ category: "robot", op: OPS[args.op] || args.op, to: args.to, facing: args.facing, mode: args.mode, state: args.state, target: args.target, name: args.name, points: args.points }];
  }
  if (name === "room_switch") return [{ category: "rooms", op: args.op, target: args.room, template: args.template, name: args.name }];
  return [];
}

// One sentence of a change, the same every time (for "the user already said no to this")
const signature = (cmds) => JSON.stringify(cmds.map((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined && v !== null && v !== "").sort())));

function liveRoom(settings) {
  try {
    const id = settings.robot?.room?.layoutId;
    return id ? rooms.get(id) : null;
  } catch {
    return null;
  }
}

const roomList = () => {
  try {
    return rooms.list().rooms.map((r) => ({ id: r.id, name: r.name }));
  } catch {
    return [];
  }
};

// ---------- Running a tool ----------
// ctx: { settings, userText (what the user last said or typed), declined (a Set, per conversation),
//        onScreen (the room is drawn on the page), confirm(summary, details) → Promise<boolean>, onRobot(event),
//        onActivity(line) }
async function run(name, args = {}, ctx = {}) {
  const settings = ctx.settings || settingsStore.get();
  if (name === "room_describe") {
    if (settings.robot?.ai?.context === "none") return { error: "The user keeps the room's details from you." };
    return { ok: true, room: commands.describeRoom(liveRoom(settings), { rooms: roomList() }) };
  }
  if (name === "catalog_search") return { ok: true, things: commands.searchCatalog(args.query, { category: args.category || null, slot: args.goes || null }) };
  if (!CHANGE_TOOLS.has(name) && !ALIASES.has(name)) return { error: `Unknown tool ${name}.` };

  // Moving the view (not a change to the room): the user's request always; the robot's own idea only when
  // Settings → Robot → Scene and camera → "The robot may move the camera" allows it, never while filming
  if (name === "room_camera" && VIEW_OPS.has(args.op)) return moveView(args, ctx, settings);

  const tool = ALIASES.has(name) ? "room_things" : name;
  const category = CATEGORY_OF_TOOL[tool];
  const cmds = toCommands(name, args);
  if (!cmds.length) return { error: "No changes were given." };
  // The user's own request, or the robot's idea?
  // (room_edit has no by_user: 1.1's calls were the robot's own idea, under "AI may rearrange", now the row for things)
  const claimed = args.by_user === true || args.by_user === "true";
  const byUser = claimed && permissions.looksLikeRequest(ctx.userText);
  const mode = permissions.decide(settings, category, { byUser });
  const label = permissions.PERMISSION_CATEGORIES.find((c) => c.id === category)?.label.toLowerCase() || category;
  if (mode === "off") return { error: `On your own you may not change ${label}: the user switched that off. Only do it when they ask you to.` };
  const sig = `${tool}:${signature(cmds)}`;
  if (ctx.declined?.has(sig)) return { error: "The user already said no to exactly this. Don't suggest it again." };

  const room = liveRoom(settings);
  if (!room && category !== "rooms") return { error: "Your room isn't loaded yet." };
  // One at a time, a change the user already turned down on its own isn't asked again either
  if (cmds.length === 1 && ctx.declined?.has(`${tool}:${signature(cmds)}`)) return { error: "The user already said no to exactly this. Don't suggest it again." };
  const first = commands.runAll(room, cmds, { strict: true, rooms: roomList() });
  if (!first.ok) return { error: first.errors.join(" ") };
  // Saving "this view" needs the room on screen (voice mode, or the robot next to the chat)
  if (first.actions.some((a) => a.kind === "camera") && ctx.onScreen === false) return { error: "The room isn't on screen, so there's no view to save. The user can open voice mode or show the robot next to the chat." };
  const changed = room && JSON.stringify(first.room) !== JSON.stringify(room);

  let refused = [];
  let result = first;
  if (mode === "ask") {
    // The proposed room is shown on screen while the user decides (nothing is saved until they say yes). Each
    // change can be ticked on its own: the ones left unticked aren't made, and are remembered as a no.
    if (changed) ctx.onRobot?.({ roomPreview: { room: first.room } });
    let answer = false;
    try {
      answer = await ctx.confirm?.(`${byUser ? "Change" : "The robot would like to change"} the room: ${first.text}?`, { type: "room", category, byUser, changes: first.results.map((r) => r.words) });
    } finally {
      if (changed) ctx.onRobot?.({ roomPreview: { end: true } });
    }
    const keep = answer === true ? cmds.map((_, i) => i) : Array.isArray(answer?.approved) ? answer.approved.filter((i) => i < cmds.length) : [];
    refused = cmds.map((_, i) => i).filter((i) => !keep.includes(i));
    for (const i of refused) ctx.declined?.add(`${tool}:${signature([cmds[i]])}`);
    if (!keep.length) {
      ctx.declined?.add(sig);
      return { error: "The user said no to these changes. Don't try them again." };
    }
    if (refused.length) {
      result = commands.runAll(room, keep.map((i) => cmds[i]), { strict: true, rooms: roomList() });
      if (!result.ok) return { error: result.errors.join(" ") };
    }
  }

  let saved = room;
  if (room && JSON.stringify(result.room) !== JSON.stringify(room)) {
    saved = rooms.save(room.id, result.room);
    ctx.onRobot?.({ roomChanged: { id: saved.id, done: result.words, category, byUser } });
  }
  // What only the page or the rooms store can do: switch rooms, make one, save the camera's view
  for (const action of result.actions) {
    if (action.kind === "room" && (action.op === "new" || action.op === "duplicate")) {
      const made = action.op === "new" ? rooms.create({ template: action.template, name: action.name }) : rooms.duplicate(action.id, { name: action.name });
      ctx.onRobot?.({ roomAction: { kind: "room", op: "switch", id: made.id, words: result.words } });
    } else ctx.onRobot?.({ roomAction: { ...action, words: result.words } });
  }
  ctx.onActivity?.(`Room: ${result.text}`);
  if (refused.length) return { ok: true, done: result.text, declined: `The user said no to: ${refused.map((i) => first.results[i].text).join("; ")}. Don't try those again.` };
  return { ok: true, done: result.text };
}

// ---------- Moving the camera's view (a page action) ----------
const VIEW_OPS = new Set(["zoom_in", "zoom_out", "orbit_left", "orbit_right", "orbit_up", "orbit_down", "show_robot", "show_thing", "whole_room", "from_above", "eye_level", "follow_robot", "stop_following", "reset_view", "go_to_shot"]);
function moveView(args, ctx, settings) {
  const claimed = args.by_user === true || args.by_user === "true";
  const byUser = claimed && permissions.looksLikeRequest(ctx.userText);
  if (!byUser && settings.robot?.camera?.robotMoves === "off") return { error: "On your own you may not move the camera: the user switched that off. Only when they ask." };
  const filming = ctx.filming ?? require("./core/ai/room-context").get()?.filming === true;
  if (!byUser && filming) return { error: "Not while filming: the camera stays as the user set it." };
  if (ctx.onScreen === false) return { error: "The room isn't on screen, so there's no camera to move." };
  if (ctx.source && ctx.source !== "voice") return { error: "The camera only moves in voice mode." };
  const amount = ["little", "normal", "lot"].includes(args.amount) ? args.amount : "normal";
  const view = { kind: "view", op: args.op, amount, thing: typeof args.thing === "string" ? args.thing.slice(0, 60) : "", shot: typeof args.shot === "string" || typeof args.shot === "number" ? String(args.shot).slice(0, 60) : "" };
  if (view.op === "show_thing" && !view.thing) return { error: "Which thing should the camera show?" };
  if (view.op === "go_to_shot" && !view.shot) return { error: "Which shot? Give its name or number." };
  ctx.onRobot?.({ roomAction: view });
  return { ok: true, done: `camera: ${view.op.replace(/_/g, " ")}` };
}

// ---------- A board in the room for the robot to write on (1.3, B.2) ----------
// The AI writes on the whiteboard in voice mode, the robot is shown, and its room has no board-like thing: one is put
// on a free spot (the back wall, else the floor), under Settings → Robot → What the robot may change → Whiteboard.
// "Ask first" asks once; a no is remembered for that room (room.noBoard) and never asked again there.
const boardPending = new Set(); // rooms where the question is open (one at a time)
async function ensureBoard(ctx) {
  const settings = ctx.settings || settingsStore.get();
  if (ctx.source !== "voice" || ctx.onScreen !== true) return null;
  const room = liveRoom(settings);
  if (!room || boards.mainBoard(room) || room.noBoard || boardPending.has(room.id)) return null;
  boardPending.add(room.id);
  try {
    return await addBoard(room, settings, ctx);
  } finally {
    boardPending.delete(room.id);
  }
}

async function addBoard(room, settings, ctx) {
  const byUser = permissions.looksLikeRequest(ctx.userText);
  const mode = permissions.decide(settings, "whiteboard", { byUser });
  if (mode === "off") return null;
  // (a whiteboard has its own stand: on the floor, its back to the back wall, else anywhere free towards the back)
  let res = room.architecture.walls.back ? commands.run(room, { op: "add", type: "whiteboard", near: "back", relation: "against_wall", wallSide: "back" }) : { ok: false };
  if (!res.ok) res = commands.run(room, { op: "add", type: "whiteboard", near: "back" });
  if (!res.ok) return null;
  const next = boards.chooseBoard(res.room, res.id);
  if (mode === "ask") {
    ctx.onRobot?.({ roomPreview: { room: next } });
    let answer = false;
    try {
      answer = await ctx.confirm?.("The robot would like to put a whiteboard in the room to write on.", { type: "room", category: "whiteboard", byUser: false, changes: [res.words] });
    } finally {
      ctx.onRobot?.({ roomPreview: { end: true } });
    }
    if (!answer) {
      rooms.save(room.id, { ...room, noBoard: true });
      return null;
    }
  }
  const saved = rooms.save(room.id, next);
  ctx.onRobot?.({ roomChanged: { id: saved.id, done: res.words, category: "whiteboard", byUser } });
  return res.id;
}

// The page's answer to "may it change the room?": yes, no, or some of the changes ({ approved: [indices] })
function confirmAnswer(allow, approved) {
  if (allow !== true) return false;
  if (!Array.isArray(approved)) return true;
  return { approved: [...new Set(approved.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < 100))] };
}

module.exports = { declarations, run, isRoomTool, toCommands, confirmAnswer, ensureBoard, TOOLS, CATEGORY_OF_TOOL };
