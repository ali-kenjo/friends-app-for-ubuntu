// Cloud-only routing through the real HTTP helper: default cloud AI and same-kind cloud fallback.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const fakeOpenai = require("./helpers/fake-openai");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-routing-test-"));

let behave = { gemini: {} };
const hits = { gemini: 0 };

const fakeGemini = http.createServer(async (req, res) => {
  for await (const _ of req) {}
  if (req.url.startsWith("/models?")) return res.end(JSON.stringify({ models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }] }));
  if (req.url.includes(":generateContent")) return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }));
  if (req.url.includes(":streamGenerateContent")) {
    hits.gemini++;
    if (behave.gemini.status) return res.writeHead(behave.gemini.status).end(JSON.stringify({ error: { message: "broken" } }));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    return res.end(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: behave.gemini.text ?? "answer from Gemini" }] } }] })}\n\n`);
  }
  res.writeHead(404).end("{}");
});

const backupCloud = fakeOpenai.create({ keys: ["backup-key"], models: ["backup-model"] });

let server;
let base;
let settings;
let brains;
const url = (s) => `http://127.0.0.1:${s.address().port}`;

before(async () => {
  await new Promise((resolve) => fakeGemini.listen(0, "127.0.0.1", resolve));
  await backupCloud.start();
  process.env.FRIENDS_DATA_DIR = tempDir;
  process.env.KEYRING_BACKEND = "file";
  process.env.LOG_LEVEL = "error";
  process.env.FRIENDS_GEMINI_RETRY_MS = "0";
  process.env.FRIENDS_RETRY_MS = "1";
  process.env.FRIENDS_GEMINI_API = url(fakeGemini);
  delete process.env.GEMINI_API_KEY;
  settings = require("../server/settings");
  brains = require("../server/brains");
  const { start } = require("../server/server");
  await brains.saveBrain({ provider: "gemini", name: "Gemini", key: "test-key", model: "gemini-3.8-flash" });
  await brains.saveBrain({ provider: "openai", service: "groq", name: "Groq Backup", baseUrl: backupCloud.url(), key: "backup-key", model: "backup-model" });
  server = start(0, "127.0.0.1");
  await new Promise((resolve) => (server.listening ? resolve() : server.on("listening", resolve)));
  base = url(server);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => fakeGemini.close(resolve));
  await backupCloud.stop();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(() => {
  behave = { gemini: {} };
  hits.gemini = 0;
  backupCloud.reset();
  backupCloud.behave.text = "answer from Groq Backup";
  const s = settings.get();
  settings.set({ ...s, routing: { ...s.routing, fallback: "off" } });
});

async function chat(body) {
  const res = await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const events = [];
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const bytes of res.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines.filter(Boolean)) events.push(JSON.parse(line));
  }
  const text = events.filter((e) => e.type === "text").map((e) => e.text).join("");
  return { events, text, route: events.filter((e) => e.type === "route").at(-1), error: events.find((e) => e.type === "error")?.error };
}

describe("Cloud routing through the helper", () => {
  test("uses the active cloud AI and streams its reply", async () => {
    const r = await chat({ text: "hi" });
    assert.strictEqual(r.text, "answer from Gemini");
    assert.strictEqual(hits.gemini, 1);
  });

  test("falls back to the next cloud AI when fallback is enabled and the primary fails", async () => {
    const s = settings.get();
    settings.set({ ...s, routing: { ...s.routing, fallback: "same-kind" } });
    behave.gemini.status = 503;
    const r = await chat({ text: "hi" });
    assert.strictEqual(r.text, "answer from Groq Backup");
    assert.strictEqual(r.route?.name, "Groq Backup");
  });

  test("surfaces the error without fallback when fallback is off", async () => {
    behave.gemini.status = 503;
    const r = await chat({ text: "hi" });
    assert.ok(r.error);
    assert.strictEqual(r.text, "");
  });
});
