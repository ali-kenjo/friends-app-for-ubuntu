// ---------- The Room Editor's panels: catalog, outline, inspector, room settings, new room ----------
// Built from the Robot Studio's controls (robot/studio/ui.js) and h(); every word goes through t().
import { t, tp } from "../../i18n.js";
import { getSettings, updateSettings } from "../../store.js";
import { h, section, tiles, slider, swatches, toggle, textField, button, hint, arrowKeys, glyph } from "../../robot/studio/ui.js";
import { CATALOG, CATEGORIES, entryFor } from "../catalog.mjs";
import { customList, customType, customModels, loadCustomModels } from "../custom.js";
import { forgetModel, tooDetailed } from "../render/custom-model.js";
import { robot } from "../../robot/index.js";
import { confirmDialog } from "../../dialogs.js";
import * as C from "../choices.mjs";
import { TEMPLATES } from "../templates.mjs";
import { defaultRules, displayName, worldTransform, newId } from "../model.mjs";
import * as ops from "./ops.mjs";
import { toUnits, fromUnits } from "./prefs.mjs";
import { resolveShot, shotPresets } from "../cameras.mjs";
import * as SC from "./scenes.mjs";
import { robotPanel } from "./robot-panel.js";
import { thumbFor } from "./thumbs.js";
import { unreachable, standPoint, whatBlocks } from "../nav.mjs";
import { isBoard, mainBoard, chooseBoard } from "../boards.mjs";

const PALETTE = ["#f4efe6", "#ede4d6", "#d9c29c", "#c89b6e", "#b07a4a", "#8a5a33", "#5a3d2b", "#2d3038", "#c47a5a", "#e05a47", "#f2c14e", "#4d8a62", "#5b8fa8", "#6f9cf5", "#7c66dc", "#c98bb8"];
// Made when shown (the words are in the interface language)
const stateLabels = () => ({
  on: t("Switched on"),
  curtains: t("Curtains drawn"),
  open: t("Open"),
  steam: t("Steam"),
  asleep: t("Asleep"),
  down: t("Screen down"),
  mirror: t("Show my whiteboard on it (your own things)"),
  showNotes: t("Show my notes (your own things)"),
  showPhotos: t("Show my photos (your own things)"),
  showEvents: t("Show my calendar (your own things)"),
  showInbox: t("Show my inbox (your own things)"),
});
const boardStyles = () => [["classic", t("Classic")], ["glass", t("Glass")], ["chalk", t("Chalkboard")], ["cork", t("Cork")], ["dark", t("Dark")], ["paper", t("Paper roll")], ["neon", t("Neon")]];

const editorPrefs = () => getSettings()?.robot?.editor || {};
const setEditorPref = (key, value) => updateSettings((s) => (s.robot.editor = { ...(s.robot.editor || {}), [key]: value }));

// ---------- Catalog ----------
export function catalogPanel(ed) {
  const el = h("div", { class: "re-catalog" });
  const search = h("input", { type: "search", class: "field re-search", placeholder: t("Search things"), "aria-label": t("Search things") });
  const cats = h("div", { class: "re-cats", role: "radiogroup", "aria-label": t("Categories") });
  const grid = h("div", { class: "re-grid", role: "list", "aria-label": t("Things you can place") });
  const note = h("p", { class: "rs-hint re-cat-note" });
  let category = "all";
  const seenThumbs = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const img = e.target;
      seenThumbs.unobserve(img);
      thumbFor(img.dataset.id, (url) => {
        img.src = url;
        img.classList.add("ready");
      });
    }
  }, { root: grid, rootMargin: "120px" });
  const chips = [["all", t("All")], ["favourites", t("Favourites")], ["recent", t("Recently used")], ["mine", t("My models")], ["sets", t("My sets")], ...CATEGORIES.map((c) => [c.id, t(c.label)])];
  for (const [id, label] of chips) {
    const b = h("button", { type: "button", class: "re-chip", role: "radio", "aria-checked": String(id === "all"), "data-cat": id, text: label });
    b.addEventListener("click", () => {
      category = id;
      for (const x of cats.children) x.setAttribute("aria-checked", String(x.dataset.cat === id));
      render();
    });
    cats.append(b);
  }
  arrowKeys(cats, 'button[role="radio"]');
  search.addEventListener("input", () => render());

  // Search in the language shown and in English, over names and search words
  const matches = (a, q) => {
    if (!q) return true;
    const words = [a.label, t(a.label), t(CATEGORIES.find((c) => c.id === a.category)?.label || ""), ...a.tags, ...a.tags.map((x) => t(x))].join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).every((w) => words.includes(w));
  };

  // The first tile of My models
  const addMine = h("button", { type: "button", class: "re-item re-add-model" }, h("span", { class: "re-thumb ready re-add-icon", "aria-hidden": "true" }, glyph("plus", 36)), h("span", { class: "re-item-name", text: t("Add my model…") }), h("span", { class: "re-item-slots", text: ".glb" }));
  addMine.addEventListener("click", async () => {
    const { addModelWizard } = await import("./model-wizard.js");
    const entry = await addModelWizard();
    if (!entry) return addMine.focus();
    render();
    ed.vp.placeNearCentre(customType(entry.id));
    remember(customType(entry.id));
  });
  document.addEventListener("friends:room-custom", () => category === "mine" && render());

  const tile = (a, { removable = false } = {}) => {
    const fav = (editorPrefs().favourites || []).includes(a.id);
    const slots = a.slots.map((s) => t(C.SLOTS.find((x) => x.id === s)?.label || s)).join(", ");
    const badges = [];
    if (a.actions.some((x) => !["look", "go", "point"].includes(x))) badges.push(h("span", { class: "re-badge", text: t("Interactive") }));
    if (a.personalData) badges.push(h("span", { class: "re-badge personal", text: t("Your own things") }));
    const img = h("img", { class: "re-thumb", alt: "", "data-id": a.id, width: 96, height: 96, draggable: false });
    seenThumbs.observe(img);
    const b = h("button", { type: "button", class: "re-item", title: t("{name}: {size} · goes on: {slots}", { name: t(a.label), size: sizeWords(ed, a.footprint.w, a.footprint.d, a.height), slots }) }, img, h("span", { class: "re-item-name", text: t(a.label) }), h("span", { class: "re-item-slots", text: slots }), ...badges);
    b.addEventListener("click", () => {
      if (b.dataset.dragged) return void delete b.dataset.dragged;
      ed.vp.placeNearCentre(a.id);
      remember(a.id);
    });
    // Dragging a tile into the room: a ghost follows the pointer until it's dropped. The browser's own
    // drag of the picture is stopped, or it would take the pointer away after the first move.
    b.addEventListener("dragstart", (e) => e.preventDefault());
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const sx = e.clientX;
      const sy = e.clientY;
      let dragging = false;
      const move = (ev) => {
        if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) {
          dragging = true;
          b.dataset.dragged = "1";
          ed.vp.startPlacing(a.id, { stamp: ev.shiftKey });
        }
        if (!dragging) return;
        const r = ed.stage.getBoundingClientRect();
        const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
        if (inside) ed.vp.updateGhost(ev);
        else if (ed.vp.ghost) ed.vp.ghost.group.visible = false;
      };
      const stop = () => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        document.removeEventListener("pointercancel", cancel);
      };
      // A touch that turns into scrolling the catalog
      const cancel = () => {
        stop();
        if (dragging) ed.vp.cancelPlacing();
      };
      const up = (ev) => {
        stop();
        if (!dragging) return;
        const r = ed.stage.getBoundingClientRect();
        const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
        if (inside && ed.vp.dropGhost(ev)) remember(a.id);
        else if (!ev.shiftKey) ed.vp.cancelPlacing();
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
      document.addEventListener("pointercancel", cancel);
    });
    const star = h("button", { type: "button", class: `re-fav${fav ? " on" : ""}`, "aria-pressed": String(fav), "aria-label": t("Favourite: {name}", { name: t(a.label) }), text: fav ? "★" : "☆" });
    star.addEventListener("click", () => {
      const list = new Set(editorPrefs().favourites || []);
      if (list.has(a.id)) list.delete(a.id);
      else list.add(a.id);
      setEditorPref("favourites", [...list]);
      star.classList.toggle("on");
      star.setAttribute("aria-pressed", String(list.has(a.id)));
      star.textContent = list.has(a.id) ? "★" : "☆";
    });
    const cell = h("div", { class: "re-cell", role: "listitem" }, b, star);
    if (removable) {
      const del = h("button", { type: "button", class: "re-fav re-del", "aria-label": t("Remove {name} from my models", { name: a.label }), text: "✕" });
      del.addEventListener("click", async () => {
        const used = ed.room.assets.filter((x) => x.type === a.id).length;
        const ok = await confirmDialog({ title: t("Remove {name}?", { name: a.label }), message: used ? tp("It's in this room once; it goes from the room too.", "It's in this room {n} times; they go from the room too.", used) : t("The model is deleted from this computer."), confirm: t("Remove"), danger: true });
        if (!ok) return;
        if (used) ed.commit(ops.removeAssets(ed.room, ed.room.assets.filter((x) => x.type === a.id).map((x) => x.id)), t("Remove"));
        await fetch(`/api/room-assets/${encodeURIComponent(a.glb)}`, { method: "DELETE" });
        forgetModel(a.glb);
        await loadCustomModels({ force: true });
      });
      cell.append(del);
    }
    return cell;
  };

  const remember = (id) => {
    const recent = [id, ...(editorPrefs().recent || []).filter((x) => x !== id)].slice(0, 16);
    setEditorPref("recent", recent);
  };

  const setTile = (set) => {
    const b = button(set.name, () => {
      const r = ops.paste(ed.room, set.clip, [0, 0, 0.5]);
      ed.commit(r.room, t("Add {name}", { name: set.name }));
      ed.select(r.ids);
    }, { icon: "cube" });
    const del = button(t("Remove"), () => setEditorPref("sets", (editorPrefs().sets || []).filter((s) => s.id !== set.id)).then(render), { title: t("Remove the set {name}", { name: set.name }) });
    return h("div", { class: "re-set", role: "listitem" }, b, del);
  };

  function render() {
    const q = search.value.trim();
    grid.replaceChildren();
    note.textContent = "";
    if (category === "sets") {
      const sets = editorPrefs().sets || [];
      for (const s of sets) grid.append(setTile(s));
      if (!sets.length) note.textContent = t("Select a few things in the room and use “Save as a set” to keep them here.");
      return;
    }
    // Your own models, as catalog entries placed by their "custom:<id>" type
    const mine = customList().map((e) => ({ ...e, id: customType(e.id), tags: e.tags || [] }));
    if (category === "mine") {
      grid.append(h("div", { class: "re-cell", role: "listitem" }, addMine));
      const list = mine.filter((a) => matches(a, q));
      for (const a of list) grid.append(tile(a, { removable: true }));
      if (!mine.length) note.textContent = t("Bring in a .glb model of your own: it's placed, moved and used like any other thing.");
      return;
    }
    let list = [...CATALOG.filter((a) => !a.pending), ...mine].filter((a) => matches(a, q));
    if (category === "favourites") list = list.filter((a) => (editorPrefs().favourites || []).includes(a.id));
    else if (category === "recent") list = (editorPrefs().recent || []).map((id) => (id.startsWith("custom:") ? mine.find((m) => m.id === id) : entryFor(id))).filter((a) => a && matches(a, q));
    else if (category !== "all") list = list.filter((a) => a.category === category);
    for (const a of list) grid.append(tile(a));
    if (!list.length) note.textContent = category === "favourites" ? t("Star things to find them here.") : t("Nothing matches.");
  }

  el.append(search, cats, note, grid);
  render();
  return { el, render };
}

