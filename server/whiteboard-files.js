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
// What it tells a person (errors, the folder picker's title) is in the app's language: say() (server/say.js).
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const config = require("./config");
const whiteboard = require("./whiteboard");
const logger = require("./logger");
const { say } = require("./say");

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
  if (typeof raw !== "string") return { ok: false, error: say("Please enter a folder path.") };
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || trimmed.includes("\0")) return { ok: false, error: say("That folder path isn't valid.") };
  const expanded = trimmed === "~" ? homedir : trimmed.startsWith("~/") || trimmed.startsWith("~\\") ? path.join(homedir, trimmed.slice(2)) : trimmed;
  if (!path.isAbsolute(expanded)) return { ok: false, error: say("Please enter a full folder path (for example ~/Documents/Friends/Whiteboards).") };
  const resolved = path.resolve(expanded);
  const parsed = path.parse(resolved);
  if (resolved === parsed.root) return { ok: false, error: say("Can't use the root folder.") };
  const lower = resolved.toLowerCase();
  for (const bad of FORBIDDEN_ROOTS) {
    if (lower === bad || lower.startsWith(bad + path.sep) || lower.startsWith(bad + "/")) {
      return { ok: false, error: say("That system folder can't be used for whiteboards.") };
    }
  }
  // Never allow any existing component of the path to be a symlink
  let cur = parsed.root;
  const parts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) return { ok: false, error: say("Symlinks aren't allowed in the whiteboard folder path.") };
      if (!st.isDirectory()) return { ok: false, error: say("A file already exists at that path.") };
    } catch (err) {
      if (err.code === "ENOENT") break; // not created yet: fine
      return { ok: false, error: say("Couldn't check that folder.") };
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
  if (t !== r && !t.startsWith(r + path.sep)) throw new Error(say("Path escapes the whiteboard folder."));
  let cur = r;
  const rel = path.relative(r, t);
  const parts = rel ? rel.split(path.sep).filter(Boolean) : [];
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) throw new Error(say("Symlinks aren't allowed inside the whiteboard folder."));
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
  if (fs.lstatSync(r).isSymbolicLink()) throw new Error(say("Symlinks aren't allowed in the whiteboard folder."));
  let cur = r;
  const rel = path.relative(r, target);
  for (const part of rel ? rel.split(path.sep).filter(Boolean) : []) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(say("Refusing to write through a symlink or non-directory."));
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
  if (buf.length > MAX_SINGLE_FILE) throw new Error(say("File exceeds the size limit."));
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

// Writes a file only when what's in it changes: auto-save runs after every edit, and rewriting a board's unchanged
// pictures each time would wear the disk and make sync tools (Nextcloud, Syncthing…) copy them again and again
function writeIfChanged(root, filePath, data) {
  const target = assertInside(root, filePath);
  const buf = Buffer.isBuffer(data) ? data : data instanceof Uint8Array ? Buffer.from(data) : Buffer.from(String(data), "utf8");
  try {
    const st = fs.lstatSync(target);
    if (st.isFile() && st.size === buf.length && fs.readFileSync(target).equals(buf)) return target;
  } catch {}
  return atomicWrite(root, target, buf);
}

// Which boards a folder holds: "missing" (no such folder), "none" (a folder without a board), "mine" (this board's),
// "other" (another board's)
function boardIdsIn(dir) {
  const out = [];
  let files;
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return null;
    files = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const f of files) {
    if (!f.isFile() || f.isSymbolicLink() || !f.name.endsWith(".friends-board")) continue;
    try {
      const full = path.join(dir, f.name);
      if (fs.statSync(full).size > MAX_IMPORT_FILE) continue;
      const raw = JSON.parse(fs.readFileSync(full, "utf8"));
      const id = raw?.board?.id || raw?.id;
      if (id) out.push({ id, base: f.name.slice(0, -".friends-board".length) });
    } catch {}
  }
  return out;
}
function ownerOf(dir, id) {
  const found = boardIdsIn(dir);
  if (!found) return "missing";
  if (!found.length) return "none";
  return found.some((b) => b.id === id) ? "mine" : "other";
}

