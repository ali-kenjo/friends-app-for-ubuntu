// ---------- The 3D engine ----------
// One WebGL renderer for the whole page. Its canvas moves to wherever the
// robot is shown ("hosts": voice mode, the settings preview, the chat dock),
// and it draws only there, only while that's visible. With no host, or the
// tab hidden, it stops completely.
//
// Each frame: the face is drawn into its texture; the scene is rendered with
// multisampling into a float target (transparent where nothing is); bright
// parts are blurred into bloom; then one last pass tone-maps the robot and
// lays it over the background. That pass paints the flat backgrounds itself,
// so studio grays and chroma green or blue come out exactly, untouched by
// tone mapping, and chroma keys get no shadow and no glow.
import * as THREE from "three";
import { FreeCamHost } from "./freecam-host.js";
import { EditHost } from "./edit-host.js";
import { mainBoard, boardFor } from "../room/boards.mjs";
import { relativeAngles, toAnimator, usesCamera, youOnFloor } from "./gaze.mjs";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { Face } from "./face.js";
import { Stage } from "./scene.js";
import { World } from "./world.js";
import { RoomRenderer } from "../room/render/RoomRenderer.js";
import { defaultRoom } from "./room.mjs";
import { buildRobot, loadRobot, applyPose, applyLook, setMaterialDetail, disposeRobot, SCREEN_ASPECT } from "./model.js";
import { userGlowFor } from "./presets.mjs";
import { defaultDesign, shapeKey } from "./design.mjs";
import { springStep, clamp } from "./spring.mjs";
import { resolveShot, shotFrame } from "../room/cameras.mjs";
import { resolveGraphics, buildKey } from "./graphics.mjs";
import { styleRobot } from "./robot-style.js";
import { RoomBehaviour } from "../room/behaviour.mjs";
import { standCheck } from "../room/editor/robot-ops.mjs";

// What each quality level spends: pixel ratio (capped by the screen's),
// multisampling, bloom, shadows, face texture size
// Low keeps 2x multisampling (jagged, shimmering edges turn into moiré on
// camera) but renders into an 8-bit buffer with simpler shell shaders: on a
// built-in Intel GPU that's the difference between about 35 and 55-60 fps.
// ao: ambient occlusion (0 off, 1 half resolution, 2 half resolution with more samples); dof: depth of
// field may be used; lights: how many lamps really light the room (RoomRenderer LIGHT_BUDGET)
export const QUALITY = {
  low: { ratio: 1, samples: 2, float: false, rich: false, bloom: false, shadows: false, shadowSize: 1024, face: "low", ao: 0, dof: false },
  medium: { ratio: 1.25, samples: 4, float: true, rich: true, bloom: true, shadows: true, shadowSize: 1024, face: "medium", ao: 1, dof: false },
  high: { ratio: 2, samples: 4, float: true, rich: true, bloom: true, shadows: true, shadowSize: 2048, face: "high", ao: 1, dof: true },
  ultra: { ratio: 2.5, samples: 8, float: true, rich: true, bloom: true, shadows: true, shadowSize: 4096, face: "high", ao: 2, dof: true },
};
// Per-tier budget for one frame, summed over every pass (the scene, its shadows, the glow pass, AO's
// depth pass): a scene over budget shows in the performance overlay. Measured, not assumed (DECISIONS R11).
export const QUALITY_BUDGETS = {
  low: { drawCalls: 180, triangles: 300000, particles: 45 },
  medium: { drawCalls: 420, triangles: 1200000, particles: 90 },
  high: { drawCalls: 560, triangles: 2400000, particles: 160 },
  ultra: { drawCalls: 720, triangles: 4000000, particles: 220 },
};
const DOWN = { ultra: "high", high: "medium", medium: "low" };
// What the built-in robot measures with its default design (model.js measure()): the camera shots are made for it
const STANDARD = { height: 1.312, width: 0.72 };

// Camera shots: how much of the robot (meters, measured upward) is in the
// picture and where its middle is; `width` must also fit (portrait videos)
export const SHOTS = {
  close: { height: 0.84, center: 1.0, width: 0.95 },
  medium: { height: 1.52, center: 0.74, width: 1.12 },
  wide: { height: 2.6, center: 0.84, width: 1.9 },
  orbit: { height: 1.65, center: 0.76, width: 1.25, mode: "orbit" },
  dolly: { height: 1.48, center: 0.78, width: 1.15, mode: "dolly" },
  rack_focus: { height: 1.15, center: 0.92, width: 1.02, mode: "rack_focus" },
  handheld: { height: 1.45, center: 0.76, width: 1.12, mode: "handheld" },
  security_cam: { height: 2.35, center: 0.65, width: 1.75, mode: "security_cam" },
  cinematic: { height: 1.38, center: 0.8, width: 1.2, mode: "cinematic" },
  dock: { height: 1.46, center: 0.7, width: 1.22 },
};


const FINAL = {
  uniforms: {
    tScene: { value: null },
    tBloom: { value: null },
    uBloom: { value: 0 },
    uMode: { value: 1 },
    uImage: { value: null },
    uImageAspect: { value: 1 },
    uDim: { value: 0 },
    uBlobs: { value: Array.from({ length: 3 }, () => new THREE.Vector4()) },
    uBlobColors: { value: Array.from({ length: 3 }, () => new THREE.Vector3()) },
    uBgMid: { value: new THREE.Color() },
    uHorizon: { value: 0.4 },
    uMidOn: { value: 0 },
    uBg: { value: new THREE.Color() },
    uBgEdge: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
    uGlowAmount: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 1 },
    uExposure: { value: 1 },
    uFriendly: { value: 0 },
    uSeed: { value: 0 },
    uTransparent: { value: 0 },
    tAO: { value: null },
    uAO: { value: 0 },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uGamma: { value: new THREE.Vector3(1, 1, 1) },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uGrade: { value: 0 },
    tDepth: { value: null },
    uDof: { value: 0 }, // 0 off, 1 diorama (tilt-shift), 2 portrait (focus on the robot)
    uDofStrength: { value: 0.5 },
    uFocus: { value: 4 },
    uNear: { value: 0.05 },
    uFar: { value: 40 },
    uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
  fragmentShader: /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform int uMode;       // 0 flat color, 1 vignette, 2 vignette with a glow, 3 top-to-bottom gradient, 4 your own picture
uniform sampler2D uImage;
uniform float uImageAspect;
uniform float uDim;
uniform vec3 uBgMid;     // a band of haze at the horizon (gradient only)
uniform float uHorizon;  // where it is: 0 bottom .. 1 top
uniform float uMidOn;
uniform vec4 uBlobs[3];       // x, y (0..1 on the picture), radius, strength
uniform vec3 uBlobColors[3];
uniform vec3 uBg;        // linear, as displayed (no tone mapping)
uniform vec3 uBgEdge;
uniform vec3 uGlow;
uniform float uGlowAmount;
uniform vec2 uCenter;    // the robot on screen
uniform float uAspect;
uniform float uExposure;
uniform float uFriendly; // camera-friendly look
uniform float uSeed;
uniform float uTransparent;
uniform sampler2D tAO;
uniform float uAO;
uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform float uGrade;
uniform sampler2D tDepth;
uniform int uDof;
uniform float uDofStrength;
uniform float uFocus;
uniform float uNear;
uniform float uFar;
uniform vec2 uTexel;

float viewZ(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  float z = d * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}

// How blurred a pixel is (0..1): by its row for the diorama look, by its distance from the robot for portrait
float coc(vec2 uv) {
  if (uDof == 1) return clamp(abs(uv.y - uCenter.y) * 2.6 - 0.22, 0.0, 1.0);
  float z = viewZ(uv);
  return clamp(abs(z - uFocus) / max(uFocus, 0.5) - 0.12, 0.0, 1.0);
}

// The scene, blurred by its circle of confusion (twelve taps on a disc)
vec4 sceneAt(vec2 uv) {
  if (uDof == 0) return texture2D(tScene, uv);
  float c = coc(uv) * uDofStrength * 14.0;
  if (c < 0.6) return texture2D(tScene, uv);
  vec4 sum = texture2D(tScene, uv);
  float total = 1.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.399963;
    float r = sqrt((float(i) + 0.5) / 12.0);
    vec2 o = vec2(cos(a), sin(a)) * r * c * uTexel;
    sum += texture2D(tScene, uv + o);
    total += 1.0;
  }
  return sum / total;
}

