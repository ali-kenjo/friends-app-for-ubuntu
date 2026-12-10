// ---------- The board in the room, in voice mode (1.3, B.1, B.2, B.4) ----------
// With the robot shown, voice mode has no floating whiteboard: your board is on the room's main board
// (room/boards.mjs). Clicking that board, the toolbar's Whiteboard button (B) or "show me the board" opens board
// focus: the camera flies to a frontal close-up, and the board's own editor is laid exactly over the board's surface on
// the screen (it is a flat rectangle from there), with its tools docked beside it: every tool, pages, zoom, selection,
// text, sticky notes, undo, and the board's keyboard and screen reader support. Escape or "Back" returns to the camera
// you had. The robot can keep writing while you draw (the board store merges both). The AI's "show" cue only frames it.
import { h } from "../h.js";
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { getSettings } from "../store.js";
import { robot } from "../robot/index.js";
import { mainBoard, chooseBoard, boardFor } from "../room/boards.mjs";
import { board, boardReady } from "../whiteboard/store.js";
import { BoardView } from "../whiteboard/view.js";
import { ToolPill } from "../whiteboard/toolpill.js";
import { wbIcon } from "../whiteboard/wb-icons.js";
import { voiceMode } from "./dom.js";

// The camera to the room's board (choosing it for real the first time: mirroring on)
export function showBoard({ quiet = false } = {}) {
  const room = robot.room;
  const e = robot.engine;
  if (!room || !e?.behaving()) return false;
  const b = mainBoard(room);
  if (!b) {
    document.dispatchEvent(new CustomEvent("friends:board-missing"));
    if (!quiet) announce(t("There's no board in this room yet."));
    return false;
  }
  if (!b.state?.mirror || room.mainBoard !== b.id) robot.setRoom(chooseBoard(room, b.id));
  e.freeCam.focusAsset(b.id);
  if (!quiet) announce(t("Camera: the board"));
  return true;
}

// ---------- Board focus ----------
let focus = null; // { assetId, before, el, surface, tools, view, pill, raf }

export const inFocus = () => Boolean(focus);

function displayOf(id) {
  return robot.engine?.rooms?.instances?.get(id)?.built?.named?.display || null;
}

// The frontal close-up: straight in front of the surface, far enough to see all of it beside the tools
async function frameBoard(display) {
  const { Box3, Vector3 } = await import("three");
  const e = robot.engine;
  display.updateWorldMatrix(true, false);
  const box = new Box3().setFromObject(display);
  const center = box.getCenter(new Vector3());
  const normal = new Vector3(0, 0, 1).transformDirection(display.matrixWorld).setY(0).normalize();
  const size = box.getSize(new Vector3());
  const width = Math.hypot(size.x, size.z);
  const height = size.y;
  const fov = 30;
  const aspect = e.camera.aspect || 16 / 9;
  const vfit = (height * 1.45) / 2 / Math.tan(((fov / 2) * Math.PI) / 180);
  const hfit = (width * 1.7) / 2 / Math.tan(((fov / 2) * Math.PI) / 180) / aspect;
  const dist = Math.max(0.8, vfit, hfit);
  e.freeCam.goTo({ pos: [center.x + normal.x * dist, center.y, center.z + normal.z * dist], target: [center.x, center.y, center.z], fov });
  return { center, normal, size };
}

// Where the surface is on the screen now (its four corners, projected): { left, top, width, height }
async function surfaceRect(display) {
  const { Vector3 } = await import("three");
  const e = robot.engine;
  const geo = display.geometry;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const r = e.canvas.getBoundingClientRect();
  const host = voiceMode.getBoundingClientRect();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of [[bb.min.x, bb.min.y], [bb.max.x, bb.min.y], [bb.min.x, bb.max.y], [bb.max.x, bb.max.y]]) {
    const v = new Vector3(x, y, bb.max.z).applyMatrix4(display.matrixWorld).project(e.camera);
    const sx = r.left + ((v.x + 1) / 2) * r.width - host.left;
    const sy = r.top + ((1 - v.y) / 2) * r.height - host.top;
    x0 = Math.min(x0, sx);
    y0 = Math.min(y0, sy);
    x1 = Math.max(x1, sx);
    y1 = Math.max(y1, sy);
  }
  return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
}

