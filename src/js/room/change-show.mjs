// ---------- "Show it doing it" (1.3, A.6): planning ----------
// Pure. When the AI changes the room and the robot is on screen, the change is played out instead of just appearing:
// for a floor thing it moved, the robot walks to it and carries it (small things) or pushes it (big ones) to its new
// place; for what it added, took away or changed (colour, size, a state) it points at it and the change appears there;
// for the room itself (walls, outside, light) it waves and the change comes in. The room is saved at once (the AI and
// undo see the final room); only what's shown goes step by step. This works out the steps from the room before and
// after, and the room as it is shown after each step.
import { entryFor } from "./catalog.mjs";
import { worldTransform } from "./model.mjs";
import { standPoint } from "./nav.mjs";

export const CARRY_MAX = 0.75; // m: the biggest side of a thing it still picks up; bigger ones are pushed
export const MAX_STEPS = 8; // more changes than this are shown at once (with a short highlight)
const ROOM_KEYS = ["architecture", "atmosphere", "size", "lights", "outsideView"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// How big a thing is (its biggest side, in meters)
export function sizeOf(asset) {
  const def = entryFor(asset.type);
  if (!def) return 1;
  const k = (asset.scale || 1) * (def.variants?.[asset.variant] ?? 1);
  return Math.max(def.footprint.w, def.footprint.d, def.height) * k;
}

// The steps from one room to the other: [{ kind: "carry"|"push"|"add"|"remove"|"change"|"room", id?, from?, to?, what? }]
export function diffSteps(before, after) {
  const was = new Map(before.assets.map((a) => [a.id, a]));
  const now = new Map(after.assets.map((a) => [a.id, a]));
  const steps = [];
  for (const a of before.assets) if (!now.has(a.id)) steps.push({ kind: "remove", id: a.id });
  for (const a of after.assets) {
    const b = was.get(a.id);
    if (!b) {
      steps.push({ kind: "add", id: a.id });
      continue;
    }
    const moved = Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]) > 0.05;
    // Only floor things standing on their own are walked over; the rest is pointed at
    if (moved && a.slot === "floor" && !a.parent && !b.parent && !b.hidden) {
      const tb = worldTransform(before, b, was);
      const ta = worldTransform(after, a, now);
      steps.push({ kind: sizeOf(a) <= CARRY_MAX ? "carry" : "push", id: a.id, from: [tb.x, tb.z], to: [ta.x, ta.z], rot: ta.rot });
      continue;
    }
    const { pos: _p, ...restA } = a;
    const { pos: _q, ...restB } = b;
    if (moved || !same(a.pos, b.pos) || !same(restA, restB)) steps.push({ kind: "change", id: a.id });
  }
  const what = ROOM_KEYS.filter((k) => !same(before[k], after[k]));
  if (what.length) steps.push({ kind: "room", what });
  return steps;
}

// The room as shown once a step is done: the shown room with that one change taken from the final room
export function applyStep(shown, after, step) {
  const out = { ...shown, assets: shown.assets.slice() };
  if (step.kind === "room") {
    for (const k of step.what) out[k] = after[k];
    return out;
  }
  const i = out.assets.findIndex((a) => a.id === step.id);
  const target = after.assets.find((a) => a.id === step.id);
  if (step.kind === "remove") {
    if (i >= 0) out.assets.splice(i, 1);
    // (things that stood on it went with it)
    out.assets = out.assets.filter((a) => a.parent !== step.id || after.assets.some((x) => x.id === a.id));
    return out;
  }
  if (!target) return out;
  if (i >= 0) out.assets[i] = target;
  else {
    // Added where it is in the final room's order
    const at = after.assets.findIndex((a) => a.id === step.id);
    const before = after.assets.slice(0, at).map((a) => a.id);
    const j = out.assets.findIndex((a) => !before.includes(a.id));
    out.assets.splice(j < 0 ? out.assets.length : j, 0, target);
  }
  return out;
}

// Where the robot walks for a move: to pick it up (or get behind it), and where it ends up when it's there
// (the thing in front of it). The thing is carried at `hold` meters in front of the robot.
export function moveRoute(room, step) {
  const a = room.assets.find((x) => x.id === step.id);
  const dx = step.to[0] - step.from[0];
  const dz = step.to[1] - step.from[1];
  const len = Math.hypot(dx, dz) || 1;
  const dir = [dx / len, dz / len];
  if (step.kind === "push") {
    const def = a ? entryFor(a.type) : null;
    const k = a ? (a.scale || 1) * (def?.variants?.[a.variant] ?? 1) : 1;
    const half = def ? (Math.max(def.footprint.w, def.footprint.d) * k) / 2 : 0.5;
    const hold = half + 0.32;
    return { pickup: [step.from[0] - dir[0] * hold, step.from[1] - dir[1] * hold], drop: [step.to[0] - dir[0] * hold, step.to[1] - dir[1] * hold], hold, dir };
  }
  const hold = 0.3;
  const pickup = a ? standPoint(room, a) : [step.from[0] - dir[0] * 0.5, step.from[1] - dir[1] * 0.5];
  return { pickup, drop: [step.to[0] - dir[0] * (hold + 0.15), step.to[1] - dir[1] * (hold + 0.15)], hold, dir };
}

// The whole show: { instant, reason, steps }. Instant (with a short highlight on what changed) when it's switched
// off, the robot isn't shown, Low graphics, reduced motion, or there's too much at once.
export function planShow(before, after, { style = "show", visible = true, level = "high", reducedMotion = false } = {}) {
  const steps = before && after && before.id === after.id ? diffSteps(before, after) : [];
  const instant = (reason) => ({ instant: true, reason, steps });
  if (!steps.length) return instant("nothing");
  if (style === "instant") return instant("style");
  if (!visible) return instant("hidden");
  if (level === "low") return instant("low");
  if (reducedMotion) return instant("reduced_motion");
  if (steps.length > MAX_STEPS) return instant("too_many");
  return { instant: false, reason: "", steps };
}

// What gets the short highlight when it all just appears: the things that changed (not the ones taken away)
export const highlightIds = (steps) => steps.filter((s) => s.id && s.kind !== "remove").map((s) => s.id);
