// ---------- Edit in place in the live/voice view (1.3, A.5) ----------
// The room's own editing without opening the Room Editor: the "Edit" button (or a tap of E) turns it on; click a
// thing to pick it, drag it to move it, drag its ring to turn it; Delete, Ctrl+D, Ctrl+Z / Ctrl+Shift+Z; a small
// inspector (name, colors, its switches, turn, size, copy, lock, remove) and "Add thing" (the catalog). Keyboard:
// Tab picks the next thing, the arrows move it (10 cm; Alt: 1 cm), Shift+arrows turn it, + and − size it,
// Escape lets go (and a second Escape ends editing). Every change goes through the command layer and the room's
// history, which the Room Editor shares. The engine's part (picking, the outline, the ring) is robot/edit-host.js.
import { h } from "../h.js";
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { robot } from "../robot/index.js";
import { run as runCommand, searchCatalog } from "../room/commands.mjs";
import * as ops from "../room/editor/ops.mjs";
import { entryFor } from "../room/catalog.mjs";
import { isBoard, mainBoard } from "../room/boards.mjs";
import { voiceMode } from "./dom.js";

const engine = () => robot.engine;
const room = () => robot.room;
const isOn = () => Boolean(engine()?.edit?.on);
const selected = () => engine()?.edit?.selected || null;
const nameOf = (a) => (a ? a.name || t(entryFor(a.type)?.label || a.type) : "");
const words = (res) => res.words.map((w) => t(w.key, Object.fromEntries(Object.entries(w.vars || {}).map(([k, v]) => [k, typeof v === "string" ? t(v) : v])))).join(", ");

// ---------- Changes: one step of the room's history each ----------
function commit(next, label) {
  const before = room();
  if (!before || !next || next === before) return false;
  robot.history(before.id).push(label, before, next);
  robot.setRoom(next);
  return true;
}

// A command on the room as it is (or a base, for drags); said aloud when done
function apply(cmd, { base = room(), ctx = {} } = {}) {
  const res = runCommand(base, cmd, ctx);
  if (!res.ok) {
    if (base !== room()) robot.setRoom(base, { save: false }); // a drag that can't land goes back
    announce(res.error);
    return null;
  }
  if (base !== room()) robot.setRoom(base, { save: false });
  commit(res.room, words(res));
  announce(words(res));
  return res;
}

export function undo() {
  const r = room() && robot.history(room().id).undo(room());
  if (!r) return announce(t("Nothing to undo"));
  robot.setRoom(r.room);
  announce(t("Undone: {what}", { what: r.label }));
}
export function redo() {
  const r = room() && robot.history(room().id).redo(room());
  if (!r) return announce(t("Nothing to redo"));
  robot.setRoom(r.room);
  announce(t("Redone: {what}", { what: r.label }));
}

// ---------- On and off ----------
const toggleBtn = h("button", { type: "button", class: "voice-edit-toggle", "aria-pressed": "false", title: t("Edit the room here (E)") }, h("span", { text: t("Edit") }));
voiceMode.append(toggleBtn);
toggleBtn.addEventListener("click", () => setEditing(!isOn()));

export function setEditing(on) {
  const e = engine();
  if (!e?.behaving()) return false;
  e.edit.setOn(on);
  if (!on) closeAdd();
  announce(on ? t("Editing the room: click a thing to pick it, drag it to move it, its ring turns it. E or Escape stops.") : t("Done editing"));
  return true;
}
document.addEventListener("friends:edit-in-place-toggle", () => !voiceMode.hidden && setEditing(!isOn()));

// ---------- Drags from the engine ----------
let dragBase = null;
document.addEventListener("friends:robot-edit-move", (ev) => {
  const { id, dx, dz, pos0, done } = ev.detail || {};
  dragBase ||= room();
  const base = dragBase;
  const a = base?.assets.find((x) => x.id === id);
  if (!a) return (dragBase = null);
  if (a.locked) {
    if (done) {
      dragBase = null;
      announce(t("The {name} is locked.", { name: nameOf(a) }));
    }
    return;
  }
  let next;
  if (a.slot === "floor" && !a.parent) next = ops.updateAsset(base, id, { pos: [Math.round((pos0[0] + dx) * 1000) / 1000, pos0[1], Math.round((pos0[2] + dz) * 1000) / 1000] });
  else if (a.parent) next = ops.nudge(base, [id], dx, dz);
  else {
    const res = runCommand(base, { op: "move", target: id, dx, dz });
    next = res.ok ? res.room : base;
  }
  if (!done) return robot.setRoom(next, { save: false });
  dragBase = null;
  // Where it landed is checked like any move: a free place that keeps the robot's way clear (else the nearest)
  if (a.slot === "floor" && !a.parent) {
    const at = next.assets.find((x) => x.id === id).pos;
    if (ops.placementCheck(next, id).level === "ok") {
      robot.setRoom(base, { save: false });
      commit(next, t("moved the {name}", { name: nameOf(a) }));
      return announce(t("moved the {name}", { name: nameOf(a) }));
    }
    return apply({ op: "move", target: id, x: at[0], z: at[2] }, { base });
  }
  robot.setRoom(base, { save: false });
  commit(next, t("moved the {name}", { name: nameOf(a) }));
});

