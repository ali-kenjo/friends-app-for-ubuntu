// ---------- Composer extras: model picker and attachments ----------
import { api } from "./api.js";
import { openSettings } from "./settings.js";
import { getSettings, onSettings } from "./store.js";
import { t, nf } from "./i18n.js";
import { announce } from "./a11y.js";
import { icon } from "./icons.js";

// ----- Model picker -----
const picker = document.getElementById("model-picker");
const menu = document.getElementById("model-menu");
const CHECK = '<svg viewBox="0 0 24 24"><polyline points="5 12 10 17 19 7"/></svg>';

export const cleanModel = (model) => String(model || "").replace(/:latest$/, "");
export function brainLabel(b) {
  const model = cleanModel(b.model);
  const name = cleanModel(b.name);
  return { name, model: model && model.toLowerCase() !== name.toLowerCase() ? model : "" };
}
const withIcon = (el, name, text) => {
  el.innerHTML = icon(name, { size: 16 });
  el.append(document.createTextNode(` ${text}`));
};

let brains = [];
let defaultBrainId = null;
let chosenId = null;
try {
  chosenId = Number(localStorage.getItem("friends.brain")) || null;
} catch {}

export const getMode = () => "fixed";

// The cloud brain that answers: your pick from the menu, else the default one
export function getSelectedBrainId() {
  const chosen = brains.find((b) => b.id === chosenId && b.enabled);
  return chosen ? chosen.id : defaultBrainId;
}

export function getSelectedBrain() {
  return brains.find((b) => b.id === getSelectedBrainId()) || null;
}

// Cloud real-time voice is always available when a cloud provider is configured
export function liveWanted() {
  const provider = getSettings()?.aiVoice?.provider || "gemini-live";
  if (provider !== "gemini-live") return true;
  const brain = getSelectedBrain();
  return brain ? brain.provider === "gemini" : true;
}

// A line for the start screen: who will answer a message, in plain words
function renderStatus() {
  const chip = document.getElementById("ws-status-indicator");
  const text = document.getElementById("status-text");
  const enabled = brains.filter((b) => b.enabled);
  let state = "ready";
  let line;
  if (!enabled.length) [state, line] = ["none", t("No AI set up yet")];
  else {
    const brain = getSelectedBrain() || enabled[0];
    line = t("Answers come from {name} (cloud)", { name: brain?.name || "Cloud AI" });
  }
  chip.dataset.state = state;
  text.textContent = line;
}

function renderPicker() {
  renderStatus();
  const brain = brains.find((b) => b.id === getSelectedBrainId());
  const label = brain ? brainLabel(brain) : null;
  picker.querySelector("strong").textContent = label ? label.name : t("Choose an AI");
  picker.querySelector("span").textContent = label ? label.model : "";
  picker.setAttribute("aria-label", `${t("Which AI answers")}: ${picker.textContent.replace(/\s+/g, " ").trim()}`);
  document.documentElement.dataset.bothKinds = "false";
}

function renderMenu() {
  menu.innerHTML = "";
  const enabled = brains.filter((b) => b.enabled);
  if (!enabled.length) {
    const empty = document.createElement("div");
    empty.className = "model-menu-empty";
    empty.textContent = t("No AI is set up yet.");
    menu.append(empty);
  }
  for (const b of enabled) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "model-item";
    item.setAttribute("role", "menuitemradio");
    const on = b.id === getSelectedBrainId();
    item.setAttribute("aria-checked", on);
    item.dataset.id = b.id;
    item.innerHTML = `<span class="model-item-text"><strong></strong><span></span></span>${on ? CHECK : ""}`;
    const label = brainLabel(b);
    withIcon(item.querySelector("strong"), "cloud", label.name);
    item.querySelector(".model-item-text span").textContent = label.model || t("Cloud");
    menu.append(item);
  }
  const manage = document.createElement("button");
  manage.type = "button";
  manage.className = "model-item manage";
  manage.setAttribute("role", "menuitem");
  manage.dataset.manage = "";
  manage.textContent = enabled.length ? t("Manage your AIs…") : t("Set up an AI…");
  menu.append(manage);
}

const menuItems = () => [...menu.querySelectorAll(".model-item:not(:disabled)")];

function setMenu(open, { focusPicker = false } = {}) {
  menu.hidden = !open;
  picker.setAttribute("aria-expanded", open);
  if (open) {
    renderMenu();
    (menu.querySelector('[aria-checked="true"]:not(:disabled)') || menuItems()[0])?.focus();
  } else if (focusPicker) picker.focus();
}

menu.addEventListener("keydown", (e) => {
  const items = menuItems();
  const at = items.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault();
    items[e.key === "Home" ? 0 : items.length - 1]?.focus();
  } else if (e.key === "Escape") {
    e.stopPropagation();
    setMenu(false, { focusPicker: true });
  } else if (e.key === "Tab") setMenu(false);
});
picker.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" && menu.hidden) {
    e.preventDefault();
    setMenu(true);
  }
});

picker.addEventListener("click", () => setMenu(menu.hidden));

menu.addEventListener("click", (e) => {
  const item = e.target.closest(".model-item");
  if (!item) return;
  setMenu(false, { focusPicker: true });
  if (item.hasAttribute("data-manage")) {
    if (!brains.some((b) => b.enabled)) return document.dispatchEvent(new CustomEvent("friends:onboarding-open"));
    return openSettings("ai-control");
  }
  chosenId = Number(item.dataset.id);
  try {
    localStorage.setItem("friends.brain", chosenId);
  } catch {}
  renderPicker();
});