// ---------- Outline: everything in the room, as a tree ----------
export function outlinePanel(ed) {
  const el = h("div", { class: "re-outline" });
  const tree = h("ul", { class: "re-tree", role: "tree", "aria-label": t("Everything in the room") });
  el.append(hint(t("Enter selects, F2 renames, H hides, L locks; the arrows move between rows.")), tree);
  tree.addEventListener("keydown", (e) => {
    const rows = [...tree.querySelectorAll('[role="treeitem"]')];
    const at = rows.indexOf(document.activeElement);
    if (at < 0) return;
    const id = rows[at].dataset.id;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))].focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (id) ed.select(e.shiftKey ? [...ed.selected, id] : [id]);
    } else if (e.key === "F2" && id) {
      e.preventDefault();
      rename(id);
    } else if ((e.key === "h" || e.key === "l") && id) {
      e.preventDefault();
      e.stopPropagation();
      const key = e.key === "h" ? "hidden" : "locked";
      ed.commit(ops.updateAsset(ed.room, id, { [key]: !ed.room.assets.find((a) => a.id === id)[key] }), key === "hidden" ? t("Hide") : t("Lock"));
      tree.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus();
    }
  });

  const rename = (id) => {
    const a = ed.room.assets.find((x) => x.id === id);
    const row = tree.querySelector(`[data-id="${CSS.escape(id)}"] .re-row-name`);
    if (!a || !row) return;
    const input = h("input", { class: "field re-rename", type: "text", maxlength: 60, value: a.name || t(ops.defOf(a)?.label || ""), "aria-label": t("New name") });
    const done = (keep) => {
      if (keep) ed.commit(ops.updateAsset(ed.room, id, { name: input.value.trim().slice(0, 60) }), t("Rename"));
      else refresh();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") done(true);
      if (e.key === "Escape") done(false);
    });
    input.addEventListener("blur", () => done(true));
    row.replaceWith(input);
    input.focus();
    input.select();
  };

  let blocked = new Set();
  const row = (a, depth) => {
    const sel = ed.selected.includes(a.id);
    const name = a.name || t(ops.defOf(a)?.label || a.type);
    const li = h("li", { role: "treeitem", tabindex: "-1", "aria-selected": String(sel), "aria-level": String(depth + 1), class: `re-row${sel ? " on" : ""}${a.hidden ? " hidden-thing" : ""}`, "data-id": a.id, style: `--depth:${depth}` });
    const nameBtn = h("span", { class: "re-row-name", text: name });
    li.addEventListener("click", (e) => ed.select(e.shiftKey ? [...ed.selected, a.id] : [a.id]));
    li.addEventListener("dblclick", () => rename(a.id));
    const eye = h("button", { type: "button", class: "re-row-btn", "aria-pressed": String(a.hidden), "aria-label": a.hidden ? t("Show {name}", { name }) : t("Hide {name}", { name }), text: a.hidden ? "◌" : "●", tabindex: "-1" });
    eye.addEventListener("click", (e) => {
      e.stopPropagation();
      ed.commit(ops.updateAsset(ed.room, a.id, { hidden: !a.hidden }), t("Hide"));
    });
    const lock = h("button", { type: "button", class: "re-row-btn", "aria-pressed": String(a.locked), "aria-label": a.locked ? t("Unlock {name}", { name }) : t("Lock {name}", { name }), text: a.locked ? "🔒" : "🔓", tabindex: "-1" });
    lock.addEventListener("click", (e) => {
      e.stopPropagation();
      ed.commit(ops.updateAsset(ed.room, a.id, { locked: !a.locked }), t("Lock"));
    });
    const up = h("button", { type: "button", class: "re-row-btn", "aria-label": t("Move {name} up the list", { name }), text: "↑", tabindex: "-1" });
    up.addEventListener("click", (e) => {
      e.stopPropagation();
      const list = [...ed.room.assets];
      const i = list.findIndex((x) => x.id === a.id);
      if (i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      ed.commit({ ...ed.room, assets: list }, t("Reorder"));
    });
    // The robot can't get to it from its home (it can still look at it)
    const warn = blocked.has(a.id) ? h("span", { class: "re-row-warn", title: t("The robot can't get to it"), text: "!" }, h("span", { class: "sr-only", text: t("The robot can't get to it") })) : null;
    li.append(nameBtn, warn, h("span", { class: "re-row-tools" }, up, eye, lock));
    return li;
  };

  function refresh() {
    const focusedId = document.activeElement?.closest?.(".re-tree [data-id]")?.dataset.id;
    blocked = new Set(unreachable(ed.room).filter((x) => x.kind === "asset").map((x) => x.id));
    tree.replaceChildren();
    const robotRow = h("li", { role: "treeitem", tabindex: "0", class: `re-row robot${ed.robotSelected ? " on" : ""}`, "aria-level": "1", "aria-selected": String(ed.robotSelected), "data-robot": "" }, h("span", { class: "re-row-name", text: t("The robot (its home)") }));
    robotRow.addEventListener("click", () => ed.selectRobot());
    robotRow.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ed.selectRobot();
      }
    });
    tree.append(robotRow);
    const add = (parent, depth) => {
      for (const a of ed.room.assets.filter((x) => (x.parent || null) === parent)) {
        tree.append(row(a, depth));
        add(a.id, depth + 1);
      }
    };
    add(null, 0);
    if (focusedId) tree.querySelector(`[data-id="${CSS.escape(focusedId)}"]`)?.focus();
  }

  return { el, refresh };
}

// ---------- Inspector ----------
export function inspectorPanel(ed) {
  const el = h("div", { class: "re-inspector" });
  let tab = "look";
  let shownFor = "";

  const commit = (fn, label) => {
    const id = ed.selected[0];
    ed.commit(ops.updateAsset(ed.room, id, fn(ed.room.assets.find((a) => a.id === id))), label);
  };

  const FOCUSABLE = "button, input, select, textarea, [tabindex]";
  function refresh() {
    const key = `${ed.robotSelected ? `robot:${ed.robotTab}:${ed.simulating}` : ed.selected.join(",")}|${tab}`;
    const focused = el.contains(document.activeElement) ? document.activeElement : null;
    // Don't rebuild under the user's hands while they drag a slider or type in a field
    if (focused && key === shownFor && (focused.tagName === "INPUT" || focused.tagName === "SELECT")) return update();
    const same = key === shownFor;
    const at = focused ? [...el.querySelectorAll(FOCUSABLE)].indexOf(focused) : -1;
    const scroll = el.scrollTop;
    shownFor = key;
    build();
    // The same panel again (a change was made from it): focus and scroll stay where they were
    if (same) {
      el.scrollTop = scroll;
      if (at >= 0) (el.querySelectorAll(FOCUSABLE)[at] || el.querySelector(FOCUSABLE))?.focus({ preventScroll: true });
    } else if (focused) el.querySelector(FOCUSABLE)?.focus({ preventScroll: true });
  }

  function build() {
    el.replaceChildren();
    if (ed.robotSelected) return el.append(...robotPanel(ed, ed));
    if (!ed.selected.length) return el.append(...roomPanel(ed));
    if (ed.selected.length > 1) return el.append(...manyPanel(ed));
    const a = ed.room.assets.find((x) => x.id === ed.selected[0]);
    const def = ops.defOf(a);
    const tabs = h("div", { class: "re-tabs", role: "tablist", "aria-label": t("Inspector") });
    for (const [id, label] of [["look", t("Look")], ["place", t("Placement")], ["rules", t("Robot rules")], ["advanced", t("Advanced")]]) {
      const b = h("button", { type: "button", role: "tab", class: "re-tab", "aria-selected": String(tab === id), tabindex: tab === id ? "0" : "-1", text: label });
      b.addEventListener("click", () => {
        tab = id;
        refresh();
        el.querySelector('.re-tab[aria-selected="true"]')?.focus();
      });
      tabs.append(b);
    }
    arrowKeys(tabs, '[role="tab"]');
    el.append(h("h2", { class: "re-title", text: a.name || t(def.label) }), tabs);
    const body = { look: lookTab, place: placeTab, rules: rulesTab, advanced: advancedTab }[tab](ed, a, def, commit);
    el.append(...body);
  }

  // Small updates (a drag moved the thing): the number fields follow without a rebuild
  function update() {
    const a = ed.room.assets.find((x) => x.id === ed.selected[0]);
    if (!a) return;
    for (const input of el.querySelectorAll("[data-axis]")) if (document.activeElement !== input) input.value = String(toUnits(a.pos[Number(input.dataset.axis)], ed.prefs().units));
  }

  return { el, refresh };
}

// "120 × 60 × 75 cm" (or inches, as Settings → Robot → Editor says)
function sizeWords(ed, w, d, ht) {
  const units = ed.prefs().units;
  return units === "in" ? t("{w} × {d} × {h} in", { w: toUnits(w, units), d: toUnits(d, units), h: toUnits(ht, units) }) : t("{w} × {d} × {h} cm", { w: toUnits(w, units), d: toUnits(d, units), h: toUnits(ht, units) });
}

function numberRow(label, value, onChange, { min = -9999, max = 9999, step = 1, suffix = "", axis = null } = {}) {
  const id = `re-n-${Math.random().toString(36).slice(2, 8)}`;
  const input = h("input", { id, type: "number", class: "field re-num", value: String(value), min, max, step, ...(axis !== null ? { "data-axis": String(axis) } : {}) });
  input.addEventListener("change", () => {
    const n = Number(input.value);
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
  });
  return h("div", { class: "re-num-row" }, h("label", { for: id, text: label }), input, suffix ? h("span", { class: "re-unit", text: suffix }) : null);
}

// A photo frame's picture: chosen from your files, kept on this computer (the rooms' photo store); it shows only
// with "Show my photos" on
function photoPicker(ed, a, commit) {
  const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
  const status = h("p", { class: "rs-hint", role: "status" });
  const has = Boolean(a.state?.photo);
  status.textContent = has ? (a.state?.showPhotos ? t("Your photo is in the frame.") : t("Your photo is chosen; switch on \"Show my photos\" to see it.")) : t("No photo chosen yet.");
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    status.textContent = t("Adding the photo…");
    try {
      const res = await fetch("/api/room-photos", { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      commit((x) => ({ state: { ...x.state, photo: data.id, showPhotos: true } }), t("Photo"));
      ed.say(t("Photo added"));
    } catch (err) {
      status.textContent = t("Couldn't add the photo: {error}", { error: err.message });
    }
  });
  return h("div", { class: "rs-field" },
    h("span", { class: "rs-label", text: t("The photo") }),
    status,
    h("div", { class: "rs-actions" },
      button(has ? t("Choose another photo…") : t("Choose a photo…"), () => input.click(), { icon: "image" }),
      has ? button(t("Take the photo out"), () => commit((x) => ({ state: { ...x.state, photo: "" } }), t("Photo")), { icon: "trash" }) : null,
    ),
    input,
  );
}

