// Whiteboard folder (1.3, B.5): XDG documents default, strict path safety, .friends-board / .md / .pdf /
// .png / .svg writers, daily & per-save history with cap, re-open, HTTP routes, and whiteboard_save_files tool.
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-wb-files-test-"));
const outDir = path.join(tempDir, "my-whiteboards");
process.env.FRIENDS_DATA_DIR = tempDir;
process.env.KEYRING_BACKEND = "file";
process.env.LOG_LEVEL = "error";

const whiteboard = require("../server/whiteboard");
const whiteboardFiles = require("../server/whiteboard-files");
const whiteboardTools = require("../server/whiteboard-tools");
const settings = require("../server/settings");
const { start, setDesktopWhiteboard } = require("../server/server");

// Minimal valid 1x1 PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("Whiteboard folder (1.3, B.5)", () => {
  let server, baseUrl, mdMod, pdfMod;

  before(async () => {
    mdMod = await import("../src/js/whiteboard/markdown.mjs");
    pdfMod = await import("../src/js/whiteboard/pdf.mjs");
    settings.patch({ whiteboard: { filesFolder: outDir, filesFormats: { md: true, pdf: true, png: true, svg: true }, filesHistory: "daily" } });
    server = start(0, "127.0.0.1");
    await new Promise((resolve) => (server.listening ? resolve() : server.on("listening", resolve)));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    setDesktopWhiteboard({});
    whiteboard.flush();
    server?.closeAllConnections?.();
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("XDG Documents resolution uses xdg-user-dir on Linux and falls back to ~/Documents", () => {
    const de = whiteboardFiles.resolveDocumentsDir({ platform: "linux", homedir: "/home/alice", run: () => "/home/alice/Dokumente\n" });
    assert.equal(de, "/home/alice/Dokumente");
    const fallback = whiteboardFiles.resolveDocumentsDir({ platform: "linux", homedir: "/home/alice", run: () => { throw new Error("no xdg"); } });
    assert.equal(fallback, "/home/alice/Documents");
    const mac = whiteboardFiles.resolveDocumentsDir({ platform: "darwin", homedir: "/Users/alice" });
    assert.equal(mac, "/Users/alice/Documents");
  });

  test("path validation blocks traversal, root, system dirs, relative paths, and symlinks", () => {
    assert.equal(whiteboardFiles.validateFolder("/").ok, false);
    assert.equal(whiteboardFiles.validateFolder("/etc/whiteboards").ok, false);
    assert.equal(whiteboardFiles.validateFolder("/usr/bin").ok, false);
    assert.equal(whiteboardFiles.validateFolder("relative/dir").ok, false);
    assert.equal(whiteboardFiles.validateFolder("/tmp/bad\0dir").ok, false);
    assert.equal(whiteboardFiles.validateFolder(outDir).ok, true);

    // Symlink target rejected
    const realTarget = path.join(tempDir, "real-dir");
    const symLink = path.join(tempDir, "sym-dir");
    fs.mkdirSync(realTarget, { recursive: true });
    fs.symlinkSync(realTarget, symLink);
    assert.equal(whiteboardFiles.validateFolder(symLink).ok, false);
    assert.throws(() => whiteboardFiles.assertInside(outDir, path.join(outDir, "..", "escape.txt")), /escapes/);
  });

  test("Markdown exporter writes YAML frontmatter, items, and connectors as lists", () => {
    const doc = {
      id: "wb_md1",
      title: "Architecture Plan",
      updatedAt: Date.UTC(2026, 11, 10, 20, 0, 0),
      pages: [
        {
          id: "p1",
          name: "Overview",
          items: [
            { id: "a", type: "shape", shapeType: "rect", label: "Client", x: 100, y: 100, width: 160, height: 80 },
            { id: "b", type: "shape", shapeType: "rect", label: "Server", x: 400, y: 100, width: 160, height: 80 },
            { id: "c", type: "shape", shapeType: "connector", from: { id: "a", port: "auto" }, to: { id: "b", port: "auto" }, label: "HTTPS" },
            { id: "s", type: "sticky", title: "Note", text: "Keep it local", color: "yellow", x: 100, y: 300, width: 200, height: 140 },
            { id: "t", type: "text", text: "Hello Obsidian", x: 100, y: 500, width: 300, height: 40 },
          ],
        },
      ],
    };
    const md = mdMod.boardToMarkdown(doc);
    assert.match(md, /^---\ntitle: "Architecture Plan"\nid: "wb_md1"\nupdated: 2026-12-10T20:00:00\.000Z\npages: 1\n---/);
    assert.match(md, /# Architecture Plan/);
    assert.match(md, /Hello Obsidian/);
    assert.match(md, /\[Sticky note\] \*\*Note:\*\* Keep it local/);
    assert.match(md, /### Connections\n- Client → Server \(HTTPS\)/);
  });

  test("PDF writer outputs a valid multi-page vector PDF 1.4 with text and paths", () => {
    const doc = {
      id: "wb_pdf1",
      title: "Sprint Review",
      pages: [
        {
          id: "p1",
          name: "Page 1",
          items: [
            { id: "t1", type: "text", text: "Roadmap Q1", x: 100, y: 80, width: 400, height: 50, fontSize: 32 },
            { id: "r1", type: "shape", shapeType: "rect", label: "Goal", fill: "#dbeafe", stroke: "#2563eb", x: 100, y: 200, width: 240, height: 120 },
            { id: "k1", type: "sticky", title: "Idea", text: "Übung macht den Meister", color: "yellow", x: 420, y: 200, width: 200, height: 140 },
          ],
        },
        {
          id: "p2",
          name: "Page 2",
          items: [
            { id: "c1", type: "checklist", title: "Tasks", items: [{ text: "Ship 1.3", checked: true }], x: 100, y: 100, width: 300, height: 160 },
          ],
        },
      ],
    };
    const bytes = pdfMod.boardToPdf(doc);
    assert.ok(bytes instanceof Uint8Array && bytes.length > 500);
    const text = Buffer.from(bytes).toString("latin1");
    assert.ok(text.startsWith("%PDF-1.4\n"));
    assert.ok(text.includes("/Count 2"));
    assert.ok(text.includes("(Roadmap Q1)"));
    assert.ok(text.includes("([x] Ship 1.3)"));
    assert.ok(text.trimEnd().endsWith("%%EOF"));
  });

  test("saves .friends-board, .md, .pdf, .png, .svg, and daily/every history; re-opens from folder", async () => {
    const b = whiteboard.create({ title: "Project Alpha", author: "user" });
    whiteboard.apply(b.id, [
      { op: "add", page: b.pages[0].id, item: { id: "txt1", type: "text", x: 120, y: 120, width: 400, height: 60, text: "Launch checklist" } },
    ], { actor: "user" });

    const saved = await whiteboardFiles.saveBoard(whiteboard.get(b.id), {
      settings: settings.get(),
      pngs: [`data:image/png;base64,${TINY_PNG.toString("base64")}`],
      now: new Date(Date.UTC(2026, 11, 10, 12, 0, 0)),
    });
    assert.equal(saved.ok, true);
    for (const f of ["Project Alpha.friends-board", "Project Alpha.md", "Project Alpha.pdf", "Project Alpha - page 1.png", "Project Alpha - page 1.svg"]) {
      assert.ok(saved.files.includes(f), `missing ${f}`);
      assert.ok(fs.existsSync(path.join(saved.boardDir, f)), `not on disk: ${f}`);
    }
    assert.equal(saved.history, "2026-12-10.friends-board");
    assert.ok(fs.existsSync(path.join(saved.boardDir, "history", "2026-12-10.friends-board")));

    // Second board with the same title gets a disambiguated subfolder
    const b2 = whiteboard.create({ title: "Project Alpha", author: "user" });
    const saved2 = await whiteboardFiles.saveBoard(whiteboard.get(b2.id), { settings: settings.get() });
    assert.notEqual(saved2.boardDir, saved.boardDir);

    // List and re-open the first board from the folder after deleting it from the store
    const listed = whiteboardFiles.listSavedBoards(settings.get());
    assert.ok(listed.some((x) => x.title === "Project Alpha"));
    whiteboard.remove(b.id);
    assert.equal(whiteboard.get(b.id), null);
    const reopened = whiteboardFiles.importBoardFile(path.join(saved.boardDir, "Project Alpha.friends-board"), { settings: settings.get() });
    assert.equal(reopened.ok, true);
    assert.equal(reopened.board.title, "Project Alpha");
    assert.ok(reopened.board.pages[0].items.some((it) => it.text === "Launch checklist"));
  });

  test("HTTP endpoints & whiteboard_save_files AI tool work in Private mode", async () => {
    const auth = require("../server/auth");
    const headers = { "Content-Type": "application/json", Origin: baseUrl, Cookie: `friends_session=${auth.getToken()}` };
    const doc = whiteboard.current();

    const saveRes = await fetch(`${baseUrl}/api/whiteboards/${doc.id}/files/save`, {
      method: "POST",
      headers,
      body: JSON.stringify({ pngs: [`data:image/png;base64,${TINY_PNG.toString("base64")}`] }),
    });
    assert.equal(saveRes.status, 200);
    const saveBody = await saveRes.json();
    assert.equal(saveBody.ok, true);

    const statusRes = await fetch(`${baseUrl}/api/whiteboards/files/status`, { headers });
    const st = await statusRes.json();
    assert.equal(st.folder, outDir);
    assert.ok(st.saved.length >= 1);

    // Invalid folder path is rejected with 400
    const badRes = await fetch(`${baseUrl}/api/whiteboards/files/folder`, { method: "POST", headers, body: JSON.stringify({ folder: "/etc/nope" }) });
    assert.equal(badRes.status, 400);

    // AI tool whiteboard_save_files works in Private mode (local files only)
    const cues = [];
    const privSettings = { ...settings.get(), privateMode: true };
    const ctx = { settings: privSettings, source: "voice", onWhiteboard: (e) => cues.push(e) };
    const rSave = await whiteboardTools.run("whiteboard_save_files", { action: "save" }, ctx);
    assert.equal(rSave.ok, true);
    assert.ok(cues.some((c) => c.type === "save_files"));

    const rWhere = await whiteboardTools.run("whiteboard_save_files", { action: "where" }, ctx);
    assert.equal(rWhere.ok, true);
    assert.equal(rWhere.folder, outDir);

    const rList = await whiteboardTools.run("whiteboard_save_files", { action: "list" }, ctx);
    assert.equal(rList.ok, true);
    assert.ok(rList.boards.length >= 1);

    const rOpen = await whiteboardTools.run("whiteboard_save_files", { action: "open", name: "Project Alpha" }, ctx);
    assert.equal(rOpen.ok, true);
    assert.equal(rOpen.title, "Project Alpha");
  });
});
