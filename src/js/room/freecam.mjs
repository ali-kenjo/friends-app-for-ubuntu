// ---------- The free camera in the live and voice view (1.3, C.1) ----------
// Pure math, no three.js and no DOM, so it's tested with node:test. The camera orbits a target:
//   position = target + dist · (sin(yaw)·cos(pitch), sin(pitch), cos(yaw)·cos(pitch))
// (yaw 0 looks at the room from the front, +z; pitch up from the floor). Every input changes the *goal*;
// step() eases the current view towards it (damping) or cuts (reduced motion). Bounds keep the camera above the
// floor, inside the walls the room has (open sides let it step back) and, in an open-air room, within a radius.
// Nothing here allocates per frame: step() and view() write into the objects they're given.
//
//   const cam = createFreeCam();  setFromView(cam, pos, target, fov);
//   orbit / pan / dolly / fly / turn / focus(cam, …)  then each frame: step(cam, dt); view(cam, out)
export const LIMITS = { minDist: 0.35, maxDist: 24, minPitch: -0.35, maxPitch: 1.52, minFov: 15, maxFov: 75 };
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function pose() {
  return { target: [0, 0.7, 0], yaw: 0, pitch: 0.25, dist: 4, fov: 34 };
}

export function createFreeCam() {
  return { goal: pose(), cur: pose(), bounds: null, moving: false, tmp: [0, 0, 0], tmp2: [0, 0, 0] };
}

function copyPose(to, from) {
  to.target[0] = from.target[0];
  to.target[1] = from.target[1];
  to.target[2] = from.target[2];
  to.yaw = from.yaw;
  to.pitch = from.pitch;
  to.dist = from.dist;
  to.fov = from.fov;
}

// The camera's position for a pose, written into out
export function positionOf(p, out = [0, 0, 0]) {
  const cp = Math.cos(p.pitch);
  out[0] = p.target[0] + p.dist * Math.sin(p.yaw) * cp;
  out[1] = p.target[1] + p.dist * Math.sin(p.pitch);
  out[2] = p.target[2] + p.dist * Math.cos(p.yaw) * cp;
  return out;
}

// A pose from a camera position and what it looks at
function poseFrom(p, pos, target) {
  const dx = pos[0] - target[0];
  const dy = pos[1] - target[1];
  const dz = pos[2] - target[2];
  const dist = Math.max(LIMITS.minDist, Math.hypot(dx, dy, dz));
  p.target[0] = target[0];
  p.target[1] = target[1];
  p.target[2] = target[2];
  p.dist = dist;
  p.pitch = Math.asin(clamp(dy / dist, -1, 1));
  p.yaw = Math.atan2(dx, dz);
  return p;
}

// Starts from a view (the shot that was on screen): both the goal and the current view, so nothing jumps
export function setFromView(cam, pos, target, fov = cam.goal.fov) {
  poseFrom(cam.goal, pos, target);
  cam.goal.fov = clamp(Number(fov) || 34, LIMITS.minFov, LIMITS.maxFov);
  cam.goal.dist = clamp(cam.goal.dist, LIMITS.minDist, LIMITS.maxDist);
  cam.goal.pitch = clamp(cam.goal.pitch, LIMITS.minPitch, LIMITS.maxPitch);
  applyBounds(cam);
  copyPose(cam.cur, cam.goal);
  return cam;
}

// ---------- Input ----------
// Dragging: pixels → turns around the target (sensitivity 1 is usual; invertY flips up and down)
export function orbit(cam, dx, dy, { sensitivity = 1, invertY = false } = {}) {
  const g = cam.goal;
  g.yaw -= dx * 0.006 * sensitivity;
  g.pitch = clamp(g.pitch + dy * 0.004 * sensitivity * (invertY ? -1 : 1), LIMITS.minPitch, LIMITS.maxPitch);
  applyBounds(cam);
}

