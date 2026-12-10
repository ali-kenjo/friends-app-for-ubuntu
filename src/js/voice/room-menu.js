// ---------- Right-click in the room (1.3, D.3) ----------
// On a thing: Go to, Look at, what the thing is for (use, sit, lean, water…), Show it (the camera); on the floor:
// Walk here; on the robot: Come here, Go home, Turn around. Your own direct commands always work (the robot's
// permissions are for its own ideas). Arrow keys move through it, Enter picks, Escape closes.
// The engine says what was right-clicked ("friends:robot-context", robot/engine.js).
import { h } from "../h.js";
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { robot } from "../robot/index.js";
import { entryFor } from "../room/catalog.mjs";
import { ACTIONS } from "../room/choices.mjs";
import { voiceMode } from "./dom.js";
import { editing, pickedId, applyEdit, pick } from "./edit-in-place.js";

let menu = null;
let returnFocus = null;

export function closeRoomMenu() {
  if (!menu) return;
  menu.remove();
  menu = null;
  document.removeEventListener("pointerdown", outside, true);
  returnFocus?.focus?.({ preventScroll: true });
  returnFocus = null;
}
const outside = (e) => menu && !menu.contains(e.target) && closeRoomMenu();

const behaviour = () => robot.engine?.behaviour || null;
const say = (text) => announce(text);

// The menu's items for what was clicked: [{ text, run }]
export function itemsFor(detail) {
  const b = behaviour();
  const room = robot.room;
  if (!b?.room || !room) return [];
  if (detail.robot) {
    const items = [
      { text: t("Come here"), run: () => b.command({ kind: "you" }).ok && say(t("Coming")) },
      { text: t("Go home"), run: () => (b.command({ kind: "home" }), say(t("Going home"))) },
      { text: t("Turn around"), run: () => (b.command({ kind: "turn", by: 180 }), say(t("Turning around"))) },
    ];
    // Editing: where it stands now becomes its home
    if (editing()) items.push({ text: t("Set as home"), run: () => applyEdit({ category: "robot", op: "home", x: b.pos[0], z: b.pos[1], facing: Math.round(b.yaw) }) });
    return items;
  }
  const a = detail.asset && room.assets.find((x) => x.id === detail.asset);
  if (a) {
    const def = entryFor(a.type);
    const name = a.name || t(def?.label || a.type);
    const items = [
      { text: t("Go to"), run: () => b.command({ kind: "asset", id: a.id, action: "go", actor: "user" }).ok && say(t("Going to the {name}", { name })) },
      { text: t("Look at"), run: () => (b.command({ kind: "look", target: { kind: "asset", id: a.id }, seconds: 6 }), say(t("Looking at the {name}", { name }))) },
    ];
    for (const act of def?.actions || []) {
      if (["look", "go", "point", "carry", "put_back"].includes(act)) continue;
      const label = ACTIONS.find((x) => x.id === act)?.label || act;
      const run = ["sit", "lean", "rest"].includes(act) ? () => b.command({ kind: "posture", posture: act, id: a.id }) : () => b.command({ kind: "asset", id: a.id, action: act, actor: "user" });
      items.push({ text: t(label), run: () => run().ok !== false && say(`${t(label)}: ${name}`) });
    }
    items.push({ text: t("Show it"), run: () => robot.engine?.freeCam?.focusAsset(a.id) && say(t("Camera: the {name}", { name })) });
    // Editing: pick it, copy it, remove it
    if (editing()) {
      items.unshift({ text: t("Pick"), run: () => pick(a.id) });
      items.push({ text: t("Copy"), run: () => applyEdit({ op: "duplicate", target: a.id }) }, { text: t("Remove"), run: () => applyEdit({ op: "remove", target: a.id }) });
    }
    return items.map((x) => ({ ...x, title: name }));
  }
  if (detail.floor) {
    const [x, z] = detail.floor;
    const items = [{ text: t("Walk here"), run: () => robot.engine?.walkTo({ x, z }) && say(t("Going there")) }];
    // Editing with a thing picked: it can be moved here
    const picked = editing() && pickedId() && room.assets.find((x2) => x2.id === pickedId());
    if (picked) items.unshift({ text: t("Move the {name} here", { name: picked.name || t(entryFor(picked.type)?.label || picked.type) }), run: () => applyEdit({ op: "move", target: picked.id, x, z }) });
    return items;
  }
  return [];
}

function open(detail) {
  closeRoomMenu();
  const items = itemsFor(detail);
  if (!items.length) return;
  returnFocus = document.activeElement;
  const title = items[0].title || (detail.robot ? t("The robot") : "");
  menu = h("div", { class: "room-menu", role: "menu", "aria-label": title || t("In the room") });
  if (title) menu.append(h("div", { class: "room-menu-title", text: title, "aria-hidden": "true" }));
  const buttons = items.map((it) => {
    const b = h("button", { type: "button", role: "menuitem", class: "room-menu-item", text: it.text, tabindex: "-1" });
    b.addEventListener("click", () => {
      closeRoomMenu();
      it.run();
    });
    return b;
  });
  menu.append(...buttons);
  menu.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // (Escape would end the conversation otherwise)
      closeRoomMenu();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      buttons[e.key === "Home" ? 0 : buttons.length - 1].focus();
    } else if (e.key === "Tab") closeRoomMenu();
  });
  document.body.append(menu);
  // At the pointer, inside the window
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - r.width - 8, detail.x))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - r.height - 8, detail.y))}px`;
  buttons[0].focus({ preventScroll: true });
  setTimeout(() => document.addEventListener("pointerdown", outside, true));
}

document.addEventListener("friends:robot-context", (e) => {
  if (voiceMode.hidden || !voiceMode.classList.contains("robot-style")) return;
  open(e.detail || {});
});
new MutationObserver(() => voiceMode.hidden && closeRoomMenu()).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });

