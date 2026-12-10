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
});
