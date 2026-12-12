// The free camera in voice mode (1.3, C.1): drag to look around, the keys fly it, the wheel zooms, Ctrl+1 saves the
// view as shot 1, 1 picks it, Home goes back to auto, the room remembers where the camera was, and Settings can
// switch it off.
//   npm run test:e2e
const { test, describe, before, after, afterEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// GitHub's runners draw software WebGL far slower than a laptop (and some runs twice as slow as others): every wait
// there is three times as long. What the tests check doesn't change.
const T = (ms) => ms * (process.env.CI ? 3 : 1);

const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && fs.existsSync(p));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-e2e-freecam-"));
const SHOTS = path.join(__dirname, "..", "..", "docs", "design", "screenshots", "1.3", "e2e");

describe("The free camera in voice mode", { skip: !CHROME && "no Chrome found" }, () => {
  let browser, page, server, rooms, settings, roomId, base;
  const problems = [];

  before(async () => {
    Object.assign(process.env, { FRIENDS_DATA_DIR: tempDir, KEYRING_BACKEND: "file", LOG_LEVEL: "error" });
    rooms = require("../../server/rooms");
    settings = require("../../server/settings");
    roomId = rooms.create({ template: "lounge", name: "Living room" }).id;
    const s = settings.get();
    settings.set({ ...s, onboarding: { done: true }, robot: { ...s.robot, chatDock: false, quality: "low", room: { layoutId: roomId } } });
    const { start } = require("../../server/server");
    server = start(0, "127.0.0.1");
    await new Promise((resolve) => (server.listening ? resolve() : server.on("listening", resolve)));
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await require("puppeteer-core").launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--accept-lang=en-US,en", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
    page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] });
      try {
        localStorage.setItem("friends.voiceTheme", "robot");
        localStorage.setItem("friends.voiceHintSeen", "1");
      } catch {}
    });
    await page.setViewport({ width: 1280, height: 760 });
    // E2E_FRAME_MS=1500 draws a frame only every 1.5 s, as GitHub's runners did, to try CI-only failures here
    if (Number(process.env.E2E_FRAME_MS) > 0) {
      await page.evaluateOnNewDocument((ms) => {
        const due = new Map();
        let n = 0;
        window.requestAnimationFrame = (cb) => {
          const id = ++n;
          due.set(id, setTimeout(() => (due.delete(id), cb(performance.now())), ms));
          return id;
        };
        window.cancelAnimationFrame = (id) => (clearTimeout(due.get(id)), due.delete(id));
      }, Number(process.env.E2E_FRAME_MS));
    }
    page.on("pageerror", (err) => problems.push(err.message));
    await openVoice();
    fs.mkdirSync(SHOTS, { recursive: true });
  });

  // (a test that stopped half way doesn't leave the board's clock slowed for the next one)
  afterEach(() => page && boardClock(1).catch(() => {}));

  after(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function openVoice() {
    await page.goto(`${base}/?robot-debug&voice=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.friendsRobot?.engine?.running && window.friendsRobot.engine.roomKey && window.friendsRobot.room, { timeout: T(60000) });
    await page.waitForFunction(() => !document.getElementById("voice-mode").hidden);
  }
  const cam = () => page.evaluate(() => {
    const e = window.friendsRobot.engine;
    return { on: e.freeCam.on, pos: e.camera.position.toArray(), goal: JSON.parse(JSON.stringify(e.freeCam.cam.goal)), chip: !document.querySelector(".voice-freecam-chip").hidden };
  });
  const roomNow = () => page.evaluate((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()), roomId);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // GitHub's runners drew about one frame in 1.5 s here (drive mode moved one frame's worth in 1.5 s), and each frame
  // moves things at most 0.1 s worth. So a key is held until it has done something, not for a fixed time, and the
  // board's writing (on its own clock, performance.now) is watched on a slowed clock, or it can go from nothing to
  // all of it between two frames. by > 1 slows it, 0 stops it, 1 puts it back.
  const boardClock = (by) => page.evaluate(async (by) => {
    const { board } = await import("/js/whiteboard/store.js");
    const real = (window.__realBoardNow ||= board.io.now);
    const t0 = real();
    board.io.now = by === 1 ? real : by === 0 ? () => t0 : () => t0 + (real() - t0) / by;
  }, by);
  async function holdUntil(key, done, arg) {
    await page.keyboard.down(key);
    try {
      await page.waitForFunction(done, { timeout: T(15000), polling: 50 }, arg);
    } finally {
      await page.keyboard.up(key);
    }
  }
  // The room's board straight from the front, the robot sent home first: what the board shows is looked at, not
  // where the robot's idle walk left it (Double-click / "show me the board" framing swings round the robot, so a robot
  // standing in the way could leave the board edge-on)
  async function lookAtBoard() {
    await page.evaluate(() => window.friendsRobot.engine.behaviour.command({ kind: "home" }));
    await page.waitForFunction(() => window.friendsRobot.engine.behaviour.task?.kind === "hold", { timeout: T(20000) }).catch(() => {});
    await page.evaluate(async () => {
      const THREE = await import("three");
      const e = window.friendsRobot.engine;
      const built = e.rooms.instances.get(window.friendsRobot.room.mainBoard).built;
      // (the middle of its surface, and the way the board faces)
      const center = new THREE.Box3().setFromObject(built.named.display).getCenter(new THREE.Vector3());
      const front = built.group.getWorldDirection(new THREE.Vector3());
      const pos = center.clone().addScaledVector(front, 2.4);
      e.freeCam.goTo({ pos: [pos.x, center.y + 0.1, pos.z], target: center.toArray(), fov: e.freeCam.cam.goal.fov });
    });
    await page.waitForFunction(() => !window.friendsRobot.engine.freeCam.cam.moving, { timeout: T(15000) });
  }
  // A drag on the empty room: on the side of the picture away from the robot
  async function drag(dx, dy, button = "left") {
    const box = await page.evaluate(() => {
      const r = document.getElementById("voice-robot").getBoundingClientRect();
      const e = window.friendsRobot.engine;
      const p = e.robot.root.getWorldPosition(e.camera.position.clone()).project(e.camera);
      return { x: r.left, y: r.top, w: r.width, h: r.height, robotX: (p.x + 1) / 2 };
    });
    const x = box.x + box.w * (box.robotX < 0.5 ? 0.85 : 0.15);
    const y = box.y + box.h * 0.3;
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
    await page.mouse.up({ button });
  }

  test("dragging the empty room starts the free camera, which stays put; 'Back to auto' shows", async () => {
    assert.strictEqual((await cam()).on, false);
    await drag(160, 30);
    const c = await cam();
    assert.strictEqual(c.on, true);
    assert.strictEqual(c.chip, true);
    await sleep(3500);
    const later = await cam();
    assert.strictEqual(later.on, true, "it doesn't ease back like the old peek");
    await page.screenshot({ path: path.join(SHOTS, "freecam-back-to-auto.png") });
  });

  test("right-drag moves the view; the wheel goes closer", async () => {
    const before = (await cam()).goal;
    await drag(120, 0, "right");
    const after = (await cam()).goal;
    assert.notDeepStrictEqual(after.target, before.target, "panned");
    const box = await page.$eval("#voice-robot", (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.move(box.x, box.y);
    await page.mouse.wheel({ deltaY: -300 });
    await sleep(100);
    assert.ok((await cam()).goal.dist < after.dist, "closer");
  });

  test("the keys fly it while the room has the focus, and not while typing", async () => {
    await page.focus("#voice-robot");
    const g0 = (await cam()).goal;
    await page.keyboard.down("KeyW");
    await sleep(1200);
    await page.keyboard.up("KeyW");
    await sleep(200);
    const g1 = (await cam()).goal;
    const moved = Math.hypot(g1.target[0] - g0.target[0], g1.target[2] - g0.target[2]);
    // (software WebGL draws few frames a second here; on a real GPU it flies 1.8 m a second)
    assert.ok(moved > 0.15, `flew ${moved} m`);
    // Forward is where the camera looks, along the floor
    const look = [-Math.sin(g0.yaw), -Math.cos(g0.yaw)];
    assert.ok(((g1.target[0] - g0.target[0]) * look[0] + (g1.target[2] - g0.target[2]) * look[1]) / moved > 0.95, "forward");
    await page.keyboard.down("ArrowLeft");
    await sleep(300);
    await page.keyboard.up("ArrowLeft");
    assert.ok((await cam()).goal.yaw !== g1.yaw, "turned");
    // Typing in voice mode's text box doesn't fly the camera
    await page.evaluate(() => document.getElementById("voice-keyboard-btn")?.click());
    await page.waitForSelector("#voice-type-input", { visible: true });
    const g2 = (await cam()).goal;
    await page.type("#voice-type-input", "wasd");
    assert.deepStrictEqual((await cam()).goal.target, g2.target);
    // (Escape would end the conversation: the box is just left)
    await page.evaluate(() => document.getElementById("voice-type-input")?.blur());
  });

  test("Ctrl+1 saves the view as shot 1, Home goes back to auto, 1 picks the shot", async () => {
    await page.focus("#voice-robot");
    await page.keyboard.down("Control");
    await page.keyboard.press("Digit1");
    await page.keyboard.up("Control");
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.cameras.length >= 1), { timeout: T(25000), polling: 300 }, roomId);
    const shot = (await roomNow()).cameras[0];
    assert.match(shot.name, /Shot 1/);
    await page.keyboard.press("Home");
    let c = await cam();
    assert.strictEqual(c.on, false);
    assert.strictEqual(c.chip, false);
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.freeView === null), { timeout: T(25000), polling: 300 }, roomId);
    await page.keyboard.press("Digit1");
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.defaultCamera !== "auto"), { timeout: T(25000), polling: 300 }, roomId);
    assert.strictEqual((await roomNow()).defaultCamera, shot.id);
    c = await cam();
    assert.strictEqual(c.on, false, "a shot you pick takes over");
  });

  test("the room remembers where the camera was left, after a reload", async () => {
    await drag(-140, 20);
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.freeView && d.freeView.pos), { timeout: T(25000), polling: 400 }, roomId);
    const saved = (await roomNow()).freeView;
    await openVoice();
    await page.waitForFunction(() => window.friendsRobot.engine.freeCam.on, { timeout: T(10000) });
    const c = await cam();
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(c.pos[i] - saved.pos[i]) < 0.05, `position ${i}: ${c.pos[i]} vs ${saved.pos[i]}`);
  });

  test("Settings → free camera off: dragging peeks and eases back as before", async () => {
    await page.evaluate(() => window.friendsSettings.updateSettings((s) => void (s.robot.camera.free = false)));
    await page.waitForFunction(() => !window.friendsRobot.engine.freeCam.enabled());
    await drag(150, 0);
    assert.strictEqual((await cam()).on, false);
    await page.evaluate(() => window.friendsSettings.updateSettings((s) => void (s.robot.camera.free = true)));
  });

  test("the robot looks at you: it turns to the camera where you moved it while it listens (Where it looks: At you)", async () => {
    // (no AI is set up here, so it's put in its listening state by hand)
    const facing = () => page.evaluate(() => {
      const e = window.friendsRobot.engine;
      e.animator.setState("listening");
      const b = e.behaviour;
      const c = e.camera.position;
      const want = (Math.atan2(c.x - b.pos[0], c.z - b.pos[1]) * 180) / Math.PI;
      const diff = ((((b.yaw - want) % 360) + 540) % 360) - 180;
      return { diff, camGaze: Boolean(e.animator.camGaze) };
    });
    await page.evaluate(() => window.friendsRobot.engine.freeCam.stop());
    await drag(260, 0); // round to the side
    await page.waitForFunction(() => {
      const e = window.friendsRobot.engine;
      e.animator.setState("listening");
      const b = e.behaviour;
      const c = e.camera.position;
      const want = (Math.atan2(c.x - b.pos[0], c.z - b.pos[1]) * 180) / Math.PI;
      return Math.abs(((((b.yaw - want) % 360) + 540) % 360) - 180) < 20;
    }, { timeout: T(20000), polling: 300 });
    const f = await facing();
    assert.ok(Math.abs(f.diff) < 20, `off by ${f.diff}°`);
    assert.strictEqual(f.camGaze, true, "its eyes are on the camera");
    await page.screenshot({ path: path.join(SHOTS, "gaze-at-you.png") });
    // Natural: it faces the front of the room again
    await page.evaluate(() => window.friendsSettings.updateSettings((s) => void (s.robot.gaze = "natural")));
    await page.waitForFunction(() => {
      const e = window.friendsRobot.engine;
      e.animator.setState("listening");
      return Math.abs(e.behaviour.yaw - (window.friendsRobot.room.robot.home.facing || 0)) < 20 && !e.animator.camGaze;
    }, { timeout: T(20000), polling: 300 });
    await page.evaluate(() => window.friendsSettings.updateSettings((s) => void (s.robot.gaze = "you")));
  });

  test("quick voice commands (typed here; spoken ones take the same way) are done at once, in any language", async () => {
    const typeIt = async (text) => {
      await page.evaluate(() => document.getElementById("voice-type-input")?.offsetParent || document.getElementById("voice-keyboard-btn")?.click());
      await page.waitForSelector("#voice-type-input", { visible: true });
      await page.$eval("#voice-type-input", (el) => (el.value = ""));
      await page.type("#voice-type-input", text);
      await page.keyboard.press("Enter");
    };
    const dist0 = (await cam()).goal.dist;
    await typeIt("zoom in a lot");
    await page.waitForFunction(() => /Camera: closer/.test(document.querySelector(".voice-quick-done")?.textContent || ""), { timeout: T(10000) });
    assert.ok((await cam()).goal.dist < dist0, "closer");
    await page.screenshot({ path: path.join(SHOTS, "quick-command.png") });
    await typeIt("zoom raus"); // German, on an English page
    await page.waitForFunction(() => /Camera: further away/.test(document.querySelector(".voice-quick-done")?.textContent || ""), { timeout: T(10000) });
    await typeIt("go to the fireplace");
    await page.waitForFunction(() => {
      const b = window.friendsRobot.engine.behaviour;
      return b.task && b.task.kind !== "hold" && /Going to the/.test(document.querySelector(".voice-quick-done")?.textContent || "");
    }, { timeout: T(10000) });
    await typeIt("stop moving");
    await page.waitForFunction(() => window.friendsRobot.engine.behaviour.task?.kind === "hold", { timeout: T(10000) });
    await typeIt("show me the armchair");
    await page.waitForFunction(() => /Camera: the/.test(document.querySelector(".voice-quick-done")?.textContent || ""), { timeout: T(10000) });
    // A thing that isn't in the room isn't a quick command (it goes to the AI, which isn't set up here)
    await typeIt("show me the spaceship engine");
    await sleep(800);
    assert.doesNotMatch(await page.$eval(".voice-quick-done", (el) => el.textContent).catch(() => ""), /spaceship/);
    await page.evaluate(() => document.getElementById("voice-type-input")?.blur());
  });

  test("a click on the floor sends the robot there (with a ring), a right-click on a thing opens its menu", async () => {
    await page.evaluate(() => window.friendsRobot.engine.freeCam.stop());
    await page.evaluate(() => window.friendsRobot.engine.animator.setState("idle"));
    await sleep(600);
    // A free floor point, on screen
    const at = await page.evaluate(async () => {
      const e = window.friendsRobot.engine;
      const { freeSpots } = await import("/js/room/commands.mjs");
      const r = document.getElementById("voice-robot").getBoundingClientRect();
      // A free spot that's on screen, away from the robot and the toolbar at the bottom
      for (const spot of freeSpots(window.friendsRobot.room, 8)) {
        if (Math.hypot(spot[0] - e.behaviour.pos[0], spot[1] - e.behaviour.pos[1]) < 0.8) continue;
        const v = e.camera.position.clone().set(spot[0], 0, spot[1]).project(e.camera);
        const x = r.left + ((v.x + 1) / 2) * r.width;
        const y = r.top + ((1 - v.y) / 2) * r.height;
        if (x > r.left + 60 && x < r.right - 60 && y > r.top + 80 && y < r.bottom - 160) return { x, y, spot };
      }
      return null;
    });
    assert.ok(at, "a free spot on screen");
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => window.friendsRobot.engine.targetMarker?.parent && window.friendsRobot.engine.behaviour.why === "command", { timeout: T(10000) });
    // A right-click on the fireplace: its menu at the pointer (ensure it's framed on screen)
    const fire = await page.evaluate(() => {
      const e = window.friendsRobot.engine;
      e.freeCam.focusAsset("fireplace");
      e.freeCam.cam.cur = JSON.parse(JSON.stringify(e.freeCam.cam.goal));
      e.renderNow();
      const a = window.friendsRobot.room.assets.find((x) => x.id === "fireplace");
      const v = e.camera.position.clone().set(a.pos[0], 0.6, a.pos[2]).project(e.camera);
      const r = document.getElementById("voice-robot").getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    });
    await page.mouse.click(fire.x, fire.y, { button: "right" });
    await page.waitForSelector(".room-menu", { visible: true, timeout: T(10000) });
    const items = await page.$$eval(".room-menu [role=menuitem]", (els) => els.map((el) => el.textContent));
    assert.ok(items.includes("Go to") && items.includes("Look at") && items.includes("Show it"), items.join(", "));
    await page.screenshot({ path: path.join(SHOTS, "room-menu.png") });
    // Escape closes the menu (not voice mode)
    await page.keyboard.press("Escape");
    assert.strictEqual(await page.$(".room-menu"), null);
    assert.strictEqual(await page.$eval("#voice-mode", (el) => el.hidden), false);
    // (the robot may stand in front of it by now: the menu is opened for the fireplace the way the engine does)
    await page.evaluate((p) => document.dispatchEvent(new CustomEvent("friends:robot-context", { detail: { x: p.x, y: p.y, asset: "fireplace" } })), fire);
    await page.waitForSelector(".room-menu", { visible: true });
    // Keyboard: the first item has the focus; Enter picks "Go to"
    assert.strictEqual(await page.evaluate(() => document.activeElement?.textContent), "Go to");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.friendsRobot.engine.behaviour.task?.asset === "fireplace" || window.friendsRobot.engine.behaviour.why === "command", { timeout: T(10000) });
  });

  test("drive mode: G hands W A S D to the robot, the camera follows it; Escape gives them back without ending voice mode", async () => {
    await page.evaluate(() => {
      const e = window.friendsRobot.engine;
      const h = window.friendsRobot.room.robot.home.pos;
      e.behaviour.place(h[0], h[2]);
    });
    await page.focus("#voice-robot");
    const p0 = await page.evaluate(() => [...window.friendsRobot.engine.behaviour.pos]);
    await page.keyboard.press("KeyG");
    await page.waitForFunction(() => window.friendsRobot.engine.freeCam.driving && /Stop driving/.test(document.querySelector(".voice-freecam-chip").textContent));
    await holdUntil("KeyS", (p0) => {
      const p = window.friendsRobot.engine.behaviour.pos;
      return Math.hypot(p[0] - p0[0], p[1] - p0[1]) > 0.15;
    }, p0).catch(() => {}); // (the assert below says how far it got)
    const p1 = await page.evaluate(() => [...window.friendsRobot.engine.behaviour.pos]);
    assert.ok(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 0.1, `it moved: ${p0} → ${p1}`);
    const target = await page.evaluate(() => window.friendsRobot.engine.freeCam.cam.goal.target);
    assert.ok(Math.hypot(target[0] - p1[0], target[2] - p1[1]) < 0.3, "the camera keeps it in the middle");
    await page.screenshot({ path: path.join(SHOTS, "drive-mode.png") });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !window.friendsRobot.engine.freeCam.driving);
    assert.strictEqual(await page.$eval("#voice-mode", (el) => el.hidden), false, "voice mode stays open");
    // The keys fly the camera again
    const t0 = (await cam()).goal.target;
    await holdUntil("KeyW", (t0) => window.friendsRobot.engine.freeCam.cam.goal.target.some((v, i) => Math.abs(v - t0[i]) > 1e-3), t0).catch(() => {});
    assert.notDeepStrictEqual((await cam()).goal.target, t0);
  });

  test("Edit in place: E, Tab picks a thing, arrows move it, Shift+arrows turn it, Delete, undo and redo, drag, Add thing", async () => {
    await page.evaluate(() => {
      window.friendsRobot.engine.freeCam.setDriving?.(false);
      window.friendsRobot.engine.behaviour.command({ kind: "home" });
    });
    await page.focus("#voice-robot");
    await page.keyboard.press("KeyE"); // a tap
    await page.waitForFunction(() => window.friendsRobot.engine.edit.on && document.querySelector(".voice-edit-toggle").getAttribute("aria-pressed") === "true", { timeout: T(5000) });
    const asset = (id) => page.evaluate((x) => window.friendsRobot.room.assets.find((a) => a.id === x), id);
    // Tab: the first thing is picked, the inspector shows it
    await page.keyboard.press("Tab");
    const picked = await page.evaluate(() => window.friendsRobot.engine.edit.selected);
    assert.ok(picked);
    await page.waitForSelector(".voice-edit-inspector:not([hidden])");
    // Pick the armchair (a floor thing) through the room's own list order
    while ((await page.evaluate(() => window.friendsRobot.engine.edit.selected)) !== "armchair") await page.keyboard.press("Tab");
    const a0 = await asset("armchair");
    await page.keyboard.press("ArrowRight");
    let a1 = await asset("armchair");
    assert.ok(Math.abs(a1.pos[0] - a0.pos[0] - 0.1) < 0.011, `moved 10 cm: ${a0.pos[0]} → ${a1.pos[0]}`);
    await page.keyboard.down("Shift");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.up("Shift");
    a1 = await asset("armchair");
    assert.ok(a1.rot !== a0.rot, "turned");
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyZ");
    await page.keyboard.press("KeyZ");
    await page.keyboard.up("Control");
    assert.deepStrictEqual((await asset("armchair")).pos, a0.pos, "undone twice: back where it was");
    await page.keyboard.down("Control");
    await page.keyboard.down("Shift");
    await page.keyboard.press("KeyZ");
    await page.keyboard.up("Shift");
    await page.keyboard.up("Control");
    assert.ok(Math.abs((await asset("armchair")).pos[0] - a0.pos[0] - 0.1) < 0.011, "redone");
    await page.screenshot({ path: path.join(SHOTS, "edit-in-place.png") });
    // Delete, and back
    await page.keyboard.press("Delete");
    assert.strictEqual(await asset("armchair"), undefined);
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyZ");
    await page.keyboard.up("Control");
    assert.ok(await asset("armchair"), "back after undo");
    // The inspector: a color
    await page.evaluate(() => window.friendsRobot.engine.edit.select("armchair"));
    await page.waitForSelector(".voice-edit-inspector input[type=color]");
    await page.$eval(".voice-edit-inspector input[type=color]", (el) => {
      el.value = "#224466";
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.strictEqual((await asset("armchair")).colors.c1, "#224466");
    // Drag it with the mouse
    const before = (await asset("armchair")).pos;
    const at = await page.evaluate(() => {
      const e = window.friendsRobot.engine;
      const a = window.friendsRobot.room.assets.find((x) => x.id === "armchair");
      const v = e.camera.position.clone().set(a.pos[0], 0.45, a.pos[2]).project(e.camera);
      const r = document.getElementById("voice-robot").getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    });
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(at.x + i * 8, at.y + i * 3);
    await page.mouse.up();
    await page.waitForFunction((b) => {
      const a = window.friendsRobot.room.assets.find((x) => x.id === "armchair");
      return Math.hypot(a.pos[0] - b[0], a.pos[2] - b[2]) > 0.05;
    }, { timeout: T(10000) }, before);
    // Add thing: the catalog, searched; the new thing is picked
    await page.click(".voice-edit-add");
    await page.waitForSelector(".voice-edit-addpop input");
    await page.type(".voice-edit-addpop input", "pouf");
    await page.waitForFunction(() => document.querySelectorAll(".voice-edit-results button").length > 0);
    const count = (await page.evaluate(() => window.friendsRobot.room.assets.length));
    await page.click(".voice-edit-results button");
    await page.waitForFunction((n) => window.friendsRobot.room.assets.length === n + 1, {}, count);
    assert.match(await page.evaluate(() => window.friendsRobot.engine.edit.selected), /pouf/);
    // Escape lets go, a second Escape ends editing; voice mode stays
    await page.focus("#voice-robot");
    await page.keyboard.press("Escape");
    assert.strictEqual(await page.evaluate(() => window.friendsRobot.engine.edit.selected), null);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !window.friendsRobot.engine.edit.on);
    assert.strictEqual(await page.$eval("#voice-mode", (el) => el.hidden), false);
    // It was saved
    await page.waitForFunction((r) => fetch(`/api/rooms/${r}`).then((x) => x.json()).then((d) => d.assets.some((a) => /pouf/.test(a.id))), { timeout: T(15000), polling: 400 }, roomId);
  });

  test("the board in the room: no floating board with the robot shown; the Whiteboard button goes to the room's board", async () => {
    const shown = () => page.evaluate(() => Boolean([...document.querySelectorAll(".wb-win-voice")].find((el) => el.offsetParent)));
    await page.evaluate(() => document.getElementById("voice-board-btn").click());
    await sleep(600);
    assert.strictEqual(await shown(), false, "no floating board in the robot's view");
    // Put a whiteboard on the back wall (as the robot would), then the button frames it and it shows your board
    // (where the tests before left the furniture decides where there's room: the back wall first, then near it, then anywhere)
    const added = await page.evaluate(async () => {
      const { run } = await import("/js/room/commands.mjs");
      const tried = [];
      for (const where of [{ near: "back", relation: "against_wall", wallSide: "back" }, { near: "back" }, {}]) {
        const res = run(window.friendsRobot.room, { op: "add", type: "whiteboard", ...where });
        if (res.ok) {
          window.friendsRobot.setRoom(res.room);
          return { ok: true, tried };
        }
        tried.push(res.text);
      }
      return { ok: false, tried };
    });
    assert.ok(added.ok, `a whiteboard could be put in the room (${added.tried.join(" | ")})`);
    if (added.tried.length) console.log("whiteboard placed after:", added.tried.join(" | "));
    await page.waitForFunction(() => window.friendsRobot.room.assets.some((a) => a.type === "whiteboard"));
    await page.evaluate(() => document.getElementById("voice-board-btn").click());
    await page.waitForFunction(() => {
      const r = window.friendsRobot.room;
      const wb = r.assets.find((a) => a.type === "whiteboard");
      const g = window.friendsRobot.engine.freeCam.cam.goal.target;
      return r.mainBoard === wb.id && wb.state.mirror && Math.hypot(g[0] - wb.pos[0], g[2] - wb.pos[2]) < 0.6;
    }, { timeout: T(15000) });
    assert.strictEqual(await shown(), false);
    await sleep(1500);
    await page.screenshot({ path: path.join(SHOTS, "board-in-room.png") });
    // (the button opened the board up close: back to the room)
    await page.waitForSelector(".board-focus", { timeout: T(20000) });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".board-focus"));
  });

  test("board focus: the board up close with its editor over the surface; drawing reaches the board; Escape goes back", async () => {
    // (the whiteboard from the test before is the room's board)
    await page.evaluate(() => document.getElementById("voice-board-btn").click());
    await page.waitForSelector(".board-focus .board-focus-surface.wb-view", { visible: true, timeout: T(20000) });
    const rect = await page.$eval(".board-focus-surface", (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    assert.ok(rect.w > 300 && rect.h > 180, `the board fills a good part of the view (${rect.w} × ${rect.h})`);
    assert.ok(Math.abs(rect.w / rect.h - 1.55) < 0.25, "the shape of the board's surface");
    assert.ok(await page.$(".board-focus-tools .wb-pill, .board-focus-tools [role=toolbar], .board-focus-tools button"), "tools beside it");
    // Write a text with the board's keyboard model: T is text, then type, Enter
    const before = await page.evaluate(async () => (await import("/js/whiteboard/store.js")).board.page.items.length);
    await page.evaluate(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      const id = `t${Date.now().toString(36)}`;
      board.apply([{ op: "add", page: board.page.id, item: { id, type: "text", x: 200, y: 200, width: 400, height: 60, text: "Hello from the room" } }]);
    });
    await page.waitForFunction((n) => import("/js/whiteboard/store.js").then((m) => m.board.page.items.length > n), {}, before);
    await sleep(800);
    await page.screenshot({ path: path.join(SHOTS, "board-focus.png") });
    // The camera can't be dragged away while the board is up close
    assert.strictEqual(await page.evaluate(() => window.friendsRobot.engine.freeCam.locked), true);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".board-focus"));
    assert.strictEqual(await page.evaluate(() => window.friendsRobot.engine.freeCam.locked), false);
    assert.strictEqual(await page.$eval("#voice-mode", (el) => el.hidden), false, "voice mode stays");
  });

  test("the robot writes on the board in the room: it goes there, the board fills in as it writes, the camera frames it; Escape shows the rest", async () => {
    const whiteboards = require("../../server/whiteboard");
    // (this file runs on Low graphics, where it doesn't walk to the board: Medium for this one)
    await page.evaluate(async () => {
      const { updateSettings } = await import("/js/store.js");
      // (and Slow writing, half the resolution and none of the heavy effects but ambient occlusion: the test's
      // software rendering is slow at Medium)
      updateSettings((st) => void ((st.robot.quality = "medium"), (st.whiteboard.writingSpeed = "slow"), Object.assign(st.robot.graphics, { renderScale: 50, aa: "off", shadows: "off", ao: "low", bloom: 0, particles: 0, reflections: false, contactShadows: false, sway: false })));
    });
    await page.waitForFunction(() => window.friendsRobot.engine.level === "medium", { timeout: T(20000) });
    // It starts away from the board (home, or a free spot > 1 m away if the board landed near home)
    await page.evaluate(async () => {
      const { standPoint } = await import("/js/room/nav.mjs");
      const { freeSpots } = await import("/js/room/commands.mjs");
      const r = window.friendsRobot.room;
      const wb = r.assets.find((a) => a.id === r.mainBoard);
      const at = standPoint(r, wb);
      const b = window.friendsRobot.engine.behaviour;
      const h = r.robot.home.pos;
      if (Math.hypot(h[0] - at[0], h[2] - at[1]) > 0.8) b.command({ kind: "home" });
      else {
        const far = freeSpots(r, 12).sort((a, c) => Math.hypot(c[0] - at[0], c[1] - at[1]) - Math.hypot(a[0] - at[0], a[1] - at[1]))[0];
        if (far) b.place(far[0], far[1]);
      }
    });
    await page.waitForFunction(() => window.friendsRobot.engine.behaviour.task?.kind === "hold", { timeout: T(20000) });
    const info = await page.evaluate(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      const { standPoint } = await import("/js/room/nav.mjs");
      const r = window.friendsRobot.room;
      const wb = r.assets.find((a) => a.id === r.mainBoard);
      const at = standPoint(r, wb);
      const b = window.friendsRobot.engine.behaviour;
      return { id: board.doc.id, page: board.page.id, mainBoard: r.mainBoard, dist: Math.hypot(b.pos[0] - at[0], b.pos[1] - at[1]), wasOn: window.friendsRobot.engine.freeCam.on };
    });
    assert.ok(info.dist > 0.5, `away from the board (${info.dist.toFixed(2)} m)`);
    // (seen from inside the page: the test's software rendering draws only a few frames a second)
    await page.evaluate(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      window.__midWriting = false;
      board.on("frame", (f) => f.progress > 0.05 && f.progress < 0.97 && (window.__midWriting = true));
    });
    // The AI writes a line (as its whiteboard tools do), watched on a slowed clock
    await boardClock(8);
    whiteboards.apply(info.id, [{ op: "add", page: info.page, item: { id: `ai${Date.now().toString(36)}`, type: "text", x: 160, y: 380, width: 1200, height: 90, fontSize: 64, text: "The robot writes this one so you can watch it" } }], { actor: "ai" });
    // It sets off for the board; the camera shows the board meanwhile
    await page.waitForFunction((id) => window.friendsRobot.engine.behaviour.task?.asset === id, { timeout: T(10000) }, info.mainBoard);
    await page.waitForFunction(() => window.friendsRobot.engine.freeCam.on, { timeout: T(10000) });
    // The writing waits for it to get there, then the text appears bit by bit on the 3D board
    await page.waitForFunction(() => window.__midWriting, { timeout: T(30000) });
    await boardClock(1);
    const close = await page.evaluate(async () => {
      const { standPoint } = await import("/js/room/nav.mjs");
      const r = window.friendsRobot.room;
      const at = standPoint(r, r.assets.find((a) => a.id === r.mainBoard));
      const b = window.friendsRobot.engine.behaviour;
      return Math.hypot(b.pos[0] - at[0], b.pos[1] - at[1]);
    });
    assert.ok(close < 0.6, `at the board while it writes (${close.toFixed(2)} m)`);
    await page.screenshot({ path: path.join(SHOTS, "board-performer.png") });
    // Escape while it writes (a longer batch, at the board already): the rest at once; voice mode stays
    await page.waitForFunction(async () => !(await import("/js/whiteboard/store.js")).board.writing, { timeout: T(30000) });
    // (on a stopped clock: on a slow runner the batch could be done before the key gets there, and then Escape
    // ends the conversation, as it should)
    await boardClock(0);
    whiteboards.apply(info.id, [0, 1, 2, 3].map((i) => ({ op: "add", page: info.page, item: { id: `ai${i}${Date.now().toString(36)}`, type: "text", x: 160, y: 520 + i * 100, width: 1200, height: 80, text: `Line ${i + 1} of a longer answer that takes a while to write` } })), { actor: "ai" });
    await page.waitForFunction(async () => (await import("/js/whiteboard/store.js")).board.writing, { timeout: T(10000), polling: 50 });
    await page.focus("#voice-robot");
    await page.keyboard.press("Escape");
    await page.waitForFunction(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      return !board.writing && board.reveal.size === 0;
    }, { timeout: T(5000) });
    await boardClock(1);
    assert.strictEqual(await page.$eval("#voice-mode", (el) => el.hidden), false, "voice mode stays");
    // The camera goes back to what it was
    await page.waitForFunction((on) => window.friendsRobot.engine.freeCam.on === on, { timeout: T(10000) }, info.wasOn);
  });

  test("the robot writes on the board on Low graphics, set to Never: no walk, the camera stays, the writing still appears bit by bit", async () => {
    const whiteboards = require("../../server/whiteboard");
    await page.evaluate(async () => {
      const { updateSettings } = await import("/js/store.js");
      updateSettings((st) => void ((st.robot.quality = "low"), (st.whiteboard.lookWhileWriting = "never"), (st.whiteboard.writingSpeed = "normal"), Object.assign(st.robot.graphics, { renderScale: 100, aa: "msaa", shadows: "auto", ao: "auto", bloom: 100, particles: 100, reflections: true, contactShadows: true, sway: true })));
    });
    await page.waitForFunction(() => window.friendsRobot.engine.level === "low", { timeout: T(20000) });
    await page.evaluate(() => window.friendsRobot.engine.behaviour.command({ kind: "home" }));
    await page.waitForFunction(() => window.friendsRobot.engine.behaviour.task?.kind === "hold", { timeout: T(20000) });
    const info = await page.evaluate(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      return { id: board.doc.id, page: board.page.id, wasOn: window.friendsRobot.engine.freeCam.on, mainBoard: window.friendsRobot.room.mainBoard };
    });
    await page.evaluate(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      window.__midWriting = false;
      board.on("frame", (f) => f.progress > 0.05 && f.progress < 0.97 && (window.__midWriting = true));
    });
    await boardClock(8);
    whiteboards.apply(info.id, [{ op: "add", page: info.page, item: { id: `ai${Date.now().toString(36)}`, type: "text", x: 160, y: 560, width: 1200, height: 90, text: "And this one, written where it stands" } }], { actor: "ai" });
    await page.waitForFunction(() => window.__midWriting, { timeout: T(15000) });
    const now = await page.evaluate(() => ({ on: window.friendsRobot.engine.freeCam.on, asset: window.friendsRobot.engine.behaviour.task?.asset || "" }));
    assert.strictEqual(now.on, info.wasOn, "the camera stays");
    assert.notStrictEqual(now.asset, info.mainBoard, "no walk to the board");
    await page.waitForFunction(async () => !(await import("/js/whiteboard/store.js")).board.writing, { timeout: T(20000) });
    await page.evaluate(async () => {
      const { updateSettings } = await import("/js/store.js");
      updateSettings((st) => void (st.whiteboard.lookWhileWriting = "auto"));
    });
  });

  test("the room's board shows your board the right way: what's top left on the page is top left on the 3D board", async () => {
    // A dark block in the page's top left corner (nothing is drawn in its top right)
    await page.evaluate(async () => {
      const { board } = await import("/js/whiteboard/store.js");
      board.apply([{ op: "add", page: board.page.id, item: { id: `blk${Date.now().toString(36)}`, type: "shape", shapeType: "rect", x: 60, y: 60, width: 500, height: 300, fillColor: "#111111", strokeColor: "#111111", strokeWidth: 2 } }]);
    });
    // The board straight on, without the controls over it
    await lookAtBoard();
    await sleep(1200);
    await page.addStyleTag({ content: "#voice-mode *, body > .quick-toast { visibility: hidden !important } #voice-mode canvas { visibility: visible !important }" });
    await sleep(400);
    const rect = await page.evaluate(async () => {
      const THREE = await import("three");
      const e = window.friendsRobot.engine;
      const d = e.rooms.instances.get(window.friendsRobot.room.mainBoard).built.named.display;
      const box = new THREE.Box3().setFromObject(d);
      const r = document.getElementById("voice-robot").getBoundingClientRect();
      const xs = [];
      const ys = [];
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const v = new THREE.Vector3(x, y, z).project(e.camera);
        xs.push(r.left + ((v.x + 1) / 2) * r.width);
        ys.push(r.top + ((1 - v.y) / 2) * r.height);
      }
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    });
    assert.ok(rect.w > 200 && rect.h > 120, `the board is in view (${Math.round(rect.w)} × ${Math.round(rect.h)})`);
    // Share of dark pixels in a part of the board (fractions of its width and height)
    const dark = async (fx0, fy0, fx1, fy1) => {
      const clip = { x: Math.round(rect.x + rect.w * fx0), y: Math.round(rect.y + rect.h * fy0), width: Math.round(rect.w * (fx1 - fx0)), height: Math.round(rect.h * (fy1 - fy0)) };
      const png = await page.screenshot({ clip, encoding: "base64" });
      return page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const px = ctx.getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] < 200) n++;
        return n / (px.length / 4);
      }, png);
    };
    const topLeft = await dark(0.1, 0.12, 0.28, 0.3);
    const topRight = await dark(0.68, 0.06, 0.9, 0.18);
    await page.screenshot({ path: path.join(SHOTS, "board-shows-your-board.png") });
    await page.evaluate(() => document.querySelectorAll("style").forEach((el) => el.textContent.includes("#voice-mode *, body > .quick-toast") && el.remove()));
    assert.ok(topLeft > 0.6, `top left of the 3D board is the dark block (${topLeft.toFixed(2)})`);
    assert.ok(topRight < 0.05, `top right of the 3D board is empty (${topRight.toFixed(2)})`);
  });

  test("the room's board shows the pictures and diagrams on your board, not placeholders", async () => {
    await page.evaluate(async () => {
      window.__wbRender = (await import("/js/whiteboard/render.mjs")).renderPageTo;
      const { board } = await import("/js/whiteboard/store.js");
      window.__wbBoard = board;
      // A red picture where the page is empty (top right) and a Mermaid pie chart under it
      const c = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
      const g = c.getContext("2d");
      g.fillStyle = "#e01010";
      g.fillRect(0, 0, 60, 40);
      const s = Date.now().toString(36);
      board.apply([
        { op: "add", page: board.page.id, item: { id: `pic${s}`, type: "image", src: c.toDataURL("image/png"), fit: "cover", x: 1000, y: 60, width: 500, height: 300 } },
        { op: "add", page: board.page.id, item: { id: `dia${s}`, type: "diagram", syntax: "mermaid", code: 'pie title Pets\n  "Dogs" : 60\n  "Cats" : 40', x: 980, y: 420, width: 560, height: 440 } },
      ]);
    });
    // The board's picture in the room (the texture on its surface): the picture red, the diagram not its placeholder
    await page.waitForFunction(
      () => {
        const c = window.friendsRobot.engine.rooms.instances.get(window.friendsRobot.room.mainBoard).built.named.display.material.map?.image;
        if (!c?.getContext) return false;
        const k = c.width / 1600;
        const [r, g, b] = c.getContext("2d").getImageData(Math.round(1250 * k), Math.round(210 * k), 1, 1).data;
        if (!(r > 180 && g < 70 && b < 70)) return false;
        const ph = Object.assign(document.createElement("canvas"), { width: c.width, height: c.height });
        window.__wbRender(ph, window.__wbBoard.page, { region: { x: 0, y: 0, width: 1600, height: 1000 }, theme: "classic", pattern: "none", background: true });
        const area = [Math.round(980 * k), Math.round(420 * k), Math.round(560 * k), Math.round(440 * k)];
        const pa = c.getContext("2d").getImageData(...area).data;
        const pb = ph.getContext("2d").getImageData(...area).data;
        let sum = 0;
        for (let i = 0; i < pa.length; i += 4) sum += Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
        return sum / (pa.length / 4) / 3 > 8;
      },
      { timeout: T(20000), polling: 250 },
    );
    // And in the room itself: the board's top right is red
    await lookAtBoard();
    await sleep(1200);
    await page.addStyleTag({ content: "#voice-mode *, body > .quick-toast { visibility: hidden !important } #voice-mode canvas { visibility: visible !important }" });
    await sleep(400);
    const rect = await page.evaluate(async () => {
      const THREE = await import("three");
      const e = window.friendsRobot.engine;
      const box = new THREE.Box3().setFromObject(e.rooms.instances.get(window.friendsRobot.room.mainBoard).built.named.display);
      const r = document.getElementById("voice-robot").getBoundingClientRect();
      const xs = [];
      const ys = [];
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const v = new THREE.Vector3(x, y, z).project(e.camera);
        xs.push(r.left + ((v.x + 1) / 2) * r.width);
        ys.push(r.top + ((1 - v.y) / 2) * r.height);
      }
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    });
    const clip = { x: Math.round(rect.x + rect.w * 0.66), y: Math.round(rect.y + rect.h * 0.1), width: Math.round(rect.w * 0.24), height: Math.round(rect.h * 0.22) };
    const shot = await page.screenshot({ clip, encoding: "base64" });
    const redShare = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      c.getContext("2d").drawImage(img, 0, 0);
      const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] > 120 && px[i] > px[i + 1] * 2 && px[i] > px[i + 2] * 2) n++;
      return n / (px.length / 4);
    }, shot);
    await page.screenshot({ path: path.join(SHOTS, "board-shows-pictures.png") });
    await page.evaluate(() => document.querySelectorAll("style").forEach((el) => el.textContent.includes("#voice-mode *, body > .quick-toast") && el.remove()));
    assert.ok(redShare > 0.5, `the picture shows on the 3D board (${redShare.toFixed(2)} of its area red)`);
  });

  test("no errors on the page", () => {
    assert.deepStrictEqual(problems.filter((m) => !/WebGL|GPU|AudioContext|getUserMedia|NotAllowed/.test(m)), []);
  });
});
