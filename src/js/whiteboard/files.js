// ---------- Whiteboard folder (1.3, B.5): auto-save, PNG page rendering, and Settings UI ----------
// Saves the active whiteboard into the user's local folder (.friends-board, .md, .pdf, .png per page,
// optional .svg) on a ~5 s debounce after changes and when voice mode closes (when Auto-save is on),
// or on demand ("Save now" / AI tool whiteboard_save_files). Also wires Settings → Robot → Whiteboard → Folder.
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { getSettings, onSettings } from "../store.js";
import { onServerEvent } from "../events.js";
import { board } from "./store.js";
import { renderPageTo, themeOf } from "./render.mjs";
import { diagramImage, diagramReady, diagramState } from "./diagrams.js";
import { pageNeedsPicture } from "./pdf.mjs";
import { createPagePictures, pageKey } from "./page-pictures.mjs";

const AUTO_DEBOUNCE_MS = 5000;

let dirty = false;
let saveTimer = 0;
let saving = false;
const queued = new Map(); // board id ("" = the one shown) → quiet: saves asked for while one runs
let lastStatus = null;
let offscreen = null;

// The board's pictures and diagrams, loaded before its pages are drawn, so the page pictures show them (render.mjs asks
// images.get(src) and diagram(item)). They are all on this computer (data: or /api/whiteboards/assets/, model.mjs
// IMAGE_SRC; Mermaid is in /vendor), so loading them sends nothing anywhere. Only one save's pictures are kept.
const ART_WAIT_MS = 15000;
const PICTURE_THEME = "classic";
let loadedImages = new Map(); // src → { img, failed, done }
const images = {
  get(src) {
    const e = loadedImages.get(src);
    return e?.img || (e?.failed ? "failed" : null);
  },
};
function imageEntry(src) {
  const e = { img: null, failed: false };
  e.done = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve((e.img = img));
    img.onerror = () => resolve((e.failed = true));
    img.src = src;
  });
  return e;
}
const artItems = (page) => (page?.items || []).filter((it) => (it.type === "image" && it.src) || (it.type === "diagram" && it.code));
const dark = () => Boolean(themeOf(PICTURE_THEME).dark);

// Starts loading every picture and diagram on these pages and waits for them (at most ART_WAIT_MS). Something
// still loading after that is drawn as a placeholder, and the board is saved again once it's there.
async function loadArt(doc, pages) {
  const next = new Map();
  const waits = [];
  for (const it of pages.flatMap(artItems)) {
    if (it.type === "image") {
      const e = next.get(it.src) || loadedImages.get(it.src) || imageEntry(it.src);
      next.set(it.src, e);
      waits.push(e.done);
    } else waits.push(diagramReady(it, dark()));
  }
  loadedImages = next;
  if (!waits.length) return;
  const all = Promise.allSettled(waits);
  const late = await Promise.race([all.then(() => false), new Promise((resolve) => setTimeout(() => resolve(true), ART_WAIT_MS))]);
  if (late) all.then(() => board.doc?.id === doc.id && scheduleAutoSave());
}

// Whether a picture or diagram is loaded: "1" yes, "x" it can't be, "-" still loading
function artState(it) {
  if (it.type === "diagram") return { ready: "1", failed: "x" }[diagramState(it, dark())] || "-";
  const e = loadedImages.get(it.src);
  return e?.img ? "1" : e?.failed ? "x" : "-";
}
// How far a page's pictures and diagrams were loaded: part of what decides its picture (page-pictures.mjs variant)
const artLoaded = (page) => artItems(page).map(artState).join("");
const drawArt = { images, diagram: (item, th) => diagramImage(item, Boolean(th?.dark)) };

// The PDF's text pages keep their text, and each picture and diagram on them goes in as a picture of its own
// (pdf.mjs art): drawn alone, at its place on the board, at about twice the board's size (at most 1600 px a side).
// Remembered by what the item holds, like the pages, so a save draws only new or changed ones.
const ART_PER_PAGE = 40;
let itemArt = new Map(); // item key → JPEG data URL
let artCanvas = null;
function drawItemArt(it) {
  const w = Math.max(1, Number(it.width) || 1);
  const h = Math.max(1, Number(it.height) || 1);
  const k = Math.min(2, 1600 / Math.max(w, h));
  artCanvas ||= document.createElement("canvas");
  artCanvas.width = Math.max(8, Math.round(w * k));
  artCanvas.height = Math.max(8, Math.round(h * k));
  try {
    renderPageTo(artCanvas, { items: [it] }, { region: { x: it.x || 0, y: it.y || 0, width: w, height: h }, theme: PICTURE_THEME, pattern: "none", background: true, ...drawArt });
    return artCanvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return "";
  }
}
function renderItemArt(pages, wanted) {
  const next = new Map();
  let drawn = 0;
  const pdfArt = pages.map((page) => {
    if (!wanted(page)) return null;
    const found = {};
    for (const it of artItems(page).slice(0, ART_PER_PAGE)) {
      if (artState(it) !== "1") continue;
      const key = pageKey(it);
      if (!key) continue;
      let jpeg = next.get(key) || itemArt.get(key);
      if (!jpeg) {
        jpeg = drawItemArt(it);
        drawn++;
      }
      if (!jpeg) continue;
      next.set(key, jpeg);
      found[it.id] = jpeg;
    }
    return Object.keys(found).length ? found : null;
  });
  itemArt = next;
  return { pdfArt, artDrawn: drawn };
}

