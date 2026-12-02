// `npm run doctor`: checks Node, local storage, backups, API keys, and cloud AI configuration.
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const fakeAi = require("./helpers/fake-ai");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-doctor-"));
const dataDir = path.join(tempDir, "data");
Object.assign(process.env, { FRIENDS_DATA_DIR: dataDir, KEYRING_BACKEND: "file", LOG_LEVEL: "error" });
delete process.env.GEMINI_API_KEY;

const doctor = (env = {}) =>
  new Promise((resolve) =>
    execFile(process.execPath, [path.join(__dirname, "..", "scripts", "doctor.js")], { env: { ...process.env, ...env }, timeout: 30000 }, (err, stdout) => resolve({ code: err?.code || 0, out: String(stdout) }))
  );

describe("npm run doctor", () => {
  const ai = fakeAi.create();
  let brains;

  before(async () => {
    await ai.start();
    process.env.FRIENDS_GEMINI_API = ai.cloudUrl();
    brains = require("../server/brains");
  });

  after(async () => {
    await ai.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("checks local storage and warns when no cloud AI is configured", async () => {
    const { out, code } = await doctor();
    assert.strictEqual(code, 0);
    assert.match(out, /Your data is kept in /);
    assert.match(out, /No cloud AI configured yet/);
  });

  test("reports configured cloud AI once Gemini is added", async () => {
    await brains.saveBrain({ provider: "gemini", name: "Gemini", model: "gemini-3.8-flash", key: "test-key" });
    const { out, code } = await doctor();
    assert.strictEqual(code, 0);
    assert.match(out, /Cloud AI configured \(Gemini\)/);
  });

  test("unwritable data folder is a problem", async () => {
    const blocked = path.join(tempDir, "not-a-dir");
    fs.writeFileSync(blocked, "file");
    const target = path.join(blocked, "data");
    const { out, code } = await doctor({ FRIENDS_DATA_DIR: target });
    assert.match(out, /Can't write to /);
    assert.strictEqual(code, 1);
  });
});
