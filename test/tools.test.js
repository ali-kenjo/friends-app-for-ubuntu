// Tools: file/coding/mission/reddit tools are absent; local storage tools (notes, tasks, memory) stay active.
const { test, describe, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("Tools surface (no local work or coding tools; local storage stays)", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "friends-tools-test-"));
  process.env.FRIENDS_DATA_DIR = path.join(tempDir, "data");

  const tools = require("../server/tools");
  const settings = require("../server/settings");

  after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  test("coding, file-system, mission, GitHub, Reddit, and vault tools are not offered", () => {
    const names = tools.declarations(settings.get()).map((t) => t.name);
    for (const removed of ["read_file", "create_file", "edit_file", "delete_item", "list_folder", "search_files", "start_mission", "search_github", "github_my_repos", "reddit_search", "read_note", "search_notes", "write_note"]) {
      assert.ok(!names.includes(removed), `${removed} should not be offered`);
    }
  });

  test("local storage tools (Today tasks, AI notes, recall) stay offered and work", async () => {
    const s = settings.get();
    const names = tools.declarations(s).map((t) => t.name);
    for (const kept of ["add_task", "save_note", "recall_conversations"]) {
      assert.ok(names.includes(kept), `${kept} should stay available`);
    }
    const added = await tools.run("add_task", { title: "Buy milk" }, { settings: s });
    assert.strictEqual(added.ok, true);
    const saved = await tools.run("save_note", { title: "Tea", content: "Earl Grey" }, { settings: s });
    assert.strictEqual(saved.ok, true);
  });

  test("calling a removed file tool returns an error", async () => {
    const result = await tools.run("read_file", { path: "/etc/hosts" }, { settings: settings.get() });
    assert.ok(result.error);
  });
});
