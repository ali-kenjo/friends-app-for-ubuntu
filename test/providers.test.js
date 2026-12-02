// The provider layer: one interface for every AI, so another provider is one registration and nothing else changes.
const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.FRIENDS_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "friends-providers-"));
process.env.KEYRING_BACKEND = "file";
process.env.LOG_LEVEL = "error";

const providers = require("../server/providers");
const brains = require("../server/brains");

const complete = (extra = {}) => ({
  listModels: async () => ["one"],
  checkModel: async () => {},
  generateText: async ({ prompt }) => `echo: ${prompt}`,
  streamChat: async () => ({ text: "hi" }),
  ...extra,
});

describe("Providers", () => {
  test("Gemini and OpenAI-compatible cloud providers are built in, and have everything the helper calls", () => {
    assert.deepStrictEqual(providers.names().slice(0, 2), ["gemini", "openai"]);
    assert.strictEqual(providers.kindOf("gemini"), "cloud");
    assert.strictEqual(providers.kindOf("openai"), "cloud");
    for (const options of [{ provider: "gemini" }, { provider: "openai", baseUrl: "https://api.openai.com/v1" }]) {
      assert.deepStrictEqual(providers.missing(providers.create(options)), [], `${options.provider} has ${providers.REQUIRED}`);
    }
  });

  test("a new cloud provider is one registration, and the rest of the helper can use it", async () => {
    providers.register("acme", { kind: "cloud", label: "Acme AI", company: "Acme", create: () => complete() });
    assert.ok(providers.has("acme"));
    assert.strictEqual(providers.info("acme").company, "Acme");
    const api = providers.create({ provider: "acme" });
    assert.strictEqual(await api.generateText({ prompt: "ping" }), "echo: ping");
    // The brains module hands out the same api for a brain that uses it
    assert.strictEqual(await brains.apiFor({ provider: "acme", model: "m" }).generateText({ prompt: "pong" }), "echo: pong");
  });

  test("unknown providers default to cloud kind", () => {
    assert.strictEqual(providers.kindOf("acme"), "cloud");
    assert.strictEqual(providers.kindOf("nobody"), "cloud");
  });

  test("a provider that lacks a function, an unknown one and a bad registration are refused plainly", () => {
    providers.register("half", { kind: "cloud", create: () => ({ listModels: async () => [] }) });
    assert.throws(() => providers.create({ provider: "half" }), /missing checkModel, generateText, streamChat/);
    assert.throws(() => providers.create({ provider: "nobody" }), /That kind of AI isn't supported/);
    assert.throws(() => providers.register("bad", { kind: "elsewhere", create: () => ({}) }), /only cloud providers are supported/);
    assert.throws(() => providers.register("bad", { kind: "cloud" }), /needs create/);
  });
});
