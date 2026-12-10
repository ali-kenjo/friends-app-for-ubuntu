// Friends 1.3 "Hands On" in the real page, with a fake Gemini that calls the room tools:
// the user's own request is made with an Undo, the robot's own idea asks first change by change, and what only the
// page can do (save the camera's view, go to another room) is done by the page.
//   npm run test:e2e
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fakes = require("../helpers/fakes").create();

const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-e2e-hands-on-"));
const SHOTS = path.join(__dirname, "..", "..", "docs", "design", "screenshots", "1.3", "e2e");

describe("Hands on: the AI changes the room", { skip: !CHROME && "no Chrome found" }, () => {
  let browser, page, server, rooms, settings, roomId, cafeId;
  const problems = [];

  before(async () => {
    await fakes.start();
    Object.assign(process.env, { FRIENDS_DATA_DIR: tempDir, KEYRING_BACKEND: "file", LOG_LEVEL: "error", FRIENDS_GEMINI_API: fakes.cloudUrl(), FRIENDS_GEMINI_RETRY_MS: "0" });
    delete process.env.GEMINI_API_KEY;
    const brains = require("../../server/brains");
    await brains.saveBrain({ provider: "gemini", name: "Gemini", key: "test-key", model: "gemini-3.8-flash" });
    rooms = require("../../server/rooms");
    settings = require("../../server/settings");
    roomId = rooms.create({ template: "lounge", name: "Living room" }).id;
    cafeId = rooms.create({ template: "cafe", name: "Café corner" }).id;
    const s = settings.get();
    settings.set({ ...s, onboarding: { done: true }, voice: { ...s.voice, engine: "studio" }, robot: { ...s.robot, chatDock: false, quality: "low", room: { layoutId: roomId }, permissions: { ...s.robot.permissions, things: "ask" } } });
    const { start } = require("../../server/server");
    server = start(0, "127.0.0.1");
    await new Promise((resolve) => (server.listening ? resolve() : server.on("listening", resolve)));
    browser = await require("puppeteer-core").launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--accept-lang=en-US,en", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
    page = await browser.newPage();
    await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] }));
    await page.setViewport({ width: 1600, height: 900 }); // wide enough for the robot next to the chat
    page.on("pageerror", (err) => problems.push(err.message));
    page.on("console", (msg) => msg.type() === "error" && !/Failed to load resource|WebGL|GPU/.test(msg.text()) && problems.push(msg.text()));
    await page.goto(`http://127.0.0.1:${server.address().port}/?robot-debug`, { waitUntil: "networkidle2" });
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  after(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
    await fakes.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // The fake Gemini calls one tool, then says a sentence
  const script = (name, args, say = "Done.") => {
    fakes.behave.cloud.parts = (_body, round) => (round === 0 ? [{ functionCall: { name, args } }] : [{ text: say }]);
  };
  const send = async (text) => {
    await page.waitForSelector("#composer-input", { visible: true });
    await page.click("#composer-input");
    await page.type("#composer-input", text);
    await page.keyboard.press("Enter");
  };
  const roomNow = (id = roomId) => page.evaluate((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()), id);
  const lastToolAnswer = () => {
    const body = fakes.hits.bodies.at(-1);
    const parts = (body?.contents || []).flatMap((c) => c.parts || []);
    return parts.filter((p) => p.functionResponse).at(-1)?.functionResponse?.response;
  };

  test("the user's own request is made at once, with what changed and an Undo", async () => {
    script("room_things", { changes: [{ op: "recolor", asset: "armchair", color: "#1f5c3a" }], by_user: true }, "There, it's green now.");
    await send("Paint the armchair dark green, please");
    await page.waitForSelector(".room-edit-notice", { visible: true, timeout: 20000 });
    assert.match(await page.$eval(".room-edit-notice", (el) => el.innerText), /recolored the Bouclé armchair/);
    assert.strictEqual(await page.$("#ws-modal-confirm:not([hidden])").then((b) => b && b.evaluate((el) => !el.closest(".ws-modal-backdrop").hidden)), null, "nothing was asked");
    assert.strictEqual((await roomNow()).assets.find((a) => a.id === "armchair").colors.c1, "#1f5c3a");
    await page.screenshot({ path: path.join(SHOTS, "user-request-undo.png") });
    // Undo puts it back (saved a moment later)
    await page.evaluate(() => [...document.querySelectorAll(".room-edit-notice button")].find((b) => /Undo/.test(b.textContent)).click());
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.assets.find((a) => a.id === "armchair").colors.c1 !== "#1f5c3a"), { timeout: 10000, polling: 300 }, roomId);
  });

  test("the robot's own idea asks first, and each change can be unticked", async () => {
    script("room_things", { changes: [{ op: "recolor", asset: "armchair", color: "#7a2e2e" }, { op: "remove", asset: "cat" }], by_user: false }, "Okay.");
    await send("What do you think of the room?");
    await page.waitForFunction(() => !document.querySelector(".ws-modal-backdrop")?.hidden && document.querySelectorAll(".ws-room-change input").length === 2, { timeout: 20000 });
    const dialog = await page.$eval(".ws-modal", (el) => el.innerText);
    assert.match(dialog, /The robot has an idea for the room/);
    assert.match(dialog, /recolored the Bouclé armchair/);
    assert.match(dialog, /removed the Sleeping cat/);
    await page.screenshot({ path: path.join(SHOTS, "robot-idea-tick-list.png") });
    // Keep the cat
    await page.evaluate(() => document.querySelectorAll(".ws-room-change input")[1].click());
    await page.click("#ws-modal-confirm");
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.assets.find((a) => a.id === "armchair").colors.c1 === "#7a2e2e"), { timeout: 10000, polling: 300 }, roomId);
    assert.ok((await roomNow()).assets.some((a) => a.id === "cat"), "the cat stays");
    await page.waitForFunction(() => /Okay\./.test([...document.querySelectorAll(".msg.model.msg-new")].at(-1)?.innerText || ""), { timeout: 10000 });
    assert.match(lastToolAnswer().declined, /said no to: removed the Sleeping cat/);
    // Asked again in the same chat: not even asked
    script("room_things", { changes: [{ op: "remove", asset: "cat" }], by_user: false }, "Fine.");
    await send("Anything else?");
    await page.waitForFunction(() => /Fine\./.test([...document.querySelectorAll(".msg.model.msg-new")].at(-1)?.innerText || ""), { timeout: 20000 });
    assert.match(lastToolAnswer().error, /already said no/);
    assert.ok((await roomNow()).assets.some((a) => a.id === "cat"));
  });

  test("saving the camera's view and going to another room are done by the page", async () => {
    // Without the room on screen there's no view to save: the AI is told so
    script("room_camera", { op: "save_view", name: "Cozy corner", by_user: true }, "I can't.");
    await send("Save this view as Cozy corner");
    await page.waitForFunction(() => /I can't\./.test([...document.querySelectorAll(".msg.model.msg-new")].at(-1)?.innerText || ""), { timeout: 20000 });
    assert.match(lastToolAnswer().error, /isn't on screen/);
    // The robot next to the chat: its view is saved
    await page.evaluate(() => window.friendsSettings.updateSettings((s) => void (s.robot.chatDock = true)));
    await page.waitForFunction(() => window.friendsRobot?.engine?.running, { timeout: 30000 });
    script("room_camera", { op: "save_view", name: "Cozy corner", by_user: true }, "Saved.");
    await send("Save this view as Cozy corner");
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.cameras.some((c) => c.name === "Cozy corner")), { timeout: 15000, polling: 300 }, roomId);
    const shot = (await roomNow()).cameras.find((c) => c.name === "Cozy corner");
    assert.ok(shot.pos.every(Number.isFinite) && shot.target.every(Number.isFinite));
    script("room_switch", { op: "switch", room: "Café corner", by_user: true }, "Here we are.");
    await send("Let's go to the café corner");
    await page.waitForFunction((id) => fetch("/api/settings").then((x) => x.json()).then((s) => s.robot.room.layoutId === id), { timeout: 15000, polling: 300 }, cafeId);
    await page.waitForFunction((id) => window.friendsRobot?.room?.id === id, { timeout: 15000 }, cafeId);
    assert.match(await page.$eval(".room-edit-notice", (el) => el.innerText), /switched to the room Café corner/);
  });

  test("in voice mode the AI can move the camera to show a thing (what isn't a quick command goes to it)", async () => {
    // Back in the living room, voice mode in the Robot style, Studio voice (the fake Gemini answers)
    await page.evaluate((id) => window.friendsSettings.updateSettings((s) => void (s.robot.room = { layoutId: id })), roomId);
    await page.waitForFunction((id) => fetch("/api/settings").then((x) => x.json()).then((s) => s.robot.room.layoutId === id), { timeout: 15000, polling: 300 }, roomId);
    await page.evaluate(() => localStorage.setItem("friends.voiceTheme", "robot"));
    await page.goto(page.url().replace(/\?.*$/, "") + "?robot-debug&voice=1", { waitUntil: "domcontentloaded" });
    await page.waitForFunction((id) => window.friendsRobot?.engine?.running && window.friendsRobot.room?.id === id, { timeout: 60000 }, roomId);
    script("room_camera", { op: "show_thing", thing: "fireplace", by_user: true }, "There it is.");
    await page.evaluate(() => document.getElementById("voice-keyboard-btn").click());
    await page.waitForSelector("#voice-type-input", { visible: true });
    await page.type("#voice-type-input", "could you show me the fireplace up close so I can see the stones");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.friendsRobot.engine.freeCam.on && /Camera: the/.test(document.querySelector(".voice-quick-done")?.textContent || ""), { timeout: 20000 });
    const target = await page.evaluate(() => window.friendsRobot.engine.freeCam.cam.goal.target);
    const fire = (await roomNow()).assets.find((a) => a.id === "fireplace").pos;
    assert.ok(Math.hypot(target[0] - fire[0], target[2] - fire[2]) < 0.8, `the camera looks at the fireplace (${target} vs ${fire})`);
    await page.screenshot({ path: path.join(SHOTS, "ai-camera-show.png") });
  });

  test("no errors on the page", () => {
    assert.deepStrictEqual(problems, []);
  });
});
