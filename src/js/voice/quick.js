// ---------- Quick voice commands: carried out on the page at once (1.3, C.4, C.2, D.2, D.3) ----------
// What you say is checked by src/js/voice/intents.mjs; a short, whole command (zoom in, show me the sofa, look at
// me, come here, go to the desk…) is done here, without the AI: with Studio/Instant the AI isn't asked at all, with
// Live the helper is told (it then doesn't repeat it with a tool, server/live.js). Anything else goes to the AI as
// usual, and so does a command whose thing isn't in the room. Settings → Voice → Quick voice commands.
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { h } from "../h.js";
import { getSettings } from "../store.js";
import { robot } from "../robot/index.js";
import { match } from "./intents.mjs";
import { run as runCommand } from "../room/commands.mjs";
import { entryFor } from "../room/catalog.mjs";
import { voiceMode } from "./dom.js";
import { mainBoard } from "../room/boards.mjs";
import { isSkip } from "../room/board-performer.mjs";
import { skipWriting } from "./board-performer.js";
import { skipRoomShow } from "./change-show.js";
import { relativeAngles, toAnimator } from "../robot/gaze.mjs";

const enabled = () => getSettings()?.voice?.quickCommands !== false && !voiceMode.hidden;
const names = () => {
  const s = getSettings();
  return [...(s?.characters?.list || []).map((c) => c.name), s?.personality?.name, "robot", "Roboter", "روبوت"].filter(Boolean);
};

// A thing or spot by what you called it, in any language the page speaks: its own name, its catalog label, the
// label translated, its kind ("plant"); "window" and "board" find those kinds
function findThing(words) {
  const room = robot.room;
  if (!room || !words) return null;
  const w = String(words).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[إأآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  const bare = (s) => norm(s).replace(/^ال/, "");
  let best = null;
  for (const a of room.assets) {
    if (a.hidden) continue;
    const def = entryFor(a.type);
    const said = [a.name, def?.label, def?.label && t(def.label), ...(def?.tags || []), ...(def?.tags || []).map((x) => t(x)), a.type.replace(/_/g, " ")].filter(Boolean).map(norm);
    const score = said.some((x) => x === w || bare(x) === bare(w)) ? 3 : said.some((x) => x && (x.includes(w) || w.includes(x)) && Math.min(x.length, w.length) > 2) ? 2 : said.some((x) => x.split(" ").some((p) => p.length > 2 && bare(w).split(" ").includes(bare(p)))) ? 1 : 0;
    if (score && (!best || score > best.score)) best = { kind: "asset", id: a.id, name: a.name || t(def?.label || a.type), score };
  }
  for (const sp of room.robot.spots) {
    const n = norm(sp.name);
    const score = n === w ? 3 : n.includes(w) || w.includes(n) ? 2 : 0;
    if (score && (!best || score > best.score)) best = { kind: "spot", id: sp.id, name: sp.name, score };
  }
  if (!best && /\b(home|zuhause|hause)\b|البيت|مكانك/.test(w)) return { kind: "home", name: t("home") };
  return best;
}

// A short note on screen that it was done (and for screen readers). One element, shown for a moment
// (on the page, above voice mode, like the other notes: voice mode rebuilds its own layers)
const toast = h("div", { class: "voice-home-offer voice-quick-done", role: "status", hidden: true }, h("span"));
document.body.append(toast);
let toastTimer = 0;
function done(text) {
  announce(text);
  clearTimeout(toastTimer);
  toast.firstChild.textContent = text;
  toast.hidden = voiceMode.hidden;
  toastTimer = setTimeout(() => (toast.hidden = true), 2200);
  robot.director.toolEvent({ gesture: "nod" });
}
new MutationObserver(() => voiceMode.hidden && (toast.hidden = true)).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });

// The nearest thing it can sit on (or rest on: its charging pad)
function nearest(anchor) {
  const room = robot.room;
  const b = robot.engine?.behaviour;
  if (!room || !b) return null;
  let best = null;
  for (const a of room.assets) {
    if (a.hidden || !entryFor(a.type)?.anchors?.[anchor]) continue;
    const d = Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[1]);
    if (!best || d < best.d) best = { id: a.id, d };
  }
  return best?.id || null;
}

const fc = () => robot.engine?.freeCam || null;
const behaviour = () => robot.engine?.behaviour || null;
const STEPS = { little: 1, normal: 2.5, lot: 5 };
const TURN = { little: 0.25, normal: 0.6, lot: 1.2 };

