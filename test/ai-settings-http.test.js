// The helper's side of Settings → AI & privacy, through HTTP: saving only what changed, the new settings and what they
// are cleaned to, what this computer is, the services, usage, and what Privacy keeps and clears.
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fakeOpenai = require("./helpers/fake-openai");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-ai-settings-"));
Object.assign(process.env, { FRIENDS_DATA_DIR: tempDir, KEYRING_BACKEND: "file", LOG_LEVEL: "error", FRIENDS_FAKE_GPU: JSON.stringify({ totalMb: 8192, usedMb: 300, name: "Fake RTX" }) });
delete process.env.GEMINI_API_KEY;

describe("AI & privacy in the helper", () => {
  const service = fakeOpenai.create({ keys: ["good-key"], models: ["small-model", "big-model"] });
  let server, base, settings, brains, chats;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };

  before(async () => {
    await service.start();
    settings = require("../server/settings");
    brains = require("../server/brains");
    chats = require("../server/chats");
    server = require("../server/server").start(0, "127.0.0.1");
    await new Promise((r) => (server.listening ? r() : server.on("listening", r)));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    await new Promise((r) => server.close(r));
    await service.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("a patch changes only what it names, so a stale copy of the rest can't undo what the helper changed meanwhile", async () => {
    settings.set({ ...settings.get(), theme: { ...settings.get().theme, accent: "#123456" } });
    // the page loaded the settings before that change and now saves one switch
    const patched = await call("PATCH", "/api/settings", { privacy: { shareMemoryWithCloud: false } });
    assert.strictEqual(patched.status, 200);
    assert.strictEqual(patched.body.privacy.shareMemoryWithCloud, false);
    assert.strictEqual(patched.body.theme.accent, "#123456", "other settings are kept as the helper has them");
    assert.strictEqual(settings.get().privacy.shareMemoryWithCloud, false);
    await call("PATCH", "/api/settings", { privacy: { shareMemoryWithCloud: true } });
    assert.strictEqual(settings.get().privacy.redact.keys, true, "its neighbours in the same part are kept too");
  });

  test("what is sent is cleaned: numbers stay in their range, odd choices go back to the default, extra keys are dropped", async () => {
    const r = await call("PATCH", "/api/settings", {
      aiControl: { maxTokens: -5, timeoutSeconds: 99999, retries: 50 },
      routing: { fallback: "bogus", taskBrain: -3 },
      privacy: { keepChatsDays: 9999999, redact: { emails: "yes", phones: true, nonsense: true } },
      invented: { x: 1 },
    });
    const s = r.body;
    assert.deepStrictEqual([s.aiControl.maxTokens, s.aiControl.timeoutSeconds, s.aiControl.retries], [0, 3600, 5]);
    assert.deepStrictEqual([s.routing.fallback, s.routing.taskBrain], ["off", 0]);
    assert.strictEqual(s.privacy.keepChatsDays, 3650);
    assert.deepStrictEqual(s.privacy.redact, { keys: true, cards: true, emails: false, phones: true });
    assert.strictEqual(s.invented, undefined);
    await call("PATCH", "/api/settings", { privacy: { redact: { phones: false } } });
  });

  test("a patch can't reach into the prototype", async () => {
    await fetch(base + "/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: '{"__proto__":{"polluted":true},"privacy":{"__proto__":{"polluted":true}}}' });
    assert.strictEqual({}.polluted, undefined);
  });

  test("the cloud services to pick from, and what a pasted key is", async () => {
    const list = (await call("GET", "/api/services")).body;
    assert.ok(list.cloud.length >= 20);
    assert.ok(list.cloud.some((s) => s.id === "gemini" && s.native));
    const r = await call("POST", "/api/services/recognise", { input: "gsk_abcdefghijklmnopqrstuvwx" });
    assert.deepStrictEqual(r.body.matches, ["groq"]);
  });

  test("adding several models over HTTP, then each AI's use today and its own settings", async () => {
    const added = await call("POST", "/api/brains/bulk", { provider: "openai", service: "groq", baseUrl: service.url(), key: "good-key", models: ["small-model", "big-model"] });
    assert.strictEqual(added.status, 200);
    assert.deepStrictEqual(added.body.added, ["small-model", "big-model"]);
    const [a, b] = added.body.state.brains;
    const patched = await call("PATCH", `/api/brains/${b.id}`, { name: "Big one", params: { dailyLimit: 5 } });
    assert.strictEqual(patched.body.brains[1].name, "Big one");
    assert.deepStrictEqual(patched.body.brains[1].params, { dailyLimit: 5 });
    const moved = await call("POST", `/api/brains/${b.id}/move`, { direction: "up" });
    assert.deepStrictEqual(moved.body.brains.map((x) => x.id), [b.id, a.id]);
    const brain = brains.getForChat(a.id);
    await brain.api.generateText({ key: brain.key, model: brain.model, prompt: "hi" });
    const u = (await call("GET", "/api/usage")).body;
    assert.strictEqual(u.byBrain[a.id].calls >= 1, true);
    assert.strictEqual(u.byBrain[b.id].calls, 0);
    assert.ok(Array.isArray(u.days));
    assert.strictEqual((await call("PATCH", "/api/brains/999", { name: "x" })).status >= 400, true);
  });

  test("what could leave this computer, and how much is kept", async () => {
    const r = (await call("GET", "/api/privacy")).body;
    assert.ok(r.leaving.some((x) => x.kind === "ai" && x.name === "Groq" || x.name === "Big one"), "the cloud AIs that are on");
    assert.ok(r.leaving.some((x) => x.id === "updates"), "the update check");
    assert.deepStrictEqual(r.redacting.sort(), ["cards", "keys"]);
  });

  test("old chats are deleted after the number of days you chose, and only those", async () => {
    const privacy = require("../server/privacy");
    const make = (title, ageDays) => {
      const chat = chats.create(title);
      chat.messages.push({ id: title, role: "user", text: title, at: Date.now() });
      chat.updatedAt = Date.now() - ageDays * 86400000;
      chats.save(chat, { touch: false });
      return chat.id;
    };
    const old = make("old chat", 40);
    const recent = make("recent chat", 3);
    assert.strictEqual(privacy.pruneChats(0), 0, "0 days: keep everything");
    assert.strictEqual(privacy.pruneChats(30), 1);
    const left = chats.list().map((c) => c.id);
    assert.ok(!left.includes(old) && left.includes(recent));
  });

  test("clearing chats, memories and notes asks for a known kind and reports what went", async () => {
    settings.patch({ memory: { items: [{ id: "1", text: "likes tea" }, { id: "2", text: "has a dog" }] } });
    const r = (await call("POST", "/api/privacy/clear", { what: "memories" })).body;
    assert.strictEqual(r.cleared.memories, 2);
    assert.strictEqual(settings.get().memory.items.length, 0);
    const chatsGone = (await call("POST", "/api/privacy/clear", { what: "chats" })).body;
    assert.ok(chatsGone.cleared.chats >= 1);
    assert.strictEqual(chats.list().length, 0);
    assert.strictEqual((await call("POST", "/api/privacy/clear", { what: "everything-else" })).status >= 400, true);
  });
});