document.addEventListener("click", (e) => {
  if (!menu.hidden && !e.target.closest(".model-menu-wrap")) setMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !menu.hidden) setMenu(false, { focusPicker: true });
});

document.addEventListener("friends:brains-changed", (e) => {
  ({ brains, defaultBrainId } = e.detail);
  renderPicker();
});

onSettings(() => {
  renderPicker();
});

// ----- Attachments -----
const tray = document.getElementById("attachments");
const fileInput = document.getElementById("attach-input");
const REMOVE = '<svg viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>';

let items = []; // { key, file, status: "uploading" | "ready" | "error", meta, error, preview }
let nextKey = 1;

function size(bytes) {
  return bytes < 1024 * 1024 ? `${nf(Math.max(1, Math.round(bytes / 1024)))} KB` : `${nf(bytes / 1024 / 1024, { maximumFractionDigits: 1 })} MB`;
}

function changed() {
  renderTray();
  document.dispatchEvent(new CustomEvent("friends:attachments-changed"));
}

function renderTray() {
  tray.hidden = !items.length;
  tray.innerHTML = "";
  for (const item of items) {
    const chip = document.createElement("div");
    chip.className = `attachment ${item.status}`;
    chip.dataset.key = item.key;
    chip.innerHTML = `
      ${item.preview ? '<img alt="">' : '<span class="attachment-icon"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/></svg></span>'}
      <span class="attachment-text"><span class="attachment-name"></span><span class="attachment-meta"></span></span>
      <button type="button" class="icon-btn small">${REMOVE}</button>`;
    const remove = chip.querySelector("button");
    remove.title = t("Remove {name}", { name: item.file.name });
    remove.setAttribute("aria-label", remove.title);
    if (item.preview) chip.querySelector("img").src = item.preview;
    chip.querySelector(".attachment-name").textContent = item.file.name;
    chip.querySelector(".attachment-meta").textContent =
      item.status === "uploading" ? t("Uploading…") : item.status === "error" ? item.error : size(item.file.size);
    chip.setAttribute("role", item.status === "error" ? "alert" : "group");
    tray.append(chip);
  }
}

async function addFiles(files) {
  for (const file of files) {
    const item = { key: nextKey++, file, status: "uploading", preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null };
    items.push(item);
    changed();
    try {
      item.meta = await api.attachments.upload(file);
      item.status = "ready";
    } catch (err) {
      item.status = "error";
      item.error = err.message;
    }
    changed();
  }
}

export function attachmentsBusy() {
  return items.some((i) => i.status === "uploading");
}

export function hasAttachments() {
  return items.some((i) => i.status === "ready");
}

// Hand the uploaded files to a message and empty the tray
export function takeAttachments() {
  const ready = items.filter((i) => i.status === "ready").map((i) => i.meta);
  items.forEach((i) => i.preview && URL.revokeObjectURL(i.preview));
  items = [];
  changed();
  return ready;
}

// ----- The "+" menu: attach a file, or have it look something up -----
const plusBtn = document.getElementById("plus-btn");
const plusMenu = document.getElementById("plus-menu");
const plusItems = () => [...plusMenu.querySelectorAll(".plus-item")];

function setPlus(open, { focusButton = false } = {}) {
  plusMenu.hidden = !open;
  plusBtn.setAttribute("aria-expanded", String(open));
  if (open) plusItems()[0]?.focus();
  else if (focusButton) plusBtn.focus();
}
plusBtn.addEventListener("click", () => setPlus(plusMenu.hidden));
plusBtn.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" && plusMenu.hidden) {
    e.preventDefault();
    setPlus(true);
  }
});
plusMenu.addEventListener("keydown", (e) => {
  const list = plusItems();
  const at = list.indexOf(document.activeElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    list[(at + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault();
    list[e.key === "Home" ? 0 : list.length - 1]?.focus();
  } else if (e.key === "Escape") {
    e.stopPropagation();
    setPlus(false, { focusButton: true });
  } else if (e.key === "Tab") setPlus(false);
});
// Picking something closes the menu (workspace.js does what a lookup asks)
plusMenu.addEventListener("click", () => setPlus(false));
document.addEventListener("click", (e) => {
  if (!plusMenu.hidden && !e.target.closest(".plus-wrap")) setPlus(false);
});

document.getElementById("attach-btn").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  addFiles([...fileInput.files]);
  fileInput.value = "";
});

tray.addEventListener("click", (e) => {
  const chip = e.target.closest("button") && e.target.closest(".attachment");
  if (!chip) return;
  items = items.filter((i) => String(i.key) !== chip.dataset.key);
  changed();
  announce(t("Attachment removed"));
  document.getElementById("composer-input").focus();
});

// Paste or drop files too
document.getElementById("composer-input").addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});
const main = document.getElementById("main");
const composerBox = document.getElementById("composer");
const dropNote = document.createElement("div");
dropNote.className = "drop-note";
dropNote.setAttribute("aria-hidden", "true");
dropNote.textContent = t("Drop files to attach them");
main.append(dropNote);

// Dragging files over the page: the message box lights up and says what happens on drop
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
const showDrop = (on) => {
  main.classList.toggle("dropping", on);
  composerBox.classList.toggle("drop-active", on);
};
main.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  showDrop(true);
});
main.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) showDrop(false);
});
main.addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
main.addEventListener("drop", (e) => {
  dragDepth = 0;
  showDrop(false);
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  addFiles([...e.dataTransfer.files]);
});