function lookTab(ed, a, def, commit) {
  const out = [];
  const colors = def.colors.map((c) => swatches({ label: t(c.label), colors: PALETTE, value: a.colors?.[c.key] || c.def, onChange: (v) => commit((x) => ({ colors: { ...x.colors, [c.key]: v } }), t("Color")) }).el);
  if (colors.length) out.push(section(t("Colors"), ...colors, h("div", { class: "rs-actions" }, button(t("Back to its own colors"), () => commit(() => ({ colors: {} }), t("Color")), { icon: "undo" }))));
  out.push(section(t("Size"), tiles({ label: null, name: t("Size"), items: C.VARIANTS, value: a.variant, compact: true, columns: 3, onChange: (v) => commit(() => ({ variant: v }), t("Size")) }).el));
  const states = [];
  for (const [k, v] of Object.entries(def.states || {})) {
    if (typeof v === "boolean") states.push(toggle({ label: stateLabels()[k] || k, value: a.state?.[k] ?? v, onChange: (on) => commit((x) => ({ state: { ...x.state, [k]: on } }), t("Switch")) }).el);
    else if (k === "text") states.push(textField({ label: t("Words on the sign"), max: 16, value: a.state?.text ?? v, onChange: (val) => commit((x) => ({ state: { ...x.state, text: val } }), t("Sign")) }).el);
    else if (k === "photo") states.push(photoPicker(ed, a, commit));
    else if (k === "style") states.push(tiles({ label: t("Style"), items: boardStyles().map(([id, label]) => ({ id, label })), value: a.state?.style ?? v, compact: true, columns: 4, onChange: (s) => commit((x) => ({ state: { ...x.state, style: s } }), t("Style")) }).el);
  }
  // A board-like thing can be the room's whiteboard (1.3: the one voice mode shows your board on, room/boards.mjs)
  if (isBoard(a)) {
    const mine = mainBoard(ed.room)?.id === a.id;
    states.push(mine ? hint(t("This is your whiteboard: voice mode shows your board on it, and the robot writes on it.")) : h("div", { class: "rs-actions" }, button(t("This is my whiteboard"), () => ed.commit(chooseBoard(ed.room, a.id), t("This is my whiteboard")))));
  }
  if (states.length) out.push(section(t("How it is"), ...states));
  if (def.light) {
    const l = a.light || { intensity: 1, color: null, auto: "manual" };
    const setLight = (patch, label = t("Light")) => commit((x) => ({ light: { ...(x.light || l), ...patch } }), label);
    out.push(section(
      t("Light"),
      slider({ label: t("Brightness"), min: 0, max: 2, step: 0.05, value: l.intensity, def: 1, onChange: (v) => ed.commit(ops.updateAsset(ed.room, a.id, { light: { ...(ed.room.assets.find((x) => x.id === a.id).light || l), intensity: v } }), t("Light"), { coalesce: `light-${a.id}` }) }).el,
      swatches({ label: t("Light color"), colors: ["#ffc98a", "#ffe2b8", "#fff4e0", "#dfe8ff", "#9fc6ff", "#c7a6ff", "#ff9fb2", "#9fe8c0"], value: l.color || "", empty: { label: t("Its own"), title: t("The lamp's usual color") }, onChange: (v) => setLight({ color: v || null }) }).el,
      toggle({ label: t("Switch on by itself when it gets dark"), value: l.auto === "dusk", onChange: (on) => setLight({ auto: on ? "dusk" : "manual" }) }).el,
      l.auto === "dusk" ? hint(t("It follows the room's time and mood; a scene can still switch it.")) : null,
    ));
  }
  // One of your models (or a thing wearing one) that is too detailed for this graphics level
  const model = def.custom ? def : a.glb ? customModels()[a.glb] : null;
  if (model && tooDetailed(model, robot.engine?.level || "high")) out.push(hint(t("This model is too detailed for the graphics level in use, so it's shown as a box of its size. A higher Quality in Settings → Robot → Graphics shows it.")));
  if (def.personalData) out.push(hint(t("This shows your own things only when you switch it on. It stays hidden while filming unless you allow it in Settings → Robot → Privacy.")));
  return out;
}

function placeTab(ed, a, def, commit) {
  const rel = a.parent ? t("on the {name}", { name: displayName(ed.room.assets.find((x) => x.id === a.parent)) }) : t("in the room");
  const units = ed.prefs().units;
  const pos = (i) => (v) => commit((x) => {
    const p = [...x.pos];
    p[i] = Math.round(fromUnits(v, units) * 1000) / 1000;
    return { pos: p };
  }, t("Move"));
  const u = units === "in" ? { suffix: t("in"), step: 0.5 } : { suffix: t("cm") };
  const out = [
    section(t("Where"), hint(units === "in" ? t("Measured {rel}, in inches.", { rel }) : t("Measured {rel}, in centimetres.", { rel })), numberRow(t("Across (X)"), toUnits(a.pos[0], units), pos(0), { ...u, axis: 0 }), numberRow(t("Height (Y)"), toUnits(a.pos[1], units), pos(1), { min: 0, ...u, axis: 1 }), numberRow(t("Depth (Z)"), toUnits(a.pos[2], units), pos(2), { ...u, axis: 2 })),
    section(t("Turn and size"), numberRow(t("Turn"), Math.round(a.rot), (v) => commit(() => ({ rot: v }), t("Turn")), { min: -180, max: 180, suffix: "°" }), slider({ label: t("Size"), min: def.scale[0], max: def.scale[1], step: 0.01, value: a.scale, def: 1, onChange: (v) => ed.commit(ops.scaleTo(ed.room, a.id, v), t("Size"), { coalesce: `size-${a.id}` }) }).el),
  ];
  const moves = [];
  if (a.slot !== "floor" && def.slots.includes("floor")) moves.push(button(t("Send to the floor"), () => {
    const tr = worldTransform(ed.room, a);
    const spot = ops.firstFreeSpot(ed.room, a.type, [tr.x, tr.z], { exclude: [a.id] });
    ed.commit(ops.placeAt(ed.room, a.id, [spot[0], 0, spot[1]], { slot: "floor" }), t("Move"));
  }));
  if (def.slots.includes("surface") && !a.parent) {
    const hosts = ed.room.assets.filter((x) => x.id !== a.id && !x.parent && ops.defOf(x)?.surfaces?.length && !ops.descendants(ed.room, a.id).includes(x.id));
    if (hosts.length) {
      const s = h("select", { class: "field", "aria-label": t("Put it on") }, h("option", { value: "", text: t("Put it on…") }), ...hosts.map((x) => h("option", { value: x.id, text: displayName(x) })));
      s.addEventListener("change", () => {
        if (!s.value) return;
        const host = ed.room.assets.find((x) => x.id === s.value);
        ed.commit({ ...ops.updateAsset(ed.room, a.id, { parent: host.id, surface: ops.defOf(host).surfaces[0].id, slot: "surface", pos: [0, 0, 0] }) }, t("Move"));
      });
      moves.push(s);
    }
  }
  const same = CATALOG.filter((x) => x.category === def.category && x.id !== a.type && !x.pending);
  if (same.length) {
    const s = h("select", { class: "field", "aria-label": t("Replace with") }, h("option", { value: "", text: t("Replace with…") }), ...same.map((x) => h("option", { value: x.id, text: t(x.label) })));
    s.addEventListener("change", () => s.value && ed.commit(ops.replaceWith(ed.room, a.id, s.value), t("Replace")));
    moves.push(s);
  }
  moves.push(button(t("Copy its look"), () => {
    ed.lookFrom = a.id;
    ed.say(t("Look copied. Select other things and use “Paste look”."));
  }, { icon: "copy" }));
  if (ed.lookFrom && ed.lookFrom !== a.id) moves.push(button(t("Paste look"), () => ed.commit(ops.copyLook(ed.room, ed.lookFrom, [a.id]), t("Paste look")), { icon: "palette" }));
  out.push(section(t("More"), h("div", { class: "rs-actions re-wrap" }, ...moves)));
  return out;
}

