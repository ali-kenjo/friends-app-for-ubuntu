// A fire in the room (kit/fire.js): the fireplace's and the fire pit's flames, embers and sparks, how much each
// graphics tier draws, and the flickering light (RoomRenderer, catalog light.flicker).
const { describe, test, before } = require("node:test");
const assert = require("node:assert/strict");

describe("Fire in the room", () => {
  let THREE, fire, assets, catalog;

  before(async () => {
    THREE = await import("three");
    fire = await import("../src/js/room/render/kit/fire.js");
    assets = await import("../src/js/room/render/assets/index.js");
    catalog = await import("../src/js/room/catalog.mjs");
  });

  const named = (built, name) => {
    let hit = null;
    built.group.traverse((o) => o.name === name && (hit ||= o));
    return hit;
  };

  test("each tier draws a fire: Low the flames and embers, Medium and up sparks and a glow too", () => {
    assert.deepEqual(fire.fireDetail("low"), { planes: 2, tongues: 0.6, embers: 7, sparks: 0, halo: false });
    for (const level of ["medium", "high", "ultra"]) {
      const d = fire.fireDetail(level);
      assert.ok(d.sparks > 0 && d.halo && d.planes === 3, level);
    }
  });

  test("the flames are crossed planes: one mesh, with what the shader needs", () => {
    const g = fire.flameGeometry([{ x: 0, z: 0, w: 0.2, h: 0.4, seed: 1 }, { x: 0.1, z: 0, w: 0.15, h: 0.3, seed: 2 }], 3);
    assert.equal(g.attributes.position.count, 2 * 3 * 6);
    for (const k of ["uv", "normal", "aSeed"]) assert.ok(g.attributes[k], k);
    const uv = g.attributes.uv.array;
    assert.ok(Math.min(...uv) === 0 && Math.max(...uv) === 1);
    g.computeBoundingBox();
    assert.ok(Math.abs(g.boundingBox.max.y - 0.4) < 1e-6, "as tall as the tallest tongue");
  });

  test("the fireplace burns: flames and embers in its opening, which is open (nothing solid in front of the fire)", () => {
    const def = catalog.CATALOG_BY_ID.fireplace;
    for (const level of ["low", "high"]) {
      const built = assets.buildAsset(def, { id: "f" }, level);
      const flames = named(built, "flames");
      const embers = named(built, "embers");
      assert.ok(flames && embers, level);
      assert.equal(flames.material.blending, THREE.AdditiveBlending);
      assert.equal(flames.material.depthWrite, false);
      for (const m of [flames, embers]) assert.ok(!m.castShadow && !m.receiveShadow, "light casts no shadow");
      assert.equal(Boolean(named(built, "sparks")), level !== "low", "sparks from Medium up");

      // Looking straight into the opening at the fire's height: the first solid thing is the firebox's back wall,
      // behind the fire (a solid block used to stand in front of it and hide it)
      built.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(flames);
      const mid = box.getCenter(new THREE.Vector3());
      const solids = [];
      built.group.traverse((o) => o.isMesh && !o.userData.noShadow && solids.push(o));
      const hit = new THREE.Raycaster(new THREE.Vector3(0, mid.y, 2), new THREE.Vector3(0, 0, -1)).intersectObjects(solids, false)[0];
      assert.ok(hit, "the back wall is there");
      assert.ok(hit.point.z < mid.z - 0.1, `the first solid thing is behind the fire (z ${hit.point.z.toFixed(2)} vs the fire's ${mid.z.toFixed(2)})`);
      // …and the fire is inside the opening, under the lintel
      assert.ok(box.min.y >= 0.08 && box.max.y <= 0.75 && Math.abs(box.min.x) <= 0.4 && Math.abs(box.max.x) <= 0.4, "inside the opening");
    }
  });

  test("a fireplace that is off has cold logs and no fire; the fire pit burns as well", () => {
    const off = assets.buildAsset(catalog.CATALOG_BY_ID.fireplace, { id: "f", state: { on: false } }, "high");
    assert.equal(named(off, "fire"), null);
    const pit = assets.buildAsset(catalog.CATALOG_BY_ID.fire_pit, { id: "p" }, "high");
    assert.ok(named(pit, "flames") && named(pit, "embers"));
  });

  test("the fire's light flickers between 1 - amount and 1; fires and candles flicker, lamps don't", () => {
    let lo = 1;
    let hi = 0;
    for (let t = 0; t < 20; t += 0.013) {
      const v = fire.flicker(t, 1.3, 0.3);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    assert.ok(lo >= 0.7 - 1e-9 && hi <= 1 + 1e-9, `${lo}..${hi}`);
    assert.ok(hi - lo > 0.2, "it really moves");
    const light = (id) => catalog.CATALOG_BY_ID[id].light;
    assert.ok(light("fireplace").flicker > 0 && light("fire_pit").flicker > 0 && light("candles").flicker > 0);
    assert.ok(light("lamp_floor") && light("lamp_floor").flicker === undefined, "a lamp holds steady");
  });

  test("a click goes through the fire's light (flames, sparks, glow) to what's behind it", () => {
    const built = assets.buildAsset(catalog.CATALOG_BY_ID.fireplace, { id: "f" }, "high");
    built.group.updateMatrixWorld(true);
    const flames = named(built, "flames");
    const mid = new THREE.Box3().setFromObject(flames).getCenter(new THREE.Vector3());
    const ray = new THREE.Raycaster(new THREE.Vector3(0, mid.y, 2), new THREE.Vector3(0, 0, -1));
    ray.camera = new THREE.PerspectiveCamera();
    const hits = ray.intersectObject(built.group, true);
    assert.ok(hits.length, "it hits the fireplace");
    for (const h of hits) assert.ok(!["flames", "sparks"].includes(h.object.name) && !h.object.isSprite, `not ${h.object.name || h.object.type}`);
    // (sparks are points, caught a metre around by default)
    const near = new THREE.Raycaster(new THREE.Vector3(0.6, 0.02, 1), new THREE.Vector3(0, 0, -1));
    assert.ok(!near.intersectObject(built.group, true).some((h) => h.object.name === "sparks"));
  });

  test("with reduced motion the fire holds still: no sparks", () => {
    const built = assets.buildAsset(catalog.CATALOG_BY_ID.fireplace, { id: "f" }, "high");
    const sparks = named(built, "sparks");
    built.update(0.016, 3, { reduced: true });
    assert.equal(sparks.visible, false);
    built.update(0.016, 3.1, {});
    assert.equal(sparks.visible, true);
  });
});
