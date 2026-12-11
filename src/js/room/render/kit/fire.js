// ---------- Fire: flames, glowing embers, rising sparks and a warm glow (fireplace, fire pit) ----------
// addFire(b, opts) adds a living fire to an asset being built (kit/build.js), in the asset's own space:
//   flames  tongues of fire made of crossed planes, drawn by a shader (rising noise, a white-yellow heart, orange,
//           a deep red edge); all of a fire's tongues are one mesh, so one draw call
//   embers  a bed of coals that glow and dim in slow patches
//   sparks  a few points that rise, drift and fade (none on Low… fewer, and none with reduced motion)
//   glow    a soft warm halo facing the camera, breathing with the flames
// The light the fire throws on the room is the asset's practical light (catalog light: { flicker }), which the room
// makes flicker (RoomRenderer.update). Everything moves on one clock in the shaders, so a frame costs no CPU work
// beyond a few numbers; with reduced motion the fire holds still.
import * as THREE from "three";
import * as G from "./geometry.js";

// One clock and the screen height for every fire (shader uniforms share these objects)
const clock = { value: 0 };
const viewH = { value: 800 };
const size = new THREE.Vector2();

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}`;

const FLAME_VERTEX = /* glsl */ `
attribute float aSeed;
varying vec2 vUv;
varying float vSeed;
void main() {
  vUv = uv;
  vSeed = aSeed;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FLAME_FRAGMENT = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying float vSeed;
${NOISE}
void main() {
  float t = uTime * 1.5 + vSeed * 17.0;
  // Turbulence rising through the flame
  float n = fbm(vec2(vUv.x * 2.6 + vSeed * 5.0, vUv.y * 2.0 - t));
  float n2 = fbm(vec2(vUv.x * 5.0 - vSeed * 3.0, vUv.y * 3.6 - t * 1.6));
  // A tongue: wide at the foot, a point at the top, bent and torn by the noise
  float x = (vUv.x - 0.5) * 2.0 + (n - 0.5) * 0.9 * vUv.y;
  float width = mix(0.8, 0.04, pow(vUv.y, 0.75));
  float body = 1.0 - smoothstep(width * 0.35, width, abs(x));
  float top = 1.0 - smoothstep(0.35 + 0.45 * n2, 0.98, vUv.y);
  float foot = smoothstep(0.0, 0.12, vUv.y);
  float f = clamp(body * top * foot * (0.65 + 0.7 * n2), 0.0, 1.0);
  // Deep red at the edge, orange, a white-yellow heart low in the flame
  vec3 col = mix(vec3(0.75, 0.12, 0.02), vec3(1.0, 0.45, 0.08), smoothstep(0.1, 0.5, f));
  col = mix(col, vec3(1.0, 0.86, 0.5), smoothstep(0.55, 0.9, f) * (1.0 - vUv.y * 0.7));
  float a = smoothstep(0.04, 0.45, f);
  gl_FragColor = vec4(col * 1.6, a);
  #include <colorspace_fragment>
}`;

const EMBER_VERTEX = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormal;
void main() {
  vPos = position;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const EMBER_FRAGMENT = /* glsl */ `
uniform float uTime;
varying vec3 vPos;
varying vec3 vNormal;
${NOISE}
void main() {
  // Patches that glow and dim slowly; the coals' tops are darker (ash), their sides and undersides glow
  float n = fbm(vPos.xz * 22.0 + vec2(uTime * 0.35, -uTime * 0.27) + vPos.y * 9.0);
  float heat = smoothstep(0.35, 0.75, n);
  float ash = smoothstep(0.55, 1.0, vNormal.y) * 0.45;
  vec3 coal = vec3(0.05, 0.03, 0.025);
  vec3 glow = mix(vec3(0.9, 0.18, 0.02), vec3(1.0, 0.55, 0.12), heat);
  vec3 col = mix(coal, glow * 1.4, heat * (1.0 - ash));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const SPARK_VERTEX = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uViewH;
uniform vec3 uBox;
varying float vAlpha;
void main() {
  float r1 = fract(aSeed * 13.17);
  float r2 = fract(aSeed * 7.31);
  float life = fract(uTime * (0.22 + 0.25 * r1) + aSeed);
  vec3 p = position;
  p.y += life * uBox.y * (0.6 + 0.4 * r2);
  p.x += sin(uTime * 2.1 + aSeed * 40.0) * uBox.x * 0.25 * life;
  p.z += cos(uTime * 1.7 + aSeed * 31.0) * uBox.z * 0.25 * life;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  // Born bright, fading as it rises; only some sparks fly at a time
  vAlpha = smoothstep(0.0, 0.08, life) * (1.0 - life) * (1.0 - life) * step(0.45, fract(aSeed * 5.3 + floor(uTime * (0.22 + 0.25 * r1) + aSeed) * 0.37));
  gl_PointSize = clamp(0.014 * uViewH * 0.5 * projectionMatrix[1][1] / -mv.z, 1.0, 7.0);
}`;

const SPARK_FRAGMENT = /* glsl */ `
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.0, length(d)) * vAlpha;
  gl_FragColor = vec4(vec3(1.0, 0.62, 0.22) * 1.8, a);
  #include <colorspace_fragment>
}`;

const shared = (m) => ((m.userData.shared = true), m);
let flameMat = null;
let emberMat = null;
let haloTex = null;

function flameMaterial() {
  flameMat ||= shared(
    new THREE.ShaderMaterial({
      uniforms: { uTime: clock },
      vertexShader: FLAME_VERTEX,
      fragmentShader: FLAME_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  return flameMat;
}

function emberMaterial() {
  emberMat ||= shared(new THREE.ShaderMaterial({ uniforms: { uTime: clock }, vertexShader: EMBER_VERTEX, fragmentShader: EMBER_FRAGMENT }));
  return emberMat;
}

// A soft round glow (made once; null where there's no page to draw it, as in the tests)
function haloTexture() {
  if (haloTex || typeof document === "undefined") return haloTex;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,190,110,1)");
  grad.addColorStop(0.35, "rgba(255,130,50,0.45)");
  grad.addColorStop(1, "rgba(255,90,20,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  haloTex = new THREE.CanvasTexture(c);
  haloTex.colorSpace = THREE.SRGBColorSpace;
  haloTex.userData.shared = true;
  return haloTex;
}

// The flame planes: each tongue is a few planes crossed around its own axis. tongues: [{ x, z, w, h, seed }]
export function flameGeometry(tongues, planes = 3) {
  const pos = [];
  const uv = [];
  const seed = [];
  for (const t of tongues) {
    for (let p = 0; p < planes; p++) {
      const a = (p / planes) * Math.PI + t.seed * 0.7;
      const dx = (Math.cos(a) * t.w) / 2;
      const dz = (Math.sin(a) * t.w) / 2;
      const y0 = t.y ?? 0;
      const corners = [
        [t.x - dx, y0, t.z - dz, 0, 0],
        [t.x + dx, y0, t.z + dz, 1, 0],
        [t.x + dx, y0 + t.h, t.z + dz, 1, 1],
        [t.x - dx, y0 + t.h, t.z - dz, 0, 1],
      ];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const [x, y, z, u, v] = corners[i];
        pos.push(x, y, z);
        uv.push(u, v);
        seed.push(t.seed + p * 0.13);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// How much of the fire each quality tier draws
export function fireDetail(level) {
  if (level === "low") return { planes: 2, tongues: 0.6, embers: 7, sparks: 0, halo: false };
  if (level === "medium") return { planes: 3, tongues: 1, embers: 12, sparks: 16, halo: true };
  return { planes: 3, tongues: 1, embers: 16, sparks: 26, halo: true };
}

// opts: { x, y, z: the fire's foot; width, depth: the bed; height: the tallest flame; halo: [x, y, z] or null }
export function addFire(b, { x = 0, y = 0.12, z = 0, width = 0.5, depth = 0.3, height = 0.45, halo = null } = {}) {
  const detail = fireDetail(b.level);
  const rand = G.rng((b.seed || 1) * 31 + 7);
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.name = "fire";

  // Embers: irregular, faceted coals across the bed (80 triangles each; merged: one mesh)
  const lumps = [];
  for (let i = 0; i < detail.embers; i++) {
    const r = 0.025 + rand() * 0.03;
    const geo = new THREE.IcosahedronGeometry(r, 1);
    geo.scale(1 + rand() * 0.3, 0.55 + rand() * 0.3, 1 + rand() * 0.2);
    geo.rotateY(rand() * Math.PI);
    lumps.push(G.at(geo, (rand() - 0.5) * width * 0.9, r * 0.35, (rand() - 0.5) * depth * 0.85));
  }
  const embers = new THREE.Mesh(G.merge(lumps), emberMaterial());
  embers.name = "embers";
  embers.userData.noShadow = true;
  group.add(embers);

  // Flames: a tall one in the middle and smaller ones around it
  const count = Math.max(3, Math.round(6 * detail.tongues));
  const tongues = [];
  for (let i = 0; i < count; i++) {
    const side = i === 0 ? 0 : (i % 2 ? -1 : 1) * Math.ceil(i / 2) / Math.ceil(count / 2);
    tongues.push({
      x: side * width * 0.38 + (rand() - 0.5) * 0.04,
      z: (rand() - 0.5) * depth * 0.4,
      w: width * (0.32 + rand() * 0.14) * (i === 0 ? 1.25 : 1),
      h: height * (i === 0 ? 1 : 0.55 + rand() * 0.35) * (1 - Math.abs(side) * 0.3),
      y: 0.01,
      seed: rand() * 10,
    });
  }
  const flames = new THREE.Mesh(flameGeometry(tongues, detail.planes), flameMaterial());
  flames.name = "flames";
  flames.renderOrder = 3;
  flames.frustumCulled = false;
  flames.userData.noShadow = true;
  group.add(flames);

  // Sparks
  let sparks = null;
  if (detail.sparks) {
    const pos = [];
    const seeds = [];
    for (let i = 0; i < detail.sparks; i++) {
      pos.push((rand() - 0.5) * width * 0.6, height * 0.15, (rand() - 0.5) * depth * 0.4);
      seeds.push(rand());
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aSeed", new THREE.Float32BufferAttribute(seeds, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: clock, uViewH: viewH, uBox: { value: new THREE.Vector3(width, height * 1.9, depth) } },
      vertexShader: SPARK_VERTEX,
      fragmentShader: SPARK_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    sparks = new THREE.Points(geo, mat);
    sparks.name = "sparks";
    sparks.frustumCulled = false;
    sparks.renderOrder = 4;
    sparks.onBeforeRender = (renderer) => {
      renderer.getDrawingBufferSize(size);
      viewH.value = size.y;
    };
    group.add(sparks);
  }

  // A warm halo, facing the camera
  let glow = null;
  if (detail.halo && halo && haloTexture()) {
    glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), color: "#ffffff", transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    glow.position.set(halo[0] - x, halo[1] - y, halo[2] - z);
    glow.scale.set(width * 1.7, height * 1.6, 1);
    glow.renderOrder = 3;
    glow.userData.noShadow = true;
    group.add(glow);
  }

  // Light isn't a thing to click or point at: a click goes through the flames, sparks and glow to what's behind
  // (a spark, a point, would otherwise catch clicks a metre around it; a sprite needs the raycaster's camera)
  for (const o of [flames, sparks, glow]) if (o) o.raycast = () => {};

  b.extra.add(group);
  b.onUpdate((dt, t, fx) => {
    const still = Boolean(fx?.reduced);
    if (!still) clock.value = t;
    if (sparks) sparks.visible = !still;
    if (glow) glow.material.opacity = still ? 0.2 : 0.2 + 0.04 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 12.9 + 1.3);
  });
  return { group, flames, embers, sparks, glow };
}

// How bright a flickering light is at time t (amount 0..1: how deep it dips), between 1 - amount and 1
export function flicker(t, seed = 0, amount = 0.2) {
  const w = 0.5 * Math.sin(t * 8.3 + seed) + 0.3 * Math.sin(t * 13.1 + seed * 2.1) + 0.2 * Math.sin(t * 21.7 + seed * 3.7);
  return 1 - amount * (0.5 + 0.5 * w);
}