function rulesTab(ed, a, def, commit) {
  const r = { ...defaultRules(def), ...(a.rules || {}) };
  const set = (patch, label = t("Rule")) => commit((x) => ({ rules: { ...defaultRules(def), ...(x.rules || {}), ...patch } }), label);
  const actions = (r.actions || def.actions).slice();
  const actionToggles = def.actions.map((act) => toggle({ label: t(C.ACTIONS.find((x) => x.id === act)?.label || act), value: actions.includes(act), onChange: (on) => set({ actions: on ? [...new Set([...actions, act])] : actions.filter((x) => x !== act) }) }).el);
  const times = C.TIMES_OF_DAY.map((tt) => toggle({ label: t(tt.label), value: r.times.includes(tt.id), onChange: (on) => set({ times: on ? [...r.times, tt.id] : r.times.filter((x) => x !== tt.id) }) }).el);
  const bulk = button(t("Use these rules for every {category} thing", { category: t(CATEGORIES.find((c) => c.id === def.category)?.label || "") }), () => {
    const ids = ed.room.assets.filter((x) => ops.defOf(x)?.category === def.category).map((x) => x.id);
    ed.commit(ops.updateMany(ed.room, ids, (x) => ({ rules: { ...defaultRules(ops.defOf(x)), permission: r.permission, weight: r.weight, cooldown: r.cooldown, maxPerHour: r.maxPerHour, keepDistance: r.keepDistance } })), t("Rules"));
  });
  // Out of its reach: what stands in the way, so you know what to move
  let reach = null;
  if (unreachable(ed.room).some((x) => x.kind === "asset" && x.id === a.id)) {
    const home = ed.room.robot.home.pos;
    const block = whatBlocks(ed.room, [home[0], home[2]], standPoint(ed.room, a)).filter((id) => id !== a.id)[0];
    const other = block && ed.room.assets.find((x) => x.id === block);
    reach = h("p", { class: "rs-hint re-warn", role: "note", text: other ? t("The robot can't get to it from its home: the {name} is in the way.", { name: other.name || t(ops.defOf(other)?.label || "") }) : t("The robot can't get to it from its home: there's no way through. Move it, or what's around it.") });
  }
  return [
    ...(reach ? [reach] : []),
    section(t("What the robot may do with it"), tiles({ label: null, name: t("Permission"), items: C.PERMISSIONS, value: r.permission, columns: 2, onChange: (v) => set({ permission: v }) }).el),
    section(t("Allowed actions"), ...actionToggles),
    section(t("Visiting on its own"), slider({ label: t("How much it likes it"), min: 0, max: 100, step: 1, value: r.weight, def: 50, format: (v) => `${Math.round(v)}`, onChange: (v) => set({ weight: v }) }).el, slider({ label: t("Wait before the next visit"), min: 0, max: 600, step: 5, value: r.cooldown, def: 45, format: (v) => t("{n} s", { n: Math.round(v) }), onChange: (v) => set({ cooldown: v }) }).el, slider({ label: t("At most per hour"), min: 0, max: 60, step: 1, value: r.maxPerHour, def: 6, format: (v) => `${Math.round(v)}`, onChange: (v) => set({ maxPerHour: v }) }).el, slider({ label: t("Stays at least"), min: 0, max: 120, step: 1, value: r.dwell[0], def: 3, format: (v) => t("{n} s", { n: Math.round(v) }), onChange: (v) => set({ dwell: [v, Math.max(v, r.dwell[1])] }) }).el, slider({ label: t("Stays at most"), min: 0, max: 300, step: 1, value: r.dwell[1], def: 8, format: (v) => t("{n} s", { n: Math.round(v) }), onChange: (v) => set({ dwell: [Math.min(v, r.dwell[0]), v] }) }).el, slider({ label: t("Keeps its distance"), min: 0, max: 200, step: 5, value: r.keepDistance, def: 0, format: (v) => ed.len(v / 100), onChange: (v) => set({ keepDistance: v }) }).el, toggle({ label: t("Fragile: careful and slow, never carried"), value: r.fragile, onChange: (on) => set({ fragile: on }) }).el),
    section(t("When it likes to visit"), ...times, hint(t("None chosen: any time."))),
    section(t("By mood"), hint(t("How much more (or less) it likes the thing in each mood: ×1 is as usual.")), ...C.MOOD_AFFINITIES.map((m) => slider({ label: t(m.label), min: 0, max: 3, step: 0.05, value: r.moods?.[m.id] ?? 1, def: 1, format: (v) => `×${v.toFixed(2)}`, onChange: (v) => ed.commit(ops.updateAsset(ed.room, a.id, { rules: { ...defaultRules(def), ...(ed.room.assets.find((x) => x.id === a.id).rules || {}), moods: { ...(ed.room.assets.find((x) => x.id === a.id).rules?.moods || {}), [m.id]: v } } }), t("Rule"), { coalesce: `mood-${a.id}-${m.id}` }) }).el)),
    h("div", { class: "rs-actions" }, bulk),
    // While simulating: try each thing it can do with it, rules or not
    ed.simulating ? section(t("Try it"), hint(t("The robot does it now, in the simulation (your buttons may try what its rules don't allow on its own).")), h("div", { class: "rs-actions re-wrap" }, ...def.actions.map((act) => button(t(C.ACTIONS.find((x) => x.id === act)?.label || act), () => ed.sim.command({ kind: "asset", id: a.id, action: act, actor: "user" }), { icon: "play" })))) : null,
  ];
}

function advancedTab(ed, a, def, commit) {
  const sch = a.schedule || { seasons: [], months: [], from: "", to: "", weekdays: [], scenes: [] };
  const setSch = (patch) => commit((x) => ({ schedule: { ...(x.schedule || sch), ...patch } }), t("Schedule"));
  const timeInput = (label, key) => {
    const id = `re-t-${key}`;
    const input = h("input", { id, type: "time", class: "field", value: sch[key] || "" });
    input.addEventListener("change", () => setSch({ [key]: input.value }));
    return h("div", { class: "re-num-row" }, h("label", { for: id, text: label }), input);
  };
  return [
    section(t("Name"), textField({ label: t("Its name (the robot and the AI use it)"), max: 60, value: a.name, placeholder: t(def.label), onChange: (v) => commit(() => ({ name: v }), t("Rename")) }).el),
    section(t("Shown"), toggle({ label: t("Hidden"), value: a.hidden, onChange: (on) => commit(() => ({ hidden: on }), t("Hide")) }).el, toggle({ label: t("Locked (can't be moved by mistake)"), value: a.locked, onChange: (on) => commit(() => ({ locked: on }), t("Lock")) }).el),
    section(t("Only at some times"), hint(t("Leave everything empty and it's always there.")), ...C.SEASONS.filter((s) => !["none", "auto"].includes(s.id)).map((s) => toggle({ label: t(s.label), value: sch.seasons.includes(s.id), onChange: (on) => setSch({ seasons: on ? [...sch.seasons, s.id] : sch.seasons.filter((x) => x !== s.id) }) }).el), timeInput(t("From"), "from"), timeInput(t("Until"), "to"), h("div", { class: "re-weekdays" }, ...C.WEEKDAYS.map((d) => toggle({ label: t(d.label), value: sch.weekdays.includes(d.id), onChange: (on) => setSch({ weekdays: on ? [...sch.weekdays, d.id] : sch.weekdays.filter((x) => x !== d.id) }) }).el)), h("div", { class: "rs-actions" }, button(t("Always there"), () => commit(() => ({ schedule: null }), t("Schedule"))))),
    def.custom ? null : reskinSection(a, commit),
    section(t("Remove"), h("div", { class: "rs-actions" }, button(t("Remove it"), () => ed.removeSelected(), { icon: "trash" }))),
  ];
}

// A built-in thing can wear one of your models and keep what it does
function reskinSection(a, commit) {
  const mine = customList();
  if (!mine.length && !a.glb) return null;
  const pick = h("select", { class: "field", "aria-label": t("Wear one of my models") }, h("option", { value: "", text: t("Its own look") }), ...mine.map((e) => h("option", { value: e.id, text: e.label })));
  pick.value = mine.some((e) => e.id === a.glb) ? a.glb : "";
  pick.addEventListener("change", () => commit(() => ({ glb: pick.value || null }), t("Look")));
  return section(t("Wear one of my models"), pick, hint(t("It keeps what it does (its rules, what the robot can do with it); only how it looks changes.")));
}

function manyPanel(ed) {
  const ids = ed.selected;
  const save = button(t("Save as a set"), async () => {
    const clip = ops.copy(ed.room, ids);
    const name = tp("Set of {n} thing", "Set of {n} things", ids.length);
    const sets = [...(editorPrefs().sets || []), { id: newId("set", new Set((editorPrefs().sets || []).map((s) => s.id))), name, clip }].slice(-24);
    await setEditorPref("sets", sets);
    ed.catalog.render();
    ed.say(t("Saved in the catalog under My sets"));
  }, { icon: "save" });
  return [
    h("h2", { class: "re-title", text: tp("{n} thing selected", "{n} things selected", ids.length) }),
    section(t("Line them up"), h("div", { class: "rs-actions re-wrap" }, button(t("Align left"), () => ed.commit(ops.align(ed.room, ids, "left"), t("Align"))), button(t("Align centres"), () => ed.commit(ops.align(ed.room, ids, "center"), t("Align"))), button(t("Align right"), () => ed.commit(ops.align(ed.room, ids, "right"), t("Align"))), button(t("Even gaps"), () => ed.commit(ops.distribute(ed.room, ids), t("Distribute"))))),
    section(t("Together"), h("div", { class: "rs-actions re-wrap" }, button(t("Group them"), () => ed.commit(ops.group(ed.room, ids).room, t("Grouped"))), button(t("Ungroup"), () => ed.commit(ops.ungroup(ed.room, ids), t("Ungroup"))), save, ed.lookFrom ? button(t("Paste look"), () => ed.commit(ops.copyLook(ed.room, ed.lookFrom, ids), t("Paste look")), { icon: "palette" }) : null, button(t("Remove them"), () => ed.removeSelected(), { icon: "trash" }))),
  ];
}