// Right or middle drag: the target slides in the picture's plane (the room follows the pointer)
export function pan(cam, dx, dy, { sensitivity = 1 } = {}) {
  const g = cam.goal;
  const k = g.dist * 0.0016 * sensitivity;
  const sy = Math.sin(g.yaw);
  const cy = Math.cos(g.yaw);
  const sp = Math.sin(g.pitch);
  const cp = Math.cos(g.pitch);
  // right = (cos yaw, 0, -sin yaw); up = (-sin yaw·sin pitch, cos pitch, -cos yaw·sin pitch).
  // Dragging right moves the room right (the target left); dragging down moves it down (the target up).
  g.target[0] += -dx * k * cy - dy * k * sy * sp;
  g.target[1] += dy * k * cp;
  g.target[2] += dx * k * sy - dy * k * cy * sp;
  applyBounds(cam);
}

// The wheel or a pinch: closer (steps < 0) or further; towards a point (what's under the pointer) when given
export function dolly(cam, steps, { toward = null, invertZoom = false, sensitivity = 1 } = {}) {
  const g = cam.goal;
  const s = (invertZoom ? -steps : steps) * Math.max(0.2, sensitivity);
  const before = g.dist;
  const after = clamp(before * Math.pow(1.12, s), LIMITS.minDist, LIMITS.maxDist);
  const f = after / before;
  if (toward && f < 1) {
    // Zooming in towards the point keeps it under the pointer: the target slides along to it
    for (let i = 0; i < 3; i++) g.target[i] = toward[i] + (g.target[i] - toward[i]) * f;
  }
  g.dist = after;
  applyBounds(cam);
  // Against a wall (it can't back off) or as close as it goes: the lens widens or narrows instead
  if (s > 0 && g.dist < before * 1.01) g.fov = clamp(g.fov * Math.pow(1.08, s), LIMITS.minFov, LIMITS.maxFov);
  else if (s < 0 && after <= LIMITS.minDist + 1e-6) g.fov = clamp(g.fov * Math.pow(1.08, s), LIMITS.minFov, LIMITS.maxFov);
}

// A pinch: the ratio of the fingers' spread now to when it started
export function pinch(cam, ratio, baseDist) {
  cam.goal.dist = clamp(baseDist / Math.max(0.05, ratio), LIMITS.minDist, LIMITS.maxDist);
  applyBounds(cam);
}

// Keys: forward/right/up in -1..1, dt seconds, speed m/s (W/S along the floor where the camera looks)
export function fly(cam, forward, right, up, dt, { speed = 1, fast = false, slow = false } = {}) {
  if (!forward && !right && !up) return;
  const g = cam.goal;
  const v = 1.8 * speed * (fast ? 3 : 1) * (slow ? 0.3 : 1) * dt;
  const sy = Math.sin(g.yaw);
  const cy = Math.cos(g.yaw);
  // Looking along -(sin yaw, ·, cos yaw); right is (cos yaw, 0, -sin yaw)
  g.target[0] += (-sy * forward + cy * right) * v;
  g.target[2] += (-cy * forward - sy * right) * v;
  g.target[1] += up * v;
  applyBounds(cam);
}

// The arrow keys: the camera turns where it stands (radians)
export function turn(cam, dyaw, dpitch) {
  const g = cam.goal;
  const pos = positionOf(g, cam.tmp);
  g.yaw += dyaw;
  g.pitch = clamp(g.pitch + dpitch, LIMITS.minPitch, LIMITS.maxPitch);
  // The target moves around the camera, which stays put
  const cp = Math.cos(g.pitch);
  g.target[0] = pos[0] - g.dist * Math.sin(g.yaw) * cp;
  g.target[1] = pos[1] - g.dist * Math.sin(g.pitch);
  g.target[2] = pos[2] - g.dist * Math.cos(g.yaw) * cp;
  applyBounds(cam);
}

// Frames a thing: centre [x, y, z] and its radius; from where the camera is now, or from a direction (yaw, pitch)
export function focus(cam, center, radius, { yaw = null, pitch = null, margin = 1.35 } = {}) {
  const g = cam.goal;
  g.target[0] = center[0];
  g.target[1] = center[1];
  g.target[2] = center[2];
  const half = ((g.fov * Math.PI) / 180) / 2;
  g.dist = clamp((Math.max(0.15, radius) * margin) / Math.sin(half), LIMITS.minDist, LIMITS.maxDist);
  if (yaw !== null) g.yaw = yaw;
  if (pitch !== null) g.pitch = clamp(pitch, LIMITS.minPitch, LIMITS.maxPitch);
  applyBounds(cam);
}