// The pictures of the pages: a PNG of each page (when wanted) and, for the PDF, a JPEG of each page whose writing the
// PDF's own fonts can't show (Arabic, Cyrillic, emoji…: pdf.mjs pageNeedsPicture). A page is drawn once, and only when
// it changed since the last save (page-pictures.mjs), so auto-save after a small change doesn't redraw the board.
const pictures = createPagePictures();
async function renderPages(doc, { png = true, pdf = true } = {}) {
  if (!doc?.pages?.length || typeof document === "undefined") return { pngs: [], pdfPictures: [], pdfArt: [], drawn: 0, artDrawn: 0 };
  if (!offscreen) {
    offscreen = document.createElement("canvas");
    offscreen.width = 1600;
    offscreen.height = 1000;
  }
  const pages = doc.pages.slice(0, 50);
  const picture = (page) => pdf && pageNeedsPicture(page);
  await loadArt(doc, png || pdf ? pages : []);
  const shots = pictures.take(pages, {
    png,
    picture,
    variant: artLoaded,
    draw(page, want) {
      renderPageTo(offscreen, page, { region: { x: 0, y: 0, width: 1600, height: 1000 }, theme: PICTURE_THEME, pattern: "none", background: true, ...drawArt });
      return {
        png: want.png ? offscreen.toDataURL("image/png") : "",
        jpeg: want.jpeg ? offscreen.toDataURL("image/jpeg", 0.9) : "",
      };
    },
  });
  // (a page that goes into the PDF as a picture has its art in it already)
  return { ...shots, ...renderItemArt(pages, (page) => pdf && !picture(page)) };
}

// Saves a board's files: the one shown, or the one asked for (the AI's whiteboard_save_files may name another)
export async function saveBoardFiles({ id = "", quiet = false } = {}) {
  // One save at a time; one asked for meanwhile (the AI's, or auto-save after a change) follows it
  if (saving) {
    queued.set(id, (queued.get(id) ?? true) && quiet);
    return null;
  }
  saving = true;
  clearTimeout(saveTimer);
  saveTimer = 0;
  dirty = false;
  try {
    let doc = board.doc;
    // (a board that isn't the one shown, or none shown yet: the helper's copy of it, or of the current board)
    if ((id && doc?.id !== id) || !doc?.id) {
      const r = await fetch(id ? `/api/whiteboards/${encodeURIComponent(id)}` : "/api/whiteboards/current");
      doc = r.ok ? await r.json() : null;
    }
    if (!doc?.id) throw new Error(t("Couldn't save whiteboard files."));
    const wb = getSettings()?.whiteboard || {};
    const { pngs, pdfPictures, pdfArt, drawn, artDrawn } = await renderPages(doc, { png: wb.filesFormats?.png !== false, pdf: wb.filesFormats?.pdf !== false });
    const res = await fetch(`/api/whiteboards/${encodeURIComponent(doc.id)}/files/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pngs, pdfPictures, pdfArt }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("Couldn't save whiteboard files."));
    if (!quiet) {
      setStatus(t("Saved to {folder}", { folder: data.boardDir || data.folder }));
      announce(t("Whiteboard saved to folder."));
    }
    refreshStatus().catch(() => {});
    return { ...data, pagesDrawn: drawn, artDrawn };
  } catch (err) {
    if (!quiet) setStatus(err.message || t("Couldn't save whiteboard files."), true);
    return null;
  } finally {
    saving = false;
    const [nextId, nextQuiet] = queued.entries().next().value || [];
    if (queued.size) {
      queued.delete(nextId);
      saveBoardFiles({ id: nextId, quiet: nextQuiet });
    }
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

// What opening a saved board did: shown it, or (a copy that differs from the board as it is now) opened it on its own
function openedMessage(data) {
  const title = data.board?.title || t("Whiteboard");
  const text = data.copy ? t("Opened {title} as a separate board. Your board with that name is unchanged.", { title }) : t("Opened {title}", { title });
  setStatus(text);
  announce(text);
}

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
    openedMessage(data);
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
    openedMessage(data);
    refreshStatus().catch(() => {});
  } catch (err) {
    setStatus(err.message || t("That file doesn't look like a Friends whiteboard."), true);
  }
});

document.addEventListener("friends:settings", (e) => e.detail?.open && e.detail?.tab === "robot" && refreshStatus());
document.addEventListener("friends:subtab", () => refreshStatus());
onSettings(() => refreshStatus());
