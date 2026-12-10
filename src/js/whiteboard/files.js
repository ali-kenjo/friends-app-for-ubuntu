// ---------- Whiteboard folder (1.3, B.5): auto-save, PNG page rendering, and Settings UI ----------
// Saves the active whiteboard into the user's local folder (.friends-board, .md, .pdf, .png per page,
// optional .svg) on a ~5 s debounce after changes and when voice mode closes (when Auto-save is on),
// or on demand ("Save now" / AI tool whiteboard_save_files). Also wires Settings → Robot → Whiteboard → Folder.
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { getSettings, onSettings } from "../store.js";
import { onServerEvent } from "../events.js";
import { board } from "./store.js";
import { renderPageTo } from "./render.mjs";

const AUTO_DEBOUNCE_MS = 5000;

let dirty = false;
let saveTimer = 0;
let saving = false;
let lastStatus = null;
let offscreen = null;

function renderPagePngs(doc) {
  if (!doc?.pages?.length || typeof document === "undefined") return [];
  if (!offscreen) {
    offscreen = document.createElement("canvas");
    offscreen.width = 1600;
    offscreen.height = 1000;
  }
  const out = [];
  for (const page of doc.pages.slice(0, 50)) {
    try {
      renderPageTo(offscreen, page, { region: { x: 0, y: 0, width: 1600, height: 1000 }, theme: "classic", pattern: "none", background: true });
      out.push(offscreen.toDataURL("image/png"));
    } catch {
      out.push("");
    }
  }
  return out;
}