// Carries the intent out; false: it couldn't here (the AI gets the words instead)
function carryOut({ intent, args }) {
  const cam = fc();
  const b = behaviour();
  switch (intent) {
    case "camera.zoom":
      return Boolean(cam?.zoomBy((args.dir === "in" ? -1 : 1) * STEPS[args.amount || "normal"])) && (done(args.dir === "in" ? t("Camera: closer") : t("Camera: further away")), true);
    case "camera.orbit": {
      const a = TURN[args.amount || "normal"];
      const yaw = args.dir === "left" ? a : args.dir === "right" ? -a : 0;
      const pitch = args.dir === "up" ? a * 0.6 : args.dir === "down" ? -a * 0.6 : 0;
      return Boolean(cam?.orbitBy(yaw, pitch)) && (done(t("Camera: {dir}", { dir: t(args.dir) })), true);
    }
    case "camera.robot":
      return Boolean(cam?.focusRobot()) && (done(t("Camera: the robot")), true);
    case "camera.show": {
      // "Show me the board": the room's own board (voice/board-room.js)
      if (/^(board|whiteboard|tafel|السبوره|اللوح|لوح|سبوره)$/.test(String(args.target).toLowerCase())) {
        // (no board in the room: the AI hears it and can put one there); with one: the board up close (board focus)
        if (!mainBoard(robot.room) || !robot.engine?.behaving()) return false;
        document.dispatchEvent(new CustomEvent("friends:board-show"));
        done(t("Camera: the board"));
        return true;
      }
      const thing = findThing(args.target);
      if (thing?.kind !== "asset" || !cam?.focusAsset(thing.id)) return false;
      done(t("Camera: the {name}", { name: thing.name }));
      return true;
    }
    case "camera.whole":
      return Boolean(cam?.readyView("whole")) && (done(t("Camera: the whole room")), true);
    case "camera.above":
      return Boolean(cam?.readyView("above")) && (done(t("Camera: from above")), true);
    case "camera.eye":
      return Boolean(cam?.readyView("eye")) && (done(t("Camera: eye level")), true);
    case "camera.follow":
      if (!cam?.setFollow(args.on)) return false;
      done(args.on ? t("Camera: following the robot") : t("Camera: stays where it is"));
      return true;
    case "camera.reset":
      if (!cam) return false;
      cam.stop();
      done(t("Camera: back to the room's shot"));
      return true;
    case "camera.shot": {
      const room = robot.room;
      const list = room?.cameras || [];
      const shot = args.n ? list[args.n - 1] : list.find((c) => c.name.toLowerCase() === args.name) || list.find((c) => c.name.toLowerCase().includes(args.name));
      if (!shot) return false;
      cam?.stop({ remember: false });
      robot.setRoom({ ...robot.room, freeView: null, defaultCamera: shot.id });
      done(t("Camera: {name}", { name: shot.name }));
      return true;
    }
    case "camera.save": {
      const room = robot.room;
      const view = cam?.on ? cam.goalView() : robot.engine?.currentView();
      if (!room || !view) return false;
      const res = runCommand(room, { category: "cameras", op: "save", name: args.name || t("Shot {n}", { n: room.cameras.length + 1 }) }, { view });
      if (!res.ok) return false;
      robot.setRoom(res.room);
      done(t("Saved this view as {name}", { name: res.room.cameras.at(-1).name }));
      return true;
    }
    case "gaze.me": {
      // It turns to the camera and looks at it for a while; from far away the camera comes to its eye level
      const e = robot.engine;
      if (!e || !b?.room) return false;
      const c = e.camera.position;
      b.command({ kind: "turn", toward: [c.x, c.z] });
      const look = toAnimator(relativeAngles({ x: b.pos[0], z: b.pos[1], yaw: b.yaw, headY: 1 }, [c.x, c.y, c.z]));
      robot.animator.lookAt({ x: look.x, y: look.y, duration: 6 });
      if (cam && cam.robotDistance() > 3.5) cam.readyView("eye");
      done(t("Looking at you"));
      return true;
    }
    case "gaze.dir":
      robot.animator.lookAt({ target: args.dir, duration: 4 });
      done(t("Looking {dir}", { dir: t(args.dir) }));
      return true;
    case "gaze.at": {
      const thing = findThing(args.target);
      if (!thing || thing.kind === "home" || !b?.room) return false;
      b.command({ kind: "look", target: { kind: thing.kind, id: thing.id }, seconds: 6 });
      done(t("Looking at the {name}", { name: thing.name }));
      return true;
    }
    case "robot.come":
      if (!b?.room || !b.command({ kind: "you" }).ok) return false;
      done(t("Coming"));
      return true;
    case "robot.home":
      if (!b?.room) return false;
      b.command({ kind: "home" });
      done(t("Going home"));
      return true;
    case "robot.go": {
      const thing = findThing(args.target);
      if (!thing || !b?.room) return false;
      const res = b.command(thing.kind === "home" ? { kind: "home" } : thing.kind === "spot" ? { kind: "spot", id: thing.id } : { kind: "asset", id: thing.id, action: "go", actor: "user" });
      if (!res.ok) return false;
      done(t("Going to the {name}", { name: thing.name }));
      return true;
    }
    case "robot.sit": {
      if (!b?.room) return false;
      const thing = args.target ? findThing(args.target) : null;
      if (args.target && thing?.kind !== "asset") return false;
      const res = b.command({ kind: "posture", posture: "sit", id: thing?.id || nearest("sit") });
      if (!res.ok) return false;
      done(t("Sitting down"));
      return true;
    }
    case "robot.charge":
      if (!b?.room || !b.command({ kind: "posture", posture: "rest", id: nearest("rest") }).ok) return false;
      done(t("Going to rest"));
      return true;
    case "robot.turn":
      if (!b?.room) return false;
      b.command({ kind: "turn", by: 180 });
      done(t("Turning around"));
      return true;
    case "robot.stop": {
      if (!b?.room) return false;
      // A bare "stop" is the robot's only while it's going somewhere (otherwise it may mean "stop talking")
      if (args.weak && !b.out?.moving) return false;
      b.command({ kind: "stop" });
      done(t("Stopped"));
      return true;
    }
  }
  return false;
}

