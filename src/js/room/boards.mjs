// ---------- The whiteboard in the room (1.3, B.2) ----------
// Pure. Things with a writing surface can show a whiteboard: the whiteboard (any of its styles), the chalkboard, the
// easel and the pinboard. A room has one main board: the one voice mode shows your board on, the robot writes on and
// the camera goes to for "show me the board". It's the one you chose ("This is my whiteboard"), else the first
// board-like thing that shows your board, else the first board-like thing. Each one can show a board document of its
// own (room.boards: { assetId: boardId }); without one it shows the board that's open (the active one).
export const BOARD_TYPES = ["whiteboard", "chalkboard", "easel", "pinboard"];
export const isBoard = (asset) => Boolean(asset && BOARD_TYPES.includes(asset.type));

export function mainBoard(room) {
  if (!room) return null;
  const list = room.assets.filter((a) => isBoard(a) && !a.hidden);
  return list.find((a) => a.id === room.mainBoard) || list.find((a) => a.state?.mirror) || list[0] || null;
}

// The board document a thing shows (null: the active one)
export const boardFor = (room, assetId) => room?.boards?.[assetId] || null;

// "This is my whiteboard": the main board, showing your board (and which board document, when given)
export function chooseBoard(room, assetId, boardId = undefined) {
  const a = room.assets.find((x) => x.id === assetId);
  if (!isBoard(a)) return room;
  const boards = { ...(room.boards || {}) };
  if (boardId !== undefined) {
    if (boardId) boards[assetId] = boardId;
    else delete boards[assetId];
  }
  return { ...room, mainBoard: assetId, boards, assets: room.assets.map((x) => (x.id === assetId ? { ...x, state: { ...x.state, mirror: true } } : x)) };
}

// Cleaning (model.mjs): the main board must be a board-like thing in the room; mapped boards valid ids
export function cleanBoards(raw, assets) {
  const ids = new Set(assets.filter(isBoard).map((a) => a.id));
  const id = typeof raw?.mainBoard === "string" && ids.has(raw.mainBoard) ? raw.mainBoard : null;
  const boards = {};
  if (raw?.boards && typeof raw.boards === "object" && !Array.isArray(raw.boards)) {
    for (const [k, v] of Object.entries(raw.boards)) if (ids.has(k) && typeof v === "string" && /^[\w-]{1,64}$/.test(v)) boards[k] = v;
  }
  return { mainBoard: id, boards };
}
