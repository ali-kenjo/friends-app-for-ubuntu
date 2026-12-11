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

// A small JPEG (16 x 10): a page picture for the PDF
const TINY_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAKABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDgKKKK+eP2E//Z";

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
  test("opening a saved board never replaces the board: the same board is shown, a copy that differs opens on its own", async () => {
    const b = whiteboard.create({ title: "Review copy", author: "user" });
    whiteboard.apply(b.id, [{ op: "add", page: whiteboard.get(b.id).pages[0].id, item: { type: "text", x: 10, y: 10, text: "First" } }], { actor: "user" });
    const saved = await whiteboardFiles.saveBoard(whiteboard.get(b.id), { settings: settings.get() });
    const file = path.join(saved.boardDir, "Review copy.friends-board");
    const same = whiteboardFiles.importBoardFile(file, { settings: settings.get() });
    assert.equal(same.board.id, b.id);
    assert.equal(same.same, true);
    // The board changes after the save: opening the older file doesn't undo that
    whiteboard.apply(b.id, [{ op: "add", page: whiteboard.get(b.id).pages[0].id, item: { type: "text", x: 10, y: 200, text: "Second" } }], { actor: "user" });
    const older = whiteboardFiles.importBoardFile(file, { settings: settings.get() });
    assert.equal(older.copy, true);
    assert.notEqual(older.board.id, b.id);
    assert.equal(whiteboard.get(b.id).pages[0].items.length, 2, "the board keeps its newer content");
    assert.equal(older.board.pages[0].items.length, 1);
  });

  test("a renamed board keeps one folder; files under its old name and pictures of pages it lost go", async () => {
    const c = whiteboard.create({ title: "Old name", author: "user" });
    whiteboard.apply(c.id, [{ op: "page_add", page: { name: "Two" } }], { actor: "user" });
    await whiteboardFiles.saveBoard(whiteboard.get(c.id), { settings: settings.get() });
    assert.ok(fs.existsSync(path.join(outDir, "Old name", "Old name - page 2.svg")));
    whiteboard.patch(c.id, { title: "New name" });
    whiteboard.apply(c.id, [{ op: "page_remove", page: whiteboard.get(c.id).pages[1].id }], { actor: "user" });
    const saved = await whiteboardFiles.saveBoard(whiteboard.get(c.id), { settings: settings.get() });
    assert.equal(saved.boardDir, path.join(outDir, "New name"));
    assert.equal(fs.existsSync(path.join(outDir, "Old name")), false, "the old folder was renamed");
    const files = fs.readdirSync(saved.boardDir);
    assert.ok(files.includes("New name.friends-board") && files.includes("New name.md") && files.includes("New name - page 1.svg"));
    assert.ok(!files.some((f) => f.startsWith("Old name")), files.join(", "));
    assert.ok(!files.includes("New name - page 2.svg"), "the removed page's picture is gone");
    // (a file of yours in there stays)
    fs.writeFileSync(path.join(saved.boardDir, "my notes.txt"), "mine");
    await whiteboardFiles.saveBoard(whiteboard.get(c.id), { settings: settings.get() });
    assert.ok(fs.existsSync(path.join(saved.boardDir, "my notes.txt")));
    assert.equal(whiteboardFiles.listSavedBoards(settings.get()).filter((x) => x.id === c.id).length, 1);
  });

  test("a stale copy left in another folder is listed once (the newest)", async () => {
    const d = whiteboard.create({ title: "Listed once", author: "user" });
    const saved = await whiteboardFiles.saveBoard(whiteboard.get(d.id), { settings: settings.get() });
    const stale = path.join(outDir, "Somewhere else");
    fs.mkdirSync(stale, { recursive: true });
    const payload = JSON.parse(fs.readFileSync(path.join(saved.boardDir, "Listed once.friends-board"), "utf8"));
    payload.board.updatedAt = 1;
    fs.writeFileSync(path.join(stale, "Listed once.friends-board"), JSON.stringify(payload));
    const hits = whiteboardFiles.listSavedBoards(settings.get()).filter((x) => x.id === d.id);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].folder, saved.boardDir);
  });

  test("a page with writing the PDF fonts can't show (Arabic, emoji) goes into the PDF as a picture of it", async () => {
    assert.equal(pdfMod.pageNeedsPicture({ items: [{ type: "text", text: "Grüße, café – “quotes” …" }] }), false);
    assert.equal(pdfMod.pageNeedsPicture({ items: [{ type: "text", text: "خطة الأسبوع" }] }), true);
    assert.equal(pdfMod.pageNeedsPicture({ items: [{ type: "sticky", text: "ok 👍" }] }), true);
    assert.equal(pdfMod.pageNeedsPicture({ name: "Привет", items: [] }), true);
    assert.equal(pdfMod.pageNeedsPicture({ items: [{ id: "ünïcode-id", type: "text", text: "plain" }] }), false);
    const e = whiteboard.create({ title: "خطة", author: "user" });
    whiteboard.apply(e.id, [{ op: "add", page: whiteboard.get(e.id).pages[0].id, item: { type: "text", x: 10, y: 10, text: "خطة الأسبوع" } }], { actor: "user" });
    const saved = await whiteboardFiles.saveBoard(whiteboard.get(e.id), { settings: settings.get(), pdfPictures: [TINY_JPEG] });
    const pdf = fs.readFileSync(path.join(saved.boardDir, "خطة.pdf"));
    const text = pdf.toString("latin1");
    assert.match(text, /\/Subtype \/Image \/Width 16 \/Height 10 .*\/DCTDecode/);
    assert.match(text, /\/Im0 Do/);
    assert.ok(pdf.includes(Buffer.from(TINY_JPEG.split(",")[1], "base64")), "the picture's bytes as they are");
    assert.match(text, /\/Title <FEFF/, "the title in Unicode");
    // Something that isn't a JPEG is ignored: the page is drawn as before
    const again = await whiteboardFiles.saveBoard(whiteboard.get(e.id), { settings: settings.get(), pdfPictures: [`data:image/jpeg;base64,${TINY_PNG.toString("base64")}`] });
    assert.doesNotMatch(fs.readFileSync(path.join(again.boardDir, "خطة.pdf")).toString("latin1"), /DCTDecode/);
  });

  test("on the PDF's text pages, pictures and diagrams are pictures in their boxes and the text stays text", async () => {
    const b = whiteboard.create({ title: "Art and text", author: "user" });
    const pg = b.pages[0].id;
    whiteboard.apply(b.id, [
      { op: "add", page: pg, item: { id: "t1", type: "text", x: 100, y: 60, width: 500, height: 60, text: "Quarterly plan" } },
      { op: "add", page: pg, item: { id: "i1", type: "image", src: TINY_JPEG, x: 100, y: 200, width: 480, height: 300, caption: "Our office" } },
      { op: "add", page: pg, item: { id: "d1", type: "diagram", syntax: "mermaid", code: "pie title Pets", x: 800, y: 200, width: 600, height: 400 } },
      { op: "add", page: pg, item: { id: "i2", type: "image", src: TINY_JPEG, x: 100, y: 600, width: 300, height: 200 } },
    ], { actor: "user" });
    const saved = await whiteboardFiles.saveBoard(whiteboard.get(b.id), {
      settings: settings.get(),
      // (i2 sent as a PNG, not a JPEG, and an item the page doesn't have: both ignored)
      pdfArt: [{ i1: TINY_JPEG, d1: TINY_JPEG, i2: `data:image/png;base64,${TINY_PNG.toString("base64")}`, nope: TINY_JPEG }],
    });
    const pdf = fs.readFileSync(path.join(saved.boardDir, "Art and text.pdf"));
    const text = pdf.toString("latin1");
    assert.match(text, /\/XObject << \/A1 \d+ 0 R \/A2 \d+ 0 R >>/, "two pictures in the page's resources");
    assert.doesNotMatch(text, /\/A3 /);
    // i1 fills its box (480 x 300 on the board → points), at its place
    const S = 792 / 1600;
    const r = (v) => Math.round(v * 100) / 100;
    assert.ok(text.includes(`q ${r(480 * S)} 0 0 ${r(300 * S)} ${r(100 * S)} ${r(495 - 500 * S)} cm /A1 Do Q`), "the picture in its box");
    assert.match(text, /cm \/A2 Do Q/, "the diagram too");
    assert.ok(text.includes("(Quarterly plan)"), "the text is still text");
    assert.ok(text.includes("(Our office)"), "the caption under the picture, as text");
    assert.ok(!text.includes("Diagram (mermaid)"), "no placeholder for the drawn diagram");
    assert.equal((text.match(/\(Image\)/g) || []).length, 1, "the picture without a usable JPEG keeps its labelled box");
    const jpegBytes = Buffer.from(TINY_JPEG.split(",")[1], "base64");
    assert.equal(text.split(jpegBytes.toString("latin1")).length - 1, 2, "each picture's bytes once");
  });

  test("the AI's folder tool: not offered or used where the board is kept from it; opening needs a board it may draw on", async () => {
    const withheld = whiteboardTools.declarations(settings.get(), { withhold: true }).map((t) => t.name);
    assert.ok(!withheld.includes("whiteboard_save_files"));
    const kept = await whiteboardTools.run("whiteboard_save_files", { action: "list" }, { settings: settings.get(), withhold: true });
    assert.ok(kept.error);
    const userOnly = { ...settings.get(), whiteboard: { ...settings.get().whiteboard, collaborationMode: "user_only" } };
    const before = whiteboard.current();
    const r = await whiteboardTools.run("whiteboard_save_files", { action: "open", name: "Review copy" }, { settings: userOnly });
    assert.ok(r.error);
    assert.equal(whiteboard.current().id, before.id, "nothing was opened");
    // Saving and looking where are still fine there
    assert.equal((await whiteboardTools.run("whiteboard_save_files", { action: "where" }, { settings: userOnly })).ok, true);
  });

  test("saving again leaves files whose content didn't change as they are (auto-save doesn't rewrite every page)", async () => {
    const b = whiteboard.create({ title: "Steady board", author: "user" });
    whiteboard.apply(b.id, [{ op: "page_add", page: { name: "Two" } }], { actor: "user" });
    const png = (n) => `data:image/png;base64,${Buffer.concat([TINY_PNG, Buffer.from([n])]).toString("base64")}`;
    const first = await whiteboardFiles.saveBoard(whiteboard.get(b.id), { settings: settings.get(), pngs: [png(1), png(2)] });
    const file = (f) => path.join(first.boardDir, f);
    const stamp = (f) => fs.statSync(file(f)).mtimeMs;
    const old = new Date(Date.now() - 60_000);
    for (const f of ["Steady board - page 1.png", "Steady board - page 2.png", "Steady board - page 1.svg", "Steady board.md"]) fs.utimesSync(file(f), old, old);
    const before = Object.fromEntries(["Steady board - page 1.png", "Steady board - page 2.png", "Steady board - page 1.svg", "Steady board.md"].map((f) => [f, stamp(f)]));

    // Page 2's picture changed, nothing else
    const second = await whiteboardFiles.saveBoard(whiteboard.get(b.id), { settings: settings.get(), pngs: [png(1), png(9)] });
    assert.equal(stamp("Steady board - page 1.png"), before["Steady board - page 1.png"], "page 1's unchanged picture isn't rewritten");
    assert.equal(stamp("Steady board - page 1.svg"), before["Steady board - page 1.svg"]);
    assert.equal(stamp("Steady board.md"), before["Steady board.md"]);
    assert.notEqual(stamp("Steady board - page 2.png"), before["Steady board - page 2.png"], "the changed one is");
    assert.deepEqual(fs.readFileSync(file("Steady board - page 2.png")), Buffer.from(png(9).split(",")[1], "base64"));
    assert.ok(second.files.includes("Steady board - page 1.png"), "still listed as the board's files");
  });

  test("what the folder tells you is in the app's language, the folder picker's title too", async () => {
    const was = settings.get().ui.language;
    settings.patch({ ui: { language: "de" } });
    try {
      assert.equal(whiteboardFiles.validateFolder("relative/dir").error, "Bitte gib einen vollständigen Ordnerpfad ein (zum Beispiel ~/Dokumente/Friends/Whiteboards).");
      assert.equal(whiteboardFiles.validateFolder("/etc/boards").error, "Dieser Systemordner kann nicht für Tafeln verwendet werden.");
      assert.throws(() => whiteboardFiles.importBoardData({ nope: true }), /Diese Datei sieht nicht nach einer Friends-Tafel aus/);
      const notJson = path.join(outDir, "broken.friends-board");
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(notJson, "not json");
      assert.throws(() => whiteboardFiles.importBoardFile(notJson, { settings: settings.get() }), /Diese Datei sieht nicht nach einer Friends-Tafel aus/);
      fs.rmSync(notJson);

      setDesktopWhiteboard({});
      assert.equal((await whiteboardFiles.pickFolder(settings.get())).error, "Die Ordnerauswahl gibt es nur in der Desktop-App.");
      let asked = null;
      setDesktopWhiteboard({ pickFolder: async (current, opts) => ((asked = opts), null), openFolder: async () => ({ error: "Failed to open path" }) });
      assert.equal((await whiteboardFiles.pickFolder(settings.get())).cancelled, true);
      assert.equal(asked?.title, "Tafel-Ordner wählen");
      // The desktop's own reason (English, from the system) is logged; you get a sentence in your language
      assert.equal((await whiteboardFiles.openFolder(settings.get())).error, "Der Ordner konnte nicht geöffnet werden.");

      settings.patch({ ui: { language: "ar" } });
      assert.equal(whiteboardFiles.validateFolder("/").error, "لا يمكن استخدام المجلد الجذر.");
      await whiteboardFiles.pickFolder(settings.get());
      assert.equal(asked?.title, "اختر مجلد اللوح الأبيض");
    } finally {
      setDesktopWhiteboard({});
      settings.patch({ ui: { language: was } });
    }
  });
});