// Where each board was saved last (board id → folder), checked before it's used; filled by saves and listings
const knownDirs = new Map();

// A board's folder from before (its title changed since): { dir, base } or null
function findBoardDir(root, id) {
  const known = knownDirs.get(id);
  if (known && path.dirname(known) === path.resolve(root)) {
    const hit = (boardIdsIn(known) || []).find((b) => b.id === id);
    if (hit) return { dir: known, base: hit.base };
  }
  let dirs = [];
  try {
    if (fs.lstatSync(root).isSymbolicLink()) return null;
    dirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const d of dirs) {
    if (!d.isDirectory() || d.isSymbolicLink()) continue;
    const dir = path.join(root, d.name);
    for (const b of boardIdsIn(dir) || []) {
      if (!knownDirs.has(b.id)) knownDirs.set(b.id, dir);
      if (b.id === id) return { dir, base: b.base };
    }
  }
  return null;
}

// A board's subfolder under root, named after its title (with a short id when another board has that name).
// A board keeps one folder: when its title changed, its old folder is found by id and (with move) renamed.
// Returns { dir, name, oldBase } (oldBase: the file names it had before, to tidy up after saving).
function boardSubdir(root, doc, { move = false } = {}) {
  const base = safeName(doc.title, "Whiteboard");
  const suffix = String(doc.id || "board").replace(/[^\w-]/g, "").slice(-6) || "2";
  const plain = path.join(root, base);
  const suffixed = path.join(root, `${base} (${suffix})`);
  for (const dir of [plain, suffixed]) if (ownerOf(dir, doc.id) === "mine") return { dir, name: base, oldBase: oldBaseIn(dir, doc.id, base) };
  const free = (dir) => ["missing", "none"].includes(ownerOf(dir, doc.id));
  const want = free(plain) ? plain : suffixed;
  const old = findBoardDir(root, doc.id);
  if (!old) return { dir: want, name: base, oldBase: null };
  if (move && !fs.existsSync(want)) {
    assertInside(root, old.dir);
    assertInside(root, want);
    fs.renameSync(old.dir, want);
    knownDirs.set(doc.id, want);
    return { dir: want, name: base, oldBase: old.base };
  }
  // (the new name is taken by a folder of yours: it stays in its folder, with the new file names)
  return { dir: old.dir, name: base, oldBase: old.base };
}
function oldBaseIn(dir, id, base) {
  const hit = (boardIdsIn(dir) || []).find((b) => b.id === id && b.base !== base);
  return hit ? hit.base : null;
}

// After a save: the files this board had under its old name, and pictures of pages it no longer has, go
// (only the names Friends writes, only plain files inside the board's folder)
function removeStale(root, boardDir, { name, oldBase, pages }) {
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const own = (base) => new RegExp(`^${esc(base)}(\\.friends-board|\\.md|\\.pdf| - page (\\d+)\\.(png|svg))$`);
  const oldRe = oldBase && oldBase !== name ? own(oldBase) : null;
  const newRe = own(name);
  let files = [];
  try {
    files = fs.readdirSync(boardDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const removed = [];
  for (const f of files) {
    if (!f.isFile() || f.isSymbolicLink()) continue;
    const mine = newRe.exec(f.name);
    const stale = (oldRe && oldRe.test(f.name)) || (mine && mine[2] && Number(mine[2]) > pages);
    if (!stale) continue;
    try {
      fs.rmSync(assertInside(root, path.join(boardDir, f.name)), { force: true });
      removed.push(f.name);
    } catch {}
  }
  return removed;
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

// A JPEG picture of a page for the PDF: { data, width, height, components } (null: not a usable JPEG)
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
function decodeJpeg(item) {
  if (!item || typeof item !== "string") return null;
  const b64 = item.replace(/^data:image\/jpeg;base64,/, "");
  if (b64.length > MAX_SINGLE_FILE * 1.4) return null;
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 64 || buf.length > MAX_SINGLE_FILE || !buf.subarray(0, 3).equals(JPEG_MAGIC)) return null;
  // Its size and colours from the frame header (SOF0…SOF15, not DHT/JPG/DAC)
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      const components = buf[i + 9];
      if (!width || !height || width > 8192 || height > 8192 || ![1, 3].includes(components)) return null;
      return { data: new Uint8Array(buf), width, height, components };
    }
    i += 2 + len;
  }
  return null;
}

