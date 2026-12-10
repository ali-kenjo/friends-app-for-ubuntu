// ---------- Where the robot looks (1.3, D.1) ----------
// Pure. Settings → Robot → "Where it looks": at you (the camera, wherever you fly it), following your face through
// the webcam (around the camera's direction), or natural (the 1.2 behaviour: the seat you picked, the pointer).
// The engine turns the camera's position into angles from the robot's head (relativeAngles) and the animator's
// units (toAnimator); the behaviour engine turns the body to face "you" (the camera on the floor) while it listens
// or talks, so the head never has to twist past its limit for long.
export const GAZE_SETTINGS = [
  { id: "you", label: "At you", about: "Head and eyes find the camera, wherever you move it, while it listens and talks" },
  { id: "face", label: "Follow my face", about: "Its eyes follow you through the webcam. Everything stays on this computer." },
  { id: "natural", label: "Natural", about: "It looks where you sit and at the pointer, as before" },
];
export const GAZE_IDS = GAZE_SETTINGS.map((g) => g.id);

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const RAD = Math.PI / 180;

// A point in the room seen from the robot: yaw (radians; + is the viewer's right when the robot faces the front of
// the room) and pitch (+ up) from its head. robot: { x, z, yaw (degrees, 0 faces +z), headY }
export function relativeAngles(robot, point, out = { yaw: 0, pitch: 0 }) {
  const dx = point[0] - robot.x;
  const dz = point[2] - robot.z;
  const dy = point[1] - (robot.headY ?? 1);
  const r = -(robot.yaw || 0) * RAD;
  const lx = dx * Math.cos(r) + dz * Math.sin(r);
  const lz = -dx * Math.sin(r) + dz * Math.cos(r);
  out.yaw = Math.atan2(lx, lz);
  out.pitch = Math.atan2(dy, Math.hypot(lx, lz));
  return out;
}

// Angles → the animator's look (-1..1-ish: the same scale as a look at a thing it's using)
export function toAnimator(angles, out = { x: 0, y: 0 }) {
  out.x = clamp(angles.yaw / 0.9, -1.2, 1.2);
  out.y = clamp(angles.pitch / 0.6, -1, 1);
  return out;
}

// Does it look at the camera now? Only while it listens or talks (idle, it looks around), not in "natural"
export const usesCamera = (setting, state) => setting !== "natural" && (state === "talking" || state === "listening");

// Where "you" are on the floor for the behaviour engine (it turns its body to you): the camera, or null
// for the usual place in front of the room
export const youOnFloor = (setting, camPos) => (setting === "natural" || !camPos ? null : [camPos[0], camPos[2]]);

// With "Follow my face": the face's place in the webcam picture shifts the look around the camera's direction
export function withFace(look, face, out = { x: 0, y: 0 }) {
  out.x = clamp(look.x + (face ? face.x * 0.45 : 0), -1.2, 1.2);
  out.y = clamp(look.y + (face ? face.y * 0.35 : 0), -1, 1);
  return out;
}

// 1.2 settings: followFace on → "Follow my face"; otherwise "At you"
export function sanitizeGaze(value, followFace = false) {
  return GAZE_IDS.includes(value) ? value : followFace === true ? "face" : "you";
}

export function labels() {
  return GAZE_SETTINGS.flatMap((g) => [g.label, g.about]);
}