// ---------- The room itself (nothing selected) ----------
function roomPanel(ed) {
  const room = ed.room;
  const arch = room.architecture;
  const atm = room.atmosphere;
  const setArch = (patch, label = t("Room")) => ed.commit({ ...ed.room, architecture: { ...ed.room.architecture, ...patch } }, label, { coalesce: `arch-${Object.keys(patch)[0]}` });
  const setAtm = (patch, label = t("Atmosphere")) => ed.commit({ ...ed.room, atmosphere: { ...ed.room.atmosphere, ...patch } }, label, { coalesce: `atm-${Object.keys(patch)[0]}` });
  const setSize = (k) => (v) => ed.commit({ ...ed.room, size: { ...ed.room.size, [k]: v } }, t("Room size"), { coalesce: `size-${k}` });
  const wallNames = { back: t("Back wall"), left: t("Left wall"), right: t("Right wall"), front: t("Front wall") };
  const wallToggles = ["back", "left", "right", "front"].map((side) => toggle({ label: wallNames[side], value: arch.walls[side], onChange: (on) => setArch({ walls: { ...ed.room.architecture.walls, [side]: on } }, t("Walls")) }).el);
  const accentSide = h("select", { class: "field", "aria-label": t("Accent wall") }, ...[["", t("No accent wall")], ["back", t("Back wall")], ["left", t("Left wall")], ["right", t("Right wall")]].map(([v, l]) => h("option", { value: v, text: l })));
  accentSide.value = arch.accentWall?.side || "";
  accentSide.addEventListener("change", () => setArch({ accentWall: accentSide.value ? { side: accentSide.value, material: arch.accentWall?.material || "painted", color: arch.accentWall?.color || arch.palette.detail } : null }, t("Accent wall")));
  const setCams = (cameras, extra = {}) => ed.commit({ ...ed.room, cameras, ...extra }, t("Camera shots"));
  const lookThrough = (c) => {
    const r = resolveShot(ed.room, c);
    if (!r) return;
    ed.vp.setView("perspective");
    ed.vp.orbit.target.set(...r.target);
    const d = Math.hypot(r.pos[0] - r.target[0], r.pos[1] - r.target[1], r.pos[2] - r.target[2]);
    ed.vp.orbit.dist = d;
    ed.vp.orbit.yaw = Math.atan2(r.pos[0] - r.target[0], r.pos[2] - r.target[2]);
    ed.vp.orbit.pitch = Math.asin((r.pos[1] - r.target[1]) / Math.max(0.01, d));
    ed.vp.updateCamera();
  };
  const cams = room.cameras.map((c) => {
    const usable = Boolean(resolveShot(room, c));
    const follow = h("select", { class: "field", "aria-label": t("How {name} moves", { name: c.name || t("Shot") }) }, ...C.CAMERA_FOLLOW.map((f) => h("option", { value: f.id, text: t(f.label) })));
    follow.value = c.follow;
    follow.addEventListener("change", () => setCams(ed.room.cameras.map((x) => (x.id === c.id ? { ...x, follow: follow.value } : x))));
    return h("div", { class: "re-cam" },
      h("span", { class: "re-cam-name", text: c.name || t("Shot") }),
      follow,
      button(t("Look through it"), () => lookThrough(c), { title: usable ? "" : t("Not available now") }),
      button(t("Remove"), () => setCams(ed.room.cameras.filter((x) => x.id !== c.id), ed.room.defaultCamera === c.id ? { defaultCamera: "auto" } : {})),
      usable ? null : hint(t("The thing it's measured from is hidden or gone, so it isn't used for now.")),
    );
  });
  const inVoice = h("select", { class: "field", "aria-label": t("In voice mode the camera") }, h("option", { value: "auto", text: t("Frames the robot (close, medium, wide)") }), ...room.cameras.map((c) => h("option", { value: c.id, text: c.name || t("Shot") })));
  inVoice.value = room.defaultCamera || "auto";
  inVoice.addEventListener("change", () => ed.commit({ ...ed.room, defaultCamera: inVoice.value }, t("Camera shots")));
  const presets = shotPresets(room, (k, v) => t(k, v));
  const addPreset = h("select", { class: "field", "aria-label": t("Add a ready-made shot") }, h("option", { value: "", text: t("Add a ready-made shot…") }), ...presets.map((p) => h("option", { value: p.key, text: p.name })));
  addPreset.addEventListener("change", () => {
    const p = presets.find((x) => x.key === addPreset.value);
    if (!p) return;
    const id = newId("shot", new Set(ed.room.cameras.map((c) => c.id)));
    const { key, ...shot } = p;
    void key;
    setCams([...ed.room.cameras, { id, ...shot }]);
    ed.say(t("Shot added: {name}", { name: p.name }));
  });
  const saveShot = button(t("Save this view as a shot"), () => {
    const v = ed.vp.editorView;
    const taken = new Set(ed.room.cameras.map((c) => c.id));
    const id = newId("shot", taken);
    ed.commit({ ...ed.room, cameras: [...ed.room.cameras, { id, name: t("Shot {n}", { n: ed.room.cameras.length + 1 }), pos: v.position.map((x) => Math.round(x * 1000) / 1000), target: v.target.map((x) => Math.round(x * 1000) / 1000), fov: v.fov, follow: "fixed", relative: null }] }, t("Camera shots"));
    ed.say(t("View saved as a shot"));
  }, { icon: "camera" });
  const keepSel = button(t("Keep the things I select"), () => ed.commit({ ...ed.room, backdrop: { ...ed.room.backdrop, keep: [...ed.selected] } }, t("Backdrop")));
  return [
    h("h2", { class: "re-title", text: t("The room") }),
    hint(t("Nothing is selected: these are the room's own settings. Click a thing to change it.")),
    section(t("Size"), slider({ label: t("Width"), min: 2, max: 14, step: 0.05, value: room.size.w, def: 5, format: (v) => t("{n} m", { n: v.toFixed(2) }), onChange: setSize("w") }).el, slider({ label: t("Depth"), min: 2, max: 12, step: 0.05, value: room.size.d, def: 4, format: (v) => t("{n} m", { n: v.toFixed(2) }), onChange: setSize("d") }).el, slider({ label: t("Height"), min: 2.2, max: 5, step: 0.05, value: room.size.h, def: 2.7, format: (v) => t("{n} m", { n: v.toFixed(2) }), onChange: setSize("h") }).el),
    section(t("Walls"), ...wallToggles, tiles({ label: t("Walls in front of the robot"), items: C.CUTAWAYS, value: arch.cutaway, compact: true, columns: 2, onChange: (v) => setArch({ cutaway: v }) }).el, tiles({ label: t("Wall finish"), items: C.WALL_MATERIALS, value: arch.wall.material, compact: true, columns: 3, onChange: (v) => setArch({ wall: { ...ed.room.architecture.wall, material: v, color: C.WALL_MATERIALS.find((m) => m.id === v).def } }) }).el, swatches({ label: t("Wall color"), colors: PALETTE, value: arch.wall.color, onChange: (v) => setArch({ wall: { ...ed.room.architecture.wall, color: v } }) }).el, toggle({ label: t("Skirting board"), value: arch.wall.trim, onChange: (on) => setArch({ wall: { ...ed.room.architecture.wall, trim: on } }) }).el, swatches({ label: t("Trim color"), colors: PALETTE, value: arch.wall.trimColor, onChange: (v) => setArch({ wall: { ...ed.room.architecture.wall, trimColor: v } }) }).el, h("div", { class: "rs-field" }, h("span", { class: "rs-label", text: t("Accent wall") }), accentSide), arch.accentWall ? swatches({ label: t("Accent color"), colors: PALETTE, value: arch.accentWall.color, onChange: (v) => setArch({ accentWall: { ...ed.room.architecture.accentWall, color: v } }) }).el : null, slider({ label: t("Wall thickness"), min: 0.05, max: 0.4, step: 0.01, value: arch.thickness, def: 0.12, format: (v) => ed.len(v), onChange: (v) => setArch({ thickness: v }) }).el),
    section(t("Floor"), tiles({ label: null, name: t("Floor"), items: C.FLOOR_MATERIALS, value: arch.floor.material, compact: true, columns: 3, onChange: (v) => setArch({ floor: { material: v, color: C.FLOOR_MATERIALS.find((m) => m.id === v).def } }) }).el, swatches({ label: t("Floor color"), colors: PALETTE, value: arch.floor.color, onChange: (v) => setArch({ floor: { ...ed.room.architecture.floor, color: v } }) }).el),
    section(t("Ceiling"), tiles({ label: null, name: t("Ceiling"), items: C.CEILINGS, value: arch.ceiling.kind, compact: true, columns: 3, onChange: (v) => setArch({ ceiling: { ...ed.room.architecture.ceiling, kind: v } }) }).el),
    section(t("Outside"), tiles({ label: null, name: t("Outside"), items: C.OUTSIDES, value: arch.outside, compact: true, columns: 2, onChange: (v) => setArch({ outside: v }) }).el),
    section(t("Light and mood"), tiles({ label: null, name: t("Mood"), items: C.MOODS, value: atm.mood, compact: true, columns: 3, onChange: (v) => setAtm({ mood: v }) }).el, slider({ label: t("Brightness"), min: 0.5, max: 1.5, step: 0.01, value: atm.brightness, def: 1, onChange: (v) => setAtm({ brightness: v }) }).el, tiles({ label: t("Time of day"), items: C.TIME_MODES, value: atm.timeMode, compact: true, columns: 3, onChange: (v) => setAtm({ timeMode: v }) }).el, slider({ label: t("Hour"), min: 0, max: 24, step: 0.25, value: atm.timeHour, def: 14, format: (v) => `${String(Math.floor(v)).padStart(2, "0")}:${String(Math.round((v % 1) * 60)).padStart(2, "0")}`, onChange: (v) => setAtm({ timeHour: v }) }).el, toggle({ label: t("Tint with the robot's feelings"), value: atm.emotionTint, onChange: (on) => setAtm({ emotionTint: on }) }).el),
    section(t("In the air"), tiles({ label: null, name: t("In the air"), items: C.AIRS, value: atm.air, compact: true, columns: 3, onChange: (v) => setAtm({ air: v }) }).el, slider({ label: t("How much"), min: 0.3, max: 2, step: 0.01, value: atm.airAmount, def: 1, onChange: (v) => setAtm({ airAmount: v }) }).el, slider({ label: t("Wind"), min: 0, max: 1, step: 0.01, value: atm.wind, def: 0.3, onChange: (v) => setAtm({ wind: v }) }).el, tiles({ label: t("Season"), items: C.SEASONS, value: atm.season, compact: true, columns: 2, onChange: (v) => setAtm({ season: v }) }).el, toggle({ label: t("Follow the weather outside (when connected)"), value: atm.weatherSync, onChange: (on) => setAtm({ weatherSync: on }) }).el),
    section(t("Light effects"), ...[["bokeh", "Soft lights"], ["shaft", "Beam of light"], ["rings", "Rings when it talks"], ["spot", "Spotlight"]].map(([k, l]) => toggle({ label: t(l), value: Boolean(atm.effects?.[k]), onChange: (on) => setAtm({ effects: { ...(ed.room.atmosphere.effects || {}), [k]: on } }) }).el)),
    section(t("What's drawn behind the robot"), tiles({ label: null, name: t("Backdrop"), items: C.BACKDROP_LAYERS, value: room.backdrop.layer, compact: true, columns: 2, onChange: (v) => ed.commit({ ...ed.room, backdrop: { ...ed.room.backdrop, layer: v } }, t("Backdrop")) }).el, room.backdrop.layer === "solid" ? swatches({ label: t("Backdrop color"), colors: PALETTE, value: room.backdrop.color, onChange: (v) => ed.commit({ ...ed.room, backdrop: { ...ed.room.backdrop, color: v } }, t("Backdrop")) }).el : null, room.backdrop.layer === "selected" ? h("div", {}, hint(tp("{n} thing stays; select others and press the button to change them.", "{n} things stay; select others and press the button to change them.", room.backdrop.keep.length)), keepSel) : null),
    scenesSection(ed),
    section(t("Camera shots"), h("div", { class: "rs-field" }, h("span", { class: "rs-label", text: t("In voice mode the camera") }), inVoice), ...cams, addPreset, h("div", { class: "rs-actions" }, saveShot)),
  ];
}

