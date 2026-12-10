// ---------- The robot writes on the board in the room (1.3, B.3): playing it out ----------
// In voice mode with the robot shown, what the AI writes on the whiteboard is played out on the room's board: the
// robot goes to it (the writing waits for it, room/board-performer.mjs), faces it, its hand follows the pen
// (whiteboard/bridge.js) and each item appears on the 3D board as it's written (room/personal.js redraws it). The
// data is there at once; only the display is played. Escape, interrupting it, or "skip" show the rest at once. With
// "Look at the board while the robot writes: Auto" the camera frames the board and the robot meanwhile, then goes back.
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { getSettings } from "../store.js";
import { robot } from "../robot/index.js";
import { board } from "../whiteboard/store.js";
import { planWriting } from "../room/board-performer.mjs";
import { mainBoard } from "../room/boards.mjs";
import { canDo } from "../room/rules.mjs";
import { voiceMode } from "./dom.js";
import { inFocus } from "./board-room.js";

const reduceMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const live = () => !voiceMode.hidden && voiceMode.classList.contains("robot-style") && robot.engine?.behaving();
let pending = 0; // waiting for a task you asked for to end, then going to the board
let framed = null; // { before } while the camera frames the board

// The writing waits for the walk: when the store starts writing it sends the robot to the board, and holds the
// writing while it's on its way (or finishing what you asked first); at most REVEAL_HOLD_MAX, the store's own limit
let trip = null; // { board, since }
const speechLead = board.revealDelay;
board.revealDelay = () => Math.max(Number(speechLead?.()) || 0, startTrip());
board.revealHold = () => {
  if (!trip || !live()) return false;
  const b = robot.engine.behaviour;
  const going = b.task && b.task.kind !== "hold" && b.task.asset === trip.board && b.task.kind === "go";
  return Boolean(pending) || going;
};

function startTrip() {
  trip = null;
  if (!live()) return 0;
  const e = robot.engine;
  const b = e.behaviour;
  const room = robot.room;
  const target = mainBoard(room);
  if (!target || !canDo(room, "ai", target.id, "write", { ai: getSettings()?.robot?.ai }).ok) return 0;
  // On its way there already (an earlier batch): the writing waits a little longer, nothing new
  const onTheWay = b.task && b.task.kind !== "hold" && b.task.asset === target.id;
  const busy = !onTheWay && b.why === "command" && b.task && b.task.kind !== "hold";
  const plan = planWriting(room, { pos: b.pos, speed: room.robot.movement.speed, busy }, { level: e.level, reducedMotion: reduceMotion.matches });
  if (onTheWay) trip = { board: target.id };
  if (!plan.walk || onTheWay) return 0;
  trip = { board: plan.board };
  const go = () => b.command({ kind: "asset", id: plan.board, action: "look", actor: "ai" });
  if (plan.after) {
    // It finishes what you asked first
    clearInterval(pending);
    pending = setInterval(() => {
      if (!b.task || b.task.kind === "hold" || !live()) {
        clearInterval(pending);
        pending = 0;
        if (live()) go();
      }
    }, 250);
  } else go();
  // (the walk itself is waited for by revealHold, not guessed)
  return 0;
}

// It stays at the board while it writes (its stop there would otherwise end on its own clock)
board.on("frame", (f) => {
  if (!f?.tip || !trip || !live()) return;
  const b = robot.engine.behaviour;
  if (b.task?.kind === "dwell" && b.task.asset === trip.board) b.task.until = Math.max(b.task.until, b.t + 1.5);
});
board.on("reveal", (r) => r.done && (trip = null));

// The camera frames the board (and the robot at it) from its front while it writes, unless you're moving it yourself
async function frameWriting(assetId) {
  const e = robot.engine;
  const fc = e?.freeCam;
  if (!fc) return;
  const display = e.rooms?.instances?.get(assetId)?.built?.named?.display;
  if (!display) {
    fc.focusAsset(assetId);
    fc.zoomBy(1);
    fc.dirty = 0;
    return;
  }
  const { Box3, Vector3 } = await import("three");
  if (!framed) return;
  display.updateWorldMatrix(true, false);
  const box = new Box3().setFromObject(display);
  const center = box.getCenter(new Vector3());
  const normal = new Vector3(0, 0, 1).transformDirection(display.matrixWorld).setY(0).normalize();
  const side = new Vector3(normal.z, 0, -normal.x);
  // Slight 3/4 angle towards the middle of the room so the board face and the robot at it are both clear
  const sign = center.x * side.x + center.z * side.z > 0 ? -1 : 1;
  const size = box.getSize(new Vector3());
  const span = Math.max(Math.hypot(size.x, size.z), size.y, 1.1);
  const dist = Math.max(2.1, span * 1.65);
  const pos = [center.x + normal.x * dist + side.x * sign * dist * 0.35, Math.max(1.1, center.y + 0.1), center.z + normal.z * dist + side.z * sign * dist * 0.35];
  const target = [center.x, Math.max(0.85, center.y - 0.12), center.z];
  fc.goTo({ pos, target, fov: 36 });
  fc.dirty = 0; // (not your own move)
}

board.on("reveal", (r) => {
  if (!live()) return;
  const fc = robot.engine.freeCam;
  if (r.start) {
    const wb = getSettings()?.whiteboard || {};
    const recent = fc.dirty && performance.now() - fc.dirty < 4000;
    if (wb.lookWhileWriting === "never" || !fc.enabled() || inFocus() || recent || framed || fc.driving) return;
    const target = mainBoard(robot.room);
    if (!target) return;
    framed = { before: fc.on ? fc.goalView() : null, at: performance.now() };
    frameWriting(target.id);
  } else if (r.done && framed) {
    const f = framed;
    framed = null;
    // You took the camera meanwhile: it stays yours
    if (fc.dirty && fc.dirty > f.at + 600) return;
    if (f.before) fc.goTo(f.before);
    else fc.stop({ remember: false });
  }
});

// Showing the rest at once
export function skipWriting() {
  if (!board.writing) return false;
  board.finishReveal();
  announce(t("The rest is on the board."));
  return true;
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !board.writing || voiceMode.hidden || inFocus()) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable], [role=menu]") || document.querySelector(".room-menu, .ws-modal-backdrop:not([hidden])")) return;
  e.preventDefault();
  e.stopPropagation(); // (the first Escape skips the writing; the next one ends the conversation as usual)
  skipWriting();
}, true);
document.addEventListener("friends:voice-interrupted", () => skipWriting());