function place() {
  if (!focus) return;
  surfaceRect(focus.display).then((rc) => {
    if (!focus) return;
    Object.assign(focus.surface.style, { left: `${Math.round(rc.left)}px`, top: `${Math.round(rc.top)}px`, width: `${Math.round(rc.width)}px`, height: `${Math.round(rc.height)}px` });
    // The tools just above the board (or below it, or at the side when there's no room there)
    const th = focus.tools.offsetHeight;
    const tw = focus.tools.offsetWidth;
    const H = voiceMode.clientHeight;
    const left = Math.max(8, Math.min(voiceMode.clientWidth - tw - 8, rc.left + rc.width / 2 - tw / 2));
    let top = rc.top - th - 10;
    if (top < 8) top = rc.top + rc.height + 10 + th < H - 110 ? rc.top + rc.height + 10 : 8;
    Object.assign(focus.tools.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
    focus.view?.resize?.();
    focus.view?.fitBoard?.();
  });
}

function settleThen(fn) {
  const fc = robot.engine?.freeCam;
  let n = 0;
  const tick = () => {
    if (!focus) return;
    if (fc?.cam.moving && n++ < 240) focus.raf = requestAnimationFrame(tick);
    else fn();
  };
  focus.raf = requestAnimationFrame(tick);
}

export async function enterFocus() {
  if (focus) return true;
  const e = robot.engine;
  if (!e?.behaving() || !showBoard({ quiet: true })) return false;
  const b = mainBoard(robot.room);
  const display = displayOf(b.id);
  if (!display) return false;
  await boardReady;
  // The board this thing shows (another board document: opened)
  const doc = boardFor(robot.room, b.id);
  if (doc && doc !== board.doc?.id) await board.openBoard(doc).catch(() => {});
  const fc = e.freeCam;
  const before = fc.on ? { view: fc.goalView() } : null;
  e.edit?.setOn(false);
  fc.setDriving?.(false);
  await frameBoard(display);
  fc.locked = true;
  const surface = h("div", { class: "board-focus-surface" });
  const back = h("button", { type: "button", class: "btn small board-focus-back", title: t("Back to the room (Escape)") }, h("span", { html: wbIcon("chevronLeft", 14) }), h("span", { text: t("Back") }));
  const prev = h("button", { type: "button", class: "wb-btn small", title: t("Previous page"), "aria-label": t("Previous page"), onclick: () => board.setPage(board.pageIndex - 1) }, h("span", { html: wbIcon("chevronLeft", 14) }));
  const next = h("button", { type: "button", class: "wb-btn small", title: t("Next page"), "aria-label": t("Next page"), onclick: () => board.setPage(board.pageIndex + 1) }, h("span", { html: wbIcon("chevronRight", 14) }));
  const pageLabel = h("span", { class: "board-focus-page", "aria-live": "polite" });
  const tools = h("div", { class: "board-focus-tools", role: "toolbar", "aria-label": t("Board tools") });
  const el = h("div", { class: "board-focus", role: "region", "aria-label": t("The board, up close") }, surface, tools);
  voiceMode.append(el);
  focus = { assetId: b.id, before, el, surface, tools, display, view: null, pill: null, raf: 0, pageLabel, prev, next };
  back.addEventListener("click", () => exitFocus());
  const ui = { board, get view() { return focus?.view; } };
  focus.pill = new ToolPill(ui, { compact: true });
  tools.append(back, focus.pill.el, h("div", { class: "board-focus-pages" }, prev, pageLabel, next));
  settleThen(() => {
    if (!focus) return;
    focus.view = new BoardView({
      container: surface,
      store: board,
      // It looks like the board in the room (the same theme and no pattern, as room/personal.js draws it)
      getSettings: () => {
        const st = getSettings() || {};
        return { ...st, whiteboard: { ...(st.whiteboard || {}), dockTheme: "classic", bgPattern: "none", smartInk: false } };
      },
      mode: "voice",
      label: t("Whiteboard"),
      callbacks: { onTool: () => focus?.pill.sync(), onStyle: () => focus?.pill.sync(), onHistory: () => focus?.pill.syncHistory(), onDiagram: () => focus?.view.say(t("Open the robot page to add diagrams.")) },
    });
    focus.pill.sync();
    focus.pill.syncHistory();
    syncPages();
    place();
    surface.querySelector("svg, [tabindex]")?.focus?.({ preventScroll: true });
    announce(t("The board, up close: draw and write on it. Escape goes back."));
  });
  for (const ev of ["doc", "page", "change"]) board.on(ev, syncPages);
  return true;
}

function syncPages() {
  if (!focus || !board.doc) return;
  const n = board.doc.pages.length;
  focus.pageLabel.textContent = n > 1 ? t("Page {a} of {b}", { a: board.pageIndex + 1, b: n }) : board.doc.pages[0]?.name || "";
  focus.prev.disabled = board.pageIndex <= 0;
  focus.next.disabled = board.pageIndex >= n - 1;
  focus.prev.hidden = focus.next.hidden = n < 2;
}

export function exitFocus() {
  if (!focus) return false;
  const f = focus;
  focus = null;
  cancelAnimationFrame(f.raf);
  f.view?.destroy?.();
  f.pill?.destroy?.();
  f.el.remove();
  const fc = robot.engine?.freeCam;
  if (fc) {
    fc.locked = false;
    // The camera you had: your own view, or the room's shot
    if (f.before?.view) fc.goTo(f.before.view);
    else fc.stop({ remember: false });
  }
  announce(t("Back to the room"));
  robot.engine?.canvas?.closest?.("#voice-robot")?.focus?.({ preventScroll: true });
  return true;
}

// Escape (and the board's own keys stay the board's while it has focus)
document.addEventListener("keydown", (e) => {
  if (!focus || e.key !== "Escape") return;
  // (Escape inside a text being written closes that first: the board's editor handles it)
  if (e.target.closest?.(".wb-editor, input, textarea, [role=menu], .rw-pop")) return;
  e.preventDefault();
  e.stopPropagation();
  exitFocus();
}, true);
window.addEventListener("resize", () => focus && place());
new MutationObserver(() => voiceMode.hidden && exitFocus()).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });

// What opens it: the board button (B) and "show me the board" open focus; the AI's cue only frames the board
document.addEventListener("friends:board-show", (e) => {
  if (e.detail?.quiet && e.detail?.cue) return showBoard({ quiet: true });
  if (focus) return exitFocus();
  enterFocus().then((ok) => ok || showBoard(e.detail || {}));
});
document.addEventListener("friends:robot-board-click", () => !focus && enterFocus());

