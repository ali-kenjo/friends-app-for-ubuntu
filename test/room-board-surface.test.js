// The room's boards show your board on their surface (1.3, B.2/B.3): the surface is a box whose own UVs run in meters,
// so while it shows a picture it gets UVs 0..1 over its front, the picture fitted with its own shape
// (src/js/room/render/kit/geometry.js pictureUV / fitPicture, used by RoomRenderer.applyPersonal).
const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");

let G, entryFor, buildAsset;
before(async () => {
  G = await import("../src/js/room/render/kit/geometry.js");
  ({ entryFor } = await import("../src/js/room/catalog.mjs"));
  ({ buildAsset } = await import("../src/js/room/render/assets/index.js"));
});
const display = (type) => buildAsset(entryFor(type), { id: "b", state: { mirror: true } }, "high").named.display;

// The UVs of the front face (normals facing +z), with where each vertex is
function front(geo) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const uv = geo.attributes.uv;
  const out = [];
  for (let i = 0; i < pos.count; i++) if (nor.getZ(i) > 0.9) out.push({ x: pos.getX(i), y: pos.getY(i), u: uv.getX(i), v: uv.getY(i) });
  return out;
}
const range = (list, k) => [Math.min(...list.map((p) => p[k])), Math.max(...list.map((p) => p[k]))];

describe("a board's surface shows a picture the right way up and whole", () => {
  it("every board's surface has UVs in meters of its own, which a picture can't use", () => {
    for (const type of ["whiteboard", "chalkboard", "easel", "pinboard"]) assert.equal(G.needsPictureUV(display(type).geometry), true, type);
  });

  it("the whiteboard: the page spans the surface from left to right, centred, top at the top", () => {
    const mesh = display("whiteboard");
    assert.equal(G.fitPicture(mesh, 1.6), true);
    const f = front(mesh.geometry);
    const [u0, u1] = range(f, "u");
    const [v0, v1] = range(f, "v");
    assert.ok(Math.abs(u0) < 0.02 && Math.abs(u1 - 1) < 0.02, `u ${u0}..${u1}`);
    // (the surface is a little less wide than the page: thin bars above and below)
    assert.ok(v0 < 0 && v0 > -0.06 && v1 > 1 && v1 < 1.06, `v ${v0}..${v1}`);
    const top = f.reduce((a, p) => (p.y > a.y ? p : a));
    const right = f.reduce((a, p) => (p.x > a.x ? p : a));
    assert.ok(top.v > 0.9 && right.u > 0.9, "not upside down or mirrored");
  });

  it("a tall chalkboard: the page fits its width, with bars above and below", () => {
    const mesh = display("chalkboard");
    G.fitPicture(mesh, 1.6);
    const f = front(mesh.geometry);
    const [u0, u1] = range(f, "u");
    const [v0, v1] = range(f, "v");
    assert.ok(Math.abs(u0) < 0.02 && Math.abs(u1 - 1) < 0.02);
    assert.ok(v0 < -0.3 && v1 > 1.3, "bars above and below");
    assert.ok(Math.abs((v0 + v1) / 2 - 0.5) < 0.02, "centred");
  });

  it("its own surface comes back afterwards; the copy is made once per shape; flat screens are left as they are", () => {
    const mesh = display("pinboard");
    const own = mesh.geometry;
    G.fitPicture(mesh, 1.6);
    const copy = mesh.geometry;
    assert.notEqual(copy, own);
    assert.deepEqual(copy.attributes.position.array, own.attributes.position.array, "same shape, same place");
    G.fitPicture(mesh, 1.6);
    assert.equal(mesh.geometry, copy, "made once");
    G.fitPicture(mesh, 1.0);
    assert.notEqual(mesh.geometry, copy, "a picture of another shape gets its own");
    G.unfitPicture(mesh);
    assert.equal(mesh.geometry, own);
    assert.equal(mesh.userData.pictureGeometry, null);
    // A calendar's page is a plane with UVs 0..1 already
    const page = buildAsset(entryFor("calendar_wall"), { id: "c", state: {} }, "high").named.display;
    assert.equal(G.fitPicture(page, 1.6), false);
    assert.equal(page.userData.ownGeometry, undefined);
  });
});
