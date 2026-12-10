// ---------- "Show it doing it" (1.3, A.6): playing AI room changes in the room ----------
// When the AI changes the room in voice mode with the robot shown and Settings → Robot → Behaviour →
// "How it changes the room" is "Show it doing it": floor things moved are carried (small) or pushed (big)
// across the floor by the robot; added/changed/removed things get a point + highlight; walls/mood/lights get
// a wave. Multiple changes queue. The room is already saved (AI and undo see the final room at once); Escape,
// "just do it"/"skip", interrupting voice, or editing the room skips straight to the final state. Reduced
// motion, Low graphics, or Instant mode apply at once with a brief highlight on what changed.
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { getSettings } from "../store.js";
import { robot } from "../robot/index.js";
import { planShow, applyStep, moveRoute, highlightIds } from "../room/change-show.mjs";
import { worldTransform } from "../room/model.mjs";
import { voiceMode } from "./dom.js";
import { inFocus } from "./board-room.js";

const reduceMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const live = () => !voiceMode.hidden && voiceMode.classList.contains("robot-style") && Boolean(robot.engine?.behaving());

const queue = [];
let playing = false;
let runToken = 0;

export const isShowingChanges = () => playing || queue.length > 0;

function waitMs(ms, token) {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      if (token !== runToken || performance.now() - start >= ms) return resolve();
      setTimeout(tick, 40);
    };
    setTimeout(tick, Math.min(40, ms));
  });
}

// Walks the robot to [x, z] on the room nav grid; resolves once close enough, stopped, or after maxMs (so a blocked path never hangs)
function walkToPoint(pos, maxMs, token) {
  const e = robot.engine;
  const b = e?.behaviour;
  if (!b?.room || !pos || token !== runToken) return Promise.resolve();
  const res = b.command({ kind: "point", pos });
  if (!res.ok) return waitMs(220, token);
  return new Promise((resolve) => {
    const deadline = performance.now() + maxMs;
    const poll = () => {
      if (token !== runToken || !live() || performance.now() >= deadline) return resolve();
      const d = Math.hypot(b.pos[0] - pos[0], b.pos[1] - pos[1]);
      if (d < 0.22 || !b.task || b.task.kind === "hold") return resolve();
      setTimeout(poll, 80);
    };
    setTimeout(poll, 80);
  });
}

function clearCarry() {
  const e = robot.engine;
  if (!e) return;
  if (e.showCarry) e.showCarry = null;
  e.rooms?.hold?.(null, null);
}

// Plays one queued change step by step
async function playEntry(entry, token) {
  const e = robot.engine;
  if (!e || token !== runToken) return;
  let shown = entry.before;
  e.setLook({ roomDoc: shown });

  for (const step of entry.steps) {
    if (token !== runToken || !live()) return;
    if (step.kind === "carry" || step.kind === "push") {
      const route = moveRoute(shown, step);
      await walkToPoint(route.pickup, 4200, token);
      if (token !== runToken || !live()) return;
      e.showCarry = { id: step.id, kind: step.kind, hold: route.hold };
      await walkToPoint(route.drop, 4800, token);
      clearCarry();
      if (token !== runToken || !live()) return;
      shown = applyStep(shown, entry.after, step);
      e.setLook({ roomDoc: shown });
      e.highlightAssets?.([step.id], 0.9);
      await waitMs(180, token);
    } else if (step.kind === "add" || step.kind === "remove" || step.kind === "change") {
      const target = entry.after.assets.find((a) => a.id === step.id) || shown.assets.find((a) => a.id === step.id);
      if (target) {
        const pt = worldTransform(target === entry.after.assets.find((a) => a.id === step.id) ? entry.after : shown, target);
        e.behaviour?.command({ kind: "turn", toward: [pt.x, pt.z] });
      }
      robot.animator.gesture("point_right");
      await waitMs(320, token);
      if (token !== runToken || !live()) return;
      shown = applyStep(shown, entry.after, step);
      e.setLook({ roomDoc: shown });
      if (step.kind !== "remove") e.highlightAssets?.([step.id], 1.1);
      await waitMs(260, token);
    } else if (step.kind === "room") {
      robot.animator.gesture("wave");
      await waitMs(340, token);
      if (token !== runToken || !live()) return;
      shown = applyStep(shown, entry.after, step);
      e.setLook({ roomDoc: shown });
      await waitMs(240, token);
    }
  }

  if (token === runToken) e.setLook({ roomDoc: entry.after });
}

async function pump() {
  if (playing) return;
  playing = true;
  const token = runToken;
  try {
    while (queue.length && token === runToken) {
      const next = queue.shift();
      await playEntry(next, token);
    }
  } finally {
    clearCarry();
    if (token === runToken) {
      playing = false;
      if (robot.room) robot.engine?.setLook({ roomDoc: robot.room });
    }
  }
}

export function skipRoomShow({ silent = false } = {}) {
  const active = playing || queue.length > 0;
  if (!active) return false;
  runToken++;
  queue.length = 0;
  playing = false;
  clearCarry();
  if (!silent) {
    if (robot.room) robot.engine?.setLook({ roomDoc: robot.room });
    announce(t("All changes shown."));
  }
  return true;
}

// Registered on robot/index.js: returns true when this module takes over showing the room change
robot.setChangePlayer((before, after) => {
  const e = robot.engine;
  if (!e || !before || !after || before.id !== after.id) return false;
  const style = getSettings()?.robot?.changeStyle || "show";
  const plan = planShow(before, after, { style, visible: live(), level: e.level, reducedMotion: reduceMotion.matches });
  if (plan.instant) {
    skipRoomShow({ silent: true });
    e.setLook({ roomDoc: after });
    if (live() && plan.steps.length) {
      const ids = highlightIds(plan.steps);
      if (ids.length) e.highlightAssets?.(ids, 1.4);
    }
    return true;
  }
  // Queue behind any change already playing (each queued entry starts from the previous entry's final room)
  const startFrom = queue.length ? queue[queue.length - 1].after : before;
  const steps = startFrom === before ? plan.steps : planShow(startFrom, after, { style, visible: live(), level: e.level, reducedMotion: reduceMotion.matches }).steps;
  if (!steps.length) {
    if (!playing) e.setLook({ roomDoc: after });
    return true;
  }
  queue.push({ before: startFrom, after, steps });
  pump();
  return true;
});

// Escape skips straight to the final room without ending voice mode
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !isShowingChanges() || voiceMode.hidden || inFocus()) return;
  if (e.target.closest?.("input, textarea, select, [contenteditable], [role=menu]") || document.querySelector(".room-menu, .ws-modal-backdrop:not([hidden])")) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  skipRoomShow();
}, true);

document.addEventListener("friends:voice-interrupted", () => skipRoomShow());
document.addEventListener("friends:robot-room-cancel-show", () => skipRoomShow({ silent: true }));
new MutationObserver(() => voiceMode.hidden && skipRoomShow({ silent: true })).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });
