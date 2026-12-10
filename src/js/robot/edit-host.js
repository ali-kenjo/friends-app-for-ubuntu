// ---------- Edit in place: the engine's part (1.3, A.5) ----------
// In the live/voice view, with Edit in place on (voice/edit-in-place.js): a click picks a thing (an outline shows
// it), dragging a picked thing moves it across the floor (or along its wall), dragging its ring turns it, and the
// robot dragged somewhere walks there. The page does the changes (through the command layer, with undo); this
// only says what the pointer did, and draws the outline and the ring. Dragging the empty room still moves the
// free camera.
import * as THREE from "three";

const RING_Y = 0.03;

export class EditHost {
  constructor(engine) {
    this.e = engine;
    this.on = false;
    this.selected = null; // asset id
    this.drag = null; // { kind: "move" | "turn" | "robot", id, start, from, rot0, angle0, moved }
    this.box = new THREE.Box3();
    this.v = new THREE.Vector3();
    this.ndc = new THREE.Vector2();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.outline = null;
    this.ring = null;
  }

  setOn(on) {
    this.on = Boolean(on);
    if (!this.on) this.select(null);
    this.e.emit("edit", { on: this.on });
  }

  select(id) {
    this.selected = id || null;
    this.syncMarks();
    this.e.emit("edit-select", { id: this.selected });
  }

  // ---------- Marks: the outline around the picked thing, the ring to turn it ----------
  objectOf(id) {
    let found = null;
    this.e.rooms?.assetGroup?.traverse((o) => {
      if (!found && o.userData.assetId === id) found = o;
    });
    return found;
  }

  syncMarks() {
    const scene = this.e.stage?.scene;
    const obj = this.selected && this.objectOf(this.selected);
    if (!obj || !scene) {
      this.outline?.removeFromParent();
      this.ring?.removeFromParent();
      return;
    }
    if (!this.outline) {
      this.outline = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color("#3e9bff"));
      this.outline.name = "edit-outline";
      this.outline.renderOrder = 3;
      this.outline.material.depthTest = false;
      this.outline.material.transparent = true;
    }
    if (!this.ring) {
      this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 8, 64), new THREE.MeshBasicMaterial({ color: "#3e9bff", transparent: true, opacity: 0.85, depthTest: false }));
      this.ring.rotation.x = -Math.PI / 2;
      this.ring.name = "edit-ring";
      this.ring.renderOrder = 3;
    }
    if (!this.outline.parent) scene.add(this.outline);
    this.box.setFromObject(obj);
    this.outline.box.copy(this.box);
    // The ring for things on the floor (wall things turn with their wall)
    const asset = this.e.look.roomDoc?.assets.find((a) => a.id === this.selected);
    if (asset && asset.slot === "floor" && !asset.parent) {
      if (!this.ring.parent) scene.add(this.ring);
      const size = this.box.getSize(this.v);
      const r = Math.max(0.3, Math.hypot(size.x, size.z) / 2 + 0.12);
      this.box.getCenter(this.v);
      this.ring.position.set(this.v.x, RING_Y, this.v.z);
      this.ring.scale.setScalar(r);
    } else this.ring.removeFromParent();
  }

  // The room was drawn again (a change): the marks follow
  refresh() {
    if (this.on) this.syncMarks();
  }

  // ---------- The pointer ----------
  setNdc(e) {
    const r = this.e.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    this.e.raycaster.setFromCamera(this.ndc, this.e.camera);
  }

  floorAt(e) {
    this.setNdc(e);
    return this.e.raycaster.ray.intersectPlane(this.plane, this.v) ? [this.v.x, this.v.z] : null;
  }

  onRing(e) {
    if (!this.ring?.parent) return false;
    const p = this.floorAt(e);
    if (!p) return false;
    const d = Math.hypot(p[0] - this.ring.position.x, p[1] - this.ring.position.z);
    return Math.abs(d - this.ring.scale.x) < Math.max(0.09, this.ring.scale.x * 0.14);
  }

  // A press while editing. onRobot: the press is on the robot. Returns true when editing takes the press.
  down(e, onRobot) {
    if (!this.on || e.button !== 0) return false;
    if (onRobot) {
      this.drag = { kind: "robot", moved: 0, x: e.clientX, y: e.clientY };
      return true;
    }
    if (this.selected && this.onRing(e)) {
      const a = this.e.look.roomDoc.assets.find((x) => x.id === this.selected);
      const p = this.floorAt(e);
      this.drag = { kind: "turn", id: this.selected, rot0: a.rot, angle0: Math.atan2(p[0] - this.ring.position.x, p[1] - this.ring.position.z), moved: 0, x: e.clientX, y: e.clientY };
      return true;
    }
    const obj = this.e.freeCam.assetUnder(e);
    const id = obj?.userData.assetId || null;
    if (!id) return false; // the empty room: the free camera's
    if (id !== this.selected) this.select(id);
    const a = this.e.look.roomDoc.assets.find((x) => x.id === id);
    const p = this.floorAt(e);
    this.drag = { kind: "move", id, from: p, pos0: [...a.pos], moved: 0, x: e.clientX, y: e.clientY };
    return true;
  }

  move(e) {
    const d = this.drag;
    if (!d) return false;
    d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y));
    if (d.moved < 4) return true;
    if (d.kind === "move") {
      const p = this.floorAt(e);
      if (p && d.from) this.e.emit("edit-move", { id: d.id, dx: p[0] - d.from[0], dz: p[1] - d.from[1], pos0: d.pos0, done: false });
    } else if (d.kind === "turn") {
      const p = this.floorAt(e);
      if (p) {
        const angle = Math.atan2(p[0] - this.ring.position.x, p[1] - this.ring.position.z);
        this.e.emit("edit-turn", { id: d.id, rot: d.rot0 + ((angle - d.angle0) * 180) / Math.PI, done: false, snap: e.shiftKey ? 1 : 15 });
      }
    } else if (d.kind === "robot") {
      const p = this.floorAt(e);
      if (p) this.e.showTarget(p[0], p[1]);
    }
    return true;
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return false;
    if (d.kind === "robot") {
      // Dragged somewhere: it walks there. A tap: what it can do (its menu)
      const p = this.floorAt(e);
      if (d.moved >= 4 && p) this.e.walkTo({ x: p[0], z: p[1] });
      else this.e.emit("context", { x: e.clientX, y: e.clientY, robot: true, asset: null, floor: null });
      return true;
    }
    if (d.moved < 4) return true; // a click: picked (done in down)
    if (d.kind === "move") {
      const p = this.floorAt(e);
      this.e.emit("edit-move", { id: d.id, dx: p ? p[0] - d.from[0] : 0, dz: p ? p[1] - d.from[1] : 0, pos0: d.pos0, done: true });
    } else if (d.kind === "turn") this.e.emit("edit-turn", { id: d.id, done: true });
    return true;
  }
}
