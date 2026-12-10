// ---------- The free camera on the engine (1.3, C.1) ----------
// The live and voice view (the host with behave: true) can be looked around freely: left-drag turns around what
// you look at, right- or middle-drag moves it, the wheel goes closer towards the pointer, a double-click frames a
// thing, one finger turns and two fingers move and pinch. The keys (src/js/voice/freecam.js) fly it. Once you
// move it, it stays where you put it (it overrides the room's shot and the robot's framing) until "Back to auto";
// where you left it is remembered for the room (room.freeView). The math is src/js/room/freecam.mjs.
import * as THREE from "three";
import * as F from "../room/freecam.mjs";

const reduceMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const DEFAULTS = { free: true, sensitivity: 1, flySpeed: 1, invertY: false, invertZoom: false };

// Where the camera stands behind something at [x, z], looking along yaw (the orbit convention of freecam.mjs)
function positionBehind(pos, yaw, dist = 2.6, height = 1.5) {
  return [pos[0] + Math.sin(yaw) * dist, height, pos[1] + Math.cos(yaw) * dist];
}

export class FreeCamHost {
  constructor(engine) {
    this.e = engine;
    this.cam = F.createFreeCam();
    this.on = false;
    this.follow = null; // { offset: [dx, dz] } while the camera follows the robot
    this.out = { position: [0, 0, 0], target: [0, 0, 0], fov: 30, near: 0.05, far: 40 };
    this.keys = { forward: 0, right: 0, up: 0, fast: false, slow: false, yaw: 0, pitch: 0 };
    this.drag = null; // { kind: "orbit" | "pan", x, y }
    this.touches = new Map(); // pointerId → [x, y]
    this.pinch0 = null;
    this.roomId = "";
    this.boundsKey = "";
    this.dirty = 0; // when the last input was (to remember the view once it stops)
    this.cutNext = false;
    this.driving = false;
    this.v = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.box = new THREE.Box3();
    this.sphere = new THREE.Sphere();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.ndc = new THREE.Vector2();
  }

  get prefs() {
    return { ...DEFAULTS, ...(this.e.look.camera || {}) };
  }

  // The free camera works in the room view of voice mode, when Settings → Robot → Camera lets it
  enabled() {
    const o = this.e.active?.options;
    return Boolean(o?.behave) && this.prefs.free !== false && Boolean(this.e.look.roomDoc) && this.e.rooms?.mode === "doc";
  }

  // ---------- On and off ----------
  // Takes over from what the camera shows now, so nothing jumps
  start() {
    if (this.on || !this.enabled()) return this.on;
    const cam = this.e.camera;
    cam.getWorldDirection(this.v);
    const robot = this.e.robot?.root?.getWorldPosition(this.v2);
    const dist = robot ? Math.max(1.2, Math.min(8, cam.position.distanceTo(robot))) : 3;
    const target = cam.position.clone().addScaledVector(this.v, dist);
    F.setFromView(this.cam, cam.position.toArray(), target.toArray(), cam.fov);
    this.on = true;
    this.e.emit("freecam", { on: true });
    return true;
  }

  // "Back to auto": the room's shot or the robot's own framing again; the room forgets the free view
  stop({ remember = true } = {}) {
    if (!this.on) return;
    if (this.driving) this.setDriving(false);
    this.on = false;
    this.follow = null;
    this.drag = null;
    this.resetPlanes();
    this.e.emit("freecam", { on: false });
    if (remember) this.e.emit("freeview", { id: this.roomId, view: null });
  }

  resetPlanes() {
    const cam = this.e.camera;
    if (cam.near !== 0.05 || cam.far !== 40) {
      cam.near = 0.05;
      cam.far = 40;
      cam.updateProjectionMatrix();
    }
  }