// ---------- Scenes: named variants of the room ----------
function scenesSection(ed) {
  const room = ed.room;
  const label = (sc) => sc.name || t("Scene");
  const now = h("select", { class: "field", "aria-label": t("Scene now") }, h("option", { value: "auto", text: t("Automatic (by its schedule, or while filming)") }), h("option", { value: "none", text: t("No scene: the room as it is") }), ...room.scenes.map((sc) => h("option", { value: sc.id, text: label(sc) })));
  now.value = room.activeScene || "auto";
  now.addEventListener("change", () => ed.commit({ ...ed.room, activeScene: now.value }, t("Scene")));
  const rows = room.scenes.map((sc) => {
    const box = h("details", { class: "re-scene", ...(ed.openScene === sc.id ? { open: "" } : {}) });
    box.addEventListener("toggle", () => (ed.openScene = box.open ? sc.id : ed.openScene === sc.id ? null : ed.openScene));
    const n = SC.changeCount(sc);
    box.append(h("summary", {}, h("span", { class: "re-scene-name", text: label(sc) }), h("span", { class: "re-scene-meta", text: tp("{n} change", "{n} changes", n) })));
    const set = (patch, lbl = t("Scene")) => ed.commit(SC.updateScene(ed.room, sc.id, patch), lbl, { coalesce: `scene-${sc.id}-${Object.keys(patch)[0]}` });
    const name = textField({ label: t("Name"), max: 60, value: sc.name, onChange: (v) => set({ name: v }) }).el;
    const when = tiles({ label: t("Switches on"), items: C.SCENE_WHEN, value: sc.when.kind, compact: true, columns: 3, onChange: (v) => set({ when: { kind: v } }) }).el;
    const time = (lbl, key) => {
      const id = `re-sc-${sc.id}-${key}`;
      const input = h("input", { id, type: "time", class: "field", value: sc.when[key] || "" });
      input.addEventListener("change", () => set({ when: { [key]: input.value } }));
      return h("div", { class: "re-num-row" }, h("label", { for: id, text: lbl }), input);
    };
    const schedule = sc.when.kind === "schedule" ? h("div", {}, time(t("From"), "from"), time(t("Until"), "to"), h("div", { class: "re-weekdays" }, ...C.WEEKDAYS.map((d) => toggle({ label: t(d.label), value: sc.when.weekdays.includes(d.id), onChange: (on) => set({ when: { weekdays: on ? [...sc.when.weekdays, d.id] : sc.when.weekdays.filter((x) => x !== d.id) } }) }).el)), hint(t("No days chosen: every day."))) : null;
    const mood = h("select", { class: "field", "aria-label": t("Mood in this scene") }, h("option", { value: "", text: t("Same as the room") }), ...C.MOODS.map((m) => h("option", { value: m.id, text: t(m.label) })));
    mood.value = sc.overrides.mood || "";
    mood.addEventListener("change", () => ed.commit(SC.setMood(ed.room, sc.id, mood.value || null), t("Scene")));
    // What shows, and which lamps are on, in this scene
    const things = h("ul", { class: "re-scene-things", "aria-label": t("What this scene shows") }, h("li", { class: "re-scene-head", "aria-hidden": "true" }, h("span", { text: t("Shows") })));
    for (const a of room.assets) {
      const v = SC.sceneView(room, sc, a);
      const nm = displayName(a);
      const shown = h("input", { type: "checkbox", class: "toggle", "aria-label": t("Show {name} in this scene", { name: nm }) });
      shown.checked = v.shown;
      shown.addEventListener("change", () => ed.commit(SC.setShown(ed.room, sc.id, a.id, shown.checked), t("Scene")));
      let lamp = null;
      if (v.on !== null) {
        lamp = h("input", { type: "checkbox", class: "toggle", "aria-label": t("{name} switched on in this scene", { name: nm }) });
        lamp.checked = v.on;
        lamp.addEventListener("change", () => ed.commit(SC.setLamp(ed.room, sc.id, a.id, lamp.checked), t("Scene")));
      }
      things.append(h("li", { class: `re-scene-thing${a.parent ? " child" : ""}` }, h("span", { text: nm }), lamp ? h("span", { class: "re-scene-lamp", text: t("On") }) : null, lamp, shown));
    }
    box.append(h("div", { class: "re-scene-body" }, name, when, schedule, h("div", { class: "rs-field" }, h("span", { class: "rs-label", text: t("Mood in this scene") }), mood), h("div", { class: "rs-label", text: t("What this scene shows") }), things, h("div", { class: "rs-actions re-wrap" }, button(t("Switch to it now"), () => ed.commit({ ...ed.room, activeScene: sc.id }, t("Scene")), { icon: "play" }), button(t("Remove the scene"), () => ed.commit(SC.removeScene(ed.room, sc.id), t("Scene")), { icon: "trash" }))));
    return box;
  });
  const add = button(t("New scene"), () => {
    const r = SC.addScene(ed.room, t("Scene {n}", { n: ed.room.scenes.length + 1 }));
    ed.openScene = r.id;
    ed.commit(r.room, t("New scene"));
  }, { icon: "plus" });
  add.classList.add("re-scene-add");
  return section(t("Scenes"), hint(t("A scene is the same room another way: work, chill, filming. It changes what shows, which lamps are on and the mood.")), h("div", { class: "rs-field" }, h("span", { class: "rs-label", text: t("Scene now") }), now), ...rows, h("div", { class: "rs-actions" }, add));
}

