// The whiteboard in the room (src/js/room/boards.mjs): the main board, "This is my whiteboard", board documents per
// thing, cleaning and the schema 2 upgrade, the command, and history.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let B, M, T, ops, C, H;
before(async () => {
  B = await import("../src/js/room/boards.mjs");
  M = await import("../src/js/room/model.mjs");
  T = await import("../src/js/room/templates.mjs");
  ops = await import("../src/js/room/editor/ops.mjs");
  C = await import("../src/js/room/commands.mjs");
  H = await import("../src/js/room/editor/history.mjs");
});
const withBoards = () => {
  let r = T.templateRoom("empty", { now: 1 });
  r = ops.addAsset(r, "chalkboard", { pos: [-1, 1.2, -2], slot: "wall" }).room;
  r = ops.addAsset(r, "whiteboard", { pos: [1, 0, -1.5] }).room;
  r = ops.addAsset(r, "sofa", { pos: [0, 0, 0.5] }).room;
  return M.sanitizeRoom(r);
};

describe("boards in the room", () => {
  test("the main board: the chosen one, else one that shows your board, else the first board-like thing", () => {
    let r = withBoards();
    assert.equal(B.mainBoard(r).type, "chalkboard", "the first board-like thing");
    r = { ...r, assets: r.assets.map((a) => (a.type === "whiteboard" ? { ...a, state: { ...a.state, mirror: true } } : a)) };
    assert.equal(B.mainBoard(r).type, "whiteboard", "the one that shows your board");
    const chalk = r.assets.find((a) => a.type === "chalkboard").id;
    r = B.chooseBoard(r, chalk);
    assert.equal(B.mainBoard(r).id, chalk, "the chosen one");
    assert.equal(r.assets.find((a) => a.id === chalk).state.mirror, true);
    assert.equal(B.mainBoard(T.templateRoom("empty", { now: 1 })), null);
    assert.equal(B.chooseBoard(r, r.assets.find((a) => a.type === "sofa").id), r, "a sofa isn't a board");
  });

  test("board documents per thing; cleaned (only board-like things that exist, valid ids)", () => {
    let r = withBoards();
    const wb = r.assets.find((a) => a.type === "whiteboard").id;
    r = B.chooseBoard(r, wb, "board-123");
    assert.equal(B.boardFor(r, wb), "board-123");
    const clean = M.sanitizeRoom({ ...r, mainBoard: "ghost", boards: { [wb]: "board-123", sofa: "x", ghost: "y", [r.assets[0].id]: "bad id!" } });
    assert.equal(clean.mainBoard, null);
    assert.deepEqual(clean.boards, { [wb]: "board-123" });
    assert.equal(M.sanitizeRoom(r).mainBoard, wb);
    // Back to the open board
    assert.equal(B.boardFor(B.chooseBoard(r, wb, null), wb), null);
  });

  test("schema 1 rooms get no main board; the command; undo", () => {
    const up = M.sanitizeRoom(M.migrateRoom({ schema: 1, id: "old", name: "Old", assets: [] }));
    assert.equal(up.mainBoard, null);
    assert.deepEqual(up.boards, {});
    const r = withBoards();
    const wb = r.assets.find((a) => a.type === "whiteboard").id;
    const res = C.run(r, { op: "my_board", target: wb });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.room.mainBoard, wb);
    assert.equal(res.text, "the Whiteboard is your whiteboard now");
    assert.equal(C.run(r, { op: "my_board", target: "sofa" }).reason, "unsupported");
    const hist = new H.History();
    hist.push(res.text, r, res.room);
    assert.equal(hist.undo(res.room).room.mainBoard, r.mainBoard);
  });
});