// The AI moved the view (room_camera, server/room-tools.js): the same as the spoken commands
const VIEW = {
  zoom_in: (a) => ({ intent: "camera.zoom", args: { dir: "in", amount: a.amount } }),
  zoom_out: (a) => ({ intent: "camera.zoom", args: { dir: "out", amount: a.amount } }),
  orbit_left: (a) => ({ intent: "camera.orbit", args: { dir: "left", amount: a.amount } }),
  orbit_right: (a) => ({ intent: "camera.orbit", args: { dir: "right", amount: a.amount } }),
  orbit_up: (a) => ({ intent: "camera.orbit", args: { dir: "up", amount: a.amount } }),
  orbit_down: (a) => ({ intent: "camera.orbit", args: { dir: "down", amount: a.amount } }),
  show_robot: () => ({ intent: "camera.robot", args: {} }),
  show_thing: (a) => ({ intent: "camera.show", args: { target: a.thing } }),
  whole_room: () => ({ intent: "camera.whole", args: {} }),
  from_above: () => ({ intent: "camera.above", args: {} }),
  eye_level: () => ({ intent: "camera.eye", args: {} }),
  follow_robot: () => ({ intent: "camera.follow", args: { on: true } }),
  stop_following: () => ({ intent: "camera.follow", args: { on: false } }),
  reset_view: () => ({ intent: "camera.reset", args: {} }),
  go_to_shot: (a) => ({ intent: "camera.shot", args: /^[1-9]$/.test(a.shot) ? { n: Number(a.shot) } : { name: String(a.shot || "").toLowerCase() } }),
};
document.addEventListener("friends:camera-view", (e) => {
  const a = e.detail || {};
  const m = VIEW[a.op]?.(a);
  if (!m) return;
  try {
    carryOut(m);
  } catch (err) {
    console.warn("Camera move failed:", err.message);
  }
});

// Something you said or typed: true when it was a quick command and it was done
export function quickCommand(text) {
  if (!enabled()) return false;
  // "Skip" / "just do it" while the robot writes or plays out room changes: finish at once
  if (isSkip(text) && (skipWriting() || skipRoomShow())) return true;
  const m = match(text, { names: names(), lang: (document.documentElement.lang || "en").slice(0, 2) });
  if (!m) return false;
  try {
    return carryOut(m);
  } catch (err) {
    console.warn("Quick command failed:", err.message);
    return false;
  }
}

// Gemini Live: what you say arrives in pieces; the whole utterance is checked once you pause (its transcript
// stops growing), at most once per utterance. tell(intent): the helper is told it was done here.
let liveTimer = 0;
let liveDone = "";
export function liveHeard(line, tell) {
  clearTimeout(liveTimer);
  const text = String(line || "").trim();
  if (!text || text === liveDone) return;
  liveTimer = setTimeout(() => {
    if (text === liveDone) return;
    if (enabled() && isSkip(text) && (skipWriting() || skipRoomShow())) {
      liveDone = text;
      return;
    }
    const m = enabled() && match(text, { names: names(), lang: (document.documentElement.lang || "en").slice(0, 2) });
    if (!m) return;
    liveDone = text;
    let ok = false;
    try {
      ok = carryOut(m);
    } catch {}
    if (ok) tell?.({ intent: m.intent, text });
  }, 650);
}
export function liveTurnEnded() {
  liveDone = "";
}