// ---------- New room ----------
// Resolves to { template, name, size, walls } or { template } (for a template), or null
export function newRoomDialog({ current, tab = "empty" } = {}) {
  return new Promise((resolve) => {
    let size = "medium";
    let walls = "corner";
    let floor = "oak_planks";
    let wall = "plaster";
    const back = h("div", { class: "modal-backdrop re-new" });
    const box = h("div", { class: "modal re-new-box", role: "dialog", "aria-modal": "true", "aria-labelledby": "re-new-title" });
    const finish = (value) => {
      back.remove();
      resolve(value);
    };
    const empty = h("div", { class: "re-new-empty" },
      tiles({ label: t("Size"), items: C.SIZE_PRESETS.filter((s) => s.w).map((s) => ({ id: s.id, label: s.label, about: `${s.w} × ${s.d} m` })), value: size, columns: 3, onChange: (v) => (size = v) }).el,
      tiles({ label: t("Walls"), items: C.WALL_LAYOUTS, value: walls, compact: true, columns: 3, onChange: (v) => (walls = v) }).el,
      tiles({ label: t("Floor"), items: C.FLOOR_MATERIALS.filter((m) => !["none", "grid", "glossy", "cloud"].includes(m.id)), value: floor, compact: true, columns: 3, onChange: (v) => (floor = v) }).el,
      tiles({ label: t("Wall finish"), items: C.WALL_MATERIALS, value: wall, compact: true, columns: 3, onChange: (v) => (wall = v) }).el,
      h("div", { class: "rs-actions" }, button(t("Make the empty room"), async () => {
        finish({ template: "empty", size, walls, floor, wall, name: t("Empty room") });
      }, { primary: true })),
    );
    const temps = h("div", { class: "re-new-temps", role: "list" }, ...TEMPLATES.filter((x) => x.kind !== "empty").map((x) => {
      const b = button(t(x.label), () => finish({ template: x.id, name: t(x.label) }), { icon: x.icon, title: t(x.about) });
      return h("div", { role: "listitem" }, b);
    }));
    const dup = h("div", {}, hint(t("A copy of {name}, to change without losing the original.", { name: current?.name || "" })), button(t("Duplicate this room"), () => finish({ room: current, name: t("{name} (copy)", { name: current?.name || "" }) }), { primary: true }));
    const panes = { empty, template: temps, duplicate: dup };
    const tabs = h("div", { class: "re-tabs", role: "tablist", "aria-label": t("New room") });
    const show = (id) => {
      for (const [k, p] of Object.entries(panes)) p.hidden = k !== id;
      for (const b of tabs.children) b.setAttribute("aria-selected", String(b.dataset.tab === id));
    };
    for (const [id, label] of [["empty", t("Empty")], ["template", t("From a template")], ["duplicate", t("Duplicate")]]) {
      const b = h("button", { type: "button", role: "tab", class: "re-tab", "data-tab": id, text: label });
      b.addEventListener("click", () => show(id));
      tabs.append(b);
    }
    arrowKeys(tabs, '[role="tab"]');
    box.append(h("h2", { id: "re-new-title", text: t("New room") }), tabs, empty, temps, dup, h("div", { class: "rs-actions" }, button(t("Cancel"), () => finish(null))));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        finish(null);
      }
    });
    back.append(box);
    document.body.append(back);
    show(tab);
    box.querySelector('[role="tab"][aria-selected="true"]')?.focus();
  });
}

// ---------- Your rooms: pick one to edit (and to be the robot's room) ----------
// Resolves to a room id, or null
export function roomPickerDialog({ current } = {}) {
  return new Promise((resolve) => {
    const back = h("div", { class: "modal-backdrop re-new" });
    const box = h("div", { class: "modal re-new-box", role: "dialog", "aria-modal": "true", "aria-labelledby": "re-pick-title" });
    const list = h("div", { class: "re-rooms", role: "list", "aria-busy": "true" });
    const finish = (value) => {
      back.remove();
      resolve(value);
    };
    box.append(h("h2", { id: "re-pick-title", text: t("Your rooms") }), hint(t("The room you pick is the one the robot lives in.")), list, h("div", { class: "rs-actions" }, button(t("Cancel"), () => finish(null))));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        finish(null);
      }
    });
    back.append(box);
    document.body.append(back);
    fetch("/api/rooms")
      .then((r) => r.json())
      .then(({ rooms }) => {
        list.removeAttribute("aria-busy");
        for (const r of rooms) {
          const here = r.id === current;
          const pic = r.thumb ? h("img", { class: "re-room-pic", src: r.thumb, alt: "" }) : h("span", { class: "re-room-pic empty", "aria-hidden": "true" }, glyph("home", 28));
          const b = h("button", { type: "button", class: `re-room${here ? " on" : ""}`, "aria-current": here ? "true" : undefined }, pic, h("span", { class: "re-room-name", text: r.name }), h("span", { class: "re-room-meta", text: tp("{n} thing", "{n} things", r.assets) }));
          b.addEventListener("click", () => finish(here ? null : r.id));
          list.append(h("div", { role: "listitem" }, b));
        }
        list.querySelector(".re-room")?.focus();
      })
      .catch(() => {
        list.removeAttribute("aria-busy");
        list.append(h("p", { class: "rs-hint", text: t("The rooms couldn't be loaded.") }));
      });
  });
}

// ---------- Describe a room: your words, a layout from the catalog ----------
// Resolves to { assets, errors } from the helper, or null (cancelled)
export function describeDialog({ roomId }) {
  return new Promise((resolve) => {
    const back = h("div", { class: "modal-backdrop re-new" });
    const box = h("div", { class: "modal re-new-box", role: "dialog", "aria-modal": "true", "aria-labelledby": "re-desc-title" });
    const words = h("textarea", { class: "field re-desc-words", rows: 4, maxlength: 400, "aria-label": t("What should the room be like?"), placeholder: t("A cozy reading nook with lots of plants and a big window") });
    const status = h("p", { class: "rs-hint", role: "status" });
    const finish = (value) => {
      back.remove();
      resolve(value);
    };
    const go = button(t("Make it"), async () => {
      const text = words.value.trim();
      if (!text) return void (status.textContent = t("Say what the room should be like."));
      go.disabled = true;
      status.textContent = t("Asking your AI…");
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/describe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || res.status);
        if (!out.assets) throw new Error((out.errors || [])[0] || t("Nothing came back."));
        finish(out);
      } catch (err) {
        go.disabled = false;
        status.textContent = t("That didn't work: {reason}", { reason: err.message });
      }
    }, { primary: true, icon: "sparkles" });
    box.append(
      h("h2", { id: "re-desc-title", text: t("Describe a room") }),
      hint(t("Your AI for small jobs furnishes the room from the catalog. Only your words and the catalog's names go to it. You see the result at once and can undo it.")),
      words,
      status,
      h("div", { class: "rs-actions re-wiz-actions" }, button(t("Cancel"), () => finish(null)), go),
    );
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        finish(null);
      }
    });
    back.append(box);
    document.body.append(back);
    words.focus();
  });
}
