// ---------- The whiteboard folder on disk (1.3, B.5) ----------
// Saves each whiteboard into its own subfolder under the user's chosen folder (default:
// <XDG documents dir>/Friends/Whiteboards, e.g. ~/Dokumente/Friends/Whiteboards on German Linux, falling
// back to ~/Documents/Friends/Whiteboards). Every board gets:
//   <title>.friends-board     the whole board JSON (always written; re-openable)
//   <title>.md                Markdown with YAML frontmatter (Obsidian & search)
//   <title>.pdf               real multi-page vector PDF
//   <title> - page N.png      one PNG picture per page (rendered by the page)
//   <title> - page N.svg      optional SVG per page (off by default)
//   history/                  optional daily or per-save .friends-board snapshots (size-capped)
//
// Security: strict path validation, no escapes outside the chosen folder, never follows symlinks, atomic
// writes (.tmp + rename), size limits. Local-only: works in Private mode (nothing leaves the computer).
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const config = require("./config");
const whiteboard = require("./whiteboard");
const logger = require("./logger");

const MAX_SINGLE_FILE = 10 * 1024 * 1024; // 10 MB per file (e.g. one page PNG)
const MAX_IMPORT_FILE = 15 * 1024 * 1024; // 15 MB for an imported .friends-board
const MAX_HISTORY_BYTES = 50 * 1024 * 1024; // 50 MB history cap per board
const MAX_HISTORY_FILES = 50; // at most 50 snapshots per board
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// Sensitive system paths that must never be used as a whiteboard folder
const FORBIDDEN_ROOTS = [
  "/etc", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/proc", "/sys", "/dev", "/var", "/boot", "/root", "/run",
  "c:\\windows", "c:\\program files", "c:\\program files (x86)", "c:\\programdata",
];

// Desktop callbacks (Electron injects native folder picker and shell.openPath via setDesktopHandlers)
let desktopHandlers = { pickFolder: null, openFolder: null };
function setDesktopHandlers(handlers = {}) {
  desktopHandlers = {
    pickFolder: typeof handlers.pickFolder === "function" ? handlers.pickFolder : null,
    openFolder: typeof handlers.openFolder === "function" ? handlers.openFolder : null,
  };
}
const hasDesktop = () => Boolean(desktopHandlers.pickFolder && desktopHandlers.openFolder);

// Lazy-loaded pure ESM modules from src/js/whiteboard/
let esmPromise = null;
function loadEsm() {
  esmPromise ||= Promise.all([
    import("../src/js/whiteboard/markdown.mjs"),
    import("../src/js/whiteboard/pdf.mjs"),
    import("../src/js/whiteboard/render.mjs"),
    import("../src/js/whiteboard/model.mjs"),
  ]).then(([md, pdf, render, model]) => ({ md, pdf, render, model }));
  return esmPromise;
}

// Resolve the user's Documents folder (localized via xdg-user-dir on Linux, e.g. ~/Dokumente)
function resolveDocumentsDir({ platform = process.platform, homedir = os.homedir(), run = execFileSync } = {}) {
  if (platform === "linux") {
    try {
      const out = String(run("xdg-user-dir", ["DOCUMENTS"], { timeout: 1500, encoding: "utf8" }) || "").trim();
      if (out && path.isAbsolute(out) && out !== homedir) return out;
    } catch {}
  }
  return path.join(homedir, "Documents");
}

// Default whiteboard folder: <Documents>/Friends/Whiteboards for real users; inside dataDir when running
// against a custom/scratch FRIENDS_DATA_DIR so tests never write into the owner's real Documents folder.
function defaultFolder(opts = {}) {
  const env = opts.env || process.env;
  if (env.FRIENDS_WHITEBOARD_DIR) return path.resolve(env.FRIENDS_WHITEBOARD_DIR);
  const dataDir = opts.dataDir || config.dataDir;
  const standardData = path.join(opts.homedir || os.homedir(), ".config", "friends");
  if (env.FRIENDS_DATA_DIR && path.resolve(dataDir) !== path.resolve(standardData)) {
    return path.join(path.resolve(dataDir), "whiteboard-files");
  }
  return path.join(resolveDocumentsDir(opts), "Friends", "Whiteboards");
}

