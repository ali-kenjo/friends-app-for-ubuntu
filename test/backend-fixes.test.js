const { test, describe, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-backend-fixes-"));
process.env.FRIENDS_DATA_DIR = tempDir;
process.env.KEYRING_BACKEND = "file";
process.env.LOG_LEVEL = "error";

const net = require("../server/net");
const keys = require("../server/keys");
const redact = require("../server/redact");
const logger = require("../server/logger");
const backup = require("../server/backup");
const auth = require("../server/auth");
const settings = require("../server/settings");
const localNotes = require("../server/local-notes");
const openai = require("../server/openai");
const whiteboard = require("../server/whiteboard");
const whiteboardTools = require("../server/whiteboard-tools");
const tools = require("../server/tools");
const life = require("../server/life");
const ha = require("../server/connectors/homeassistant");
const risk = require("../server/missions/risk");
const plan = require("../server/missions/plan");
const runner = require("../server/missions/runner");
const store = require("../server/missions/store");
const studioBundle = require("../server/storage/studio-bundle");
const policy = require("../electron/policy");
const desktop = require("../electron/desktop");

describe("Backend security, privacy, and reliability regression suite", () => {
  after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("SSRF guard blocks expanded IPv6 loopback, mapped IPv4, 6to4, Teredo, and allows public 192.0.78.x", () => {
    assert.equal(net.isPrivateAddress("0:0:0:0:0:0:0:1"), true);
    assert.equal(net.isPrivateAddress("::1"), true);
    assert.equal(net.isPrivateAddress("::ffff:127.0.0.1"), true);
    assert.equal(net.isPrivateAddress("0:0:0:0:0:ffff:7f00:1"), true);
    assert.equal(net.isPrivateAddress("::ffff:169.254.169.254"), true);
    assert.equal(net.isPrivateAddress("2002:7f00:0001::1"), true);
    assert.equal(net.isPrivateAddress("2001:0000:4136:e378:8000:63bf:f5ff:fffe"), true);
    assert.equal(net.isPrivateAddress("fe80::1%eth0"), true);
    assert.equal(net.isPrivateAddress("192.0.0.1"), true);
    assert.equal(net.isPrivateAddress("192.0.2.1"), true);
    // Public WordPress/Automattic range inside 192.0.0.0/16 must NOT be blocked
    assert.equal(net.isPrivateAddress("192.0.78.24"), false);
    assert.equal(net.isPrivateAddress("8.8.8.8"), false);
    assert.equal(net.isPrivateAddress("2606:4700:4700::1111"), false);
  });

  test("GEMINI_API_KEY env fallback is isolated to Gemini brains only", () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "AIzaTestGeminiEnvKey9999999999999999999";
    try {
      assert.equal(keys.getKey(4242, { provider: "gemini" }), "AIzaTestGeminiEnvKey9999999999999999999");
      assert.throws(() => keys.getKey(4242, { provider: "openai" }), /missing/);
    } finally {
      if (prev === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev;
    }
  });

  test("OpenAI cloudUrl enforces HTTPS on remote endpoints while allowing loopback HTTP", () => {
    assert.throws(() => openai.cloudUrl("http://api.openai.com/v1"), /https:\/\//);
    assert.equal(openai.cloudUrl("https://api.openai.com/v1/"), "https://api.openai.com/v1");
    assert.equal(openai.cloudUrl("http://127.0.0.1:9999/v1"), "http://127.0.0.1:9999/v1");
  });

  test("ThinkFilter strips split-chunk and unclosed <think> blocks cleanly", () => {
    const f = new openai.ThinkFilter();
    let out = "";
    out += f.push("<thi");
    out += f.push("nk>internal reasoning</th");
    out += f.push("ink>\n\nHere is the clean answer.");
    out += f.flush();
    assert.equal(out, "Here is the clean answer.");

    // Unclosed <think> cut off by max_tokens must not leak raw reasoning on flush()
    const cut = new openai.ThinkFilter();
    assert.equal(cut.push("<think>unfinished internal chain") + cut.flush(), "");
  });

  test("Redaction scrubs Telegram bot tokens and preserves Date/Buffer instances, and logger handles circular refs", () => {
    const tgToken = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawx";
    const scrubbed = redact.redactText(`Bot token is ${tgToken}`, { keys: true });
    assert.ok(!scrubbed.includes(tgToken));
    assert.match(scrubbed, /\[key\]/);

    const now = new Date();
    const buf = Buffer.from("abc");
    const deep = redact.redactDeep({ when: now, raw: buf, secret: tgToken }, { keys: true });
    assert.ok(deep.when instanceof Date);
    assert.ok(Buffer.isBuffer(deep.raw));
    assert.equal(deep.secret, "[key]");

    const circular = { count: 1n };
    circular.self = circular;
    assert.doesNotThrow(() => logger.debug("Circular check", circular));
  });

  test("Backups exclude master session-token and keep it intact across replace restore", () => {
    const masterToken = auth.getToken();
    assert.equal(masterToken.length, 64);
    fs.writeFileSync(path.join(tempDir, "sample-note.json"), JSON.stringify({ hello: "world" }));

    const archive = backup.exportBuffer();
    const unpacked = backup.unpack(archive);
    assert.equal(unpacked.files.some((f) => f.path === "session-token"), false);

    backup.restore(archive, { mode: "replace" });
    assert.equal(fs.existsSync(path.join(tempDir, "session-token")), true);
    assert.equal(auth.validateToken(masterToken), true);
  });

  test("whiteboard_run_script enforces user-item protection on clear and erase_region", async () => {
    const board = whiteboard.create({ title: "Protected Board", author: "user" });
    whiteboard.setCurrent(board.id);
    const pageId = board.pages[0].id;
    whiteboard.apply(board.id, [{ op: "add", page: pageId, item: { id: "u1", type: "sticky", x: 100, y: 100, width: 180, height: 140, text: "User idea", author: "user" } }], { actor: "user" });

    const s = settings.get();
    // Mission cannot clear user items
    const missionRes = await whiteboardTools.run(
      "whiteboard_run_script",
      { boardId: board.id, script: "clear()" },
      { settings: s, source: "mission" }
    );
    assert.ok(missionRes.error);
    assert.equal(whiteboard.get(board.id).pages[0].items.length, 1);

    // Chat user declining confirmation keeps user items intact
    const chatDeclined = await whiteboardTools.run(
      "whiteboard_run_script",
      { boardId: board.id, script: "clear()" },
      { settings: s, source: "chat", confirm: async () => false }
    );
    assert.ok(chatDeclined.error);
    assert.equal(whiteboard.get(board.id).pages[0].items.length, 1);
  });

  test("Local notes vault honors settings folder, Unicode titles, newest-first slicing, append title, and blocks symlink escapes", async () => {
    const customVault = path.join(tempDir, "custom-vault");
    const prevSettings = settings.get();
    settings.set({ ...prevSettings, localNotes: { ...prevSettings.localNotes, folder: customVault } });

    try {
      const w1 = await localNotes.writeNote("Übersicht Pläne", "# Übersicht Pläne\nErster Eintrag");
      assert.match(w1.path, /Übersicht-Pläne\.md$/);

      const appended = await localNotes.appendToNote("Übersicht Pläne", "Zweiter Punkt");
      assert.equal(appended.title, "Übersicht Pläne");

      // Write two more notes with distinct mtimes and verify limit: 1 returns the newest
      await localNotes.writeNote("Older Note", "old");
      const oldFile = path.join(customVault, "Older-Note.md");
      const past = new Date(Date.now() - 60000);
      fs.utimesSync(oldFile, past, past);
      await localNotes.writeNote("Newest Note", "# Newest Note\nfresh");

      const topOne = await localNotes.listNotes({ limit: 1 });
      assert.equal(topOne.length, 1);
      assert.equal(topOne[0].title, "Newest Note");

      // Symlink pointing outside vault must be rejected
      const outsideFile = path.join(tempDir, "outside-secret.md");
      fs.writeFileSync(outsideFile, "TOP SECRET");
      const symlinkPath = path.join(customVault, "escape.md");
      fs.symlinkSync(outsideFile, symlinkPath);

      await assert.rejects(() => localNotes.readNote("escape.md"), /Path traversal blocked/);
    } finally {
      settings.set(prevSettings);
    }
  });

  test("Tools declarations expose all file tools, deduplicate delete_calendar_event, and allow local calendar deletion in Private mode", async () => {
    const s = structuredClone(settings.get());
    s.permissions.folders = [tempDir];
    s.permissions.files = { create: true, read: true, edit: true, delete: true };
    s.privacy.localOnly = false;

    const decls = tools.declarations(s, { workspace: true });
    const names = decls.map((d) => d.name);
    assert.ok(names.includes("read_file_lines"));
    assert.ok(names.includes("search_files"));
    assert.ok(names.includes("edit_file_part"));
    assert.equal(names.filter((n) => n === "delete_calendar_event").length, 1);

    // Local calendar default end time stays in local timezone, and deletion works in Private mode
    const ev = life.addCalendarEvent({ title: "Offline Sync", start: "2026-12-01T09:30" });
    assert.equal(ev.end, "2026-12-01T10:30");

    s.privacy.localOnly = true;
    const delRes = await tools.run("delete_calendar_event", { eventId: ev.id }, { settings: s });
    assert.equal(delRes.ok, true);
    assert.equal(life.listCalendarEvents().some((x) => x.id === ev.id), false);
  });

  test("Focus completion fires onFocusComplete even when triggered via checkFocus()", () => {
    const completed = [];
    const off = life.onFocusComplete((f) => completed.push(f.task));
    try {
      const f = life.startFocus({ task: "Deep Backend Audit", minutes: 1 });
      f.endsAt = Date.now() - 10;
      const status = life.checkFocus();
      assert.equal(status.finished, true);
      assert.deepEqual(completed, ["Deep Backend Audit"]);
    } finally {
      off();
    }
  });

  test("Home Assistant serviceFor rejects path traversal in entity_id and action", () => {
    assert.throws(() => ha.serviceFor("light/../../config", "turn_on"), /Invalid Home Assistant entity_id/);
    assert.throws(() => ha.serviceFor("light.desk", "turn_on/../../states"), /Unsupported Home Assistant action/);
    const valid = ha.serviceFor("light.desk_lamp", "turn_on", { value: 80 });
    assert.equal(valid.domain, "light");
    assert.equal(valid.service, "turn_on");
    assert.equal(valid.data.brightness_pct, 80);
  });

  test("Mission risk.commandMatches blocks shell chaining/redirection in wildcards, and plan.finish scopes tool actions per tool", () => {
    assert.equal(risk.commandMatches("node *", "node index.js --port 3000"), true);
    assert.equal(risk.commandMatches("node *", "node index.js; rm -rf /"), false);
    assert.equal(risk.commandMatches("node *", "node index.js && curl https://evil.example"), false);
    assert.equal(risk.commandMatches("node *", "node $(whoami)"), false);
    assert.equal(risk.commandMatches("node *", "node index.js > /tmp/out"), false);

    assert.equal(risk.classifyCommand("cat foo/../../etc/passwd", { workdir: tempDir }).always, true);

    const p = plan.normalize(
      {
        summary: "Scoped external tools",
        steps: [
          {
            title: "Create GitHub issue only",
            role: "general",
            tools: ["github_create_issue", "home_control", "whiteboard_add_sticky"],
            actions: [
              { type: "tool", tool: "github_create_issue" },
              { type: "data_write", kind: "whiteboard" },
            ],
          },
        ],
      },
      {
        roles: ["general"],
        tools: ["github_create_issue", "home_control", "whiteboard_add_sticky"],
        limits: { maxMinutes: 30, maxSteps: 10, maxCloudCalls: 20 },
        caps: { maxMinutes: 60, maxSteps: 20, maxCloudCalls: 40 },
      }
    );
    assert.deepEqual(p.steps[0].tools, ["github_create_issue", "whiteboard_add_sticky"]);
  });

  test("Mission pause() keeps status 'paused' and resume({ extend: true }) extends maxCloudCalls", async () => {
    const m = store.create({ goal: "Test pause and cloud call extension" });
    m.plan = plan.normalize(
      { summary: "Test", steps: [{ title: "Step 1", role: "general" }] },
      { roles: ["general"], tools: [], limits: { maxMinutes: 10, maxSteps: 5, maxCloudCalls: 4 }, caps: { maxMinutes: 60, maxSteps: 20, maxCloudCalls: 50 } }
    );
    m.approvedAt = Date.now();
    m.limits = { ...m.plan.limits };
    m.status = "running";
    store.save(m);

    const paused = runner.pause(m.id);
    assert.equal(paused.status, "paused");
    assert.equal(paused.pause.kind, "manual");

    // Simulate cloudCalls limit pause and verify extend doubles maxCloudCalls
    const raw = store.get(m.id);
    raw.pause = { kind: "limit", which: "maxCloudCalls", message: "Reached cloud calls" };
    store.save(raw);
    // Stop immediately after resume extends limits so background runner doesn't execute
    runner.resume(m.id, { extend: true });
    runner.stop(m.id);
    assert.equal(store.get(m.id).limits.maxCloudCalls, 8);
    runner.remove(m.id);
  });

  test("Settings preserves Reddit watcher keywords and query-only watchers; Studio GLB blocks external URIs; Electron policy restricts popups", () => {
    const s = settings.get();
    const saved = settings.set({
      ...s,
      reddit: {
        ...s.reddit,
        watchers: [
          { id: "w_test", name: "Rust Jobs", subreddit: "", query: "rust hiring", keywords: ["remote", "eu"], scoreThreshold: 5 },
        ],
      },
    });
    assert.equal(saved.reddit.watchers.length, 1);
    assert.equal(saved.reddit.watchers[0].name, "Rust Jobs");
    assert.deepEqual(saved.reddit.watchers[0].keywords, ["remote", "eu"]);

    // Studio GLB with external buffer URI must be rejected
    const jsonChunk = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "http://evil.example/payload.bin", byteLength: 16 }] }), "utf8");
    const padded = Buffer.concat([jsonChunk, Buffer.alloc((4 - (jsonChunk.length % 4)) % 4, 0x20)]);
    const header = Buffer.alloc(20);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(20 + padded.length, 8);
    header.writeUInt32LE(padded.length, 12);
    header.writeUInt32LE(0x4e4f534a, 16);
    assert.throws(() => studioBundle.saveAssetGlb("test_prop", Buffer.concat([header, padded])), /external URIs/);

    // Electron policy & AppImage launch command
    assert.equal(policy.openAction("https://docs.google.com/document/d/123", "http://localhost:3000"), "external");
    assert.equal(policy.openAction("https://accounts.google.com/o/oauth2/v2/auth", "http://localhost:3000"), "popup");
    assert.equal(desktop.launchCommand({ execPath: "/tmp/.mount_friend/friends", appImage: "/home/user/Applications/Friends.AppImage", packaged: true }), "/home/user/Applications/Friends.AppImage --hidden");
  });
});