document.addEventListener("friends:robot-edit-turn", (ev) => {
  const { id, rot, done, snap = 15 } = ev.detail || {};
  dragBase ||= room();
  const base = dragBase;
  const a = base?.assets.find((x) => x.id === id);
  if (!a) return (dragBase = null);
  if (!done) {
    if (!a.locked) robot.setRoom(ops.updateAsset(base, id, { rot: ops.snapAngle(rot, snap) }), { save: false });
    return;
  }
  dragBase = null;
  const now = room().assets.find((x) => x.id === id);
  if (!now || now.rot === a.rot) return robot.setRoom(base, { save: false });
  apply({ op: "rotate", target: id, deg: now.rot }, { base });
});

// ---------- Keys (called first by voice/freecam.js while editing) ----------
const visibleThings = () => (room()?.assets || []).filter((a) => !a.hidden);
function pick(id) {
  engine()?.edit.select(id);
  const a = room()?.assets.find((x) => x.id === id);
  if (a) announce(t("Picked: {name}", { name: nameOf(a) }));
}

// Returns true when editing used the key
export function editKey(e) {
  if (!isOn() || voiceMode.hidden) return false;
  const id = selected();
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === "KeyZ") return (e.preventDefault(), e.shiftKey ? redo() : undo(), true);
  if (mod && e.code === "KeyY") return (e.preventDefault(), redo(), true);
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    if (id) engine().edit.select(null);
    else setEditing(false);
    return true;
  }
  if (e.key === "Tab") {
    const list = visibleThings();
    if (!list.length) return false;
    const i = list.findIndex((a) => a.id === id);
    const next = i + (e.shiftKey ? -1 : 1);
    // Past either end the focus moves on as usual (the room never traps Tab)
    if (next < 0 || next >= list.length) {
      engine().edit.select(null);
      return false;
    }
    e.preventDefault();
    pick(list[next].id);
    return true;
  }
  if (!id) return false;
  if (mod && e.code === "KeyD") return (e.preventDefault(), apply({ op: "duplicate", target: id }), true);
  if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    apply({ op: "remove", target: id });
    engine().edit.select(null);
    return true;
  }
  if (e.key === "+" || e.key === "=" || e.key === "-") {
    e.preventDefault();
    const a = room().assets.find((x) => x.id === id);
    apply({ op: "scale", target: id, scale: Math.round(a.scale * (e.key === "-" ? 0.9 : 1.1) * 100) / 100 });
    return true;
  }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (arrow) {
    e.preventDefault();
    if (e.shiftKey) {
      if (arrow[0]) apply({ op: "rotate", target: id, by: arrow[0] * -15 });
      return true;
    }
    const step = e.altKey ? 0.01 : 0.1;
    const before = room();
    const a = before.assets.find((x) => x.id === id);
    if (a.locked) return (announce(t("The {name} is locked.", { name: nameOf(a) })), true);
    const next = ops.nudge(before, [id], arrow[0] * step, arrow[1] * step);
    const check = a.slot === "floor" && !a.parent ? ops.placementCheck(next, id, { checkPath: false }) : { level: "ok" };
    if (check.level === "error") return (announce(t("It can't go there.")), true);
    commit(next, t("moved the {name}", { name: nameOf(a) }));
    announce(ops.moveWords(next, id, arrow[0] * step, arrow[1] * step, (s, v) => t(s, v)));
    return true;
  }
  return false;
}

// ---------- The inspector: the picked thing ----------
const inspector = h("div", { class: "voice-edit-inspector", role: "region", "aria-label": t("The picked thing"), hidden: true });
voiceMode.append(inspector);

function button(text, run, extra = {}) {
  const b = h("button", { type: "button", class: "btn small", text, ...extra });
  b.addEventListener("click", run);
  return b;
}

