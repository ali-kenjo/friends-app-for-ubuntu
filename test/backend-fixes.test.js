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
const openai = require("../server/openai");
const whiteboard = require("../server/whiteboard");
const whiteboardTools = require("../server/whiteboard-tools");
const tools = require("../server/tools");
const life = require("../server/life");
const ha = require("../server/connectors/homeassistant");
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
    // Not shaped like a real key, so GitHub's secret scanning doesn't flag it.
    process.env.GEMINI_API_KEY = "test-gemini-env-key";
    try {
      assert.equal(keys.getKey(4242, { provider: "gemini" }), "test-gemini-env-key");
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
    // A fake token, put together at run time so no token-shaped text sits in the code
    // (GitHub's secret scanning would report it as a leaked Telegram token).
    const tgToken = `123456789:${"AA"}${"x".repeat(33)}`;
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

  test("whiteboard_run_script enforces user-item protection on clear", async () => {
    const board = whiteboard.create({ title: "Protected Board", author: "user" });
    whiteboard.setCurrent(board.id);
    const pageId = board.pages[0].id;
    whiteboard.apply(board.id, [{ op: "add", page: pageId, item: { id: "u1", type: "sticky", x: 100, y: 100, width: 180, height: 140, text: "User idea", author: "user" } }], { actor: "user" });

    const s = settings.get();
    // Chat user declining confirmation keeps user items intact
    const chatDeclined = await whiteboardTools.run(
      "whiteboard_run_script",
      { boardId: board.id, script: "clear()" },
      { settings: s, source: "chat", confirm: async () => false }
    );
    assert.ok(chatDeclined.error);
    assert.equal(whiteboard.get(board.id).pages[0].items.length, 1);
  });

  test("Tools declarations deduplicate delete_calendar_event and allow local calendar deletion", async () => {
    const s = structuredClone(settings.get());

    const decls = tools.declarations(s, { workspace: true });
    const names = decls.map((d) => d.name);
    assert.equal(names.filter((n) => n === "delete_calendar_event").length, 1);

    // Local calendar default end time stays in local timezone
    const ev = life.addCalendarEvent({ title: "Local Sync", start: "2026-12-01T09:30" });
    assert.equal(ev.end, "2026-12-01T10:30");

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

  test("Studio GLB blocks external URIs; Electron policy restricts popups", () => {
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
