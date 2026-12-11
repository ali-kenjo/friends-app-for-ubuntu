// Browser verification for Whiteboard folder (1.3, B.5) + Settings screenshots in English, German, and Arabic RTL.
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-e2e-wbfolder-"));
const outDir = path.join(tempDir, "Whiteboards");
const SHOTS = path.join(__dirname, "..", "..", "docs", "design", "screenshots", "1.3", "e2e");

describe("Whiteboard folder in the browser (1.3, B.5)", { skip: !CHROME && "no Chrome found" }, () => {
  let browser, page, server, settings, whiteboard, baseUrl;
  const problems = [];

  before(async () => {
    Object.assign(process.env, { FRIENDS_DATA_DIR: tempDir, KEYRING_BACKEND: "file", LOG_LEVEL: "error" });
    settings = require("../../server/settings");
    whiteboard = require("../../server/whiteboard");
    const s = settings.get();
    settings.set({
      ...s,
      onboarding: { done: true },
      robot: { ...s.robot, chatDock: false, quality: "low" },
      whiteboard: { ...s.whiteboard, filesFolder: outDir, filesAutoSave: "manual", filesFormats: { md: true, pdf: true, png: true, svg: true }, filesHistory: "daily" },
    });
    const doc = whiteboard.current();
    whiteboard.apply(doc.id, [
      { op: "add", page: doc.pages[0].id, item: { id: "t1", type: "text", x: 140, y: 160, width: 600, height: 80, fontSize: 40, text: "Whiteboard Folder Verification" } },
    ], { actor: "user" });
    const { start } = require("../../server/server");
    server = start(0, "127.0.0.1");
    await new Promise((resolve) => (server.listening ? resolve() : server.on("listening", resolve)));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    browser = await require("puppeteer-core").launch({
      executablePath: CHROME,
      headless: true,
      args: ["--no-sandbox", "--accept-lang=en-US,en", "--disable-gpu"],
    });
    page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 820 });
    page.on("pageerror", (err) => problems.push(err.message));
    page.on("console", (msg) => msg.type() === "error" && !/Failed to load resource|WebGL|GPU/.test(msg.text()) && problems.push(msg.text()));
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle2" });
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  after(async () => {
    await browser?.close();
    whiteboard?.flush();
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function openWhiteboardFolderSettings() {
    await page.click("#settings-btn");
    await page.waitForSelector("#tab-robot", { visible: true, timeout: 10000 });
    await page.click("#tab-robot");
    await page.waitForSelector("#subtab-rb-board", { visible: true, timeout: 10000 });
    await page.click("#subtab-rb-board");
    await page.waitForSelector("#wb-files-folder", { visible: true, timeout: 10000 });
    await page.evaluate(() => document.getElementById("wb-files-folder")?.scrollIntoView({ block: "center" }));
  }

  test("Save now writes .friends-board, .md, .pdf, rendered .png and .svg; re-open works; en/de/ar RTL screenshots", async () => {
    await openWhiteboardFolderSettings();
    await page.waitForFunction((dir) => document.getElementById("wb-files-folder")?.value === dir, { timeout: 10000 }, outDir);
    await page.click("#wb-files-save-now");
    await page.waitForFunction(() => /Saved to/.test(document.getElementById("wb-files-status")?.textContent || ""), { timeout: 15000 });

    const sub = path.join(outDir, "Main Whiteboard");
    for (const f of ["Main Whiteboard.friends-board", "Main Whiteboard.md", "Main Whiteboard.pdf", "Main Whiteboard - page 1.png", "Main Whiteboard - page 1.svg"]) {
      const full = path.join(sub, f);
      assert.ok(fs.existsSync(full), `missing ${f}`);
      assert.ok(fs.statSync(full).size > 80, `${f} is non-empty`);
    }
    assert.match(fs.readFileSync(path.join(sub, "Main Whiteboard.md"), "utf8"), /Whiteboard Folder Verification/);
    // Check PNG magic bytes rendered by the browser
    const pngHead = fs.readFileSync(path.join(sub, "Main Whiteboard - page 1.png")).subarray(0, 8);
    assert.deepEqual(pngHead, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Re-open from the saved boards dropdown
    await page.waitForFunction(() => !document.getElementById("wb-files-saved")?.disabled, { timeout: 10000 });
    await page.click("#wb-files-open-saved");
    await page.waitForFunction(() => /Opened/.test(document.getElementById("wb-files-status")?.textContent || ""), { timeout: 10000 });
    await page.screenshot({ path: path.join(SHOTS, "whiteboard-folder-en.png") });

    // German + Arabic RTL visual verification
    for (const [lang, file] of [["de", "whiteboard-folder-de.png"], ["ar", "whiteboard-folder-ar.png"]]) {
      settings.patch({ ui: { language: lang } });
      await page.reload({ waitUntil: "networkidle2" });
      await page.waitForFunction((l) => document.documentElement.lang === l, { timeout: 10000 }, lang);
      await openWhiteboardFolderSettings();
      if (lang === "ar") assert.equal(await page.evaluate(() => document.documentElement.dir), "rtl");
      await page.screenshot({ path: path.join(SHOTS, file) });
    }
    assert.deepEqual(problems, []);
  });
  test("saving another board than the one shown saves that one; an Arabic page goes into the PDF as a picture of it", async () => {
    settings.patch({ ui: { language: "en" } });
    await page.reload({ waitUntil: "networkidle2" });
    const shown = await page.evaluate(async () => (await import("/js/whiteboard/store.js")).board.doc?.id);
    const other = whiteboard.create({ title: "Weekly plan", author: "user" });
    whiteboard.apply(other.id, [{ op: "add", page: other.pages[0].id, item: { id: "ar1", type: "text", x: 140, y: 160, width: 900, height: 120, fontSize: 64, text: "خطة الأسبوع" } }]);
    assert.notEqual(other.id, shown);
    const mainPng = path.join(outDir, "Main Whiteboard", "Main Whiteboard - page 1.png");
    const mainBefore = fs.existsSync(mainPng) ? fs.statSync(mainPng).mtimeMs : 0;
    // (as the AI's whiteboard_save_files does: the page is told which board)
    const res = await page.evaluate(async (id) => (await import("/js/whiteboard/files.js")).saveBoardFiles({ id, quiet: true }), other.id);
    assert.ok(res?.ok, "saved");
    const sub = path.join(outDir, "Weekly plan");
    assert.ok(fs.existsSync(path.join(sub, "Weekly plan - page 1.png")), "its own page picture");
    assert.equal(fs.existsSync(mainPng) ? fs.statSync(mainPng).mtimeMs : 0, mainBefore, "the board shown wasn't saved instead");
    const pdf = fs.readFileSync(path.join(sub, "Weekly plan.pdf"));
    assert.match(pdf.toString("latin1"), /\/DCTDecode/, "the Arabic page is a picture in the PDF");
    // The picture itself, to look at
    const start = pdf.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
    const end = pdf.indexOf(Buffer.from("\nendstream"), start);
    fs.writeFileSync(path.join(SHOTS, "whiteboard-pdf-arabic-page.jpg"), pdf.subarray(start, end));
    assert.deepEqual(problems, []);
  });

  test("a save draws only the pages that changed and leaves unchanged pictures alone; a wrong folder is told in your language", async () => {
    const b = whiteboard.create({ title: "Draw once", author: "user" });
    whiteboard.apply(b.id, [{ op: "page_add", page: { name: "Two" } }], { actor: "user" });
    const [p1, p2] = whiteboard.get(b.id).pages;
    whiteboard.apply(b.id, [
      { op: "add", page: p1.id, item: { id: "d1", type: "text", x: 140, y: 160, width: 600, height: 80, fontSize: 40, text: "First page" } },
      { op: "add", page: p2.id, item: { id: "d2", type: "text", x: 140, y: 160, width: 600, height: 80, fontSize: 40, text: "Second page" } },
    ], { actor: "user" });
    const save = () => page.evaluate(async (id) => (await import("/js/whiteboard/files.js")).saveBoardFiles({ id, quiet: true }), b.id);
    const sub = path.join(outDir, "Draw once");
    const png = (n) => path.join(sub, `Draw once - page ${n}.png`);

    const first = await save();
    assert.ok(first?.ok, "saved");
    assert.equal(first.pagesDrawn, 2);
    const old = new Date(Date.now() - 60_000);
    for (const n of [1, 2]) fs.utimesSync(png(n), old, old);
    const stamps = [1, 2].map((n) => fs.statSync(png(n)).mtimeMs);
    const picture1 = fs.readFileSync(png(1));

    const again = await save();
    assert.equal(again.pagesDrawn, 0, "nothing changed: no page drawn again");
    assert.deepEqual([1, 2].map((n) => fs.statSync(png(n)).mtimeMs), stamps, "and no picture rewritten");

    whiteboard.apply(b.id, [{ op: "update", page: p2.id, id: "d2", set: { text: "Second page, edited" } }], { actor: "user" });
    const edited = await save();
    assert.equal(edited.pagesDrawn, 1, "only the edited page is drawn");
    assert.equal(fs.statSync(png(1)).mtimeMs, stamps[0], "page 1's picture stays as it was");
    assert.notEqual(fs.statSync(png(2)).mtimeMs, stamps[1], "page 2's picture is new");
    assert.deepEqual(fs.readFileSync(png(1)), picture1);

    // A folder path that can't be used: the reason in German
    settings.patch({ ui: { language: "de" } });
    await page.reload({ waitUntil: "networkidle2" });
    await page.waitForFunction(() => document.documentElement.lang === "de", { timeout: 10000 });
    await openWhiteboardFolderSettings();
    await page.evaluate(() => (document.getElementById("wb-files-folder").value = ""));
    await page.type("#wb-files-folder", "relative/dir");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => /vollständigen Ordnerpfad/.test(document.getElementById("wb-files-status")?.textContent || ""), { timeout: 10000 });
    assert.equal(settings.get().whiteboard.filesFolder, outDir, "the folder stays as it was");
    await page.evaluate(() => document.getElementById("wb-files-status")?.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: path.join(SHOTS, "whiteboard-folder-error-de.png") });
    settings.patch({ ui: { language: "en" } });
    assert.deepEqual(problems, []);
  });
});
