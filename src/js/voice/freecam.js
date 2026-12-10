// ---------- The free camera's keys, its chip and its hint in voice mode (1.3, C.1) ----------
// W A S D fly, Q/E down/up (Page Down/Up too), Shift faster, Alt slower, the arrows turn, T looks at the robot,
// Home goes back to the room's shot, 1–9 pick a saved shot, Ctrl+1–9 (or Shift+1–9) save the view into that slot,
// C cycles the saved shots, V follows the robot, G drives the robot (W A S D steer it; G or Escape stops). Only while the room has the focus (not a button, a field or a
// dialog), never keys voice mode already uses (DECISIONS D15). The engine side is robot/freecam-host.js.
import { h } from "../h.js";
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { robot } from "../robot/index.js";
import { run as runCommand } from "../room/commands.mjs";
import { voiceMode, store } from "./dom.js";
import { editKey } from "./edit-in-place.js";

const stage = document.getElementById("voice-robot");
const FLY = { KeyW: ["forward", 1], KeyS: ["forward", -1], KeyA: ["right", -1], KeyD: ["right", 1], KeyQ: ["up", -1], PageDown: ["up", -1], PageUp: ["up", 1], KeyE: ["up", 1] };
const TURN = { ArrowLeft: ["yaw", 1], ArrowRight: ["yaw", -1], ArrowUp: ["pitch", -1], ArrowDown: ["pitch", 1] };
const held = new Set();
let eTimer = 0; // E: a short tap is Edit in place, holding it goes up (D16)
let isFilming = () => false;

const fc = () => robot.engine?.freeCam || null;
const room = () => robot.room;

// The room has the focus: nothing else (a button, a field, a menu, a dialog) is taking the keys
function ours(e) {
  if (voiceMode.hidden || !voiceMode.classList.contains("robot-style") || isFilming() || e.metaKey) return false;
  if (!fc()?.enabled()) return false;
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return false;
  if (document.querySelector(".modal-backdrop:not([hidden]), .ws-modal-backdrop:not([hidden]), #voice-more-pop:not([hidden]), .voice-dock-menu:not([hidden]), .room-menu")) return false;
  const a = document.activeElement;
  return !a || a === document.body || a === voiceMode || a === stage || stage.contains(a);
}

function sync(e) {
  const cam = fc();
  if (!cam) return;
  const k = { forward: 0, right: 0, up: 0, yaw: 0, pitch: 0 };
  for (const code of held) {
    const [axis, v] = FLY[code] || TURN[code] || [];
    if (axis) k[axis] += v;
  }
  for (const axis of Object.keys(k)) k[axis] = Math.max(-1, Math.min(1, k[axis]));
  Object.assign(cam.keys, k, e ? { fast: e.shiftKey, slow: e.altKey } : {});
  if (k.forward || k.right || k.up || k.yaw || k.pitch) {
    cam.start();
    dismissHint();
  }
}

function release() {
  held.clear();
  clearTimeout(eTimer);
  eTimer = 0;
  sync(null);
}

// ---------- Shots ----------
function goShot(i) {
  const doc = room();
  const shot = doc?.cameras?.[i];
  if (!shot) return announce(t("There's no shot {n} yet. Ctrl+{n} saves this view there.", { n: i + 1 }));
  fc()?.stop({ remember: false });
  robot.setRoom({ ...room(), freeView: null, defaultCamera: shot.id });
  announce(t("Camera: {name}", { name: shot.name || t("Shot {n}", { n: i + 1 }) }));
}

function saveSlot(n) {
  const doc = room();
  const cam = fc();
  const view = cam?.on ? cam.goalView() : robot.engine?.currentView();
  if (!doc || !view) return;
  const res = runCommand(doc, { category: "cameras", op: "save", slot: n, name: doc.cameras[n - 1]?.name || t("Shot {n}", { n }) }, { view });
  if (!res.ok) return announce(res.error);
  robot.setRoom(res.room);
  announce(t("This view is shot {n} now.", { n }));
}

function cycleShot() {
  const doc = room();
  if (!doc?.cameras?.length) return announce(t("This room has no saved shots yet. Ctrl+1 saves this view as the first."));
  const at = doc.cameras.findIndex((c) => c.id === doc.defaultCamera);
  goShot(fc()?.on ? Math.max(0, at) : (at + 1) % doc.cameras.length);
}