// The pictures of a page's pictures and diagrams for the PDF's text pages: { [item id]: JPEG } (only items of the page
// that are pictures or diagrams, at most 60), or null
const MAX_ART_PER_PAGE = 60;
function decodeArt(raw, page) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const items = new Map((page?.items || []).filter((it) => it?.type === "image" || it?.type === "diagram").map((it) => [String(it.id), it]));
  const out = {};
  let count = 0;
  for (const [id, value] of Object.entries(raw)) {
    if (count >= MAX_ART_PER_PAGE) break;
    if (!items.has(id)) continue;
    const jpeg = decodeJpeg(value);
    if (!jpeg) continue;
    out[id] = jpeg;
    count++;
  }
  return count ? out : null;
}

// Save a board to its subfolder under the configured folder
async function saveBoard(doc, { settings, pngs = [], pdfPictures = [], pdfArt = [], now = new Date() } = {}) {
  if (!doc || !doc.id) throw new Error(say("Whiteboard not found."));
  const wb = settings?.whiteboard || {};
  const { folder: root } = configuredFolder(settings);
  const formats = {
    md: wb.filesFormats?.md !== false,
    pdf: wb.filesFormats?.pdf !== false,
    png: wb.filesFormats?.png !== false,
    svg: wb.filesFormats?.svg === true,
  };
  const historyMode = ["none", "daily", "every"].includes(wb.filesHistory) ? wb.filesHistory : "daily";
  const { dir: boardDir, name, oldBase } = boardSubdir(root, doc, { move: true });
  ensureDirSafe(root, boardDir);
  knownDirs.set(doc.id, boardDir);

  const { md, pdf, render } = await loadEsm();
  const savedAt = now.toISOString();
  const written = [];

  // 1. .friends-board (always written; re-openable)
  const boardPayload = JSON.stringify({ format: "friends-board", version: 1, savedAt, board: doc }, null, 2);
  written.push(atomicWrite(root, path.join(boardDir, `${name}.friends-board`), boardPayload));

  // 2. .md (YAML frontmatter + Markdown)
  if (formats.md) {
    written.push(writeIfChanged(root, path.join(boardDir, `${name}.md`), md.boardToMarkdown(doc)));
  }

  // 3. .pdf (real multi-page vector PDF; a page with writing its fonts can't show, like Arabic, is a picture of the
  // page when the page sent one: pdf.mjs pageNeedsPicture; on the other pages, the pictures and diagrams the page drew)
  if (formats.pdf) {
    const pictures = (doc.pages || []).map((_, i) => decodeJpeg(Array.isArray(pdfPictures) ? pdfPictures[i] : null));
    const art = (doc.pages || []).map((pg, i) => decodeArt(Array.isArray(pdfArt) ? pdfArt[i] : null, pg));
    written.push(atomicWrite(root, path.join(boardDir, `${name}.pdf`), pdf.boardToPdf(doc, { theme: "classic", pictures, art })));
  }

  // 4. PNG per page (when rendered by the page and supplied)
  if (formats.png && Array.isArray(pngs) && pngs.length) {
    pngs.slice(0, Math.min(50, (doc.pages || []).length || 1)).forEach((raw, idx) => {
      const buf = decodePng(raw);
      if (buf) written.push(writeIfChanged(root, path.join(boardDir, `${name} - page ${idx + 1}.png`), buf));
    });
  }

  // 5. Optional SVG per page
  if (formats.svg) {
    (doc.pages || []).slice(0, 50).forEach((pg, idx) => {
      const svg = render.toSVG(pg, { theme: "classic", title: doc.title });
      written.push(writeIfChanged(root, path.join(boardDir, `${name} - page ${idx + 1}.svg`), svg));
    });
  }

  // 6. Optional history snapshot
  const histFile = writeHistory(root, boardDir, boardPayload, historyMode, now);

  // 7. Its files under an old title, and pictures of pages that are gone
  removeStale(root, boardDir, { name, oldBase, pages: (doc.pages || []).length || 1 });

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
  // One entry per board, its newest copy (a folder left from before can hold an older one)
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const seen = new Set();
  return out.filter((b) => {
    if (!b.id) return true;
    if (seen.has(b.id)) return false;
    seen.add(b.id);
    if (b.folder !== root) knownDirs.set(b.id, b.folder);
    return true;
  });
}