  // A room document came: its bounds, and where the camera was left in it last time
  setRoom(doc) {
    if (!doc) return;
    const key = JSON.stringify([doc.size, doc.architecture?.walls, doc.architecture?.ceiling?.kind, doc.architecture?.openAir]);
    if (key !== this.boundsKey) {
      this.boundsKey = key;
      this.cam.bounds = F.roomBounds(doc);
      F.applyBounds(this.cam);
    }
    if (doc.id === this.roomId) return;
    this.roomId = doc.id;
    this.follow = null;
    if (doc.freeView && this.prefs.free !== false) {
      F.setFromView(this.cam, doc.freeView.pos, doc.freeView.target, doc.freeView.fov);
      this.on = true;
      this.e.emit("freecam", { on: true });
    } else if (this.on) this.stop({ remember: false });
  }

  touched() {
    this.dirty = performance.now();
    this.saved = false;
  }

  // ---------- Pointer ----------
  // Pointer coordinates → the point in the room under it (a thing, else the floor)
  pointUnder(e) {
    const r = this.e.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    this.e.raycaster.setFromCamera(this.ndc, this.e.camera);
    const group = this.e.rooms?.assetGroup;
    if (group) {
      const hit = this.e.raycaster.intersectObjects(group.children, true)[0];
      if (hit) return hit.point.toArray();
    }
    return this.e.raycaster.ray.intersectPlane(this.plane, this.v) ? this.v.toArray() : null;
  }

  assetUnder(e) {
    const r = this.e.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    this.e.raycaster.setFromCamera(this.ndc, this.e.camera);
    const group = this.e.rooms?.assetGroup;
    if (!group) return null;
    for (const h of this.e.raycaster.intersectObjects(group.children, true)) {
      let o = h.object;
      while (o && !o.userData.assetId) o = o.parent;
      if (o) return o;
    }
    return null;
  }

