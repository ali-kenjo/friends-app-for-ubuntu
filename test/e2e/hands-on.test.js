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
    await page.waitForFunction((id) => !document.getElementById("voice-mode")?.hidden && window.friendsRobot?.engine?.behaving() && window.friendsRobot.room?.id === id, { timeout: 60000 }, roomId);
    script("room_camera", { op: "show_thing", thing: "fireplace", by_user: true }, "There it is.");
    await page.mouse.move(400, 400);
    await page.evaluate(() => {
      document.getElementById("voice-mode")?.classList.remove("ui-hidden", "calm");
      const form = document.getElementById("voice-type-form");
      if (form) form.hidden = false;
      const input = document.getElementById("voice-type-input");
      if (input) {
        input.focus();
        input.value = "could you show me the fireplace up close so I can see the stones";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      form?.requestSubmit();
    });
    await page.waitForFunction(() => window.friendsRobot.engine.freeCam.on && /Camera: the/.test(document.querySelector(".voice-quick-done")?.textContent || ""), { timeout: 20000 });
    const target = await page.evaluate(() => window.friendsRobot.engine.freeCam.cam.goal.target);
    const fire = (await roomNow()).assets.find((a) => a.id === "fireplace").pos;
    assert.ok(Math.hypot(target[0] - fire[0], target[2] - fire[2]) < 0.8, `the camera looks at the fireplace (${target} vs ${fire})`);
    await page.screenshot({ path: path.join(SHOTS, "ai-camera-show.png") });
  });

  test("Show it doing it (A.6): the robot walks over to move a thing in voice mode, Escape skips, Instant applies at once", async () => {
    // Medium quality (with light effects for software rendering) so walking plays out
    await page.evaluate(async () => {
      const { updateSettings } = await import("/js/store.js");
      await updateSettings((st) => void ((st.robot.quality = "medium"), (st.robot.changeStyle = "show"), Object.assign(st.robot.graphics, { renderScale: 50, aa: "off", shadows: "off", ao: "off", bloom: 0, particles: 0, reflections: false, contactShadows: false, sway: false })));
      window.friendsRobot.engine.freeCam.stop();
    });
    await page.waitForFunction(() => window.friendsRobot.engine.level === "medium", { timeout: 45000 });
    // Trigger an AI room change moving the armchair to the right
    const submitVoice = async (text) => {
      await page.evaluate((v) => {
        document.getElementById("voice-mode")?.classList.remove("ui-hidden", "calm");
        const form = document.getElementById("voice-type-form");
        const input = document.getElementById("voice-type-input");
        if (form) form.hidden = false;
        if (input) {
          input.value = v;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        form?.requestSubmit();
      }, text);
    };
    const beforePos = (await roomNow()).assets.find((a) => a.id === "armchair").pos;
    script("room_things", { changes: [{ op: "move", asset: "armchair", dx: 0.4, dz: 0 }], by_user: true }, "Moved it.");
    await submitVoice("move the armchair slightly right");
    // The show starts (the displayed room still shows the old position while the robot walks over)
    await page.waitForFunction(async () => (await import("/js/voice/change-show.js")).isShowingChanges(), { timeout: 20000, polling: 40 });
    await page.screenshot({ path: path.join(SHOTS, "show-it-doing-it.png") });
    // Place the robot across the room so the next walk takes several seconds, then press Escape mid-show:
    // skips straight to the final room without closing voice mode
    await page.waitForFunction(async () => !(await import("/js/voice/change-show.js")).isShowingChanges(), { timeout: 25000 });
    await page.evaluate(() => window.friendsRobot.engine.behaviour.place(1.8, 1.2));
    script("room_things", { changes: [{ op: "move", asset: "armchair", dx: -0.3, dz: 0 }, { op: "recolor", asset: "armchair", color: "#556677" }], by_user: true }, "Moved back.");
    await submitVoice("move the armchair slightly left and paint it slate");
    await page.waitForFunction(async () => (await import("/js/voice/change-show.js")).isShowingChanges(), { timeout: 20000, polling: 40 });
    const escState = await page.evaluate(async () => {
      const mod = await import("/js/voice/change-show.js");
      const before = mod.isShowingChanges();
      document.getElementById("voice-type-input")?.blur();
      const target = document.getElementById("voice-robot");
      target?.focus();
      target?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      return { before, after: mod.isShowingChanges(), voiceHidden: document.getElementById("voice-mode")?.hidden, modal: Boolean(document.querySelector(".room-menu, .ws-modal-backdrop:not([hidden])")) };
    });
    assert.strictEqual(escState.after, false, `Escape skipped the show (${JSON.stringify(escState)})`);
    assert.strictEqual(escState.voiceHidden, false, "voice mode stays open");
    const afterPos = (await roomNow()).assets.find((a) => a.id === "armchair").pos;
    assert.ok(Math.hypot(afterPos[0] - beforePos[0], afterPos[2] - beforePos[2]) > 0.05, "the room saved the move");
    // Instant mode: applies straight away without starting the walk show
    await page.evaluate(async () => {
      const { updateSettings } = await import("/js/store.js");
      updateSettings((st) => void (st.robot.changeStyle = "instant"));
    });
    script("room_things", { changes: [{ op: "recolor", asset: "armchair", color: "#335577" }], by_user: true }, "Blue now.");
    await submitVoice("paint the armchair blue");
    await page.waitForFunction(() => window.friendsRobot.engine.look.roomDoc?.assets.find((a) => a.id === "armchair")?.colors.c1 === "#335577", { timeout: 20000 });
    assert.strictEqual(await page.evaluate(async () => (await import("/js/voice/change-show.js")).isShowingChanges()), false, "instant mode didn't queue a show");
  });

  test("no errors on the page", () => {
    assert.deepStrictEqual(problems, []);
  });
});