// ---------- Keys ----------
document.addEventListener("keydown", (e) => {
  if (!ours(e)) return;
  // Editing the room in place takes its keys first (Tab, arrows, Delete, Ctrl+Z…; voice/edit-in-place.js)
  if (editKey(e)) return;
  const cam = fc();
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
  if (digit && (e.ctrlKey || e.shiftKey) && !e.altKey) {
    e.preventDefault();
    return saveSlot(Number(digit));
  }
  if (e.ctrlKey) return;
  if (digit && !e.altKey) {
    e.preventDefault();
    return goShot(Number(digit) - 1);
  }
  if (e.code === "KeyE" && !e.repeat) {
    e.preventDefault();
    // Pressed while flying: up at once. Alone: up after a moment, unless it's let go first (a tap)
    if ([...held].some((c) => c !== "KeyE" && FLY[c])) held.add("KeyE");
    else {
      clearTimeout(eTimer);
      eTimer = setTimeout(() => {
        eTimer = 0;
        held.add("KeyE");
        sync(e);
      }, 220);
    }
    return sync(e);
  }
  if (FLY[e.code] || TURN[e.code]) {
    e.preventDefault();
    if (!e.repeat) held.add(e.code);
    return sync(e);
  }
  if (e.code === "ShiftLeft" || e.code === "ShiftRight" || e.code === "AltLeft" || e.code === "AltRight") {
    if (e.code.startsWith("Alt")) e.preventDefault(); // (no menu bar while flying slowly)
    return sync(e);
  }
  if (e.repeat || e.altKey || e.shiftKey) return;
  if (e.code === "KeyG" || (e.code === "Escape" && cam.driving)) {
    // Drive mode: W A S D steer the robot; G or Escape gives the keys back to the camera (Escape doesn't end voice mode then)
    e.preventDefault();
    e.stopPropagation();
    const on = e.code === "KeyG" ? !cam.driving : false;
    if (cam.setDriving(on)) announce(on ? t("Driving the robot: W A S D steer it, G or Escape stops") : t("The keys move the camera again"));
    return;
  }
  if (e.code === "KeyT") {
    e.preventDefault();
    if (cam.focusRobot()) announce(t("Camera: the robot"));
  } else if (e.code === "Home") {
    e.preventDefault();
    cam.stop();
    announce(t("Camera: back to the room's shot"));
  } else if (e.code === "KeyC") {
    e.preventDefault();
    cycleShot();
  } else if (e.code === "KeyV") {
    e.preventDefault();
    const on = !cam.follow;
    if (cam.setFollow(on)) announce(on ? t("Camera: following the robot") : t("Camera: stays where it is"));
  }
}, true);

document.addEventListener("keyup", (e) => {
  if (e.code === "KeyE" && eTimer) {
    // A tap: Edit in place (the room's own editing in the live view)
    clearTimeout(eTimer);
    eTimer = 0;
    document.dispatchEvent(new CustomEvent("friends:edit-in-place-toggle"));
    return;
  }
  if (held.delete(e.code) || /^(Shift|Alt)/.test(e.code)) sync(e);
});
window.addEventListener("blur", release);
new MutationObserver(() => voiceMode.hidden && release()).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });

// The room takes the focus when you click it, so its keys work right away
stage.addEventListener("pointerdown", () => {
  if (document.activeElement !== stage && !voiceMode.hidden) stage.focus({ preventScroll: true });
});

// ---------- "Back to auto" ----------
const chip = h("button", { type: "button", class: "voice-freecam-chip", hidden: true, title: t("Back to the room's shot (Home)") }, h("span", { text: t("Back to auto") }));
chip.addEventListener("click", () => {
  const cam = fc();
  if (cam?.driving) {
    cam.setDriving(false);
    announce(t("The keys move the camera again"));
  } else {
    cam?.stop();
    announce(t("Camera: back to the room's shot"));
  }
  stage.focus({ preventScroll: true });
});
voiceMode.append(chip);
document.addEventListener("friends:robot-freecam", (e) => {
  chip.hidden = !e.detail?.on;
  if (e.detail?.on) dismissHint();
});
// While driving, the chip stops driving
document.addEventListener("friends:robot-drive", (e) => {
  const on = Boolean(e.detail?.on);
  chip.firstChild.textContent = on ? t("Stop driving") : t("Back to auto");
  chip.title = on ? t("The keys move the camera again (G)") : t("Back to the room's shot (Home)");
  chip.classList.toggle("driving", on);
});

// ---------- Shown once: how to look around ----------
let hint = null;
function dismissHint() {
  if (!hint) return;
  store.set("friends.freecamHintSeen", "1");
  hint.remove();
  hint = null;
}
export function showFreecamHint() {
  if (hint || store.get("friends.freecamHintSeen") || voiceMode.hidden || !voiceMode.classList.contains("robot-style") || !fc()?.enabled()) return;
  const close = h("button", { type: "button", class: "icon-btn small", "aria-label": t("Dismiss"), title: t("Dismiss"), text: "✕" });
  hint = h("div", { class: "voice-freecam-hint", role: "note" }, h("span", { text: t("Drag to look around · right-drag to move · scroll to zoom · W A S D to fly · ? for all keys") }), close);
  close.addEventListener("click", dismissHint);
  voiceMode.append(hint);
}

export function initFreecam({ filming }) {
  isFilming = filming;
}
