// Browser verification for Whiteboard folder (1.3, B.5) + Settings screenshots in English, German, and Arabic RTL.
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// GitHub's runners draw software WebGL far slower than a laptop (and some runs twice as slow as others): every wait
// there is three times as long. What the tests check doesn't change.
const T = (ms) => ms * (process.env.CI ? 3 : 1);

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
      // (software WebGL, as GitHub's Chrome has: the 3D robot's preview is then drawn in Settings, as on a real computer)
      args: ["--no-sandbox", "--accept-lang=en-US,en", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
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
    await page.waitForSelector("#tab-robot", { visible: true, timeout: T(10000) });
    await page.click("#tab-robot");
    await page.waitForSelector("#subtab-rb-board", { visible: true, timeout: T(10000) });
    await page.click("#subtab-rb-board");
    await page.waitForSelector("#wb-files-folder", { visible: true, timeout: T(10000) });
    await page.evaluate(() => document.getElementById("wb-files-folder")?.scrollIntoView({ block: "center" }));
  }

  test("Save now writes .friends-board, .md, .pdf, rendered .png and .svg; re-open works; en/de/ar RTL screenshots", async () => {
    await openWhiteboardFolderSettings();
    await page.waitForFunction((dir) => document.getElementById("wb-files-folder")?.value === dir, { timeout: T(10000) }, outDir);
    // (the row settles first: the status that just came in hides Open folder and renames Change…, which moves the button)
    await page.waitForFunction(() => {
      const r = document.getElementById("wb-files-save-now").getBoundingClientRect();
      const at = `${Math.round(r.x)},${Math.round(r.y)}`;
      const same = window.__saveNowAt === at;
      window.__saveNowAt = at;
      return same;
    }, { polling: 200, timeout: T(10000) });
    await page.click("#wb-files-save-now");
    await page.waitForFunction(() => /Saved to/.test(document.getElementById("wb-files-status")?.textContent || ""), { timeout: T(15000) }).catch(async (err) => {
      // What the page shows and has, to tell why (a click that missed, a save that failed, another board)
      const seen = await page.evaluate(async () => {
        const btn = document.getElementById("wb-files-save-now").getBoundingClientRect();
        const under = document.elementFromPoint(btn.x + btn.width / 2, btn.y + btn.height / 2);
        return {
          status: document.getElementById("wb-files-status")?.textContent,
          under: under ? `${under.tagName}#${under.id}.${under.className}` : null,
          shown: (await import("/js/whiteboard/store.js")).board.doc?.id,
          server: (await (await fetch("/api/whiteboards/current")).json()).id,
        };
      });
      throw new Error(`${err.message}; ${JSON.stringify(seen)}; problems: ${JSON.stringify(problems)}`);
    });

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
    await page.waitForFunction(() => !document.getElementById("wb-files-saved")?.disabled, { timeout: T(10000) });
    await page.click("#wb-files-open-saved");
    await page.waitForFunction(() => /Opened/.test(document.getElementById("wb-files-status")?.textContent || ""), { timeout: T(10000) });
    await page.screenshot({ path: path.join(SHOTS, "whiteboard-folder-en.png") });

    // German + Arabic RTL visual verification
    for (const [lang, file] of [["de", "whiteboard-folder-de.png"], ["ar", "whiteboard-folder-ar.png"]]) {
      settings.patch({ ui: { language: lang } });
      await page.reload({ waitUntil: "networkidle2" });
      await page.waitForFunction((l) => document.documentElement.lang === l, { timeout: T(10000) }, lang);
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
    await page.waitForFunction(() => document.documentElement.lang === "de", { timeout: T(10000) });
    await openWhiteboardFolderSettings();
    await page.evaluate(() => (document.getElementById("wb-files-folder").value = ""));
    await page.type("#wb-files-folder", "relative/dir");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => /vollständigen Ordnerpfad/.test(document.getElementById("wb-files-status")?.textContent || ""), { timeout: T(10000) });
    assert.equal(settings.get().whiteboard.filesFolder, outDir, "the folder stays as it was");
    await page.evaluate(() => document.getElementById("wb-files-status")?.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: path.join(SHOTS, "whiteboard-folder-error-de.png") });
    settings.patch({ ui: { language: "en" } });
    assert.deepEqual(problems, []);
  });

  test("the page pictures show the board's pictures and diagrams, not placeholders", async () => {
    await page.reload({ waitUntil: "networkidle2" });
    // A red picture (made in the page) and a Mermaid pie chart
    const red = await page.evaluate(() => {
      const c = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
      const g = c.getContext("2d");
      g.fillStyle = "#e01010";
      g.fillRect(0, 0, 60, 40);
      return c.toDataURL("image/png");
    });
    const b = whiteboard.create({ title: "With art", author: "user" });
    const IMG = { x: 120, y: 140, width: 480, height: 320 };
    const DIA = { x: 820, y: 140, width: 640, height: 480 };
    whiteboard.apply(b.id, [
      { op: "add", page: b.pages[0].id, item: { id: "img1", type: "image", src: red, fit: "cover", ...IMG } },
      { op: "add", page: b.pages[0].id, item: { id: "dia1", type: "diagram", syntax: "mermaid", code: 'pie title Pets\n  "Dogs" : 60\n  "Cats" : 40', ...DIA } },
    ], { actor: "user" });
    assert.ok(whiteboard.get(b.id).pages[0].items.find((it) => it.id === "img1")?.src, "the picture was kept");

    const res = await page.evaluate(async (id) => (await import("/js/whiteboard/files.js")).saveBoardFiles({ id, quiet: true }), b.id);
    assert.ok(res?.ok, "saved");
    const pngFile = path.join(outDir, "With art", "With art - page 1.png");
    const saved = fs.readFileSync(pngFile);
    fs.copyFileSync(pngFile, path.join(SHOTS, "whiteboard-page-picture-art.png"));

    // The saved picture against the page drawn the old way (no pictures or diagrams loaded): both areas must differ
    const check = await page.evaluate(
      async ({ data, doc, IMG, DIA }) => {
        const { renderPageTo } = await import("/js/whiteboard/render.mjs");
        const img = new Image();
        await new Promise((resolve, reject) => ((img.onload = resolve), (img.onerror = reject), (img.src = data)));
        const a = Object.assign(document.createElement("canvas"), { width: 1600, height: 1000 });
        a.getContext("2d").drawImage(img, 0, 0);
        const b = Object.assign(document.createElement("canvas"), { width: 1600, height: 1000 });
        renderPageTo(b, doc.pages[0], { region: { x: 0, y: 0, width: 1600, height: 1000 }, theme: "classic", pattern: "none", background: true });
        const diff = (r) => {
          const pa = a.getContext("2d").getImageData(r.x, r.y, r.width, r.height).data;
          const pb = b.getContext("2d").getImageData(r.x, r.y, r.width, r.height).data;
          let sum = 0;
          for (let i = 0; i < pa.length; i += 4) sum += Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
          return sum / (pa.length / 4) / 3;
        };
        const mid = a.getContext("2d").getImageData(IMG.x + IMG.width / 2, IMG.y + IMG.height / 2, 1, 1).data;
        return { image: diff(IMG), diagram: diff(DIA), mid: [...mid.slice(0, 3)] };
      },
      { data: `data:image/png;base64,${saved.toString("base64")}`, doc: whiteboard.get(b.id), IMG, DIA },
    );
    assert.ok(check.mid[0] > 180 && check.mid[1] < 70 && check.mid[2] < 70, `the picture is red in the saved page, got ${check.mid}`);
    assert.ok(check.image > 40, `the picture area isn't the placeholder (difference ${check.image.toFixed(1)})`);
    assert.ok(check.diagram > 8, `the diagram area isn't the placeholder (difference ${check.diagram.toFixed(1)})`);

    // The PDF: this page has only Latin text, so it stays a text page, with the picture and the diagram in their boxes
    const pdfFile = path.join(outDir, "With art", "With art.pdf");
    const pdf = fs.readFileSync(pdfFile).toString("latin1");
    assert.match(pdf, /\/XObject << \/A1 \d+ 0 R \/A2 \d+ 0 R >>/, "the picture and the diagram, each a picture of its own");
    assert.ok(!pdf.includes("Diagram (mermaid)") && !pdf.includes("(Image)"), "no placeholders");
    assert.ok(res.artDrawn >= 2);
    // Drawn by poppler (when it's installed), to look at and to check the picture is where it belongs
    const pdftoppm = ["/usr/bin/pdftoppm", "/usr/local/bin/pdftoppm"].find((p) => fs.existsSync(p));
    if (pdftoppm) {
      const out = path.join(tempDir, "with-art");
      require("node:child_process").execFileSync(pdftoppm, ["-png", "-r", "144", "-f", "1", "-l", "1", "-singlefile", pdfFile, out]);
      fs.copyFileSync(`${out}.png`, path.join(SHOTS, "whiteboard-pdf-art-page.png"));
      const px = await page.evaluate(async (data, x, y) => {
        const img = new Image();
        await new Promise((resolve, reject) => ((img.onload = resolve), (img.onerror = reject), (img.src = data)));
        const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
        c.getContext("2d").drawImage(img, 0, 0);
        return [...c.getContext("2d").getImageData(Math.round(x * img.width), Math.round(y * img.height), 1, 1).data.slice(0, 3)];
      }, `data:image/png;base64,${fs.readFileSync(`${out}.png`).toString("base64")}`, (IMG.x + IMG.width / 2) / 1600, (IMG.y + IMG.height / 2) / 1000);
      assert.ok(px[0] > 180 && px[1] < 70 && px[2] < 70, `the picture is red in the PDF, got ${px}`);
    }
    assert.deepEqual(problems, []);
  });
});