// Keeps something (the robot, [x, z] with a radius) out of the line from the camera to what it shows: the camera
// swings round the target a little, to the nearer side that's clear. Returns true when the view is clear.
export function avoid(cam, obstacle, radius = 0.45) {
  const g = cam.goal;
  const yaw0 = g.yaw;
  for (const off of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
    g.yaw = yaw0 + off;
    const p = positionOf(g, cam.tmp);
    // Distance from the obstacle to the segment camera → target, on the floor plan
    const ax = p[0];
    const az = p[2];
    const bx = g.target[0];
    const bz = g.target[2];
    const dx = bx - ax;
    const dz = bz - az;
    const t = clamp(((obstacle[0] - ax) * dx + (obstacle[1] - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if (Math.hypot(ax + dx * t - obstacle[0], az + dz * t - obstacle[1]) > radius) {
      applyBounds(cam);
      return true;
    }
  }
  g.yaw = yaw0;
  return false;
}

// Goes straight to a view (a saved shot, the whole room): eased, or at once when cut
export function goTo(cam, pos, target, fov, { cut = false } = {}) {
  poseFrom(cam.goal, pos, target);
  if (fov) cam.goal.fov = clamp(fov, LIMITS.minFov, LIMITS.maxFov);
  applyBounds(cam);
  if (cut) copyPose(cam.cur, cam.goal);
}

// ---------- Each frame ----------
// Eases the view towards the goal (rate per second); cut: there at once. Returns true while it's still moving.
export function step(cam, dt, { rate = 10, cut = false } = {}) {
  const c = cam.cur;
  const g = cam.goal;
  if (cut) {
    copyPose(c, g);
    cam.moving = false;
    return false;
  }
  const k = 1 - Math.exp(-rate * Math.max(0, dt));
  // The shortest way round
  let dyaw = (g.yaw - c.yaw) % TAU;
  if (dyaw > Math.PI) dyaw -= TAU;
  if (dyaw < -Math.PI) dyaw += TAU;
  c.yaw += dyaw * k;
  c.pitch += (g.pitch - c.pitch) * k;
  c.dist += (g.dist - c.dist) * k;
  c.fov += (g.fov - c.fov) * k;
  for (let i = 0; i < 3; i++) c.target[i] += (g.target[i] - c.target[i]) * k;
  const left = Math.abs(dyaw) + Math.abs(g.pitch - c.pitch) + Math.abs(g.dist - c.dist) * 0.2 + Math.abs(g.target[0] - c.target[0]) + Math.abs(g.target[1] - c.target[1]) + Math.abs(g.target[2] - c.target[2]);
  if (left < 1e-4) copyPose(c, g);
  cam.moving = left >= 1e-4;
  return cam.moving;
}

// The current view into out: { position: [3], target: [3], fov, near, far }
export function view(cam, out) {
  const c = cam.cur;
  positionOf(c, out.position);
  out.target[0] = c.target[0];
  out.target[1] = c.target[1];
  out.target[2] = c.target[2];
  out.fov = c.fov;
  // Near and far follow how close the camera is and how big the room is
  out.near = clamp(c.dist * 0.02, 0.02, 0.1);
  out.far = Math.max(40, (cam.bounds?.span || 10) * 3 + c.dist);
  return out;
}

// What the goal view is (to save it, or remember it for the room)
export function goalView(cam) {
  const pos = positionOf(cam.goal, [0, 0, 0]).map((v) => Math.round(v * 1000) / 1000);
  return { pos, target: cam.goal.target.map((v) => Math.round(v * 1000) / 1000), fov: Math.round(cam.goal.fov * 2) / 2 };
}

// ---------- Bounds ----------
// From a room document: walls keep the camera in (15 cm off them), open sides let it step back 6 m, the floor
// is below it, the ceiling (when there is one) above; an open-air room keeps it within a radius.
export function roomBounds(room) {
  const { w, d, h } = room.size;
  const walls = room.architecture?.walls || {};
  const openAir = Boolean(room.architecture?.openAir) || !(walls.back || walls.left || walls.right || walls.front);
  const m = 0.15;
  const away = 6;
  const span = Math.max(w, d);
  return {
    minX: walls.left ? -w / 2 + m : -w / 2 - away,
    maxX: walls.right ? w / 2 - m : w / 2 + away,
    minZ: walls.back ? -d / 2 + m : -d / 2 - away,
    maxZ: walls.front ? d / 2 - m : d / 2 + away,
    minY: 0.15,
    maxY: room.architecture?.ceiling?.kind && room.architecture.ceiling.kind !== "none" ? h - 0.12 : Math.max(h * 2.5, 6),
    radius: openAir ? span * 1.4 + 2 : 0,
    span,
  };
}

export function setBounds(cam, bounds) {
  cam.bounds = bounds;
  applyBounds(cam);
  copyPose(cam.cur, cam.goal);
}

// The target stays inside; the camera's position too (when it would be outside, the camera comes closer
// along its line to the target, so it keeps looking at the same thing)
export function applyBounds(cam) {
  const b = cam.bounds;
  if (!b) return;
  const g = cam.goal;
  const t = g.target;
  t[0] = clamp(t[0], b.minX, b.maxX);
  t[1] = clamp(t[1], b.minY - 0.1, b.maxY);
  t[2] = clamp(t[2], b.minZ, b.maxZ);
  if (b.radius) {
    const r = Math.hypot(t[0], t[2]);
    if (r > b.radius) {
      t[0] *= b.radius / r;
      t[2] *= b.radius / r;
    }
  }
  // Shorten the distance until the camera is inside (a few halvings are plenty)
  const pos = positionOf(g, cam.tmp2);
  if (!inside(b, pos)) {
    let lo = LIMITS.minDist;
    let hi = g.dist;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      g.dist = mid;
      if (inside(b, positionOf(g, cam.tmp2))) lo = mid;
      else hi = mid;
    }
    g.dist = lo;
    // Still outside at the shortest distance (looking at a wall from behind it): the camera is lifted in
    const p = positionOf(g, cam.tmp2);
    if (!inside(b, p)) poseFrom(g, [clamp(p[0], b.minX, b.maxX), clamp(p[1], b.minY, b.maxY), clamp(p[2], b.minZ, b.maxZ)], t);
  }
}

function inside(b, p) {
  if (p[1] < b.minY || p[1] > b.maxY) return false;
  if (b.radius) return Math.hypot(p[0], p[2]) <= b.radius + 1e-6;
  return p[0] >= b.minX - 1e-6 && p[0] <= b.maxX + 1e-6 && p[2] >= b.minZ - 1e-6 && p[2] <= b.maxZ + 1e-6;
}

// ---------- Ready-made views ----------
// The whole room, from the front and above; from straight above; at eye level in front of a point
export function wholeRoom(room) {
  const { w, d, h } = room.size;
  return { pos: [w * 0.42, Math.min(h * 0.85, 2.4), d * 0.62 + Math.max(w, d) * 0.35], target: [0, 0.7, -d * 0.1], fov: 42 };
}
export function fromAbove(room) {
  const { w, d, h } = room.size;
  const ceiling = room.architecture?.ceiling?.kind && room.architecture.ceiling.kind !== "none";
  return { pos: [0, ceiling ? h - 0.15 : Math.max(w, d) * 1.25 + 1, d * 0.12], target: [0, 0, 0], fov: 50 };
}
export function eyeLevel(at, facing = 0, dist = 2.2, height = 1.05) {
  const r = (facing * Math.PI) / 180;
  return { pos: [at[0] + Math.sin(r) * dist, height, at[2] + Math.cos(r) * dist], target: [at[0], height * 0.72, at[2]], fov: 30 };
}
