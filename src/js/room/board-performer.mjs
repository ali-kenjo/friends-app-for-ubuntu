// ---------- The robot writes on the board in the room (1.3, B.3): planning ----------
// Pure. What the AI puts on the whiteboard is in the board's data at once (the AI and exports see it); in voice mode
// with the robot shown, the display is played out: the robot goes to the room's board, faces it, and each item is
// revealed while its hand follows the pen (the board store's reveal, whiteboard/board-store.mjs). This plans the trip:
// where it stands, which way it faces, how long the walk takes (the writing waits for it), and when it doesn't walk
// at all (Low graphics, reduced motion, the board already at hand, or it's busy with something you asked: then it
// finishes that first).
import { standPoint } from "./nav.mjs";
import { mainBoard } from "./boards.mjs";
import { worldTransform } from "./model.mjs";

export const MAX_LEAD_MS = 6000; // the store never waits longer than this before writing

// robot: { pos: [x, z], speed (m/s), busy (doing something you asked) }; opts: { level, reducedMotion }
export function planWriting(room, robot, { level = "high", reducedMotion = false } = {}) {
  const board = mainBoard(room);
  if (!board) return { walk: false, reason: "no_board", lead: 0 };
  const at = standPoint(room, board);
  const t = worldTransform(room, board);
  // Facing the board's face from where it stands
  const facing = (Math.atan2(t.x - at[0], t.z - at[1]) * 180) / Math.PI;
  const dist = Math.hypot(at[0] - robot.pos[0], at[1] - robot.pos[1]);
  const base = { board: board.id, at, facing, dist };
  if (level === "low") return { ...base, walk: false, reason: "low", lead: 0 };
  if (reducedMotion) return { ...base, walk: false, reason: "reduced_motion", lead: 0 };
  if (dist < 0.3) return { ...base, walk: false, reason: "there", lead: 0 };
  const speed = Math.max(0.2, robot.speed || 0.9);
  // A little more than the straight line: paths go round things
  const walkMs = Math.round((dist * 1.25 * 1000) / speed);
  // Busy with something you asked: it finishes that, then goes (the writing waits as long as it may)
  if (robot.busy) return { ...base, walk: true, after: true, lead: MAX_LEAD_MS, reason: "busy" };
  return { ...base, walk: true, after: false, lead: Math.min(MAX_LEAD_MS, walkMs), reason: "" };
}

// The pen tip on the board (board coordinates, 1600 × 1000) → where the hand goes, -1..1 across and up the board
export function tipToHand(tip) {
  if (!tip) return null;
  return { x: Math.max(-1, Math.min(1, (tip.x / 1600) * 2 - 1)), y: Math.max(-1, Math.min(1, 1 - (tip.y / 1000) * 2)) };
}

// Words that skip the rest of the writing (the quick commands): en, de, ar
export const SKIP_WORDS = /^(skip|skip it|just do it|just write it|faster|hurry up|überspringen|uberspringen|überspring|uberspring|mach schnell|schneller|تخطى|تخطي|اسرع|أسرع|بسرعة)$/;
export const isSkip = (text) => SKIP_WORDS.test(String(text || "").toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim());