// Strict validation for a user-supplied folder path
function validateFolder(raw, { homedir = os.homedir() } = {}) {
  if (typeof raw !== "string") return { ok: false, error: "Please enter a folder path." };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || trimmed.includes("\0")) return { ok: false, error: "That folder path isn't valid." };
  const expanded = trimmed === "~" ? homedir : trimmed.startsWith("~/") || trimmed.startsWith("~\\") ? path.join(homedir, trimmed.slice(2)) : trimmed;
  if (!path.isAbsolute(expanded)) return { ok: false, error: "Please enter a full folder path (for example ~/Documents/Friends/Whiteboards)." };
  const resolved = path.resolve(expanded);
  const parsed = path.parse(resolved);
  if (resolved === parsed.root) return { ok: false, error: "Can't use the root folder." };
  const lower = resolved.toLowerCase();
  for (const bad of FORBIDDEN_ROOTS) {
    if (lower === bad || lower.startsWith(bad + path.sep) || lower.startsWith(bad + "/")) {
      return { ok: false, error: "That system folder can't be used for whiteboards." };
    }
  }
  // Never allow any existing component of the path to be a symlink
  let cur = parsed.root;
  const parts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) return { ok: false, error: "Symlinks aren't allowed in the whiteboard folder path." };
      if (!st.isDirectory()) return { ok: false, error: "A file already exists at that path." };
    } catch (err) {
      if (err.code === "ENOENT") break; // not created yet: fine
      return { ok: false, error: "Couldn't check that folder." };
    }
  }
  return { ok: true, path: resolved };
}

// Effective folder from settings (empty = default)
function configuredFolder(settings) {
  const custom = String(settings?.whiteboard?.filesFolder || "").trim();
  if (!custom) return { folder: defaultFolder(), isDefault: true };
  const v = validateFolder(custom);
  if (!v.ok) return { folder: defaultFolder(), isDefault: true, warning: v.error };
  return { folder: v.path, isDefault: false };
}

// Safe file/folder name derived from a board title
function safeName(title, fallback = "Whiteboard") {
  let s = String(title || "")
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  if (!s || RESERVED_WIN.test(s)) s = fallback;
  return s;
}

// Assert that target is strictly inside root and no existing ancestor or target is a symlink
function assertInside(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  if (t !== r && !t.startsWith(r + path.sep)) throw new Error("Path escapes the whiteboard folder.");
  let cur = r;
  const rel = path.relative(r, t);
  const parts = rel ? rel.split(path.sep).filter(Boolean) : [];
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) throw new Error("Symlinks aren't allowed inside the whiteboard folder.");
    } catch (err) {
      if (err.code === "ENOENT") break;
      throw err;
    }
  }
  return t;
}

function ensureDirSafe(root, dir) {
  const target = assertInside(root, dir);
  const r = path.resolve(root);
  // Ensure root itself exists and isn't a symlink
  const check = validateFolder(r);
  if (!check.ok) throw new Error(check.error);
  fs.mkdirSync(r, { recursive: true });
  if (fs.lstatSync(r).isSymbolicLink()) throw new Error("Symlinks aren't allowed in the whiteboard folder.");
  let cur = r;
  const rel = path.relative(r, target);
  for (const part of rel ? rel.split(path.sep).filter(Boolean) : []) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error("Refusing to write through a symlink or non-directory.");
    } catch (err) {
      if (err.code === "ENOENT") fs.mkdirSync(cur);
      else throw err;
    }
  }
  return target;
}

function atomicWrite(root, filePath, data) {
  const target = assertInside(root, filePath);
  const buf = Buffer.isBuffer(data) ? data : data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(String(data), "utf8");
  if (buf.length > MAX_SINGLE_FILE) throw new Error("File exceeds the size limit.");
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, buf, { flag: "wx" });
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {}
    throw err;
  }
  return target;
}