function renderInspector() {
  const id = selected();
  const a = id && room()?.assets.find((x) => x.id === id);
  inspector.hidden = !isOn() || !a;
  inspector.replaceChildren();
  if (!a) return;
  const def = entryFor(a.type);
  const name = h("input", { type: "text", class: "field", value: a.name || "", placeholder: t(def?.label || a.type), "aria-label": t("Name"), maxlength: "60" });
  name.addEventListener("change", () => apply({ op: "rename", target: a.id, name: name.value }));
  inspector.append(h("div", { class: "voice-edit-title", text: nameOf(a) }), name);
  // Colors: one picker per part
  if (def?.colors?.length) {
    const row = h("div", { class: "voice-edit-row" });
    for (const c of def.colors) {
      const input = h("input", { type: "color", value: a.colors?.[c.key] || c.def, "aria-label": t("Color: {part}", { part: t(c.label) }), title: t(c.label) });
      input.addEventListener("change", () => apply({ op: "recolor", target: a.id, colors: { [c.key]: input.value } }));
      row.append(input);
    }
    inspector.append(row);
  }
  // Its switches (on, open, curtains…)
  for (const [k, v] of Object.entries(def?.states || {})) {
    if (typeof v !== "boolean") continue;
    const box = h("input", { type: "checkbox", class: "toggle", checked: Boolean(a.state?.[k] ?? v) });
    box.addEventListener("change", () => apply({ op: "state", target: a.id, state: { [k]: box.checked } }));
    inspector.append(h("label", { class: "voice-edit-switch" }, h("span", { text: stateWords()[k] || k }), box));
  }
  // A board-like thing: it can be the room's whiteboard (the one voice mode shows your board on)
  if (isBoard(a) && mainBoard(room())?.id !== a.id) inspector.append(button(t("This is my whiteboard"), () => apply({ op: "my_board", target: a.id })));
  const actions = h("div", { class: "voice-edit-row" });
  if (a.slot === "floor" && !a.parent) actions.append(button(t("Turn left"), () => apply({ op: "rotate", target: a.id, by: 15 })), button(t("Turn right"), () => apply({ op: "rotate", target: a.id, by: -15 })));
  actions.append(
    button(t("Smaller"), () => apply({ op: "scale", target: a.id, scale: Math.round(a.scale * 0.9 * 100) / 100 })),
    button(t("Bigger"), () => apply({ op: "scale", target: a.id, scale: Math.round(a.scale * 1.1 * 100) / 100 })),
    button(t("Copy"), () => apply({ op: "duplicate", target: a.id })),
    button(a.locked ? t("Unlock") : t("Lock"), () => apply({ op: a.locked ? "unlock" : "lock", target: a.id }), { "aria-pressed": String(Boolean(a.locked)) }),
    button(t("Remove"), () => {
      apply({ op: "remove", target: a.id });
      engine()?.edit.select(null);
    }, { class: "btn small danger" })
  );
  inspector.append(actions);
}
// (the same words as the Room Editor's)
const stateWords = () => ({ on: t("Switched on"), curtains: t("Curtains drawn"), open: t("Open"), steam: t("Steam"), asleep: t("Asleep"), down: t("Screen down"), mirror: t("Show my whiteboard on it (your own things)"), showNotes: t("Show my notes (your own things)"), showPhotos: t("Show my photos (your own things)"), showEvents: t("Show my calendar (your own things)"), showInbox: t("Show my inbox (your own things)") });

document.addEventListener("friends:robot-edit-select", renderInspector);
document.addEventListener("friends:robot-room", () => isOn() && renderInspector());
document.addEventListener("friends:robot-edit", (e) => {
  const on = Boolean(e.detail?.on);
  toggleBtn.setAttribute("aria-pressed", String(on));
  toggleBtn.classList.toggle("on", on);
  addBtn.hidden = !on;
  voiceMode.classList.toggle("editing", on);
  renderInspector();
});

// ---------- Add a thing (the catalog, searched) ----------
const addBtn = h("button", { type: "button", class: "voice-edit-add", hidden: true, "aria-expanded": "false" }, h("span", { text: t("Add thing") }));
voiceMode.append(addBtn);
let addPop = null;
function closeAdd() {
  addPop?.remove();
  addPop = null;
  addBtn.setAttribute("aria-expanded", "false");
}
addBtn.addEventListener("click", () => {
  if (addPop) return closeAdd();
  const input = h("input", { type: "search", class: "field", placeholder: t("Search: lamp, plant, sofa…"), "aria-label": t("Search the catalog") });
  const list = h("div", { class: "voice-edit-results", role: "list" });
  const show = () => {
    list.replaceChildren(
      ...searchCatalog(input.value, { limit: 10 }).map((x) => {
        const b = button(t(x.name), () => {
          const view = engine()?.currentView();
          const res = apply({ op: "add", type: x.id, near: "here" }, { ctx: { view } });
          if (res?.id) engine()?.edit.select(res.id);
          closeAdd();
        });
        b.setAttribute("role", "listitem");
        return b;
      })
    );
  };
  input.addEventListener("input", show);
  input.addEventListener("keydown", (e) => e.key === "Escape" && (e.stopPropagation(), closeAdd(), addBtn.focus()));
  addPop = h("div", { class: "voice-edit-addpop", role: "dialog", "aria-label": t("Add thing") }, input, list);
  voiceMode.append(addPop);
  addBtn.setAttribute("aria-expanded", "true");
  show();
  input.focus();
});

new MutationObserver(() => {
  if (voiceMode.hidden && isOn()) engine()?.edit.setOn(false);
}).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });

// (for the room's menu: is editing on, and what to do with the picked thing)
export const editing = () => isOn();
export const pickedId = () => selected();
export { apply as applyEdit, pick };