// Import a .friends-board JSON payload into the whiteboard store and make it the active board
function importBoardData(raw) {
  const payload = typeof raw === "string" ? JSON.parse(raw) : raw;
  const doc = payload?.board && typeof payload.board === "object" ? payload.board : payload;
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.pages)) {
    throw new Error(say("That file doesn't look like a Friends whiteboard."));
  }
  // The same board, unchanged since the file was saved: it's just shown. Anything else (another board, or this board
  // with other content: an older copy, a history snapshot) opens as a board of its own; a board is never replaced.
  const existing = doc.id && /^[\w-]{1,64}$/.test(doc.id) ? whiteboard.get(doc.id) : null;
  if (existing && JSON.stringify(existing.pages) === JSON.stringify(doc.pages)) {
    whiteboard.setCurrent(existing.id);
    return { ok: true, board: existing, same: true };
  }
  const created = whiteboard.create({ title: doc.title || say("Imported whiteboard"), author: "user" });
  const saved = whiteboard.save(created.id, { ...doc, id: created.id });
  whiteboard.setCurrent(saved.id);
  return { ok: true, board: saved, copy: Boolean(existing) };
}

// Import a .friends-board file from disk (inside the configured folder unless allowOutside is explicitly true for OS file-open)
function importBoardFile(filePath, { settings, allowOutside = false } = {}) {
  if (typeof filePath !== "string" || !filePath.trim() || filePath.includes("\0")) {
    throw new Error(say("That file path isn't valid."));
  }
  const resolved = path.resolve(filePath.trim());
  if (!resolved.endsWith(".friends-board")) throw new Error(say("Only .friends-board files can be opened here."));
  if (!allowOutside) {
    const { folder: root } = configuredFolder(settings);
    assertInside(root, resolved);
  }
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(say("Can't open that file."));
  if (st.size > MAX_IMPORT_FILE) throw new Error(say("That whiteboard file is too large."));
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(resolved, "utf8"));
  } catch {
    throw new Error(say("That file doesn't look like a Friends whiteboard."));
  }
  return importBoardData(raw);
}

// Pick a new folder through Electron's native folder picker
async function pickFolder(settings) {
  if (!desktopHandlers.pickFolder) return { ok: false, error: say("Folder picker is only available in the desktop app.") };
  const { folder: current } = configuredFolder(settings);
  const picked = await desktopHandlers.pickFolder(current, { title: say("Choose whiteboard folder") });
  if (!picked) return { ok: true, cancelled: true };
  const v = validateFolder(picked);
  if (!v.ok) return { ok: false, error: v.error };
  return { ok: true, folder: v.path };
}

// Open the whiteboard folder (or a board's subfolder) in the OS file manager (Electron only)
async function openFolder(settings, boardId = "") {
  if (!desktopHandlers.openFolder) return { ok: false, error: say("Opening the folder is only available in the desktop app.") };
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
  if (res && typeof res === "object" && res.error) {
    logger.warn("Whiteboard folder: couldn't open it:", res.error);
    return { ok: false, error: say("Couldn't open the folder.") };
  }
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
