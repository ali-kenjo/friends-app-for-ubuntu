// End-to-end: the real page in a real Chrome, against the real helper and a fake
// cloud AI. Skipped when no Chrome is found (set CHROME_PATH to point at one).
//   npm run test:e2e
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fakeOpenai = require("../helpers/fake-openai");

const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-e2e-"));
process.env.FRIENDS_DATA_DIR = tempDir;
process.env.KEYRING_BACKEND = "file";
process.env.LOG_LEVEL = "error";
delete process.env.GEMINI_API_KEY;

describe("The page in Chrome", { skip: !CHROME && "no Chrome found" }, () => {
  const cloud = fakeOpenai.create({ keys: ["good-key"], models: ["cloud-tiny"] });
  cloud.behave.text = "Hello from the cloud model.";
  let browser;
  let page;
  let server;
  let base;
  const external = [];
  const problems = [];

  before(async () => {
    await cloud.start();
    const { start } = require("../../server/server");
    server = start(0, "127.0.0.1");
    await new Promise((resolve) => (server.listening ? resolve() : server.on("listening", resolve)));
    base = `http://127.0.0.1:${server.address().port}`;

    const puppeteer = require("puppeteer-core");
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--accept-lang=en-US,en", "--disable-gpu", "--use-gl=swiftshader"] });
    page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] }));
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (!["127.0.0.1", "localhost"].includes(url.hostname) && !["data:", "blob:", "about:"].includes(url.protocol)) {
        external.push(req.url());
        return req.abort();
      }
      req.continue();
    });
    page.on("pageerror", (err) => problems.push(`page error: ${err.message}`));
    page.on("console", (msg) => msg.type() === "error" && !/Failed to load resource/.test(msg.text()) && problems.push(`console: ${msg.text()}`));
    await page.goto(base, { waitUntil: "networkidle2" });
  });

  after(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
    await cloud.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const openAiControl = async (section = "ais") => {
    await page.evaluate(() => {
      document.getElementById("settings-btn")?.click();
      document.querySelector('.modal-nav .tab[data-tab="ai-control"]')?.click();
    });
    await page.evaluate((name) => document.querySelector(`.subtab[data-subtab="${name}"]`).click(), section);
    await page.waitForSelector(`#subpane-${section}`, { visible: true });
  };

  test("starts offline: it asks no other website for anything, and has no errors", () => {
    assert.deepStrictEqual(external, []);
    assert.deepStrictEqual(problems, []);
  });

  test("Settings → AI & privacy adds a cloud AI and a message gets its answer", async () => {
    await openAiControl("ais");
    await page.evaluate(() => document.getElementById("brain-add")?.click());
    await page.waitForSelector("#ai-pick:not([hidden])");
    await page.evaluate(() => document.querySelector('#service-grid-cloud .service-tile[data-id="custom"]')?.click());
    await page.waitForSelector("#ai-form:not([hidden])");
    await page.$eval("#ai-form [name=baseUrl]", (el, v) => (el.value = v), cloud.url());
    await page.type("#ai-form [name=key]", "good-key");
    await page.evaluate(() => document.getElementById("ai-connect-go")?.click());
    await page.waitForFunction(() => document.querySelectorAll("#ai-model-list input").length >= 1, { timeout: 10000 });
    await page.evaluate(() => document.getElementById("ai-form-save")?.click());
    await page.waitForFunction(() => document.getElementById("ai-add").hidden, { timeout: 10000 });
    const brain = await page.$eval("#brain-list .brain", (el) => el.innerText);
    assert.match(brain, /cloud-tiny/);

    await page.evaluate(() => document.getElementById("settings-close").click());
    await page.type("#composer-input", "Hi there");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => /Hello from the cloud model\./.test(document.querySelector(".msg.model")?.innerText || ""), { timeout: 20000 });
    assert.deepStrictEqual(external, []);
  });

  test("Google sign-in says it needs a one-time setup, and the form saves a pasted Firebase config", async () => {
    await page.evaluate(() => {
      document.getElementById("settings-btn")?.click();
      document.querySelector('.modal-nav .tab[data-tab="integrations"]')?.click();
    });
    await page.waitForSelector("#gsi-setup", { visible: true });
    await page.waitForFunction(() => document.getElementById("gsi-setup").dataset.state === "not-configured");
    assert.strictEqual(await page.$eval("#gsi-setup", (el) => el.open), true, "the setup is open when it's needed");
    await page.click("#gsi-signin-btn");
    await page.waitForFunction(() => !document.getElementById("gsi-error").hidden);
    assert.match(await page.$eval("#gsi-error", (el) => el.textContent), /one-time setup/);
    await page.$eval("#gsi-config", (el) => (el.value = "nonsense"));
    await page.click("#gsi-config-save");
    await page.waitForFunction(() => /Firebase web config/.test(document.getElementById("gsi-config-status").textContent));
    await page.$eval("#gsi-config", (el) => (el.value = 'const firebaseConfig = { apiKey: "AIzaSyDUMMYDUMMYDUMMYDUMMYDUMMYDUMMY123", projectId: "demo", appId: "1:2:web:3" };'));
    await page.click("#gsi-config-save");
    await page.waitForFunction(() => /Saved/.test(document.getElementById("gsi-config-status").textContent));
    await fetch(`${base}/api/firebase-config`, { method: "DELETE" });
    await page.evaluate(() => document.getElementById("settings-close").click());
  });

  test("the settings work on a phone screen", async () => {
    await page.setViewport({ width: 375, height: 812, isMobile: true });
    await openAiControl();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.strictEqual(overflow, false);
    await page.setViewport({ width: 1280, height: 900 });
  });
});