// Khronos PBR Neutral: keeps the shell's and the accent's colors true
vec3 neutral(vec3 color) {
  const float start = 0.76;
  const float desaturation = 0.15;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < start) return color;
  float d = 1.0 - start;
  float newPeak = 1.0 - d * d / (peak + d - start);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec4 s = sceneAt(vUv);
  float a = clamp(s.a, 0.0, 1.0);
  vec3 body = a > 0.0005 ? s.rgb / a : vec3(0.0);
  // Ambient occlusion darkens creases and where things meet (never the glow: bloom is added afterwards)
  if (uAO > 0.0) body *= mix(1.0, texture2D(tAO, vUv).r, uAO);
  vec3 lit = neutral(max(body * uExposure, 0.0));
  // The mood's grade: lift, gamma, gain per channel
  if (uGrade > 0.5) lit = pow(max(lit * uGain + uLift * (1.0 - lit), 0.0), 1.0 / uGamma);
  if (uFriendly > 0.5) {
    // A little brighter in the middle tones, and never a glaring white
    lit = pow(lit, vec3(0.92));
    lit *= 1.0 - 0.12 * smoothstep(0.72, 1.0, max(lit.r, max(lit.g, lit.b)));
  }
  if (uTransparent > 0.5) {
    vec3 fg = lit;
    if (uBloom > 0.5) fg += texture2D(tBloom, vUv).rgb * uExposure;
    gl_FragColor = vec4(toSRGB(clamp(fg, 0.0, 1.0)), a);
    return;
  }
  vec3 bg = uBg;
  float r = length((vUv - uCenter) * vec2(uAspect, 1.0));
  if (uMode == 1 || uMode == 2) {
    bg = mix(uBg, uBgEdge, smoothstep(0.12, 1.2, r));
    if (uMode == 2) bg += uGlow * uGlowAmount * exp(-r * r * 3.5);
  } else if (uMode == 3) {
    if (uMidOn > 0.5) {
      // top → horizon haze → bottom
      float up = clamp((vUv.y - uHorizon) / max(1.0 - uHorizon, 0.01), 0.0, 1.0);
      float down = clamp(vUv.y / max(uHorizon, 0.01), 0.0, 1.0);
      bg = vUv.y > uHorizon ? mix(uBgMid, uBg, smoothstep(0.0, 1.0, up)) : mix(uBgEdge, uBgMid, smoothstep(0.0, 1.0, down));
    } else {
      bg = mix(uBgEdge, uBg, smoothstep(0.0, 1.0, vUv.y));
    }
    bg += uGlow * uGlowAmount * exp(-r * r * 3.5);
  } else if (uMode == 4) {
    // Your picture, filling the frame (cropped where its shape differs), dimmed
    vec2 uv = vUv;
    if (uAspect > uImageAspect) uv.y = (uv.y - 0.5) * (uImageAspect / uAspect) + 0.5;
    else uv.x = (uv.x - 0.5) * (uAspect / uImageAspect) + 0.5;
    bg = mix(texture2D(uImage, uv).rgb, uBgEdge, 0.0) * (1.0 - uDim);
  }
  if (uMode > 0) {
    // Soft patches of light: a sun low on the horizon, a nebula, the neon of a street
    for (int i = 0; i < 3; i++) {
      vec4 b = uBlobs[i];
      if (b.w > 0.0) {
        float d = length((vUv - b.xy) * vec2(uAspect, 1.0)) / max(b.z, 0.001);
        bg += uBlobColors[i] * b.w * exp(-d * d);
      }
    }
  }
  vec3 color = mix(bg, lit, a);
  if (uBloom > 0.5) color += texture2D(tBloom, vUv).rgb * uExposure;
  vec3 outColor = toSRGB(clamp(color, 0.0, 1.0));
  // Soft gradients band in 8 bits; a little random noise hides that (never on chroma)
  if (uMode > 0 && uMode != 4) outColor += (hash(gl_FragCoord.xy + uSeed) - 0.5) / 255.0;
  gl_FragColor = vec4(outColor, 1.0);
}`,
};

const linear = (hex) => new THREE.Color(hex); // three.js keeps Color in linear sRGB

export class RobotEngine {
  // animator: the shared Animator; hooks.beforeUpdate(dt) runs each frame first
  constructor({ animator, hooks = {} }) {
    this.animator = animator;
    this.hooks = hooks;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "robot-canvas";
    this.canvas.setAttribute("aria-hidden", "true");
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: true, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; // softened by the light's shadow.radius
    this.renderer = renderer;

    this.look = {
      design: defaultDesign(),
      accent: linear("#6f9cf5"), // the robot's light: its own color, or the app's accent
      user: linear(userGlowFor("#6f9cf5")),
      room: defaultRoom(),
      shot: "medium",
      position: "center",
      cinematic: false,
      roam: true,
      world: true,
      eyesFollowCursor: true,
      largerFace: false,
      cameraFriendly: false,
      quality: "auto",
      theme: { bg: "#131314", glow: 0.12 },
      themeColor: new THREE.Color("#131314"),
    };
    this.level = "high"; // the quality in use (Auto may have stepped it down)
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

    this.face = new Face(renderer, { aspect: SCREEN_ASPECT });
    this.face.texture.userData.shared = true;
    this.stage = new Stage(renderer);
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.05, 40);
    this.cam = { dist: { x: 4, v: 0 }, center: { x: 0.74, v: 0 }, shift: { x: 0, v: 0 }, ready: false };
    this.robot = buildRobot({ design: this.look.design, light: this.look.accent, faceTexture: this.face.texture });
    this.shape = shapeKey(this.look.design);
    this.stage.scene.add(this.robot.root);
    this.world = new World(this.stage);
    this.world.setRobot(this.robot);
    this.rooms = new RoomRenderer(this.stage, this.world);
    // Where the robot is in its room and what it does there (room/behaviour.mjs): voice mode lets it act
    this.behaviour = new RoomBehaviour();
    this.behaviour.onAction = (a) => this.behaviourAction(a);
    this.base = { x: 0, z: 0, yaw: 0, y: 0 };
    this.roomKey = "";
    this.roomDirty = true;
    this.photo = { texture: null, aspect: 1, source: null, blur: -1 };
    this.worldKey = "";
    this.tmp = new THREE.Vector3();
    this.hitSphere = new THREE.Sphere(new THREE.Vector3(), 0.5);
    this.raycaster = new THREE.Raycaster();
    // Mouse and touch: where the pointer is, the camera's extra angles (it
    // peeks around with the pointer, and you can drag it), and a press on the robot
    this.pointer = { x: 0, y: 0, inside: false, down: false, onRobot: false, moved: 0, held: false, hover: false, timer: 0, sx: 0, sy: 0 };
    this.cam.yaw = { x: 0, v: 0 };
    this.cam.pitch = { x: 0, v: 0 };
    this.cam.follow = { x: 0, v: 0 };
    this.drag = { yaw: 0, pitch: 0, until: 0 };
    this.listening = null;
    // The free camera in the live and voice view (1.3): orbit, pan, zoom, fly (freecam-host.js)
    this.freeCam = new FreeCamHost(this);
    // Edit in place in the live view (1.3): pick, move and turn things (edit-host.js, voice/edit-in-place.js)
    this.edit = new EditHost(this);

    this.sceneTarget = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
    // Only what glows blooms: a second, smaller render where everything else is black
    this.glowTarget = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
    this.black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.twins = new Map(); // glowing material → a flat copy showing only its light
    this.swapped = [];
    // For each mesh in the glow pass (made once, not every frame)
    this.glowVisit = (o) => {
      if (!o.isMesh) return;
      const mat = o.material;
      if (this.glowing.has(mat)) {
        let twin = this.twins.get(mat);
        if (!twin) this.twins.set(mat, (twin = new THREE.MeshBasicMaterial()));
        twin.color.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity);
        twin.map = mat.emissiveMap || null;
        twin.side = mat.side;
        this.swapped.push(o, mat, true);
        o.material = twin;
      } else if (mat.transparent || mat.isShadowMaterial) {
        this.swapped.push(o, mat, false);
        o.visible = false;
      } else {
        this.swapped.push(o, mat, true);
        o.material = this.black;
      }
    };
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.35, 0);
    // The bloom is added in the last pass; its own blend onto the scene is switched off
    this.bloom.blendMaterial.colorWrite = false;
    this.final = new FullScreenQuad(new THREE.ShaderMaterial({ ...FINAL, uniforms: THREE.UniformsUtils.clone(FINAL.uniforms), depthTest: false, depthWrite: false }));
    this.final.material.uniforms.tScene.value = this.sceneTarget.texture;

    // One frame is several passes: the counters add up over all of them and are read once a frame
    renderer.info.autoReset = false;
    this.frameStats = { calls: 0, triangles: 0 };
    this.ao = null; // made the first time a tier asks for ambient occlusion
    this.aoHidden = [];
    this.smaa = null;
    this.finalTarget = null;
    this.post = { dof: "off", dofStrength: 0.5, grading: true, aa: "msaa", ao: "auto" };
    // Settings → Robot → Graphics (graphics.mjs), and what the computer is doing (on battery, window in front)
    this.gfxRaw = {};
    this.power = { onBattery: false, focused: true };
    this.baseLevel = "high"; // the quality chosen (Auto may step it down); the battery saver draws one lower
    this.gfx = resolveGraphics(this.baseLevel, this.gfxRaw, this.power);

    this.hosts = new Map(); // name → { el, priority, visible, options }
    this.active = null;
    this.size = { w: 0, h: 0, ratio: 0 };
    this.last = 0;
    this.raf = 0;
    this.lost = false;
    this.fps = { frames: 0, time: 0, warm: 0 };
    this.frame = this.frame.bind(this);
    this.projected = new THREE.Vector3();

    this.observer = new ResizeObserver(() => this.resize());
    this.onVisibility = () => this.update();
    document.addEventListener("visibilitychange", this.onVisibility);
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault(); // lets it come back
      this.lost = true;
      this.stop();
      this.emit("context", { lost: true });
    });
    this.canvas.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      this.stage.makeEnvironment(); // the reflections were a render, so render them again
      this.size = { w: 0, h: 0, ratio: 0 };
      this.resize();
      this.update();
      this.emit("context", { lost: false });
    });
    this.applyQuality();
  }

  emit(name, detail) {
    document.dispatchEvent(new CustomEvent(`friends:robot-${name}`, { detail }));
  }

  // ---------- Hosts ----------
  // options: priority (higher wins), shot, background, position, cinematic,
  // fixed: [w, h] (render exactly this size, e.g. a video frame), onFrame(canvas),
  // roomBelow: leave space under the robot in portrait pictures (captions)
  attach(name, el, options = {}) {
    this.hosts.set(name, { name, el, visible: false, priority: options.priority ?? 1, options });
    this.update();
  }

  detach(name) {
    this.hosts.delete(name);
    this.update();
  }

  setVisible(name, visible) {
    const host = this.hosts.get(name);
    if (!host || host.visible === visible) return;
    host.visible = visible;
    this.update();
  }

  setHostOptions(name, options) {
    const host = this.hosts.get(name);
    if (!host) return;
    Object.assign(host.options, options);
    if (this.active === host) {
      this.size = { w: 0, h: 0, ratio: 0 };
      this.resize();
    }
  }

  // Picks where to draw, moves the canvas there, and starts or stops the loop
  update() {
    let best = null;
    for (const host of this.hosts.values()) {
      if (host.visible && (!best || host.priority > best.priority)) best = host;
    }
    if (best !== this.active) {
      if (this.active) this.observer.unobserve(this.active.el);
      this.unbindPointer();
      this.active = best;
      if (best?.options.interactive) this.bindPointer(best.el);
      if (best) {
        best.el.append(this.canvas);
        this.observer.observe(best.el);
        this.size = { w: 0, h: 0, ratio: 0 };
        this.resize();
        this.fps = { frames: 0, time: 0, warm: 0 };
      } else {
        this.canvas.remove();
      }
    }
    const run = Boolean(this.active) && !document.hidden && !this.lost;
    if (run && !this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!run) {
      this.stop();
    }
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  get running() {
    return Boolean(this.raf);
  }

  hostOption(key) {
    return this.active?.options[key] ?? this.look[key];
  }

  // ---------- Size and quality ----------
  resize() {
    const host = this.active;
    if (!host) return;
    const q = QUALITY[this.level];
    let w;
    let h;
    let ratio;
    if (host.options.fixed) {
      [w, h] = host.options.fixed;
      ratio = 1;
    } else {
      const rect = host.el.getBoundingClientRect();
      w = Math.max(2, Math.round(rect.width));
      h = Math.max(2, Math.round(rect.height));
      ratio = Math.max(0.5, Math.min(window.devicePixelRatio || 1, q.ratio) * (this.gfx?.scale ?? 1));
    }
    if (w === this.size.w && h === this.size.h && ratio === this.size.ratio) return;
    this.size = { w, h, ratio };
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    const pw = Math.round(w * ratio);
    const ph = Math.round(h * ratio);
    this.sceneTarget.setSize(pw, ph);
    this.glowTarget.setSize(Math.max(2, Math.round(pw / 2)), Math.max(2, Math.round(ph / 2)));
    this.bloom.setSize(pw, ph);
    this.ao?.setSize(Math.max(2, Math.round(pw / 2)), Math.max(2, Math.round(ph / 2)));
    this.smaa?.setSize(pw, ph);
    this.finalTarget?.setSize(pw, ph);
    this.final.material.uniforms.uTexel.value.set(1 / pw, 1 / ph);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.world.setPixelScale(ph, this.camera.fov);
    this.cam.ready = false;
  }

  setQuality(setting) {
    this.look.quality = setting;
    this.baseLevel = setting === "auto" ? this.autoStart() : setting;
    this.applyQuality();
  }

  // Settings → Robot → Graphics (graphics.mjs GRAPHICS_DEFAULTS)
  setGraphics(raw) {
    this.gfxRaw = raw || {};
    this.applyQuality();
  }

  // { onBattery, focused }: the battery saver and "slower while the window isn't in front"
  setPower(power) {
    const next = { ...this.power, ...power };
    const battery = next.onBattery !== this.power.onBattery;
    this.power = next;
    if (battery) this.applyQuality();
  }

  // What the room is built for: the place, the level and the graphics settings that change its build
  roomKeyNow() {
    return `${this.placeId()}|${this.level}|${buildKey(this.gfx)}`;
  }

  // Auto starts high on a big screen, medium on a very dense one
  autoStart() {
    return (window.devicePixelRatio || 1) > 2.2 ? "medium" : "high";
  }

  applyQuality() {
    const gfx = resolveGraphics(this.baseLevel, this.gfxRaw, this.power);
    this.gfx = gfx;
    this.level = gfx.level;
    Object.assign(this.post, { aa: gfx.aa, ao: gfx.ao, grading: gfx.grading, dof: gfx.dof, dofStrength: gfx.dofStrength });
    const q = QUALITY[this.level] || QUALITY.high;
    const maxSamples = this.renderer.capabilities.isWebGL2 ? (this.renderer.capabilities.maxSamples || 4) : 0;
    const samples = this.post?.aa === "msaa" || !this.post ? Math.min(q.samples, maxSamples) : 0;
    // Float (for bloom's bright highlights) or 8-bit sRGB (Low, no bloom)
    const type = q.float ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const colorSpace = q.float ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    const tex = this.sceneTarget.texture;
    if (this.sceneTarget.samples !== samples || tex.type !== type || tex.colorSpace !== colorSpace) {
      this.sceneTarget.dispose();
      this.sceneTarget.samples = samples;
      tex.type = type;
      tex.colorSpace = colorSpace;
    }
    setMaterialDetail(this.robot, q.rich);
    this.stage.setShadows(gfx.shadows === "auto" ? q.shadows : gfx.shadows !== "off", gfx.shadowSize || q.shadowSize);
    this.stage.contact.material.visible = gfx.contact;
    this.worldKey = "";
    if (this.face.configure({ quality: q.face })) this.useFaceTexture();
    this.size = { w: 0, h: 0, ratio: 0 };
    this.resize();
    this.fps = { frames: 0, time: 0, warm: 0 };
    this.emit("quality", { setting: this.look.quality, level: this.level, saving: gfx.saving });
    this.emit("stats", this.getStats());
  }

  getStats() {
    const info = this.frameStats;
    const budget = QUALITY_BUDGETS[this.level] || QUALITY_BUDGETS.high;
    const particles = this.world?.particles?.geometry?.drawRange?.count || (this.look.room?.air && this.look.room.air !== "none" ? 36 : 0);
    return {
      fps: Math.round(this.liveFps || 60),
      level: this.level,
      setting: this.look.quality,
      drawCalls: info.calls || 0,
      triangles: info.triangles || 0,
      particles,
      budget,
    };
  }

  // dt: the real time since the last frame (not the animation's capped step, or a slow machine reads fast)
  // Auto: below about 50 frames a second for 3 seconds steps down one level
  // (not while filming: the look must not change in the middle of a shot)
  measure(dt) {
    if (dt > 0) {
      this.statFrames = (this.statFrames || 0) + 1;
      this.statTime = (this.statTime || 0) + dt;
      if (this.statTime >= 1.0) {
        this.liveFps = Math.min(120, this.statFrames / this.statTime);
        this.statFrames = 0;
        this.statTime = 0;
        this.emit("stats", this.getStats());
      }
    }
    if (this.look.quality !== "auto" || !DOWN[this.baseLevel] || this.look.cameraFriendly || this.qualityLocked) return;
    const f = this.fps;
    if (f.warm < 2) {
      f.warm += dt;
      return;
    }
    f.frames++;
    f.time += dt;
    if (f.time < 3) return;
    const rate = f.frames / f.time;
    this.fps = { frames: 0, time: 0, warm: 0 };
    // (with a frame-rate cap, "slow" is well under the cap)
    const cap = this.power.focused === false && !this.look.filming ? this.gfx.idleFps : this.gfx.fps;
    if (rate < (cap ? Math.min(50, cap * 0.8) : 50)) {
      this.baseLevel = DOWN[this.baseLevel];
      this.applyQuality();
    }
  }

  // ---------- Looks ----------
  // look.design: the robot's design (design.mjs); look.accent: the app's accent color, used for
  // the light unless the design has its own. Colors change at once; a new shape (size, ears,
  // clothes…) rebuilds the robot at the start of the next frame, however many changes came in.
  setLook(look) {
    // Something new in the same room (placed in the editor while you talk): it turns to look at it
    const before = this.look.roomDoc;
    if (look.roomDoc && before && look.roomDoc.id === before.id && look.roomDoc.assets.length > before.assets.length) {
      const had = new Set(before.assets.map((a) => a.id));
      const fresh = look.roomDoc.assets.find((a) => !had.has(a.id) && !a.hidden);
      if (fresh) this.noticeNew = fresh.id;
    }
    // Filming, recording or the privacy switch changed: the things that show your own things are redone
    const personal = ["filming", "recording", "personalInFilming"].some((k) => k in look && look[k] !== this.look[k]);
    Object.assign(this.look, look);
    if (personal) this.roomDirty = true;
    if (look.design || look.accent) {
      const d = this.look.design;
      const app = look.accent || this.appAccent || "#6f9cf5";
      this.appAccent = app;
      const light = d.colors.light || app;
      this.look.accent = linear(light);
      this.look.user = linear(d.colors.user || userGlowFor(light));
      this.look.faceColor = linear(d.colors.face || light);
      this.stage.setAccent(this.look.accent);
      this.designDirty = true;
    }
    if (look.room || look.roomDoc !== undefined) this.roomDirty = true;
    if (look.roomDoc) this.freeCam.setRoom(look.roomDoc);
    if (look.cameraFriendly !== undefined) this.stage.setCameraFriendly(look.cameraFriendly);
    if (look.robotStyle !== undefined) styleRobot(this.robot, look.robotStyle);
    if (look.theme) this.look.themeColor.set(look.theme.bg);
  }

  // Which place is drawn: the host's own (the chat dock asks for "dock"), else the one in the settings
  placeId() {
    return this.active?.options.background ?? (this.look.roomDoc ? `room:${this.look.roomDoc.id}` : this.look.room?.place);
  }

  // Builds the room for the place that's showing (when it, its settings or the quality change)
  syncRoom() {
    const place = this.placeId();
    this.roomDirty = false;
    this.roomKey = this.roomKeyNow();
    const g = this.gfx;
    const detail = { geometry: g.geometry, textures: g.textures, lights: g.lights, contact: g.contact, shadows: g.shadows, shadowSize: g.shadowSize, reflections: g.reflections, sway: g.sway, key: buildKey(g) };
    if (place === "dock") this.rooms.configureDock();
    else if (this.look.roomDoc && place?.startsWith("room:")) {
      // The room's main board always shows your board (1.3, room/boards.mjs); each board-like thing its own board document
      const doc = this.look.roomDoc;
      const main = mainBoard(doc)?.id || null;
      const source = this.personalSource ? (a) => this.personalSource(a, { mainBoard: main, boardId: boardFor(doc, a.id) }) : null;
      this.rooms.configure(doc, { light: this.look.accent, level: this.level, filming: this.look.cameraFriendly, detail, personal: { source, blank: Boolean(this.look.filming || this.look.recording) && !this.look.personalInFilming, mainBoard: main, hiddenBoard: this.hiddenBoardSource || null } });
      this.behaviour.setRoom(this.look.roomDoc, { filming: Boolean(this.look.filming) });
    }
    else this.rooms.configure({ ...this.look.room, place }, { light: this.look.accent, level: this.level });
    this.applyPhoto();
    this.edit.refresh();
    this.glowingFor = null;
    // Shaders for the new room are compiled ahead, so the first frame with it (or a dropped thing) doesn't hitch
    this.renderer.compileAsync?.(this.stage.scene, this.camera).catch(() => {});
  }

  // Applies the design to the robot: new shapes rebuild it, anything else repaints it
  syncDesign() {
    this.designDirty = false;
    const d = this.look.design;
    const key = shapeKey(d);
    if (this.robot.builtIn && key !== this.shape) {
      this.shape = key;
      this.swapRobot(buildRobot({ design: d, light: this.look.accent, faceTexture: this.face.texture }));
    } else if (this.robot.builtIn) {
      applyLook(this.robot, d, this.look.accent);
    }
    styleRobot(this.robot, this.look.robotStyle);
  }

  swapRobot(next) {
    const old = this.robot;
    this.robot = next;
    this.stage.scene.add(next.root);
    this.world.setRobot(next);
    old.outfit?.dispose?.();
    disposeRobot(old);
    for (const twin of this.twins.values()) twin.dispose();
    this.twins.clear();
    this.face.configure({ aspect: next.screenAspect || SCREEN_ASPECT });
    this.useFaceTexture();
    setMaterialDetail(next, QUALITY[this.level].rich);
    next.glow = this.look.design.glow;
    this.cam.ready = false;
  }

  useFaceTexture() {
    this.face.texture.userData.shared = true;
    const screen = this.robot.materials.screen;
    if (screen) {
      screen.emissiveMap = this.face.texture;
      screen.needsUpdate = true;
    }
  }

  // Your own model, or back to the built-in one (info from /api/robot/model/info)
  async useModel(info) {
    let next;
    if (info?.custom) {
      next = await loadRobot(`/api/robot/model?v=${encodeURIComponent(info.uploadedAt)}`, { accent: this.look.accent, faceTexture: this.face.texture });
    } else {
      if (this.robot.builtIn) return this.robot;
      this.shape = shapeKey(this.look.design);
      next = buildRobot({ design: this.look.design, light: this.look.accent, faceTexture: this.face.texture });
    }
    this.swapRobot(next);
    return next;
  }

  // ---------- Each frame ----------
  frame(now) {
    this.raf = requestAnimationFrame(this.frame);
    // A frame-rate cap (Settings → Robot → Graphics, the battery saver, a window that isn't in front)
    const cap = this.power.focused === false && !this.look.filming ? this.gfx.idleFps : this.gfx.fps;
    if (cap && now - this.last < 1000 / cap - 2) return;
    const real = Math.max(0, (now - this.last) / 1000);
    const dt = Math.min(0.1, real);
    this.last = now;
    if (!this.active) return;
    this.measure(Math.min(real, 1));
    if (this.designDirty) this.syncDesign();
    // The clock moves: scheduled things, a scheduled scene or lamps that come on at dusk may change
    if (now - (this.timeChecked || 0) > 30000) {
      this.timeChecked = now;
      if (this.rooms.timeChanged()) this.roomDirty = true;
    }
    if (this.roomDirty || this.roomKey !== this.roomKeyNow()) this.syncRoom();
    const options = this.animator.options;
    options.reducedMotion = this.reducedMotion.matches;
    options.cameraFriendly = this.look.cameraFriendly;
    options.roam = this.roamAmount();
    // The room's behaviour keeps real time (cooldowns, dwell, "away for N minutes") even when frames are slow
    this.stepBehaviour(Math.min(real, 1));
    // (once its room has the new thing: a look and a curious tilt, not while filming)
    if (this.noticeNew && this.behaving() && !this.roomDirty) {
      if (!this.look.filming && this.behaviour.eff.room.assets.some((a) => a.id === this.noticeNew)) {
        this.behaviour.command({ kind: "look", target: { kind: "asset", id: this.noticeNew }, seconds: 4 });
        this.animator.gesture("tilt");
      }
      this.noticeNew = null;
    }
    this.hooks.beforeUpdate?.(dt);
    const pose = this.animator.update(dt);
    this.draw(pose, dt);
    this.active?.options.onFrame?.(this.canvas);
  }

  draw(pose, dt) {
    const look = this.look;
    const chroma = this.rooms.isChroma;
    const bloomOn = QUALITY[this.level].bloom && !chroma && this.gfx.bloom > 0;
    applyPose(this.robot, pose, { accent: look.accent, user: look.user, cameraFriendly: look.cameraFriendly, glowBoost: bloomOn ? 1 : 1.3, time: pose.t });
    // Where it is in the room (the behaviour engine), with the animator's small moves turned with it
    const b = this.base;
    const root = this.robot.nodes.Root || this.robot.root;
    root.position.set(b.x, b.y, b.z);
    root.rotation.y = (b.yaw * Math.PI) / 180;
    const ry = (b.yaw * Math.PI) / 180;
    pose.worldX = b.x + pose.posX * Math.cos(ry) + pose.posZ * Math.sin(ry);
    pose.worldZ = b.z - pose.posX * Math.sin(ry) + pose.posZ * Math.cos(ry);
    this.stage.follow(pose.hoverY + b.y, pose.worldX, pose.worldZ);
    this.updateWorld(dt, pose);
    this.rooms.update(dt, pose, { friendly: look.cameraFriendly, reduced: this.reducedMotion.matches }, this.camera);
    // What it carries or pushes: in front of it, turning with it (behaviour tidy carry or 1.3 A.6 change-show)
    const showCarry = this.behaving() ? this.showCarry : null;
    const carried = showCarry?.id || (this.behaving() ? this.behaviour.out.carrying : null);
    if (carried || this.rooms.held) {
      const ry = (b.yaw * Math.PI) / 180;
      const dist = showCarry ? showCarry.hold : 0.3;
      const slide = showCarry?.kind === "push";
      this.rooms.hold?.(carried, carried ? { x: pose.worldX + Math.sin(ry) * dist, y: 0.36 + b.y + Math.max(0, pose.hoverY || 0), z: pose.worldZ + Math.cos(ry) * dist, yaw: b.yaw } : null, { slide });
    }
    this.rooms.fadeHighlights?.(dt);
    this.face.render(pose, { face: look.design.face, largerFace: look.largerFace, color: look.faceColor || look.accent });

    this.frameCamera(dt, pose);

    const r = this.renderer;
    r.info.reset();
    r.setRenderTarget(this.sceneTarget);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.stage.scene, this.camera);
    const aoOn = this.renderAO(chroma);
    if (bloomOn) {
      this.renderGlow();
      this.bloom.strength = (look.cameraFriendly ? 0.35 : 0.5) * this.gfx.bloom;
      this.bloom.render(r, null, this.glowTarget, dt, false);
    }
    this.paintBackground(bloomOn, pose);
    this.paintPost(aoOn, pose, chroma);
    if (this.useSmaa()) {
      // No multisampling here (or SMAA was chosen): the finished picture is smoothed in one more pass
      r.setRenderTarget(this.finalTarget);
      this.final.render(r);
      this.smaa.renderToScreen = true;
      this.smaa.render(r, null, this.finalTarget);
    } else {
      r.setRenderTarget(null);
      this.final.render(r);
    }
    this.frameStats = { calls: r.info.render.calls, triangles: r.info.render.triangles };
  }

  // ---------- Ambient occlusion, grading, depth of field, SMAA ----------
  // AO: depth and normals at half resolution, GTAO, a denoise; multiplied into the picture before bloom.
  // Glowing and see-through things and the face screen take no part; off on Low, on chroma keys and for
  // a transparent picture.
  aoLevel() {
    const tier = QUALITY[this.level]?.ao || 0;
    const want = this.post.ao;
    if (want === "off" || !this.renderer.capabilities.isWebGL2) return 0;
    if (want === "low") return 1;
    if (want === "high") return 2;
    return tier;
  }

  renderAO(chroma) {
    const level = this.aoLevel();
    const u = this.final.material.uniforms;
    const layer = this.rooms.layer;
    if (!level || chroma || u.uTransparent.value > 0.5 || layer === "transparent" || this.placeId() === "dock") {
      u.uAO.value = 0;
      return false;
    }
    if (!this.ao) {
      const { w, h, ratio } = this.size;
      this.ao = new GTAOPass(this.stage.scene, this.camera, Math.max(2, Math.round((w * ratio) / 2)), Math.max(2, Math.round((h * ratio) / 2)));
      this.ao.output = GTAOPass.OUTPUT.Off;
      this.aoSamples = 0;
    }
    if (this.aoSamples !== level) {
      this.aoSamples = level;
      this.ao.updateGtaoMaterial({ radius: 0.32, distanceExponent: 1.4, thickness: 1, scale: 1.1, samples: level === 2 ? 16 : 8, screenSpaceRadius: false });
      this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: level === 2 ? 16 : 8 });
    }
    // Only solid, unlit-from-within things shape the occlusion. (Screens and boards showing your things are flat
    // solid surfaces: they take part, or the shading of what's behind them would be laid over them, 1.3)
    const hidden = this.aoHidden;
    const glowing = this.glowing || new Set();
    this.stage.scene.traverseVisible((o) => {
      if (!o.isMesh && !o.isPoints && !o.isSprite) return;
      const m = o.material;
      if (o.isMesh && m.userData?.personal && !m.transparent) return;
      if (!o.isMesh || m.transparent || m.isShadowMaterial || glowing.has(m) || m.userData?.glow || m.isMeshBasicMaterial || m.isShaderMaterial) {
        o.visible = false;
        hidden.push(o);
      }
    });
    const r = this.renderer;
    const shadows = r.shadowMap.enabled;
    r.shadowMap.enabled = false;
    this.ao.render(r, null, null);
    r.shadowMap.enabled = shadows;
    for (const o of hidden) o.visible = true;
    hidden.length = 0;
    u.tAO.value = this.ao.gtaoMap;
    u.tDepth.value = this.ao.normalRenderTarget?.depthTexture || null;
    u.uAO.value = 1;
    return true;
  }

  paintPost(aoOn, pose, chroma) {
    const u = this.final.material.uniforms;
    // Grading follows the room's mood (none on chroma keys: their color must stay exact)
    const mood = this.stage.mood;
    const grade = this.post.grading && !chroma && mood?.grade && this.rooms.mode === "doc" ? mood.grade : null;
    u.uGrade.value = grade ? 1 : 0;
    if (grade) {
      u.uLift.value.fromArray(grade.lift);
      u.uGamma.value.fromArray(grade.gamma);
      u.uGain.value.fromArray(grade.gain);
    }
    // Depth of field: the diorama look needs no depth; portrait focuses on the robot and needs AO's depth
    // (chosen in Settings → Robot → Graphics; never on chroma keys, camera-friendly filming or the chat dock)
    const allowed = !chroma && !this.look.cameraFriendly && this.placeId() !== "dock";
    let dof = allowed ? { off: 0, diorama: 1, portrait: 2 }[this.post.dof] || 0 : 0;
    if (dof === 2 && (!aoOn || !u.tDepth.value)) dof = 0;
    u.uDof.value = dof;
    u.uDofStrength.value = this.post.dofStrength;
    if (dof === 2) {
      this.tmp.set(pose.worldX ?? pose.posX ?? 0, 0.8 + this.base.y, pose.worldZ ?? pose.posZ ?? 0).applyMatrix4(this.camera.matrixWorldInverse);
      u.uFocus.value = -this.tmp.z;
      u.uNear.value = this.camera.near;
      u.uFar.value = this.camera.far;
    }
  }

  useSmaa() {
    const noMsaa = !this.renderer.capabilities.isWebGL2 || !(this.renderer.capabilities.maxSamples > 0);
    const want = this.post.aa === "smaa" || (this.post.aa === "msaa" && noMsaa);
    if (!want || this.active?.options.fixed === undefined && this.final.material.uniforms.uTransparent.value > 0.5) return false;
    if (!this.smaa) {
      const pw = Math.round(this.size.w * this.size.ratio);
      const ph = Math.round(this.size.h * this.size.ratio);
      this.smaa = new SMAAPass();
      this.smaa.setSize(pw, ph);
      this.finalTarget = new THREE.WebGLRenderTarget(pw, ph, { colorSpace: THREE.SRGBColorSpace });
    }
    return true;
  }

  // The scene once more, where only light shows: glowing parts as their light
  // alone (no reflections), solid parts black so they still hide what's behind,
  // see-through ones (shadows, the floor glow) left out
  renderGlow() {
    if (this.glowingFor !== this.robot || this.glowingRoom !== this.rooms.key) {
      const m = this.robot.materials;
      this.glowing = new Set([m.screen, m.finGlowL, m.finGlowR, m.ring, ...this.rooms.glowing, ...(this.robot.outfit?.glowing || [])].filter(Boolean));
      this.glowingFor = this.robot;
      this.glowingRoom = this.rooms.key;
    }
    const swapped = this.swapped;
    this.stage.scene.traverseVisible(this.glowVisit);
    const r = this.renderer;
    const shadows = r.shadowMap.enabled;
    r.shadowMap.enabled = false;
    r.setRenderTarget(this.glowTarget);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.stage.scene, this.camera);
    r.shadowMap.enabled = shadows;
    for (let i = 0; i < swapped.length; i += 3) {
      const o = swapped[i];
      if (swapped[i + 2]) o.material = swapped[i + 1];
      else o.visible = true;
    }
    swapped.length = 0;
  }

  paintBackground(bloomOn, pose) {
    const u = this.final.material.uniforms;
    u.tScene.value = this.sceneTarget.texture;
    u.tBloom.value = this.bloom.renderTargetsHorizontal[0].texture;
    u.uBloom.value = bloomOn ? 1 : 0;
    u.uAspect.value = this.camera.aspect;
    u.uExposure.value = this.look.cameraFriendly ? 1.06 : 1;
    u.uFriendly.value = this.look.cameraFriendly ? 1 : 0;
    u.uSeed.value = (u.uSeed.value + 17.13) % 1000;
    // Where the robot is on screen, for the vignette and the glow
    this.projected.set(pose.worldX ?? pose.posX ?? 0, 0.72 + this.base.y, pose.worldZ ?? pose.posZ ?? 0).project(this.camera);
    u.uCenter.value.set(this.projected.x * 0.5 + 0.5, this.projected.y * 0.5 + 0.5);
    // The room's backdrop layer (§5.9): the robot alone on a color, or alone on a transparent picture
    const layer = this.rooms.mode === "doc" ? this.rooms.layer : "full";
    if (this.rooms?.group) this.rooms.group.visible = layer !== "solid" && layer !== "transparent";
    if (layer === "transparent") {
      u.uTransparent.value = 1;
      this.stage.setChroma?.(true);
      return;
    }
    u.uTransparent.value = 0;
    this.stage.setChroma?.(this.rooms.isChroma);
    const b = this.rooms.backdrop;
    const blobs = u.uBlobs.value;
    const colors = u.uBlobColors.value;
    for (let i = 0; i < 3; i++) {
      const blob = b.blobs?.[i];
      if (blob) {
        blobs[i].set(blob.x, blob.y, blob.r, blob.strength);
        colors[i].set(blob.color.r, blob.color.g, blob.color.b);
      } else blobs[i].set(0, 0, 1, 0);
    }
    if (b.mode === "dock") {
      u.uMode.value = 2;
      u.uBg.value.copy(this.look.themeColor);
      u.uBgEdge.value.copy(this.look.themeColor);
      u.uGlow.value.copy(this.look.accent);
      u.uGlowAmount.value = this.look.theme.glow * (this.active?.options.glowBoost ?? 1);
      return;
    }
    const mode = { flat: 0, vignette: b.glow > 0 ? 2 : 1, gradient: 3, image: 4 }[b.mode] ?? 1;
    u.uMode.value = mode;
    u.uBg.value.copy(b.bg);
    u.uBgEdge.value.copy(b.edge);
    u.uMidOn.value = b.mid ? 1 : 0;
    if (b.mid) {
      u.uBgMid.value.copy(b.mid);
      u.uHorizon.value = b.horizon ?? 0.4;
    }
    u.uGlow.value.copy(b.glowColor);
    u.uGlowAmount.value = b.glow;
    if (mode === 4 && b.texture) {
      // A room's painted outside view behind its open sides
      u.uImage.value = b.texture;
      u.uImageAspect.value = b.aspect || 2;
      u.uDim.value = b.dim || 0;
    } else if (mode === 4) {
      if (this.photo.texture) {
        u.uImage.value = this.photo.texture;
        u.uImageAspect.value = this.photo.aspect;
        u.uDim.value = (this.look.roomDoc?.architecture?.photo || this.look.room?.photo || { dim: 0 }).dim;
      } else u.uMode.value = 1;
    }
  }

  // Your own picture, blurred as asked (the blur is done once on a canvas, not every frame)
  async useBackground(info) {
    if (!info?.custom) {
      this.photo.texture?.dispose();
      this.photo = { texture: null, aspect: 1, source: null, blur: -1 };
      return;
    }
    const image = new Image();
    image.decoding = "async";
    image.src = `/api/robot/background?v=${encodeURIComponent(info.uploadedAt)}`;
    await image.decode();
    this.photo.source = image;
    this.photo.blur = -1;
    this.applyPhoto();
  }

  applyPhoto() {
    const blur = (this.look.roomDoc?.architecture?.photo || this.look.room?.photo)?.blur ?? 0;
    const image = this.photo.source;
    if (!image || Math.abs(blur - this.photo.blur) < 0.005) return;
    this.photo.blur = blur;
    // Big enough to look sharp on a big screen, small enough to keep the memory down
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    const w = Math.max(2, Math.round(image.naturalWidth * scale));
    const h = Math.max(2, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const px = Math.round(blur * 0.03 * Math.max(w, h));
    // A blur's edges fade to transparent, so the picture is drawn a little bigger than the canvas
    if (px > 0) {
      ctx.filter = `blur(${px}px)`;
      ctx.drawImage(image, -px, -px, w + px * 2, h + px * 2);
    } else ctx.drawImage(image, 0, 0, w, h);
    this.photo.texture?.dispose();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    this.photo.texture = texture;
    this.photo.aspect = w / h;
  }

  // How much bigger (or smaller) than the standard robot this one stands, in height and width
  fitFor(robot) {
    const b = robot.bounds;
    if (!b) return { height: 1, width: 1 };
    return {
      height: clamp(b.height / STANDARD.height, 0.85, 1.7),
      width: clamp(b.width / STANDARD.width, 0.9, 1.6),
    };
  }

  lookThroughRoomShot(dt) {
    const doc = this.look.roomDoc;
    // Only where the room is the picture (voice mode, the editor's shot view), not the Studio, Home or the dock
    if (!doc || doc.defaultCamera === "auto" || this.active?.options.world !== true || this.rooms.mode !== "doc") {
      this.roomShot = null;
      return false;
    }
    const resolved = resolveShot(doc, doc.cameras.find((c) => c.id === doc.defaultCamera), { hidden: this.rooms.hidden });
    if (!resolved) {
      this.roomShot = null;
      return false;
    }
    const at = this.robot.root.getWorldPosition(this.tmp);
    const home = doc.robot.home.pos;
    const frame = shotFrame(resolved, { robot: [at.x, at.z], home: [home[0], home[2]], height: this.robot.bounds?.height || STANDARD.height });
    // Eased towards (a cut when the shot changes); still when the camera should be steady
    const key = doc.defaultCamera;
    const k = this.roomShot?.key === key ? 1 - Math.exp(-4 * dt) : 1;
    const cur = this.roomShot?.key === key ? this.roomShot : { pos: frame.pos, target: frame.target, fov: frame.fov };
    const mix = (a, b) => a.map((v, i) => v + (b[i] - v) * k);
    this.roomShot = { key, pos: mix(cur.pos, frame.pos), target: mix(cur.target, frame.target), fov: cur.fov + (frame.fov - cur.fov) * k };
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(...this.roomShot.pos);
    this.camera.lookAt(...this.roomShot.target);
    // Previewing a picture shape inside a wider or taller stage (the editor): the shot fits the frame
    let fov = this.roomShot.fov;
    const want = this.active?.options.shotAspect;
    if (want && this.camera.aspect < want) fov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * (want / this.camera.aspect)) * 180) / Math.PI;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.clearViewOffset();
    this.cam.ready = false;
    return true;
  }

  // ---------- The robot in its room ----------
  // In voice mode (a host with behave: true) the behaviour engine moves and turns it, and says how it stands
  // and looks; the Room Editor shows it at home as set; everywhere else it stands at home facing you.
  stepBehaviour(dt) {
    this.fadeTarget(dt);
    const b = this.behaviour;
    const doc = this.look.roomDoc;
    const inRoom = doc && this.rooms.mode === "doc" && b.room;
    const behave = inRoom && this.active?.options.behave === true;
    if (!behave) {
      this.animator.setRoomPose(null);
      const h = doc?.robot?.home;
      this.base = { x: h ? h.pos[0] : 0, z: h ? h.pos[2] : 0, yaw: inRoom && this.active?.options.world === true ? h.facing : 0, y: 0 };
      return;
    }
    const a = this.animator;
    const s = a.state;
    const state = ["speaking", "streaming"].includes(s) ? "talking" : ["listening", "hearing"].includes(s) ? "listening" : ["thinking", "waiting", "busy", "connecting"].includes(s) ? "thinking" : "idle";
    const prevYaw = this.base.yaw;
    // stay: "Roam the room" off (Settings → Robot → Scene and camera, or the voice toolbar): it stays put unless asked
    // "Where it looks" (1.3): you are where the camera is; it turns to it and its eyes find it while it listens or talks
    const gazeSetting = this.look.gaze || "you";
    const camPos = this.camera.position;
    const ctx = { state, filming: Boolean(this.look.filming), reducedMotion: this.reducedMotion.matches, mood: a.pose.mood, awaySec: Math.max(0, a.t - a.lastActivity), stay: this.look.roam === false, you: youOnFloor(gazeSetting, [camPos.x, camPos.y, camPos.z]) };
    let out = b.out;
    // (the editor's Simulate can run it faster)
    const fast = dt * Math.min(10, Math.max(1, this.active?.options.behaveSpeed || 1));
    for (let left = fast; left > 1e-4; left -= 0.1) out = b.tick(Math.min(0.1, left), ctx);
    // Sitting puts it on the seat (its anchor), lower; everything else on the floor where it is
    const seat = out.posture.kind === "sit" && out.posture.point;
    this.base = { x: seat ? out.posture.point[0] : out.x, z: seat ? out.posture.point[2] : out.z, yaw: out.yaw, y: seat ? Math.max(0, out.posture.point[1] - 0.3) : 0 };
    const turnRate = dt > 0 ? ((((out.yaw - prevYaw + 540) % 360) - 180) / dt) : 0;
    const sc = this.showCarry;
    a.setRoomPose({ ...out, turnRate, carrying: out.carrying || sc?.id || null, pushing: sc?.kind === "push" });
    a.options.roam = out.moving || !out.roam ? 0 : Math.min(0.35, a.options.roam);
    // A point to look at (what it's doing, a chosen thing, a marker): turned into the animator's look
    const head = (this.gazeHead ||= { x: 0, z: 0, yaw: 0, headY: 1, angles: { yaw: 0, pitch: 0 }, look: { x: 0, y: 0 } });
    head.x = out.x;
    head.z = out.z;
    head.yaw = out.yaw;
    head.headY = 1.0 + this.base.y;
    if (out.gaze.point) {
      toAnimator(relativeAngles(head, out.gaze.point, head.angles), head.look);
      a.lookAt({ x: head.look.x, y: head.look.y, duration: 0.3 });
      a.setCameraGaze(null);
    } else if (usesCamera(gazeSetting, state)) {
      // At you: the camera, wherever you fly it (with "Follow my face", the face moves the look around it)
      toAnimator(relativeAngles(head, [camPos.x, camPos.y, camPos.z], head.angles), head.look);
      a.setCameraGaze(head.look);
    } else a.setCameraGaze(null);
    this.quiet = out.quiet;
  }

  behaving() {
    return Boolean(this.look.roomDoc && this.rooms.mode === "doc" && this.behaviour.room && this.active?.options.behave === true);
  }

  // Highlight one or more assets with a fading floor ring (1.3 A.6)
  highlightAssets(ids, seconds = 1.2) {
    if (!ids?.length || this.rooms.mode !== "doc") return;
    if (this.roomDirty) this.syncRoom();
    this.rooms.highlight?.(ids, seconds, this.look.accent || "#f5a524");
  }

  // You sent it somewhere on the floor: it walks there, and a ring shows where (it fades)
  walkTo(point) {
    if (!point || !this.behaving()) return false;
    const { w, d } = this.look.roomDoc.size;
    if (Math.abs(point.x) > w / 2 || Math.abs(point.z) > d / 2) return false;
    const res = this.behaviour.command({ kind: "point", pos: [point.x, point.z] });
    if (!res.ok) return false;
    this.showTarget(point.x, point.z);
    this.emit("walk", { x: point.x, z: point.z });
    return true;
  }

  showTarget(x, z) {
    if (!this.targetMarker) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.22, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(this.look.accent || "#f5a524"), transparent: true, opacity: 0, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 2;
      ring.name = "walk-target";
      this.targetMarker = ring;
    }
    const m = this.targetMarker;
    if (!m.parent) this.stage.scene.add(m);
    m.position.set(x, 0.012, z);
    m.material.color.set(this.look.accent || "#f5a524");
    m.material.opacity = 0.9;
    m.userData.life = 2.4;
  }

  fadeTarget(dt) {
    const m = this.targetMarker;
    if (!m?.parent) return;
    m.userData.life -= dt;
    m.material.opacity = Math.max(0, Math.min(0.9, m.userData.life / 1.2));
    if (m.userData.life <= 0) m.removeFromParent();
  }

  // The point of the floor under the pointer
  floorUnder(e) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit) ? hit : null;
  }

  // The behaviour engine uses a thing: switching it goes through the room (and is saved), the rest shows
  behaviourAction({ assetId, action, gesture }) {
    if (gesture) return this.animator.gesture(gesture);
    // Watering a plant starts its clock again (care.mjs), and it's saved with the room
    if (action === "water") this.hooks.onWatered?.(assetId);
    if (action === "use") {
      this.animator.gesture("point_right");
      return this.triggerProp(assetId, "toggle");
    }
    const g = { read: "tilt", look: "nod", sit: null, lean: null }[action];
    if (g !== null) this.animator.gesture(g || "point_right");
  }

  // The virtual camera: the shot, the robot's place in the picture (thirds),
  // a slow drift and a push-in on emphasis when "cinematic" is on
  frameCamera(dt, pose) {
    // The Room Editor flies its own camera (orbit, the plan from above, the robot's eyes)
    const ev = this.active?.options.editorView;
    if (ev) {
      this.camera.position.set(...ev.position);
      if (ev.up) this.camera.up.set(...ev.up);
      else this.camera.up.set(0, 1, 0);
      this.camera.lookAt(...ev.target);
      if (this.camera.fov !== ev.fov) {
        this.camera.fov = ev.fov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.clearViewOffset();
      this.cam.ready = false;
      return;
    }
    // The free camera, once you've moved it (until "Back to auto")
    if (this.freeCam.apply(dt)) {
      this.cam.ready = false;
      return;
    }
    // The room's own camera shot (chosen in voice mode or the Room Editor): fixed, following the robot, or
    // auto-framing it; one measured from a thing that's gone or hidden falls back to the robot's framing
    if (this.lookThroughRoomShot(dt)) return;
    if (this.camera.fov !== 30) {
      this.camera.fov = 30;
      this.camera.up.set(0, 1, 0);
      this.camera.updateProjectionMatrix();
    }
    const shotId = this.hostOption("shot") || "medium";
    const base = SHOTS[shotId] || SHOTS.medium;
    // A taller, wider or smaller robot (or one in a tall hat) is framed in proportion
    const fit = this.fitFor(this.robot);
    const shot = { height: base.height * fit.height, center: base.center * fit.height, width: base.width * fit.width };
    const aspect = this.camera.aspect;
    const portrait = aspect < 1;
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    // With the room on, a little more of the floor shows (its reflection is part of the picture)
    const roomy = this.worldKey.startsWith("true") && shot !== SHOTS.close ? 1 : 0;
    const height = shot.height * (1 + 0.13 * roomy);
    let dist = Math.max(height / 2 / t, shot.width / 2 / (t * aspect));
    let center = shot.center - 0.09 * roomy;
    // Portrait voice mode and videos: a little room below for the captions
    if (portrait && this.hostOption("roomBelow")) center -= height * 0.08;
    const steady = Boolean(this.look.cameraFriendly || this.reducedMotion.matches);
    const moving = (this.hostOption("cinematic") || Boolean(base.mode)) && !steady;
    const time = pose.t;
    let orbit = 0;
    let rise = 0;
    if (moving) {
      const mode = base.mode || "cinematic";
      if (mode === "orbit") {
        orbit = 0.28 * Math.sin((time * Math.PI * 2) / 18);
        rise = 0.04 * Math.cos((time * Math.PI * 2) / 18);
      } else if (mode === "dolly") {
        dist *= 0.92 + 0.14 * Math.sin((time * Math.PI * 2) / 14);
      } else if (mode === "rack_focus") {
        dist *= 0.88 + 0.12 * Math.sin((time * Math.PI * 2) / 11);
        orbit = 0.05 * Math.cos((time * Math.PI * 2) / 11);
      } else if (mode === "handheld") {
        orbit = 0.035 * Math.sin(time * 2.1) + 0.018 * Math.cos(time * 3.7);
        rise = 0.025 * Math.sin(time * 2.6 + 1) + 0.012 * Math.cos(time * 4.3);
      } else if (mode === "security_cam") {
        orbit = 0.36 * Math.sin((time * Math.PI * 2) / 24);
        rise = 0.35;
      } else {
        dist *= 1 - 0.07 * Math.max(0, pose.emphasis) + 0.025 * Math.sin((time * Math.PI * 2) / 31 + 1);
        orbit = 0.06 * Math.sin((time * Math.PI * 2) / 23);
        rise = 0.02 * Math.sin((time * Math.PI * 2) / 19 + 2);
      }
    }
    // Saved custom camera move playback
    if (this.customMove && !steady) {
      this.customMove.elapsed += dt;
      const p = clamp(this.customMove.elapsed / Math.max(0.5, this.customMove.duration || 4), 0, 1);
      const s = Math.sin(p * Math.PI);
      orbit += ((this.customMove.yaw || 0) * Math.PI / 180) * s;
      rise += ((this.customMove.pitch || 0) * Math.PI / 180) * s;
      dist /= 1 + ((this.customMove.zoom || 1) - 1) * s;
      if (p >= 1) this.customMove = null;
    }
    // Peeking around with the pointer, dragging the view, and keeping a roaming robot in frame
    const interactive = Boolean(this.hostOption("interactive")) && !this.look.cameraFriendly && !this.active?.options.fixed && !this.reducedMotion.matches;
    let yaw = 0;
    let pitch = 0;
    if (interactive) {
      if (this.drag.until > performance.now()) {
        yaw += this.drag.yaw;
        pitch += this.drag.pitch;
      }
    }
    // The Robot Studio's views: front, angle, side, back, or a slow turn all the way around
    const view = this.active?.options.view;
    if (view) {
      if (view.spin) this.spinAngle = (this.spinAngle || 0) + dt * 0.5;
      else this.spinAngle = 0;
      yaw += (view.yaw || 0) + (this.spinAngle || 0);
    }
    // It follows the robot: its small moves partly (a little parallax), its place in the room fully
    const follow = this.base.x + (pose.posX || 0) * 0.55;
    const followZ = this.base.z;
    const place = portrait ? "center" : this.hostOption("position");
    let shift = place === "left" ? 1 / 6 : place === "right" ? -1 / 6 : 0;
    // Where you put it yourself (voice mode): a fraction of the picture sideways (right is positive), up and down
    // (down is positive), and how large it is. The picture moves the other way under the camera's view offset.
    const placeX = this.hostOption("placeX");
    const placeY = this.hostOption("placeY");
    if (!portrait && Number.isFinite(placeX)) shift = -placeX;
    const shiftY = Number.isFinite(placeY) ? -placeY : 0;
    const placeScale = this.hostOption("placeScale");
    if (Number.isFinite(placeScale) && placeScale > 0) dist /= Math.min(2, Math.max(0.5, placeScale));
    const c = this.cam;
    if (!c.ready) {
      c.dist = { x: dist, v: 0 };
      c.center = { x: center, v: 0 };
      c.shift = { x: shift, v: 0 };
      c.shiftY = { x: shiftY, v: 0 };
      c.yaw = { x: yaw, v: 0 };
      c.pitch = { x: pitch, v: 0 };
      c.follow = { x: follow, v: 0 };
      c.followZ = { x: followZ, v: 0 };
      c.ready = true;
    } else {
      springStep(c.dist, dist, 4, dt);
      springStep(c.center, center, 4, dt);
      springStep(c.shift, shift, 4, dt);
      springStep(c.shiftY, shiftY, 4, dt);
      springStep(c.yaw, yaw, 3.2, dt);
      springStep(c.pitch, pitch, 3.2, dt);
      springStep(c.follow, follow, 2.4, dt);
      springStep(c.followZ, followZ, 2.4, dt);
    }
    const d = c.dist.x + (pose.posZ || 0) * 0.55; // it comes nearer, mostly by getting bigger, a little by the camera backing off
    const angle = orbit + c.yaw.x;
    const y = c.center.x + d * (0.1 + c.pitch.x) + rise; // a touch from above
    this.camera.position.set(Math.sin(angle) * d + c.follow.x, y + this.base.y, Math.cos(angle) * d + c.followZ.x);
    this.camera.lookAt(c.follow.x, c.center.x + this.base.y, c.followZ.x);
    // Moves the picture sideways without turning the camera, so the robot sits on a third
    const { w, h } = this.size;
    if ((Math.abs(c.shift.x) > 1e-4 || Math.abs(c.shiftY.x) > 1e-4) && w && h) this.camera.setViewOffset(w, h, c.shift.x * w, c.shiftY.x * h, w, h);
    else this.camera.clearViewOffset();
  }

  playCameraMove(move) {
    if (!move) return;
    this.customMove = { ...move, elapsed: 0 };
  }

  // ---------- Roaming, and the room ----------
  // How far it may roam (0 = stays put): not while filming (the frame must
  // stay steady), less where there are things in the way (the desk)
  roamAmount() {
    const place = this.active?.options;
    if (!place?.roam || !this.look.roam || this.look.cameraFriendly) return 0;
    return this.rooms.built?.roam ?? 1;
  }

  updateWorld(dt, pose) {
    const place = this.active?.options;
    const on = Boolean(place?.world) && this.look.world && !this.look.cameraFriendly && !this.rooms.isChroma && this.placeId() !== "dock";
    const key = `${on}|${this.level}`;
    if (key !== this.worldKey) {
      this.worldKey = key;
      this.world.setActive(on, this.level, { particles: this.gfx.particles, reflection: this.gfx.reflections });
    }
    if (on) this.world.update(dt, pose, { accent: this.look.accent, user: this.look.user });
  }

  // ---------- The pointer ----------
  bindPointer(el) {
    const handlers = {
      pointermove: (e) => this.onPointerMove(e),
      pointerdown: (e) => this.onPointerDown(e),
      pointerup: (e) => this.onPointerUp(e),
      pointercancel: (e) => (this.freeCam.up(e), this.onPointerLeave()),
      pointerleave: () => this.onPointerLeave(),
      // The free camera: the wheel goes closer, a double-click frames a thing, right-drag moves it (no menu)
      wheel: (e) => this.freeCam.wheel(e),
      dblclick: (e) => this.freeCam.dblclick(e, this.listening ? this.trackPointer(e).hit : false),
      contextmenu: (e) => this.freeCam.enabled() && e.preventDefault(),
    };
    for (const [type, fn] of Object.entries(handlers)) el.addEventListener(type, fn, type === "wheel" ? { passive: false } : undefined);
    this.listening = { el, handlers };
  }

  unbindPointer() {
    const l = this.listening;
    if (!l) return;
    for (const [type, fn] of Object.entries(l.handlers)) l.el.removeEventListener(type, fn);
    l.el.style.cursor = "";
    this.listening = null;
    this.onPointerLeave();
  }

  // Updates the pointer's place (-1..1 on the picture) and tests it against the robot and interactive props
  trackPointer(e) {
    const rect = this.listening.el.getBoundingClientRect();
    const p = this.pointer;
    p.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    p.y = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    p.inside = true;
    const pose = this.animator.pose;
    this.hitSphere.center.set(pose.worldX ?? pose.posX ?? 0, 0.72 + (pose.hoverY || 0) + this.base.y, pose.worldZ ?? pose.posZ ?? 0);
    this.raycaster.setFromCamera({ x: p.x, y: p.y }, this.camera);
    const hitPoint = new THREE.Vector3();
    const hit = this.raycaster.ray.intersectSphere(this.hitSphere, hitPoint) !== null;
    // Where it is on the picture, so the pointer is "to its left" or "above it"
    this.tmp.set(this.hitSphere.center.x, 0.72, this.hitSphere.center.z).project(this.camera);
    const rel = { x: clamp((p.x - this.tmp.x) * 1.1, -1, 1), y: clamp((p.y - this.tmp.y) * 1.1, -1, 1) };
    // Determine specific touch zone on the robot (head, cheek, arm, belly)
    let zone = "belly";
    if (hit) {
      const localY = hitPoint.y - (pose.hoverY || 0);
      if (localY > 0.92 || rel.y > 0.25) zone = "head";
      else if (localY > 0.65 && Math.abs(rel.x) > 0.16) zone = "cheek";
      else if (Math.abs(rel.x) > 0.24) zone = "arm";
      else zone = "belly";
    }
    return { hit, rel, zone };
  }

  // Raycast interactive props in the room
  hitInteractiveProp() {
    if (!this.rooms?.group) return null;
    const hits = this.raycaster.intersectObjects(this.rooms.group.children, true);
    for (const h of hits) {
      let cur = h.object;
      while (cur && cur !== this.rooms.group) {
        if (cur.userData?.propId && cur.userData.interactive !== false) return cur.userData.propId;
        cur = cur.parent;
      }
    }
    return null;
  }

  triggerProp(propId, action = "toggle") {
    const res = this.rooms.triggerProp(propId, action);
    if (res.changed) this.roomDirty = true; // a lamp switched: rebuild that thing and its light
    if (res.triggered) {
      this.hooks.onPropUsed?.(res);
      this.emit("prop", res);
    }
    return res;
  }

  onPointerMove(e) {
    if (this.look.cameraFriendly) return;
    const p = this.pointer;
    const { hit, rel, zone } = this.trackPointer(e);
    p.zone = zone;
    if (this.look.eyesFollowCursor !== false) {
      this.animator.setPointer({ x: p.x, y: p.y });
    }
    if (hit !== p.hover) {
      p.hover = hit;
      this.listening.el.style.cursor = hit ? "pointer" : "";
      if (hit && !p.down) this.animator.poke("hover");
    }
    // Two fingers, or a right/middle-button drag: the free camera's
    if (this.freeCam.pinch0 || (!p.down && this.freeCam.drag)) {
      this.freeCam.move(e);
      return;
    }
    if (p.down && p.editing) {
      this.edit.move(e);
      return;
    }
    if (p.down) {
      const moved = Math.hypot(e.clientX - p.sx, e.clientY - p.sy);
      p.moved = Math.max(p.moved, moved);
      if (p.free) this.freeCam.move(e);
      else if (!p.onRobot && p.moved > 4) {
        // Dragging the empty room turns the view (it eases back after a moment)
        this.drag.yaw = clamp((e.clientX - p.sx) * -0.0016, -0.5, 0.5);
        this.drag.pitch = clamp((e.clientY - p.sy) * 0.0008, -0.12, 0.2);
        this.drag.until = performance.now() + 3000;
      } else if (p.onRobot && p.moved > 10 && this.behaving()) {
        // In its room: carried across the floor, never into furniture or a no-go zone
        clearTimeout(p.timer);
        p.draggingRobot = true;
        // It moves as far across the floor as the pointer does (from a high camera the floor under the
        // pointer is well behind the robot's body, so not that point itself)
        if (!p.floor0) {
          p.floor0 = this.floorUnder({ clientX: p.sx, clientY: p.sy });
          p.base0 = [...this.behaviour.pos];
        }
        const now = this.floorUnder(e);
        if (now && p.floor0) {
          const x = p.base0[0] + (now.x - p.floor0.x);
          const z = p.base0[1] + (now.z - p.floor0.z);
          if (standCheck(this.look.roomDoc, x, z).ok) {
            this.behaviour.place(x, z);
            p.dropped = [x, z];
          }
        }
      } else if (p.onRobot && p.moved > 10) {
        clearTimeout(p.timer);
        p.draggingRobot = true;
        const dx = clamp((e.clientX - p.sx) * 0.0032, -0.85, 0.85);
        const dz = clamp((e.clientY - p.sy) * 0.0024, -0.55, 0.55);
        this.animator.drag(dx, dz, true);
      }
    }
    void rel;
  }

  onPointerDown(e) {
    if (this.look.cameraFriendly || this.look.interactive === false) return;
    // Right or middle button: the free camera moves (nothing else uses them here)
    if (e.pointerType === "mouse" && e.button !== 0) {
      if (this.freeCam.down(e)) this.listening.el.setPointerCapture?.(e.pointerId);
      return;
    }
    // A second finger: the free camera pinches and moves; what the first finger was doing stops
    if (this.freeCam.touchDown(e)) {
      clearTimeout(this.pointer.timer);
      if (this.pointer.draggingRobot) this.animator.drag(0, 0, false);
      Object.assign(this.pointer, { down: false, draggingRobot: false, free: false });
      return;
    }
    const p = this.pointer;
    const { hit, rel, zone } = this.trackPointer(e);
    Object.assign(p, { down: true, onRobot: hit, moved: 0, held: false, draggingRobot: false, sx: e.clientX, sy: e.clientY, rel: rel.x, zone, floor0: null, base0: null, dropped: null, free: false, editing: false });
    // Edit in place: a press on a thing picks or moves it, on its ring turns it, on the robot sends it somewhere
    if (this.behaving() && this.edit.down(e, hit)) {
      p.editing = true;
      this.listening.el.setPointerCapture?.(e.pointerId);
      return;
    }
    // On the empty room, dragging turns the free camera (when it's on; otherwise the view peeks and eases back)
    if (!hit) p.free = this.freeCam.down(e);
    this.listening.el.setPointerCapture?.(e.pointerId);
    clearTimeout(p.timer);
    if (hit) p.timer = setTimeout(() => {
      if (p.down && p.onRobot && p.moved < 10) {
        p.held = true;
        this.animator.poke("hold");
        this.hooks.onTouch?.("head", { held: true });
      }
    }, 650);
  }

  onPointerUp(e) {
    const p = this.pointer;
    const freeDragged = this.freeCam.up(e);
    // A right-click (no drag) in the room: what's under it, for the page's menu (voice/room-menu.js)
    if (e.pointerType === "mouse" && e.button === 2 && !freeDragged && this.behaving()) {
      this.listening?.el.releasePointerCapture?.(e.pointerId);
      const { hit } = this.trackPointer(e);
      const thing = hit ? null : this.freeCam.assetUnder(e);
      const floor = this.floorUnder(e);
      this.emit("context", { x: e.clientX, y: e.clientY, robot: hit, asset: thing?.userData.assetId || null, floor: floor ? [floor.x, floor.z] : null });
      return;
    }
    if (!p.down) return;
    if (p.editing) {
      p.down = false;
      p.editing = false;
      this.listening?.el.releasePointerCapture?.(e.pointerId);
      this.edit.up(e);
      return;
    }
    if (freeDragged) {
      p.down = false;
      this.listening?.el.releasePointerCapture?.(e.pointerId);
      return;
    }
    clearTimeout(p.timer);
    p.down = false;
    this.listening?.el.releasePointerCapture?.(e.pointerId);
    if (p.draggingRobot) {
      p.draggingRobot = false;
      this.animator.drag(0, 0, false);
      // Put down in its room: voice mode offers to make it its home
      if (p.dropped) this.emit("dropped", { x: p.dropped[0], z: p.dropped[1] });
      p.dropped = null;
      return;
    }
    if (p.onRobot && !p.held && p.moved < 10) {
      const zone = p.zone || "belly";
      this.animator.touchZone(zone, { x: p.rel });
      this.hooks.onTouch?.(zone, { x: p.rel });
    } else if (!p.onRobot && p.moved < 10) {
      // Editing: a click on the empty room lets go of the picked thing
      if (this.edit.on) {
        this.edit.select(null);
        return;
      }
      const propId = this.hitInteractiveProp();
      const def = propId && this.rooms.mode === "doc" ? this.rooms.instances?.get(propId)?.def : null;
      // (1.3) In its room: a thing that switches (a lamp) is switched; a rug is floor (it walks there); anything
      // else, it walks to it
      // The room's board: a click opens it up close to draw on (board focus, voice/board-room.js)
      if (propId && this.behaving() && propId === mainBoard(this.look.roomDoc)?.id) this.emit("board-click", { id: propId });
      else if (propId && def && this.behaving() && this.animator.state !== "speaking" && !(def.states && "on" in def.states)) {
        if (def.overlap) this.walkTo(this.floorUnder(e));
        else if (this.behaviour.command({ kind: "asset", id: propId, action: "go", actor: "user" }).ok) this.emit("walk", { asset: propId });
      } else if (propId) this.triggerProp(propId, "toggle");
      else {
        this.drag.until = performance.now() + 1800;
        // A tap on the floor sends it there (1.3, D.3); while it talks, a tap only cuts it off (as before)
        if (this.animator.state !== "speaking" && this.behaving()) this.walkTo(this.floorUnder(e));
        document.dispatchEvent(new CustomEvent("friends:robot-stage-tap"));
      }
    } else if (!p.onRobot) {
      this.drag.until = performance.now() + 1800;
    }
  }

  onPointerLeave() {
    const p = this.pointer;
    clearTimeout(p.timer);
    if (p.draggingRobot) this.animator.drag(0, 0, false);
    Object.assign(p, { inside: false, down: false, hover: false, draggingRobot: false });
    if (this.listening) this.listening.el.style.cursor = "";
    this.animator.setPointer(null);
  }

  // Draws one frame right now (used before a snapshot); the loop keeps going
  renderNow() {
    if (!this.active || this.lost) return;
    if (this.designDirty) this.syncDesign();
    if (this.roomDirty || this.roomKey !== this.roomKeyNow()) this.syncRoom();
    this.draw(this.animator.pose, 0);
  }

  // Captures a PNG data URL (optionally with transparent background)
  // The view the camera has now, as a room shot: where it is, what it looks at (as far ahead as the robot), its lens
  currentView() {
    const cam = this.camera;
    if (!cam) return null;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const robotAt = this.robot?.root ? this.robot.root.getWorldPosition(new THREE.Vector3()) : null;
    const dist = robotAt ? Math.max(1, Math.min(8, cam.position.distanceTo(robotAt))) : 3;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    return { pos: cam.position.toArray().map(r3), target: cam.position.clone().addScaledVector(dir, dist).toArray().map(r3), fov: Math.round(cam.fov * 2) / 2 };
  }

  capturePhoto({ transparent = false } = {}) {
    if (!this.active || this.lost) return "";
    if (this.designDirty) this.syncDesign();
    if (this.roomDirty || this.roomKey !== this.roomKeyNow()) this.syncRoom();
    const u = this.final.material.uniforms;
    u.uTransparent.value = transparent && !this.rooms.isChroma ? 1 : 0;
    this.draw(this.animator.pose, 0);
    const dataUrl = this.canvas.toDataURL("image/png");
    u.uTransparent.value = 0;
    this.draw(this.animator.pose, 0);
    return dataUrl;
  }

  // Generates a compact square thumbnail data URL for Looks and Custom Rooms
  captureThumbnail(size = 96) {
    if (!this.active || this.lost) return "";
    this.renderNow();
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const sw = this.canvas.width;
    const sh = this.canvas.height;
    const s = Math.min(sw, sh);
    ctx.drawImage(this.canvas, (sw - s) / 2, (sh - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL("image/png");
  }

  dispose() {
    this.stop();
    this.observer.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    disposeRobot(this.robot);
    this.unbindPointer();
    this.rooms.dispose();
    this.world.dispose();
    this.stage.dispose();
    this.face.dispose();
    this.sceneTarget.dispose();
    this.glowTarget.dispose();
    this.black.dispose();
    for (const twin of this.twins.values()) twin.dispose();
    this.bloom.dispose();
    this.ao?.dispose();
    this.smaa?.dispose();
    this.finalTarget?.dispose();
    this.final.material.dispose();
    this.final.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}