  // Every finger on the view is counted: with two, they move and pinch the camera. Returns true while pinching.
  touchDown(e) {
    if (!this.enabled() || e.pointerType !== "touch" || this.locked) return false;
    this.touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.touches.size !== 2) return false;
    const [a, b] = [...this.touches.values()];
    this.start();
    this.pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), dist: this.cam.goal.dist, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    this.drag = null;
    return true;
  }

  // A press on the empty room (not on the robot): left turns, right or middle (or Shift + left) moves
  down(e) {
    if (!this.enabled() || this.pinch0 || this.locked) return false;
    this.drag = { kind: e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey) ? "pan" : "orbit", x: e.clientX, y: e.clientY, moved: 0 };
    return true;
  }

  move(e) {
    const p = this.prefs;
    if (e.pointerType === "touch" && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.touches.size === 2 && this.pinch0) {
        const [a, b] = [...this.touches.values()];
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        F.pinch(this.cam, Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.max(10, this.pinch0.d), this.pinch0.dist);
        F.pan(this.cam, mid[0] - this.pinch0.mid[0], mid[1] - this.pinch0.mid[1], { sensitivity: p.sensitivity });
        this.pinch0.mid = mid;
        this.touched();
        return true;
      }
    }
    const d = this.drag;
    if (!d) return false;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.moved += Math.abs(dx) + Math.abs(dy);
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.moved < 4) return true;
    this.start();
    if (this.follow) this.follow = null; // you took the camera
    if (d.kind === "pan") F.pan(this.cam, dx, dy, { sensitivity: p.sensitivity });
    else F.orbit(this.cam, dx, dy, { sensitivity: p.sensitivity, invertY: p.invertY });
    this.touched();
    return true;
  }

  // Returns true when it was a drag (not a click)
  up(e) {
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinch0 = null;
    const d = this.drag;
    this.drag = null;
    return Boolean(d && d.moved >= 4);
  }

  wheel(e) {
    if (!this.enabled() || this.locked) return false;
    e.preventDefault();
    this.start();
    const p = this.prefs;
    // A notch is about 100 (pixels) or 3 (lines); a trackpad sends small steps
    const steps = Math.max(-3, Math.min(3, (e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY) / 100));
    F.dolly(this.cam, steps, { toward: steps < 0 ? this.pointUnder(e) : null, invertZoom: p.invertZoom, sensitivity: p.sensitivity });
    this.touched();
    return true;
  }

  // A double-click frames the thing under the pointer (or the robot)
  dblclick(e, onRobot = false) {
    if (!this.enabled() || this.locked) return false;
    if (onRobot) return this.focusRobot();
    const thing = this.assetUnder(e);
    if (!thing) return false;
    return this.focusObject(thing, thing.userData.assetId);
  }

  // ---------- Commands (keys, voice, the page) ----------
  focusObject(obj, id = "") {
    this.start();
    this.box.setFromObject(obj);
    if (this.box.isEmpty()) return false;
    this.box.getBoundingSphere(this.sphere);
    F.focus(this.cam, this.sphere.center.toArray(), this.sphere.radius);
    // The robot isn't in the way of what you asked to see
    const root = this.e.robot?.root;
    if (root) {
      root.getWorldPosition(this.v);
      F.avoid(this.cam, [this.v.x, this.v.z], 0.5);
    }
    this.jumped();
    this.e.emit("freecam-focus", { id });
    return true;
  }

  focusAsset(id) {
    const group = this.e.rooms?.assetGroup;
    let found = null;
    group?.traverse((o) => {
      if (!found && o.userData.assetId === id) found = o;
    });
    return found ? this.focusObject(found, id) : false;
  }

  focusRobot() {
    const root = this.e.robot?.root;
    if (!root) return false;
    this.start();
    root.getWorldPosition(this.v);
    const h = this.e.robot.bounds?.height || 1.1;
    F.focus(this.cam, [this.v.x, h * 0.55, this.v.z], h * 0.6);
    this.jumped();
    return true;
  }

  // Straight to a view ({ pos, target, fov }): a saved shot, the whole room, from above…
  goTo(v) {
    if (!v) return false;
    this.start();
    this.follow = null;
    F.goTo(this.cam, v.pos, v.target, v.fov, { cut: reduceMotion.matches });
    this.jumped();
    return true;
  }

  // Following the robot: the camera keeps its distance as the robot moves
  setFollow(on) {
    if (on) {
      if (!this.start() && !this.on) return false;
      const root = this.e.robot?.root;
      if (!root) return false;
      root.getWorldPosition(this.v);
      this.follow = { offset: [this.cam.goal.target[0] - this.v.x, this.cam.goal.target[2] - this.v.z] };
    } else this.follow = null;
    this.touched();
    return true;
  }

  // Drive mode (1.3, D.3, the G key): W A S D steer the robot as the camera sees it, the camera follows behind it
  setDriving(on) {
    if (on) {
      if (!this.e.behaving() || !this.start()) return false;
      this.driving = true;
      this.follow = null;
      const b = this.e.behaviour;
      const yaw = ((b.yaw || 0) * Math.PI) / 180 + Math.PI;
      F.goTo(this.cam, positionBehind(b.pos, yaw), [b.pos[0], 0.75, b.pos[1]], 40, { cut: false });
      this.jumped();
    } else this.driving = false;
    this.e.emit("drive", { on: Boolean(this.driving) });
    return true;
  }

  drive(dt) {
    const b = this.e.behaviour;
    const k = this.keys;
    const g = this.cam.goal;
    if (k.forward || k.right) {
      const sy = Math.sin(g.yaw);
      const cy = Math.cos(g.yaw);
      b.drive(-sy * k.forward + cy * k.right, -cy * k.forward - sy * k.right, dt, { fast: k.fast });
    }
    // The camera keeps the robot in the middle, and swings in behind it while it goes forward
    g.target[0] = b.pos[0];
    g.target[1] = 0.75;
    g.target[2] = b.pos[1];
    if (k.forward > 0 && !k.right) {
      let d = (((b.yaw || 0) * Math.PI) / 180 + Math.PI - g.yaw) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      g.yaw += d * Math.min(1, dt * 2);
    }
    if (k.yaw || k.pitch) F.turn(this.cam, k.yaw * dt * 1.4, k.pitch * dt * 0.9);
    F.applyBounds(this.cam);
    this.touched();
  }

  // Voice and the AI (1.3, C.2): closer/further by steps, round by radians, the ready-made views
  zoomBy(steps) {
    if (!this.start()) return false;
    F.dolly(this.cam, steps, {});
    this.jumped();
    return true;
  }

  orbitBy(yaw, pitch) {
    if (!this.start()) return false;
    // (orbit() takes pixels: 0.006 rad a pixel across, 0.004 up)
    F.orbit(this.cam, -yaw / 0.006, pitch / 0.004, {});
    this.jumped();
    return true;
  }

  readyView(name) {
    const doc = this.e.look.roomDoc;
    if (!doc) return false;
    if (name === "whole") return this.goTo(F.wholeRoom(doc));
    if (name === "above") return this.goTo(F.fromAbove(doc));
    // Eye level, in front of the robot (from the side the camera is on)
    const root = this.e.robot?.root;
    if (!root) return false;
    root.getWorldPosition(this.v);
    const cam = this.e.camera.position;
    const facing = (Math.atan2(cam.x - this.v.x, cam.z - this.v.z) * 180) / Math.PI;
    return this.goTo(F.eyeLevel([this.v.x, 0, this.v.z], facing));
  }

  // How far the camera is from the robot (for "look at me": a far camera comes to eye level)
  robotDistance() {
    const root = this.e.robot?.root;
    if (!root) return 0;
    root.getWorldPosition(this.v);
    return this.e.camera.position.distanceTo(this.v);
  }

  jumped() {
    this.cutNext = reduceMotion.matches;
    this.touched();
  }

  // The current goal view (to save as a shot)
  goalView() {
    return F.goalView(this.cam);
  }

  // ---------- Each frame ----------
  // Returns true when the free camera placed the camera this frame
  apply(dt) {
    // Switched off in Settings while it was on: back to the room's shot
    if (this.on && this.prefs.free === false) {
      this.stop();
      return false;
    }
    if (!this.on || !this.enabled()) return false;
    const k = this.keys;
    const p = this.prefs;
    if (this.driving && !this.e.behaving()) this.setDriving(false);
    if (this.locked) {
      // (held still: board focus)
    } else if (this.driving) this.drive(dt);
    else if (k.forward || k.right || k.up) {
      if (this.follow) this.follow = null;
      F.fly(this.cam, k.forward, k.right, k.up, dt, { speed: p.flySpeed, fast: k.fast, slow: k.slow });
      this.touched();
    }
    if ((k.yaw || k.pitch) && !this.driving && !this.locked) {
      F.turn(this.cam, k.yaw * dt * 1.4 * p.sensitivity, k.pitch * dt * 0.9 * p.sensitivity * (p.invertY ? -1 : 1));
      this.touched();
    }
    if (this.follow && this.e.robot?.root) {
      this.e.robot.root.getWorldPosition(this.v);
      this.cam.goal.target[0] = this.v.x + this.follow.offset[0];
      this.cam.goal.target[2] = this.v.z + this.follow.offset[1];
      F.applyBounds(this.cam);
    }
    F.step(this.cam, dt, { cut: this.cutNext });
    this.cutNext = false;
    F.view(this.cam, this.out);
    const cam = this.e.camera;
    cam.up.set(0, 1, 0);
    cam.position.set(this.out.position[0], this.out.position[1], this.out.position[2]);
    cam.lookAt(this.out.target[0], this.out.target[1], this.out.target[2]);
    if (Math.abs(cam.fov - this.out.fov) > 0.01 || Math.abs(cam.near - this.out.near) > 1e-4 || Math.abs(cam.far - this.out.far) > 0.01) {
      cam.fov = this.out.fov;
      cam.near = this.out.near;
      cam.far = this.out.far;
      cam.updateProjectionMatrix();
    }
    cam.clearViewOffset();
    // Remembered for the room a moment after it stops moving
    if (this.dirty && !this.saved && !this.cam.moving && !this.drag && performance.now() - this.dirty > 1500) {
      this.saved = true;
      this.e.emit("freeview", { id: this.roomId, view: this.goalView() });
    }
    return true;
  }
}