// Choose a unique subfolder under root for a board doc (by title; disambiguated with short id on clash)
function boardSubdir(root, doc) {
  const base = safeName(doc.title, "Whiteboard");
  const candidate = path.join(root, base);
  try {
    const st = fs.lstatSync(candidate);
    if (st.isDirectory() && !st.isSymbolicLink()) {
      // Check if an existing .friends-board inside belongs to a different board id
      const files = fs.readdirSync(candidate).filter((f) => f.endsWith(".friends-board"));
      for (const f of files) {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(candidate, f), "utf8"));
          const existingId = raw?.board?.id || raw?.id;
          if (existingId && existingId !== doc.id) {
            const suffix = String(doc.id || "board").replace(/[^\w-]/g, "").slice(-6) || "2";
            return { dir: path.join(root, `${base} (${suffix})`), name: base };
          }
        } catch {}
      }
    }
  } catch {}
  return { dir: candidate, name: base };
}

function writeHistory(root, boardDir, payload, mode, now = new Date()) {
  if (mode !== "daily" && mode !== "every") return null;
  const histDir = ensureDirSafe(root, path.join(boardDir, "history"));
  const stamp =
    mode === "daily"
      ? now.toISOString().slice(0, 10)
      : now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(histDir, `${stamp}.friends-board`);
  atomicWrite(root, file, payload);

  // Enforce file count & total size cap (oldest first)
  try {
    const entries = fs
      .readdirSync(histDir, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.isSymbolicLink() && e.name.endsWith(".friends-board"))
      .map((e) => {
        const full = path.join(histDir, e.name);
        const st = fs.statSync(full);
        return { full, mtime: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => a.mtime - b.mtime);
    let total = entries.reduce((sum, e) => sum + e.size, 0);
    while (entries.length > MAX_HISTORY_FILES || total > MAX_HISTORY_BYTES) {
      const oldest = entries.shift();
      if (!oldest) break;
      total -= oldest.size;
      try {
        fs.rmSync(oldest.full, { force: true });
      } catch {}
    }
  } catch {}
  return file;
}

function decodePng(item) {
  if (!item) return null;
  if (Buffer.isBuffer(item)) return item.subarray(0, 8).equals(PNG_MAGIC) ? item : null;
  if (typeof item !== "string") return null;
  const b64 = item.replace(/^data:image\/png;base64,/, "");
  if (b64.length > MAX_SINGLE_FILE * 1.4) return null;
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 16 || buf.length > MAX_SINGLE_FILE || !buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
  return buf;
}

// Save a board to its subfolder under the configured folder
async function saveBoard(doc, { settings, pngs = [], now = new Date() } = {}) {
  if (!doc || !doc.id) throw new Error("Whiteboard not found.");
  const wb = settings?.whiteboard || {};
  const { folder: root } = configuredFolder(settings);
  const formats = {
    md: wb.filesFormats?.md !== false,
    pdf: wb.filesFormats?.pdf !== false,
    png: wb.filesFormats?.png !== false,
    svg: wb.filesFormats?.svg === true,
  };
  const historyMode = ["none", "daily", "every"].includes(wb.filesHistory) ? wb.filesHistory : "daily";
  const { dir: boardDir, name } = boardSubdir(root, doc);
  ensureDirSafe(root, boardDir);

  const { md, pdf, render } = await loadEsm();
  const savedAt = now.toISOString();
  const written = [];

  // 1. .friends-board (always written; re-openable)
  const boardPayload = JSON.stringify({ format: "friends-board", version: 1, savedAt, board: doc }, null, 2);
  written.push(atomicWrite(root, path.join(boardDir, `${name}.friends-board`), boardPayload));

  // 2. .md (YAML frontmatter + Markdown)
  if (formats.md) {
    written.push(atomicWrite(root, path.join(boardDir, `${name}.md`), md.boardToMarkdown(doc)));
  }

  // 3. .pdf (real multi-page vector PDF)
  if (formats.pdf) {
    written.push(atomicWrite(root, path.join(boardDir, `${name}.pdf`), pdf.boardToPdf(doc, { theme: "classic" })));
  }

  // 4. PNG per page (when rendered by the page and supplied)
  if (formats.png && Array.isArray(pngs) && pngs.length) {
    pngs.slice(0, Math.min(50, (doc.pages || []).length || 1)).forEach((raw, idx) => {
      const buf = decodePng(raw);
      if (buf) written.push(atomicWrite(root, path.join(boardDir, `${name} - page ${idx + 1}.png`), buf));
    });
  }

  // 5. Optional SVG per page
  if (formats.svg) {
    (doc.pages || []).slice(0, 50).forEach((pg, idx) => {
      const svg = render.toSVG(pg, { theme: "classic", title: doc.title });
      written.push(atomicWrite(root, path.join(boardDir, `${name} - page ${idx + 1}.svg`), svg));
    });
  }

  // 6. Optional history snapshot
  const histFile = writeHistory(root, boardDir, boardPayload, historyMode, now);

  return { ok: true, folder: root, boardDir, files: written.map((f) => path.basename(f)), history: histFile ? path.basename(histFile) : null, savedAt };
}

// List saved .friends-board files inside the configured whiteboard folder
function listSavedBoards(settings) {
  const { folder: root } = configuredFolder(settings);
  const out = [];
  let dirs = [];
  try {
    if (fs.lstatSync(root).isSymbolicLink()) return out;
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of dirs) {
    if (d.isSymbolicLink()) continue;
    if (d.isDirectory()) {
      const sub = path.join(root, d.name);
      let files = [];
      try {
        files = fs.readdirSync(sub, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of files) {
        if (!f.isFile() || f.isSymbolicLink() || !f.name.endsWith(".friends-board")) continue;
        const full = path.join(sub, f.name);
        try {
          const st = fs.statSync(full);
          if (st.size > MAX_IMPORT_FILE) continue;
          const raw = JSON.parse(fs.readFileSync(full, "utf8"));
          const b = raw?.board || raw;
          out.push({
            title: b?.title || f.name.replace(/\.friends-board$/, ""),
            id: b?.id || "",
            pages: Array.isArray(b?.pages) ? b.pages.length : 1,
            updatedAt: b?.updatedAt || Math.round(st.mtimeMs),
            path: full,
            relative: path.relative(root, full),
            folder: sub,
          });
        } catch {}
      }
    } else if (d.isFile() && d.name.endsWith(".friends-board")) {
      const full = path.join(root, d.name);
      try {
        const st = fs.statSync(full);
        if (st.size > MAX_IMPORT_FILE) continue;
        const raw = JSON.parse(fs.readFileSync(full, "utf8"));
        const b = raw?.board || raw;
        out.push({
          title: b?.title || d.name.replace(/\.friends-board$/, ""),
          id: b?.id || "",
          pages: Array.isArray(b?.pages) ? b.pages.length : 1,
          updatedAt: b?.updatedAt || Math.round(st.mtimeMs),
          path: full,
          relative: d.name,
          folder: root,
        });
      } catch {}
    }
  }
  return out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

// Import a .friends-board JSON payload into the whiteboard store and make it the active board
function importBoardData(raw) {
  const payload = typeof raw === "string" ? JSON.parse(raw) : raw;
  const doc = payload?.board && typeof payload.board === "object" ? payload.board : payload;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.pages)) {
    throw new Error("That file doesn't look like a Friends whiteboard.");
  }
  // If a board with that id already exists, update it; otherwise create a new board and save the imported content
  const existing = doc.id && /^[\w-]{1,64}$/.test(doc.id) ? whiteboard.get(doc.id) : null;
  let saved;
  if (existing) {
    saved = whiteboard.save(existing.id, { ...doc, id: existing.id });
  } else {
    const created = whiteboard.create({ title: doc.title || "Imported whiteboard", author: "user" });
    saved = whiteboard.save(created.id, { ...doc, id: created.id });
  }
  whiteboard.setCurrent(saved.id);
  return { ok: true, board: saved };
}

// Import a .friends-board file from disk (inside the configured folder unless allowOutside is explicitly true for OS file-open)
function importBoardFile(filePath, { settings, allowOutside = false } = {}) {
  if (typeof filePath !== "string" || !filePath.trim() || filePath.includes("\0")) {
    throw new Error("That file path isn't valid.");
  }
  const resolved = path.resolve(filePath.trim());
  if (!resolved.endsWith(".friends-board")) throw new Error("Only .friends-board files can be opened here.");
  if (!allowOutside) {
    const { folder: root } = configuredFolder(settings);
    assertInside(root, resolved);
  }
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error("Can't open that file.");
  if (st.size > MAX_IMPORT_FILE) throw new Error("That whiteboard file is too large.");
  const raw = JSON.parse(fs.readFileSync(resolved, "utf8"));
  return importBoardData(raw);
}

// Pick a new folder through Electron's native folder picker
async function pickFolder(settings) {
  if (!desktopHandlers.pickFolder) return { ok: false, error: "Folder picker is only available in the desktop app." };
  const { folder: current } = configuredFolder(settings);
  const picked = await desktopHandlers.pickFolder(current);
  if (!picked) return { ok: true, cancelled: true };
  const v = validateFolder(picked);
  if (!v.ok) return { ok: false, error: v.error };
  return { ok: true, folder: v.path };
}

// Open the whiteboard folder (or a board's subfolder) in the OS file manager (Electron only)
async function openFolder(settings, boardId = "") {
  if (!desktopHandlers.openFolder) return { ok: false, error: "Opening the folder is only available in the desktop app." };
  const { folder: root } = configuredFolder(settings);
  let target = root;
  if (boardId) {
    const doc = whiteboard.get(boardId);
    if (doc) {
      const sub = boardSubdir(root, doc).dir;
      if (fs.existsSync(sub)) target = sub;
    }
  }
  ensureDirSafe(root, target);
  const res = await desktopHandlers.openFolder(target, root);
  if (res && typeof res === "object" && res.error) return { ok: false, error: res.error };
  return { ok: true, folder: target };
}

function status(settings) {
  const { folder, isDefault } = configuredFolder(settings);
  const wb = settings?.whiteboard || {};
  let exists = false;
  try {
    exists = fs.existsSync(folder) && fs.lstatSync(folder).isDirectory();
  } catch {}
  return {
    folder,
    defaultFolder: defaultFolder(),
    isDefault,
    exists,
    desktop: hasDesktop(),
    autoSave: wb.filesAutoSave === "manual" ? "manual" : "auto",
    formats: {
      md: wb.filesFormats?.md !== false,
      pdf: wb.filesFormats?.pdf !== false,
      png: wb.filesFormats?.png !== false,
      svg: wb.filesFormats?.svg === true,
    },
    history: ["none", "daily", "every"].includes(wb.filesHistory) ? wb.filesHistory : "daily",
    saved: listSavedBoards(settings),
  };
}

// Find a board's folder path (even before it is saved)
function whereFor(doc, settings) {
  const { folder: root } = configuredFolder(settings);
  if (!doc) return { folder: root, boardDir: root, exists: fs.existsSync(root) };
  const { dir, name } = boardSubdir(root, doc);
  return { folder: root, boardDir: dir, file: path.join(dir, `${name}.friends-board`), exists: fs.existsSync(dir) };
}

module.exports = {
  resolveDocumentsDir,
  defaultFolder,
  validateFolder,
  configuredFolder,
  safeName,
  assertInside,
  saveBoard,
  listSavedBoards,
  importBoardData,
  importBoardFile,
  pickFolder,
  openFolder,
  status,
  whereFor,
  setDesktopHandlers,
  hasDesktop,
  MAX_SINGLE_FILE,
  MAX_HISTORY_FILES,
  MAX_HISTORY_BYTES,
  _log: logger,
};
