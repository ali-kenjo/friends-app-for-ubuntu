// ---------- The board in the room, in voice mode (1.3, B.1–B.2) ----------
// With the robot shown, voice mode has no floating whiteboard: your board is on the room's main board (room/boards.mjs).
// The toolbar's Whiteboard button (B), "show me the board" and the AI's cue to show it take the camera there. The
// first time, that board starts showing your board (mirroring on for the chosen board).
import { t } from "../i18n.js";
import { announce } from "../a11y.js";
import { robot } from "../robot/index.js";
import { mainBoard, chooseBoard } from "../room/boards.mjs";

export function showBoard({ quiet = false } = {}) {
  const room = robot.room;
  const e = robot.engine;
  if (!room || !e?.behaving()) return false;
  const b = mainBoard(room);
  if (!b) {
    document.dispatchEvent(new CustomEvent("friends:board-missing"));
    if (!quiet) announce(t("There's no board in this room yet."));
    return false;
  }
  if (!b.state?.mirror || room.mainBoard !== b.id) robot.setRoom(chooseBoard(room, b.id));
  e.freeCam.focusAsset(b.id);
  if (!quiet) announce(t("Camera: the board"));
  return true;
}

document.addEventListener("friends:board-show", (e) => showBoard(e.detail || {}));