export async function saveBoardFiles({ id = "", quiet = false } = {}) {
  const doc = id && board.doc?.id === id ? board.doc : board.doc;
  if (!doc?.id || saving) return null;
  saving = true;
  clearTimeout(saveTimer);
  saveTimer = 0;
  dirty = false;
  try {
    const wb = getSettings()?.whiteboard || {};
    const wantPng = wb.filesFormats?.png !== false;
    const pngs = wantPng ? renderPagePngs(doc) : [];
    const res = await fetch(`/api/whiteboards/${encodeURIComponent(doc.id)}/files/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pngs }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("Couldn't save whiteboard files."));
    if (!quiet) {
      setStatus(t("Saved to {folder}", { folder: data.boardDir || data.folder }));
      announce(t("Whiteboard saved to folder."));
    }
    refreshStatus().catch(() => {});
    return data;
  } catch (err) {
    if (!quiet) setStatus(err.message || t("Couldn't save whiteboard files."), true);
    return null;
  } finally {
    saving = false;
  }
}

function scheduleAutoSave() {
  dirty = true;
  if (getSettings()?.whiteboard?.filesAutoSave === "manual") return;
  if (!board.doc?.id) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (dirty && getSettings()?.whiteboard?.filesAutoSave !== "manual") saveBoardFiles({ quiet: true });
  }, AUTO_DEBOUNCE_MS);
}

for (const ev of ["change", "ops"]) board.on(ev, scheduleAutoSave);

// When voice mode closes, flush any pending auto-save right away
const voiceMode = document.getElementById("voice-mode");
if (voiceMode) {
  let wasOpen = !voiceMode.hidden;
  new MutationObserver(() => {
    const open = !voiceMode.hidden;
    if (wasOpen && !open && dirty && getSettings()?.whiteboard?.filesAutoSave !== "manual") {
      saveBoardFiles({ quiet: true });
    }
    wasOpen = open;
  }).observe(voiceMode, { attributes: true, attributeFilter: ["hidden"] });
}

// When the AI calls whiteboard_save_files on the helper, render and upload PNGs too if enabled
onServerEvent("whiteboard", (ev) => {
  if (ev?.type === "save_files" && getSettings()?.whiteboard?.filesFormats?.png !== false) {
    saveBoardFiles({ id: ev.boardId || "", quiet: true });
  }
});

// ---------- Settings → Robot → Whiteboard → Whiteboard folder ----------
const folderInput = document.getElementById("wb-files-folder");
const changeBtn = document.getElementById("wb-files-change");
const openDirBtn = document.getElementById("wb-files-open-dir");
const saveNowBtn = document.getElementById("wb-files-save-now");
const savedSelect = document.getElementById("wb-files-saved");
const openSavedBtn = document.getElementById("wb-files-open-saved");
const importBtn = document.getElementById("wb-files-import-btn");
const importInput = document.getElementById("wb-files-import");
const statusEl = document.getElementById("wb-files-status");

function setStatus(text, warn = false) {
  if (!statusEl) return;
  statusEl.textContent = text || "";
  statusEl.classList.toggle("warn", Boolean(warn));
}

function renderStatus(st) {
  lastStatus = st;
  if (!st) return;
  if (folderInput && document.activeElement !== folderInput) folderInput.value = st.folder || "";
  if (openDirBtn) openDirBtn.hidden = !st.desktop;
  if (changeBtn) changeBtn.textContent = st.desktop ? t("Change…") : t("Save path");
  if (savedSelect) {
    const list = st.saved || [];
    if (!list.length) {
      savedSelect.replaceChildren(Object.assign(document.createElement("option"), { value: "", textContent: t("No saved boards yet") }));
      savedSelect.disabled = true;
      if (openSavedBtn) openSavedBtn.disabled = true;
    } else {
      savedSelect.replaceChildren(...list.map((b) => Object.assign(document.createElement("option"), { value: b.path, textContent: `${b.title} (${b.pages})` })));
      savedSelect.disabled = false;
      if (openSavedBtn) openSavedBtn.disabled = false;
    }
  }
}

export async function refreshStatus() {
  if (!folderInput) return null;
  try {
    const res = await fetch("/api/whiteboards/files/status");
    if (!res.ok) return null;
    const st = await res.json();
    renderStatus(st);
    return st;
  } catch {
    return null;
  }
}

async function applyFolderPath(raw) {
  try {
    const res = await fetch("/api/whiteboards/files/folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: raw }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("That folder path isn't valid."));
    renderStatus(data);
    setStatus(t("Folder updated: {folder}", { folder: data.folder }));
    announce(t("Whiteboard folder updated."));
  } catch (err) {
    setStatus(err.message, true);
  }
}

changeBtn?.addEventListener("click", async () => {
  if (lastStatus?.desktop) {
    try {
      const res = await fetch("/api/whiteboards/files/pick", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("Couldn't pick a folder."));
      if (data.status) renderStatus(data.status);
      if (!data.cancelled && data.folder) {
        setStatus(t("Folder updated: {folder}", { folder: data.folder }));
        announce(t("Whiteboard folder updated."));
      }
    } catch (err) {
      setStatus(err.message, true);
    }
  } else {
    await applyFolderPath(folderInput?.value || "");
  }
});

folderInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    applyFolderPath(folderInput.value);
  }
});

openDirBtn?.addEventListener("click", async () => {
  try {
    const res = await fetch("/api/whiteboards/files/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: board.doc?.id || "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("Couldn't open the folder."));
  } catch (err) {
    setStatus(err.message, true);
  }
});

saveNowBtn?.addEventListener("click", () => saveBoardFiles({ quiet: false }));

openSavedBtn?.addEventListener("click", async () => {
  const filePath = savedSelect?.value;
  if (!filePath) return;
  try {
    const res = await fetch("/api/whiteboards/files/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: filePath }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("Couldn't open that board."));
    if (data.board?.id) await board.openBoard(data.board.id).catch(() => {});
    setStatus(t("Opened {title}", { title: data.board?.title || t("Whiteboard") }));
    announce(t("Opened {title}", { title: data.board?.title || t("Whiteboard") }));
  } catch (err) {
    setStatus(err.message, true);
  }
});

importBtn?.addEventListener("click", () => importInput?.click());
importInput?.addEventListener("change", async () => {
  const file = importInput.files?.[0];
  importInput.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const res = await fetch("/api/whiteboards/files/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: parsed }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("Couldn't open that board."));
    if (data.board?.id) await board.openBoard(data.board.id).catch(() => {});
    setStatus(t("Opened {title}", { title: data.board?.title || t("Whiteboard") }));
    announce(t("Opened {title}", { title: data.board?.title || t("Whiteboard") }));
    refreshStatus().catch(() => {});
  } catch (err) {
    setStatus(err.message || t("That file doesn't look like a Friends whiteboard."), true);
  }
});

document.addEventListener("friends:settings", (e) => e.detail?.open && e.detail?.tab === "robot" && refreshStatus());
document.addEventListener("friends:subtab", () => refreshStatus());
onSettings(() => refreshStatus());
