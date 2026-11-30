// The Friends server: serves the web application and handles AI interactions,
// model configuration, and persistent chat data.
const crypto = require("crypto");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { dataDir, host: defaultHost, port: defaultPort, checkStorage, version } = require("./config");
const logger = require("./logger");
const brains = require("./brains");
const chats = require("./chats");
const settings = require("./settings");
const notes = require("./notes");
const attachments = require("./attachments");
const tools = require("./tools");
const prompt = require("./prompt");
const summary = require("./summary");
const live = require("./live");
const robot = require("./robot");
const local = require("./local");
const router = require("./router");
const voiceLocal = require("./voice");
const firebase = require("./firebase");
const backup = require("./backup");
const updates = require("./updates");
const hardware = require("./hardware");
const deviceApi = require("./device-api");
const services = require("./services");
const usage = require("./usage");
const privacy = require("./privacy");
const characters = require("./characters");
const episodes = require("./episodes");
const { ACTIVITIES } = require("./activities");
const life = require("./life");
const briefing = require("./briefing");
const connectors = require("./connectors");
const mcp = require("./mcp");
const localNotes = require("./local-notes");
const telegram = require("./telegram");
const notifications = require("./notifications");
const redditWatcher = require("./reddit-watcher");
const redditCompanion = require("./reddit-companion");
const models = require("./models");
const { say, noteBrowser } = require("./say");
const companion = require("./companion");
const missions = require("./missions");
const specialistsApi = require("./specialists-api");
const google = require("./google");
const whiteboard = require("./whiteboard");
const rooms = require("./rooms");
const whiteboardSources = require("./whiteboard-sources");
const whiteboardLinks = require("./whiteboard-links");
const whiteboardTools = require("./whiteboard-tools");
const studioBundle = require("./storage/studio-bundle");
const roomContext = require("./core/ai/room-context");
const roomAI = require("../src/js/room/ai.mjs");
const voiceAdapter = require("./core/ai/voice-adapter");
const auth = require("./auth");
const { execFile } = require("child_process");

let serverRequiresAuth = true;

const PORT = defaultPort;
const VOICE_CHAT_TITLE = "Voice conversation"; // the same as live.js uses
const HOST = defaultHost;
const ROOT = path.join(__dirname, "..");

// URL prefix → folder. Only these are served; the rest of the project isn't.
const STATIC = {
  "/vendor/marked/": path.join(ROOT, "node_modules/marked/lib"),
  "/vendor/dompurify/": path.join(ROOT, "node_modules/dompurify/dist"),
  "/vendor/highlight/": path.join(ROOT, "node_modules/@highlightjs/cdn-assets/es"),
  "/vendor/katex/": path.join(ROOT, "node_modules/katex/dist"),
  "/vendor/mermaid/": path.join(ROOT, "node_modules/mermaid/dist"),
  // The two typefaces (src/css/fonts.css)
  "/vendor/fonts/bricolage/": path.join(ROOT, "node_modules/@fontsource-variable/bricolage-grotesque/files"),
  "/vendor/fonts/figtree/": path.join(ROOT, "node_modules/@fontsource-variable/figtree/files"),
  // The 3D robot (see src/js/robot/); the page's import map names these
  "/vendor/three/build/": path.join(ROOT, "node_modules/three/build"),
  "/vendor/three/addons/": path.join(ROOT, "node_modules/three/examples/jsm"),
  // "Follow my face": the face detector and its WebAssembly, loaded only when it's on
  "/vendor/mediapipe/": path.join(ROOT, "node_modules/@mediapipe/tasks-vision"),
  "/": path.join(ROOT, "src"),
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".tflite": "application/octet-stream",
  ".glb": "model/gltf-binary",
};


// Set when the server starts: the host names this helper answers to
let allowedHosts = [];

// Only localhost by default. ALLOWED_HOSTS adds more (comma-separated);
// "*" turns the Host/Origin checks off, e.g. behind a cloud proxy.
function computeAllowedHosts(port, host) {
  const base = [
    `localhost:${port}`,
    `127.0.0.1:${port}`,
    "localhost",
    "127.0.0.1",
  ];

  if (host && host !== "127.0.0.1" && host !== "localhost" && host !== "0.0.0.0") {
    base.push(`${host}:${port}`, host);
  }

  const custom = (process.env.ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

  return [...new Set([...base, ...custom])];
}

function securityHeaders(extra = {}) {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    // The camera is only for the robot's "Follow my face" (Settings → Robot)
    "Permissions-Policy": allowedHosts.includes("*") ? "microphone=*, camera=*" : "microphone=(self), camera=(self)",
    ...extra,
  };
  if (!allowedHosts.includes("*")) {
    headers["X-Frame-Options"] = "DENY";
  }
  return headers;
}

// What the page may run. Scripts only from this helper (and the inline import map, by its hash): words that get
// into the page by mistake can't start a script, load one from somewhere else or send a form out. Google's sign-in
// (Settings → Connected apps) loads its own scripts, so those two hosts are named; nothing else is.
const scriptHashes = new Map(); // the page's text → its inline scripts' hashes
function inlineScriptHashes(html) {
  let hashes = scriptHashes.get(html);
  if (!hashes) {
    hashes = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`);
    scriptHashes.clear();
    scriptHashes.set(html, hashes);
  }
  return hashes;
}

function pageSecurityPolicy(html) {
  return [
    `script-src 'self' 'wasm-unsafe-eval' ${inlineScriptHashes(html).join(" ")} https://www.gstatic.com https://apis.google.com`.replace(/\s+/g, " "),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    ...(allowedHosts.includes("*") ? [] : ["frame-ancestors 'none'"]),
  ].join("; ");
}

function sendJson(res, status, data) {
  res.writeHead(status, securityHeaders({
    "Content-Type": "application/json; charset=utf-8",
  }));
  res.end(JSON.stringify(data));
}

async function readBody(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("The request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// A route that finds nothing says so with a 404. (Not `status`: an AI service's own refusals carry that, and would
// otherwise reach the page as if this helper had turned it away.)
function notFound(message) {
  throw Object.assign(new Error(message), { http: 404 });
}

async function readJson(req) {
  const body = await readBody(req, 5 * 1024 * 1024);
  return body.length ? JSON.parse(body.toString("utf8")) : {};
}

// Other websites open in your browser could try to call this helper.
// Only accept requests addressed to allowed hosts (blocks DNS rebinding), and
// changes only from pages this helper served (blocks cross-site requests).
function isTrusted(req) {
  if (allowedHosts.includes("*")) return true;
  const host = req.headers.host;
  if (!host || !allowedHosts.includes(host)) return false;
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  return allowedHosts.some((h) => origin === `http://${h}` || origin === `https://${h}`);
}

// Voice mode's live connection (a WebSocket, see live.js): the same host rules,
// and it must come from our own page (browsers always say where from)
function isTrustedUpgrade(req) {
  if (allowedHosts.includes("*")) return true;
  const host = req.headers.host;
  const origin = req.headers.origin;
  if (!host || !allowedHosts.includes(host) || !origin) return false;
  return allowedHosts.some((h) => origin === `http://${h}` || origin === `https://${h}`);
}

function serveStatic(req, res, pathname) {
  const prefix = Object.keys(STATIC).find((p) => pathname.startsWith(p));
  const base = STATIC[prefix];
  let file = path.resolve(base, "." + path.posix.normalize("/" + pathname.slice(prefix.length)));
  if (file !== base && !file.startsWith(base + path.sep)) return sendJson(res, 403, { error: "Forbidden" });
  if (file === base || pathname.endsWith("/")) file = path.join(file, "index.html");

  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: "Not found" });
    const page = path.extname(file) === ".html";
    res.writeHead(200, securityHeaders({
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      ...(page ? { "Content-Security-Policy": pageSecurityPolicy(data.toString("utf8")) } : {}),
    }));
    res.end(req.method === "HEAD" ? undefined : data);
  });
}

// ---------- Confirmations for Mutating / Destructive Operations ----------
const pendingConfirmations = new Map();

function waitForConfirmation(id, onClose) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), 5 * 60 * 1000);
    const finish = (allowed) => {
      clearTimeout(timer);
      pendingConfirmations.delete(id);
      resolve(allowed);
    };
    pendingConfirmations.set(id, finish);
    onClose(() => pendingConfirmations.has(id) && finish(false));
  });
}

// ---------- Chat ----------
// Gemini messages for a saved chat, from `start` on (older ones are in the
// chat's summary). Attachments of the last 10 of your messages are included;
// older ones are only mentioned, to keep requests small.
// others: { id → name } of the characters that aren't the one answering now;
// their replies are marked, so it doesn't carry on as them
function toContents(messages, start = 0, others = {}) {
  const windowed = messages.slice(start);
  const userIndexes = windowed.map((m, i) => (m.role === "user" ? i : -1)).filter((i) => i >= 0);
  const recent = new Set(userIndexes.slice(-10));
  return windowed.map((m, i) => {
    const parts = [];
    for (const file of m.attachments || []) {
      const part = recent.has(i) ? attachments.toPart(file.id) : null;
      parts.push(part || { text: `[Earlier attachment: ${file.name}]` });
    }
    if (m.text) parts.push({ text: m.role === "model" && others[m.by] ? `[${others[m.by]}, another of the user's AI characters, said:] ${m.text}` : m.text });
    else if (m.activity?.length) parts.push({ text: `[${m.activity.join("; ")}]` });
    for (const d of m.drafts || []) parts.push({ text: `[Draft "${d.title}"]\n${d.content}` });
    if (!parts.length) parts.push({ text: "(empty)" });
    return { role: m.role, parts };
  });
}

// Adds your message to a chat (a new one if chatId is null), then streams the
// AI's reply as newline-separated JSON events:
//   {"type":"chat",id,title,userId,replyId}  the chat it was saved in, and the ids
//                            of your message (when one was added) and of the reply
//   {"type":"text",text}      a piece of the reply
//   {"type":"activity",text}  something the AI did (saved a note…)
//   {"type":"robot",mood} or {"type":"robot",gesture}  the AI moved its robot body
//   {"type":"done"} or {"type":"error",error}
// With retry: true, no new message is added; the last one is answered again.
// With from: <message id>, that message and everything after it are removed
// first (editing your message, or asking for another answer).
// robot: true says the robot body is on screen (it may then be offered its tools).
async function chat(req, res) {
  const authHeader = req.headers.authorization || "";
  const rawHeaderToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  // Never mistake the Friends local session token for a Google OAuth token (would leak it to Google APIs)
  const headerToken = rawHeaderToken && !auth.validateToken(rawHeaderToken) ? rawHeaderToken : null;
  const { chatId = null, text = "", retry = false, from = null, force = null, brainId = null, voice = false, robot: robotOnScreen = false, attachments: files = [], googleAccessToken, onAir: onAirFlag = false, greet = false, note = "", doc = null } = await readJson(req);
  const onAir = onAirFlag === true;
  // greet: voice mode just opened; the AI speaks first (nothing of yours is added).
  // note: the same for something the app tells it (a reminder went off), in voice mode.
  const appNote = voice === true && typeof note === "string" && note.trim() ? note.trim().slice(0, 1000) : "";
  const greeting = (greet === true && voice === true) || Boolean(appNote);
  // The page's Google token, else the one Friends keeps itself (Stay signed in)
  const safeBodyGoogleToken = typeof googleAccessToken === "string" && googleAccessToken && !auth.validateToken(googleAccessToken) ? googleAccessToken : null;
  const activeToken = safeBodyGoogleToken || headerToken || (await googleToken());
  const attached = [];
  for (const id of Array.isArray(files) ? files.slice(0, 10) : []) {
    try {
      const { meta } = attachments.get(id);
      attached.push({ id: meta.id, name: meta.name, mime: meta.mime, size: meta.size });
    } catch {
      return sendJson(res, 400, { error: "An attached file is missing. Attach it again." });
    }
  }
  if (retry && !chatId) return sendJson(res, 400, { error: "Nothing to answer." });
  if (!retry && !greeting && (typeof text !== "string" || (!text.trim() && !attached.length))) return sendJson(res, 400, { error: "The message is empty." });

  let conversation;
  try {
    conversation = chatId ? chats.get(chatId) : chats.create(greeting ? VOICE_CHAT_TITLE : text.trim() || attached[0].name);
    if (chatId && from) chats.truncate(conversation, from);
  } catch (err) {
    return sendJson(res, 404, { error: err.message });
  }
  // A voice chat that started with the AI's greeting is named after the first thing you say
  if (!greeting && !retry && conversation.title === VOICE_CHAT_TITLE && text.trim()) conversation.title = chats.titleFrom(text.trim());
  let userId = null;
  if (greeting) {
    // Nothing to add
  } else if (retry) {
    if (conversation.messages.at(-1)?.role !== "user") return sendJson(res, 400, { error: "Nothing to answer." });
  } else {
    userId = crypto.randomUUID();
    const message = { id: userId, role: "user", text: text.trim(), at: Date.now() };
    if (attached.length) message.attachments = attached;
    conversation.messages.push(message);
    chats.save(conversation);
  }
  const replyId = crypto.randomUUID();

  res.writeHead(200, securityHeaders({
    "Content-Type": "application/x-ndjson; charset=utf-8",
  }));
  const write = (event) => !res.writableEnded && res.write(JSON.stringify(event) + "\n");
  // Which chat it's saved in. A greeting in a new voice chat says so only once
  // something arrives, so a greeting that fails leaves no empty chat behind.
  let announced = false;
  const announce = () => {
    if (announced) return;
    announced = true;
    if (greeting) chats.save(conversation);
    write({ type: "chat", id: conversation.id, title: conversation.title, userId, replyId });
  };
  const send = (event) => {
    if (!["error", "done", "route", "confirm"].includes(event.type)) announce();
    return write(event);
  };
  if (!greeting || chatId) announce();

  // Pressing stop closes the request; stop asking the provider too
  const controller = new AbortController();
  const closeHandlers = [];
  res.on("close", () => {
    controller.abort();
    closeHandlers.forEach((fn) => fn());
  });

  const current = settings.get();
  const window = current.aiControl?.contextWindow || 20;
  const lastUser = greeting ? { role: "user", text: "" } : conversation.messages.at(-1);

  // Which AI answers: see router.js (the routing mode in Settings → AI & privacy)
  let routePlan;
  try {
    routePlan = router.plan({
      settings: current,
      text: lastUser.text || "",
      attachments: lastUser.attachments || [],
      messages: conversation.messages.slice(0, -1),
      voice: voice === true,
      force: force === "local" || force === "cloud" ? force : null,
      preferId: Number(brainId) || null,
      deps: { has: brains.has, byKind: brains.getByKind, chosen: (id) => brains.getForChat(id), others: brains.othersOfKind, privateMode: current.privacy.localOnly === true },
    });
    if (!routePlan.steps.length) throw new Error("NO_BRAIN");
  } catch (err) {
    send({ type: "error", error: err.message });
    return res.end();
  }

  const activity = [];
  const drafts = [];
  let reply = "";
  let answeredBy = null;
  const lost = () => Object.assign(new Error("Another AI answered first."), { name: "AbortError" });

  // One AI call. started() must come before anything the page or your files can notice.
  const run = async (step, { signal, started }) => {
    const brain = step.brain;
    // Google tools are left out for a local AI until you're signed in with Google
    // A cloud AI doesn't get the memories and notes when Settings → Privacy says so
    const withhold = brain.kind === "cloud" && current.privacy.shareMemoryWithCloud === false;
    const source = voice === true ? "voice" : "chat";
    const all = tools.declarations(current, { voice, robot: robotOnScreen === true, workspace: brain.kind !== "local" || Boolean(activeToken), onAir, withhold, source });
    const offered = brain.kind === "local" ? tools.forLocal(all, current) : all;
    // The whiteboard as it is right now: part of the instructions of every reply, so the AI is never working from an old picture
    const board = offered.some((t) => t.name.startsWith("whiteboard_")) ? whiteboardTools.awareness(current, { source, user: prompt.userName(current), withhold, maxChars: brain.kind === "local" ? 1800 : 3500 }) : null;
    const contents = toContents(conversation.messages, summary.windowStart(conversation, window), characters.others(current));
    // The greeting's note from the app goes last, as if said, but it's never saved
    if (greeting) contents.push({ role: "user", parts: [{ text: appNote ? prompt.appNote(current, appNote) : prompt.greeting(current, { chatId: conversation.messages.length ? conversation.id : null, onAir, withhold }) }] });
    const invoke = async (b) => {
      await b.api.streamChat({
        key: b.key,
        model: b.model,
        contents,
        system: prompt.build(current, { voice, toolsOffered: offered, summary: conversation.summary?.text, onAir, chatId: conversation.id, doc, withhold, board, room: robotOnScreen === true ? roomContext.formatPromptBlock(undefined, { settings: current, maxChars: brain.kind === "local" ? 1500 : 3500 }) : null }),
        temperature: prompt.temperature(current),
        // Thinking at length makes a reply start 10+ seconds later; only "Deep" does
        fast: voice || current.aiControl?.reasoningEffort !== "deep",
        tools: offered,
        isFreeTool: tools.isRobotTool,
        signal,
        onText: (piece) => {
          if (!started()) throw lost();
          reply += piece;
          send({ type: "text", text: piece });
        },
        runTool: (name, args) => {
          if (!started()) throw lost();
          return tools.run(name, args, {
            settings: current,
            source,
            batch: replyId,
            withhold,
            googleAccessToken: activeToken,
            onRobot: (event) => send({ type: "robot", ...event }),
            onWhiteboard: (event) => send({ type: "whiteboard", ...event }),
            // tools.js decides which actions need asking (see its settings checks)
            confirm: (summary, details) => {
              const id = crypto.randomUUID();
              send({ type: "confirm", id, summary, details });
              return waitForConfirmation(id, (fn) => closeHandlers.push(fn));
            },
            onActivity: (textLine) => {
              activity.push(textLine);
              send({ type: "activity", text: textLine });
            },
            onDraft: (draft) => {
              drafts.push(draft);
              send({ type: "draft", draft });
            },
          });
        },
      });
    };
    if (brain.kind === "local") {
      await models.use(brain, { role: "chat", priority: "chat", why: "You are chatting", signal }, invoke);
    } else {
      await invoke(brain);
    }
  };

  try {
    const { step } = await router.execute(routePlan, {
      run,
      emit: (event) => (routePlan.mode !== "fixed" || routePlan.steps.length > 1) && send(event), // one fixed brain needs no explaining
      signal: controller.signal,
      slowMs: Number(process.env.FRIENDS_ROUTER_SLOW_MS) || current.routing.dynamic.slowSeconds * 1000,
      cloudAllowed: () => conversation.cloudOk === true,
      allowCloud: () => (conversation.cloudOk = true),
      // Before the cloud gets your message (Settings → "Ask before using the cloud")
      confirmCloud: (step) => {
        const id = crypto.randomUUID();
        send({ type: "confirm", id, summary: `Send this message to ${step.brain.name}, a cloud AI?`, details: { type: "cloud", reason: step.reason, name: step.brain.name } });
        return waitForConfirmation(id, (fn) => closeHandlers.push(fn));
      },
    });
    answeredBy = step;
    // An AI that can't call tools may draw with a ```whiteboard block; it's drawn once the reply is complete
    if (reply.includes("```") && /```(?:whiteboard|wb)\b/i.test(reply)) {
      try {
        await whiteboardTools.applyBlocks(reply, { settings: current, source: voice === true ? "voice" : "chat", batch: replyId, onWhiteboard: (event) => send({ type: "whiteboard", ...event }) });
      } catch (err) {
        logger.debug("Whiteboard block skipped:", err.message);
      }
    }
    send({ type: "done" });
  } catch (err) {
    if (err.name !== "AbortError" && !controller.signal.aborted) send({ type: "error", error: err.message });
  } finally {
    // Voice: a reply that only says it chose to stay silent isn't a message (see prompt.js)
    if (voice === true && prompt.isSilent(reply)) reply = "";
    // Keep whatever arrived, even if the reply was stopped halfway
    if (reply || activity.length || drafts.length) {
      const message = { id: replyId, role: "model", text: reply, at: Date.now(), by: current.characters.active };
      if (activity.length) message.activity = activity;
      if (drafts.length) message.drafts = drafts;
      if (answeredBy && (routePlan.mode !== "fixed" || routePlan.steps.length > 1)) message.via = { kind: answeredBy.kind, name: answeredBy.brain.name, model: answeredBy.brain.model, reason: answeredBy.reason, mode: routePlan.mode };
      conversation.messages.push(message);
    }
    if (announced && (reply || activity.length || drafts.length || conversation.cloudOk)) chats.save(conversation);
  }
  res.end();
  // Long chats: summarize what dropped out of the window, in the background. With a choice
  // of AIs a local one does it (private and free).
  const summarizer = answeredBy && (routePlan.mode === "fixed" || routePlan.mode === "force") ? answeredBy.brain : brains.forTask() || answeredBy?.brain;
  // On Gemini a light model does it, so the main model's free quota is kept for replies
  if (summarizer) summary.update(conversation.id, { api: summarizer.api, key: summarizer.key, model: summarizer.provider === "gemini" ? require("./gemini").TASK_MODEL : summarizer.model, window }).catch((err) => logger.debug("Summary skipped:", err.message));
}

// Your Google access token when you stay signed in (none in Private mode)
async function googleToken() {
  if (settings.get().privacy.localOnly) return null;
  return google.token().catch((err) => (logger.warn("Google token:", err.message), null));
}

// ---------- Voice ----------
async function transcribe(req) {
  const audio = await readBody(req, 15 * 1024 * 1024);
  const brain = brains.forVoice();
  if (!brain) throw new Error("NO_BRAIN");
  return { text: await brain.api.transcribe({ key: brain.key, model: brain.model, audio: audio.toString("base64") }) };
}

async function speak(req, res) {
  const { text, voice } = await readJson(req);
  const brain = brains.forVoice();
  if (!brain) return sendJson(res, 400, { error: "NO_BRAIN" });
  if (typeof text !== "string" || !text.trim()) return sendJson(res, 400, { error: "Nothing to say." });
  try {
    // A voice by name (trying one out in Settings), else the active character's
    const chosen = characters.GEMINI_VOICES.find((v) => v.name === voice) || characters.voiceOf(characters.active(settings.get()));
    const wav = await brain.api.speak({ key: brain.key, text: text.slice(0, 4000), voice: chosen.name, gender: chosen.gender });
    res.writeHead(200, securityHeaders({
      "Content-Type": "audio/wav",
    }));
    res.end(wav);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

// ---------- Pulling a model (progress as it downloads) ----------
async function pullModel(req, res) {
  const { model } = await readJson(req);
  res.writeHead(200, securityHeaders({ "Content-Type": "application/x-ndjson; charset=utf-8" }));
  const controller = new AbortController();
  res.on("close", () => controller.abort());
  const write = (event) => !res.writableEnded && res.write(JSON.stringify(event) + "\n");
  try {
    await specialistsApi.pull(model, (p) => write({ type: "progress", ...p }), controller.signal);
    write({ type: "done" });
  } catch (err) {
    if (err.name !== "AbortError") write({ type: "error", error: err.message });
  }
  res.end();
}

// ---------- Liked and pinned replies ----------
// Pinning also keeps the reply in the AI's own notes, so it remembers it in
// every chat; unpinning removes that note again.
async function markMessage(req, chatId, messageId) {
  const { liked, pinned } = await readJson(req);
  const changes = {};
  if (liked !== undefined) changes.liked = liked === true;
  if (pinned !== undefined) {
    const message = chats.get(chatId).messages.find((m) => m.id === messageId);
    if (!message) throw new Error("That message isn't in this chat anymore.");
    if (pinned === true && !message.pinned) {
      const text = String(message.text || "").trim();
      const firstLine = text.split("\n").find((l) => l.trim()) || "Pinned reply";
      const note = notes.save({
        type: "reference",
        title: `Pinned: ${firstLine.replace(/[#*_`>]/g, "").trim().slice(0, 80)}`,
        description: "A reply the user pinned in a chat as worth remembering",
        content: text,
      });
      changes.pinned = true;
      changes.pinnedNote = note.id;
    } else if (pinned !== true && message.pinned) {
      if (message.pinnedNote) notes.remove(message.pinnedNote);
      changes.pinned = false;
      changes.pinnedNote = null;
    }
  }
  return chats.mark(chatId, messageId, changes);
}

// ---------- Follow-up suggestions ----------
// Three short things you might say next, shown as chips under the last reply
async function suggestions(chatId) {
  const brain = brains.forTask();
  if (!brain) return { suggestions: [] };
  const recent = chats.get(chatId).messages.slice(-6).filter((m) => m.text);
  if (recent.at(-1)?.role !== "model") return { suggestions: [] };
  const lines = recent.map((m) => `${m.role === "user" ? "User" : "AI"}: ${m.text.replace(/\s+/g, " ").slice(0, 1500)}`);
  const text = await brain.api.generateText({
    key: brain.key,
    model: brain.model,
    prompt: [
      "Suggest 3 short follow-up messages the user might send next in this chat.",
      "Write them as the user, in the language the user writes in, each at most 6 words, no numbering.",
      'Reply with a JSON array of strings only, e.g. ["Tell me more", "Give an example", "Make it shorter"].',
      "",
      ...lines,
    ].join("\n"),
    temperature: 0.7,
  });
  let list = [];
  try {
    list = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {}
  return {
    suggestions: (Array.isArray(list) ? list : [])
      .filter((s) => typeof s === "string" && s.trim())
      .map((s) => s.trim().slice(0, 80))
      .slice(0, 3),
  };
}

// ---------- Attachments ----------
function pipeFile(file, res) {
  const stream = fs.createReadStream(file);
  stream.on("error", () => {
    if (!res.headersSent) sendJson(res, 404, { error: "Not found" });
    else res.destroy();
  });
  stream.pipe(res);
}

async function upload(req) {
  const body = await readBody(req, attachments.MAX_SIZE + 1);
  let name = "file";
  try {
    name = decodeURIComponent(req.headers["x-file-name"] || "file");
  } catch {}
  return attachments.save(body, name, req.headers["content-type"]);
}

function download(req, res, id) {
  try {
    const { meta, file } = attachments.get(id);
    res.writeHead(200, securityHeaders({
      "Content-Type": meta.mime,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      "Cache-Control": "private, max-age=86400",
    }));
    pipeFile(file, res);
  } catch {
    sendJson(res, 404, { error: "Not found" });
  }
}

// ---------- The robot ----------
// Your own model (Settings → Robot): a .glb, checked before it's kept
async function uploadModel(req) {
  let body;
  try {
    body = await readBody(req, robot.MAX_MODEL);
  } catch {
    throw new Error("The model can be up to 30 MB.");
  }
  let name = "model.glb";
  try {
    name = decodeURIComponent(req.headers["x-file-name"] || name);
  } catch {}
  return robot.saveModel(body, name);
}

function sendModel(req, res) {
  fs.stat(robot.modelFile, (err, stat) => {
    if (err) return sendJson(res, 404, { error: "No model uploaded." });
    res.writeHead(200, securityHeaders({ "Content-Type": "model/gltf-binary", "Content-Length": stat.size }));
    if (req.method === "HEAD") return res.end();
    pipeFile(robot.modelFile, res);
  });
}

// Your own picture behind the robot: a PNG, JPEG or WebP, checked by what it starts with
async function uploadBackground(req) {
  let body;
  try {
    body = await readBody(req, robot.MAX_BACKGROUND);
  } catch {
    throw new Error("The picture can be up to 12 MB.");
  }
  let name = "picture";
  try {
    name = decodeURIComponent(req.headers["x-file-name"] || name);
  } catch {}
  return robot.saveBackground(body, name);
}

function sendBackground(req, res) {
  const info = robot.backgroundInfo();
  if (!info.custom) return sendJson(res, 404, { error: "No picture uploaded." });
  const file = robot.backgroundPath(info.ext);
  fs.stat(file, (err, stat) => {
    if (err) return sendJson(res, 404, { error: "No picture uploaded." });
    res.writeHead(200, securityHeaders({ "Content-Type": info.mime, "Content-Length": stat.size }));
    if (req.method === "HEAD") return res.end();
    pipeFile(file, res);
  });
}

// "Describe a room": your words → a layout from the catalog, by the AI for small jobs (a local one in Private
// mode). Only catalog ids go out, never your own things; nothing is saved here (the editor shows it, undoable).
async function describeRoom(id, body) {
  const current = settings.get();
  const fail = (message, http) => {
    throw Object.assign(new Error(message), { http });
  };
  if (current.robot?.ai?.describe === false) fail("Describing rooms is switched off in Settings → Robot.", 403);
  const room = rooms.get(id);
  if (!room) notFound("Room not found");
  const words = String(body?.text || "").trim();
  if (!words) fail("Say what the room should be like.", 400);
  const brain = brains.forTask();
  if (!brain) fail(current.privacy?.localOnly ? "Private mode is on and there's no local AI to ask." : "There's no AI set up to ask.", 409);
  const answer = await brain.api.generateText({ key: brain.key, model: brain.model, prompt: roomAI.describePrompt(room, words), temperature: 0.4 });
  return roomAI.describeResult(room, answer);
}

// "Smarter moods": one small Gemini request per turn, only when it's switched on
async function smartMood({ text, heard }) {
  if (!settings.get().robot.smartMoods) return { mood: null };
  const brain = brains.forTask();
  if (!brain) return { mood: null };
  return { mood: await robot.readMood({ brain, text, heard }) };
}

// ---------- Things happening while you're away from the page ----------
// The page listens on /api/events (server-sent events): reminders going off and
// a briefing that's ready. The desktop app shows them as notifications itself;
// otherwise, with no page open, notify-send does (Linux).
const eventClients = new Set();
let nativeNotify = null; // set by the desktop app: fn({ title, body, action })

function events(req, res) {
  res.writeHead(200, securityHeaders({ "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" }));
  res.write(`event: hello\ndata: ${JSON.stringify({ native: Boolean(nativeNotify), power })}\n\n`);
  eventClients.add(res);
  const beat = setInterval(() => res.write(": still here\n\n"), 25000);
  req.on("close", () => {
    clearInterval(beat);
    eventClients.delete(res);
  });
}

// To the page only, with no notification (a mission's progress)
function push(type, data) {
  for (const res of eventClients) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

// The whiteboard: every change either of you makes reaches every open page at once (src/js/whiteboard/store.js)
whiteboard.events.on("ops", (e) => push("whiteboard", { kind: "ops", ...e }));
whiteboard.events.on("board", (e) => push("whiteboard", { kind: "board", ...e }));
whiteboardSources.events.on("sources", (e) => push("whiteboard", { kind: "sources", ...e }));
whiteboard.events.on("presence", (e) => {
  if (e.who === "ai") push("whiteboard", { kind: "presence", ...e });
});

function broadcast(type, data, { title, body, action } = {}) {
  push(type, data);
  if (!settings.get().life.notify) return;
  if (nativeNotify) return nativeNotify({ title, body, action });
  if (!eventClients.size && process.platform === "linux") {
    execFile("notify-send", ["--app-name=Friends", "-i", "friends", "--", title, body], () => {});
  }
}

life.onReminder((r) => {
  push("reminder", r);
  const s = settings.get();
  notifications.dispatch(
    "reminder",
    {
      title: say("Friends reminder"),
      body: r.text,
      action: { type: "reminder", id: r.id },
      data: { telegramText: say("Reminder: {text}", { text: r.text }) },
      urgent: true,
    },
    {
      channelOverrides: {
        ...(s.life.notify ? {} : { desktop: false }),
        ...(s.telegram.notifyReminders === false ? { telegram: false } : {}),
        ...(s.reddit?.notifyReminders === false ? { reddit: false } : {}),
      },
    }
  );
});
life.onFocusComplete((f) => {
  push("focus_complete", f);
  const s = settings.get();
  notifications.dispatch(
    "focus_complete",
    {
      title: say("Focus complete"),
      body: say("Completed focus session on {task}", { task: f.task }),
      action: { type: "focus" },
      data: { telegramText: say("Focus complete! You finished your session on: {task}", { task: f.task }) },
    },
    {
      channelOverrides: {
        ...(s.life.notify ? {} : { desktop: false }),
        ...(s.telegram.notifyFocus === false ? { telegram: false } : {}),
      },
    }
  );
});
const briefingReady = (made) => {
  push("briefing", made);
  const s = settings.get();
  notifications.dispatch(
    "briefing",
    { title: say("Your briefing is ready"), body: made.title, action: { type: "open-chat", id: made.chatId } },
    {
      channelOverrides: {
        ...(s.life.notify ? {} : { desktop: false }),
        ...(s.reddit?.notifyBriefing === false ? { reddit: false } : {}),
      },
    }
  );
};

// The desktop app (electron/main.js) shows notifications itself
// On battery or not, from the desktop app (Electron powerMonitor): the graphics' battery saver
// (Settings → Robot → Graphics). null: not known here (the page asks the browser's Battery API).
let power = null;
function setPower(state) {
  power = { onBattery: state?.onBattery === true };
  push("power", power);
}

function setNativeNotify(fn) {
  nativeNotify = fn;
}

// ---------- Backups (Settings → Data) ----------
// A backup is of what is saved: a board that changed a moment ago is saved first
backup.beforeSnapshot(() => whiteboard.flush());
// A restore changes files that some modules keep in memory
backup.onRestore(() => {
  settings.reload();
  brains.reload();
  try {
    require("./missions/store").reload();
    missions.automations.reload?.();
  } catch {}
  // Boards are kept in memory while they are being worked on: start again from the files, and tell the open pages
  whiteboard.reset();
  try {
    const doc = whiteboard.current();
    whiteboard.events.emit("board", { type: "replaced", id: doc.id, rev: doc.rev });
  } catch {}
  rooms.reset();
  episodes.forget();
  mcp.stopAll();
  mcp.startAll();
});

function sendBackup(res, buffer, name) {
  res.writeHead(200, securityHeaders({
    "Content-Type": "application/gzip",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Content-Length": buffer.length,
  }));
  res.end(buffer);
}

const restoreMode = (url) => (url.searchParams.get("mode") === "merge" ? "merge" : "replace");

// [method, path pattern, handler(req, captured id, url)] → JSON response
const routes = [
  ["GET", /^\/api\/brains$/, () => brains.publicState()],
  ["POST", /^\/api\/brains$/, async (req) => brains.saveBrain(await readJson(req))],
  ["DELETE", /^\/api\/brains\/(\d+)$/, (req, id) => brains.deleteBrain(Number(id))],
  ["POST", /^\/api\/brains\/(\d+)\/default$/, (req, id) => brains.setDefault(Number(id))],
  ["POST", /^\/api\/brains\/(\d+)\/enabled$/, async (req, id) => brains.setEnabled(Number(id), (await readJson(req)).enabled)],
  ["POST", /^\/api\/brains\/(\d+)\/test$/, (req, id) => brains.testBrain(Number(id))],
  ["POST", /^\/api\/brains\/test$/, async (req) => brains.testConfig(await readJson(req))],
  ["POST", /^\/api\/models$/, async (req) => brains.listModels(await readJson(req))],
  // Adding AIs the easy way: the services Friends knows, what a pasted key or address is, several models at once,
  // each AI's own settings and order, and how much each was used today
  ["GET", /^\/api\/services$/, () => services.publicCatalog()],
  ["POST", /^\/api\/services\/recognise$/, async (req) => services.recognise((await readJson(req)).input)],
  ["POST", /^\/api\/brains\/bulk$/, async (req) => brains.saveMany(await readJson(req))],
  ["PATCH", /^\/api\/brains\/(\d+)$/, async (req, id) => brains.updateBrain(Number(id), await readJson(req))],
  ["POST", /^\/api\/brains\/(\d+)\/move$/, async (req, id) => brains.moveBrain(Number(id), (await readJson(req)).direction)],
  ["GET", /^\/api\/privacy$/, () => privacy.summary()],
  ["POST", /^\/api\/privacy\/clear$/, async (req) => privacy.clear((await readJson(req)).what)],
  ["GET", /^\/api\/usage$/, () => usage.summary(brains.publicState().brains.map((b) => b.id))],
  // What this computer is, and what a local AI may ask of it
  ["GET", /^\/api\/hardware$/, async () => deviceApi.report()],

  ["GET", /^\/api\/chats$/, () => chats.list()],
  ["GET", /^\/api\/chats\/search$/, (req, id, url) => chats.search(url.searchParams.get("q"))],
  ["GET", /^\/api\/chats\/([\w-]+)$/, (req, id) => chats.get(id)],
  ["PATCH", /^\/api\/chats\/([\w-]+)$/, async (req, id) => chats.rename(id, (await readJson(req)).title)],
  ["DELETE", /^\/api\/chats\/([\w-]+)$/, (req, id) => (episodes.removeForChat(id), chats.remove(id))],
  ["PATCH", /^\/api\/chats\/([\w-]+\/messages\/[\w-]+)$/, (req, ids) => markMessage(req, ...ids.split("/messages/"))],
  ["POST", /^\/api\/chats\/([\w-]+)\/suggestions$/, (req, id) => suggestions(id)],

  ["GET", /^\/api\/settings$/, () => settings.get()],
  // What a fresh install has: for "Reset" on one group of Settings (no secrets in it: those are empty)
  ["GET", /^\/api\/settings\/defaults$/, () => settings.DEFAULTS],
  ["PUT", /^\/api\/settings$/, async (req) => settings.set(await readJson(req))],
  // Only what differs (the page sends this: a stale copy of the rest can't overwrite what the helper changed)
  ["PATCH", /^\/api\/settings$/, async (req) => settings.patch(await readJson(req))],

  // Characters (Settings → Characters): the choices; the characters themselves are in the settings
  ["GET", /^\/api\/characters\/meta$/, () => ({ voices: characters.GEMINI_VOICES, fields: characters.FIELDS, builtin: characters.BUILTIN, templates: characters.TEMPLATES, formats: Object.keys(prompt.FORMATS), max: characters.MAX_CHARACTERS })],
  ["GET", /^\/api\/activities$/, () => ({ activities: ACTIVITIES })],
  // What the AI remembers of your conversations (Settings → Memory)
  ["GET", /^\/api\/episodes$/, () => ({ episodes: episodes.all(), followUps: episodes.followUps() })],
  ["DELETE", /^\/api\/episodes$/, () => episodes.clear()],
  ["DELETE", /^\/api\/episodes\/([\w-]+)$/, (req, id) => (episodes.removeForChat(id), { ok: true })],
  ["DELETE", /^\/api\/follow-ups\/([\w-]+)$/, (req, id) => episodes.resolve(id)],

  ["GET", /^\/api\/notes$/, () => ({ dir: notes.dir, notes: notes.list() })],
  ["PUT", /^\/api\/notes\/([\w-]+)$/, async (req, id) => notes.save({ ...(await readJson(req)), id })],
  ["DELETE", /^\/api\/notes\/([\w-]+)$/, (req, id) => notes.remove(id)],
  ["DELETE", /^\/api\/notes$/, () => notes.clear()],

  // Whiteboards (server/whiteboard.js): a board is changed by operations, so you and the AI can both draw at once
  // Rooms (server/rooms.js): the documents; export/import and models are binary (below)
  ["GET", /^\/api\/rooms$/, () => rooms.list()],
  ["POST", /^\/api\/rooms$/, async (req) => rooms.create(await readJson(req))],
  ["GET", /^\/api\/room-assets$/, () => rooms.listAssets()],
  ["GET", /^\/api\/room-assets\/([\w-]+)\/info$/, (req, id) => rooms.assetInfo(id) || notFound("Model not found")],
  ["PUT", /^\/api\/room-assets\/([\w-]+)\/info$/, async (req, id) => rooms.updateAsset(id, await readJson(req))],
  ["DELETE", /^\/api\/room-assets\/([\w-]+)$/, (req, id) => rooms.removeAsset(id)],
  ["GET", /^\/api\/rooms\/([\w-]+)$/, (req, id) => rooms.get(id) || notFound("Room not found")],
  ["PUT", /^\/api\/rooms\/([\w-]+)$/, async (req, id) => rooms.save(id, await readJson(req))],
  ["DELETE", /^\/api\/rooms\/([\w-]+)$/, (req, id) => rooms.remove(id)],
  ["POST", /^\/api\/rooms\/([\w-]+)\/duplicate$/, async (req, id) => rooms.duplicate(id, await readJson(req))],
  ["POST", /^\/api\/rooms\/([\w-]+)\/describe$/, async (req, id) => describeRoom(id, await readJson(req))],
  ["GET", /^\/api\/whiteboards$/, (req, id, url) => whiteboard.list({ scope: url.searchParams.get("scope") || "", scopeId: url.searchParams.get("scopeId") || "", search: url.searchParams.get("q") || "" })],
  ["POST", /^\/api\/whiteboards$/, async (req) => whiteboard.create({ ...(await readJson(req)), author: "user" })],
  ["GET", /^\/api\/whiteboards\/available-sources$/, () => whiteboardSources.candidates()],
  ["GET", /^\/api\/whiteboards\/active$/, (req, id, url) => whiteboard.getActive(url.searchParams.get("scope") || "general", url.searchParams.get("scopeId") || "")],
  ["GET", /^\/api\/whiteboards\/current$/, () => whiteboard.current()],
  ["PUT", /^\/api\/whiteboards\/current$/, async (req) => whiteboard.setCurrent(String((await readJson(req)).id || ""))],
  ["GET", /^\/api\/whiteboards\/([\w-]+)$/, (req, id) => whiteboard.get(id) || notFound("Whiteboard not found")],
  ["PUT", /^\/api\/whiteboards\/([\w-]+)$/, async (req, id) => whiteboard.save(id, await readJson(req))],
  ["PATCH", /^\/api\/whiteboards\/([\w-]+)$/, async (req, id) => whiteboard.patch(id, await readJson(req))],
  ["DELETE", /^\/api\/whiteboards\/([\w-]+)$/, (req, id) => ({ ok: whiteboard.remove(id) })],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/duplicate$/, (req, id) => {
    const copy = whiteboard.duplicate(id);
    if (copy?.id) whiteboardSources.copy(id, copy.id);
    return copy;
  }],
  // What the robot learns from on a board: texts, notes, files and chats (server/whiteboard-sources.js)
  ["GET", /^\/api\/whiteboards\/([\w-]+)\/links$/, (req, id) => whiteboardLinks.linksFor(id) || notFound("Whiteboard not found")],
  ["GET", /^\/api\/whiteboards\/([\w-]+)\/sources$/, (req, id) => whiteboardSources.list(id)],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/sources$/, async (req, id) => whiteboardSources.addFrom(id, await readJson(req))],
  ["GET", /^\/api\/whiteboards\/([\w-]+)\/sources\/([\w-]+)$/, (req, id, url, sid) => whiteboardSources.get(id, sid)],
  ["PATCH", /^\/api\/whiteboards\/([\w-]+)\/sources\/([\w-]+)$/, async (req, id, url, sid) => whiteboardSources.update(id, sid, await readJson(req))],
  ["DELETE", /^\/api\/whiteboards\/([\w-]+)\/sources\/([\w-]+)$/, (req, id, url, sid) => whiteboardSources.remove(id, sid)],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/ops$/, async (req, id) => {
    const b = await readJson(req);
    // Whatever the page sends is the user's doing; only the helper's own tools act as the AI
    return whiteboard.apply(id, Array.isArray(b.ops) ? b.ops : [], { actor: "user", cid: typeof b.cid === "string" ? b.cid.slice(0, 40) : "" });
  }],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/presence$/, async (req, id) => {
    const b = await readJson(req);
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : undefined);
    const data = {};
    if (Number.isInteger(b.page)) data.page = b.page;
    if (b.pointer && num(b.pointer.x) !== undefined && num(b.pointer.y) !== undefined) data.pointer = { x: num(b.pointer.x), y: num(b.pointer.y) };
    if (Array.isArray(b.selection)) data.selection = b.selection;
    if (typeof b.tool === "string") data.tool = b.tool.slice(0, 20);
    if (b.drawing === true) data.drawingAt = Date.now();
    return { ok: Boolean(whiteboard.setPresence(id, "user", data)) };
  }],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/undo-ai$/, (req, id) => whiteboard.undoLast(id, { actor: "ai", by: "user" })],
  ["GET", /^\/api\/whiteboards\/([\w-]+)\/since\/(\d+)$/, (req, id, url, rev) => whiteboard.since(id, Number(rev))],
  ["GET", /^\/api\/whiteboards\/([\w-]+)\/describe$/, (req, id) => whiteboard.describeFor(id, { user: prompt.userName(settings.get()), markSeen: false })],
  ["GET", /^\/api\/whiteboards\/([\w-]+)\/history$/, (req, id) => ({ history: whiteboard.getHistory(id) })],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/restore$/, async (req, id) => {
    const b = await readJson(req);
    return whiteboard.restoreVersion(id, b.versionId ?? b.timestamp);
  }],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/history\/([\w.-]+)\/restore$/, (req, id, url, version) => whiteboard.restoreVersion(id, version)],
  ["POST", /^\/api\/whiteboards\/([\w-]+)\/export$/, async (req, id) => whiteboard.exportData(id, await readJson(req))],

  ["POST", /^\/api\/confirm\/([\w-]+)$/, async (req, id) => {
    const { allow } = await readJson(req);
    const answer = pendingConfirmations.get(id);
    if (!answer) throw new Error("This confirmation request has already expired or ended.");
    answer(allow === true);
    return { ok: true };
  }],

  ["GET", /^\/api\/voice\/local$/, () => voiceLocal.status()],
  ["POST", /^\/api\/voice\/local\/install$/, async () => {
    // The setup downloads from the internet (PyPI, Hugging Face)
    if (settings.get().privacy.localOnly) throw new Error("Private mode is on, so nothing can be downloaded. Turn it off for the setup, then back on.");
    voiceLocal.install();
    return voiceLocal.status();
  }],
  ["POST", /^\/api\/local\/warm$/, async (req) => brains.warm(await readJson(req))],
  ["GET", /^\/api\/local\/servers$/, async () => ({ servers: await local.detect() })],

  ["GET", /^\/api\/firebase-config$/, () => {
    if (settings.get().privacy.localOnly) return { private: true }; // Private mode: no Google sign-in
    return firebase.read() || { notConfigured: true };
  }],
  // Set up Google sign-in from the page: paste the Firebase web config (Settings → Connected Apps)
  ["PUT", /^\/api\/firebase-config$/, async (req) => {
    const config = firebase.save((await readJson(req)).config);
    return { ok: true, projectId: config.projectId };
  }],
  ["DELETE", /^\/api\/firebase-config$/, () => (firebase.remove(), { ok: true })],

  ["GET", /^\/api\/news$/, async (req, id, url) => {
    if (settings.get().privacy.localOnly) throw new Error("Private mode is on, so the news is off.");
    const news = require("./news");
    return news.getNews(url.searchParams.get("q") || "");
  }],

  ["POST", /^\/api\/attachments$/, (req) => upload(req)],
  ["POST", /^\/api\/voice\/transcribe$/, (req) => transcribe(req)],

  // Tasks, reminders, habits, journal (life.js) and the briefing
  ["GET", /^\/api\/life\/today$/, () => life.today()],
  ["GET", /^\/api\/life\/tasks$/, (req, id, url) => life.listTasks({ list: url.searchParams.get("list") || undefined, includeDone: url.searchParams.get("done") === "1" })],
  ["POST", /^\/api\/life\/tasks$/, async (req) => life.addTask(await readJson(req))],
  ["PATCH", /^\/api\/life\/tasks\/([\w-]+)$/, async (req, id) => life.updateTask(id, await readJson(req))],
  ["DELETE", /^\/api\/life\/tasks\/([\w-]+)$/, (req, id) => life.removeTask(id)],
  ["GET", /^\/api\/life\/reminders$/, () => life.listReminders()],
  ["POST", /^\/api\/life\/reminders$/, async (req) => life.addReminder(await readJson(req))],
  ["POST", /^\/api\/life\/reminders\/([\w-]+)\/snooze$/, async (req, id) => life.snooze(id, (await readJson(req)).minutes)],
  ["DELETE", /^\/api\/life\/reminders\/([\w-]+)$/, (req, id) => life.removeReminder(id)],
  ["GET", /^\/api\/life\/habits$/, () => life.listHabits()],
  ["POST", /^\/api\/life\/habits$/, async (req) => life.addHabit(await readJson(req))],
  ["POST", /^\/api\/life\/habits\/([\w-]+)\/log$/, async (req, id) => life.logHabit(id, await readJson(req))],
  ["DELETE", /^\/api\/life\/habits\/([\w-]+)$/, (req, id) => life.removeHabit(id)],
  ["GET", /^\/api\/life\/journal$/, (req, id, url) => life.listEntries({ days: Number(url.searchParams.get("days")) || 30 })],
  ["POST", /^\/api\/life\/journal$/, async (req) => life.addEntry(await readJson(req))],
  ["DELETE", /^\/api\/life\/journal\/([\w-]+)$/, (req, id) => life.removeEntry(id)],
  ["POST", /^\/api\/life\/briefing$/, async (req) => briefing.make({ googleAccessToken: (await readJson(req)).googleAccessToken || (await googleToken()) })],

  // Native offline local calendar
  ["GET", /^\/api\/life\/calendar$/, (req, id, url) => life.listCalendarEvents({ from: url.searchParams.get("from") || undefined, to: url.searchParams.get("to") || undefined })],
  ["POST", /^\/api\/life\/calendar$/, async (req) => life.addCalendarEvent(await readJson(req))],
  ["DELETE", /^\/api\/life\/calendar\/([\w-]+)$/, (req, id) => life.deleteCalendarEvent(id)],
  ["GET", /^\/api\/life\/calendar\/ics$/, () => ({ ics: life.exportCalendarIcs() })],
  ["POST", /^\/api\/life\/calendar\/ics$/, async (req) => life.importCalendarIcs((await readJson(req)).ics)],

  // Focus & Pomodoro session
  ["POST", /^\/api\/life\/focus\/start$/, async (req) => life.startFocus(await readJson(req))],
  ["GET", /^\/api\/life\/focus$/, () => life.checkFocus()],
  ["POST", /^\/api\/life\/focus\/stop$/, () => life.stopFocus()],

  // Telegram bot companion
  ["GET", /^\/api\/telegram\/status$/, () => telegram.status()],
  ["GET", /^\/api\/telegram\/health$/, () => telegram.health()],
  ["POST", /^\/api\/telegram\/test$/, () => telegram.testConnection()],
  ["PUT", /^\/api\/telegram\/token$/, async (req) => telegram.saveToken((await readJson(req)).token)],
  ["POST", /^\/api\/telegram\/pair\/start$/, () => telegram.createPairingCode()],
  ["GET", /^\/api\/telegram\/pair\/status$/, () => telegram.getPairingStatus()],
  ["POST", /^\/api\/telegram\/users\/role$/, async (req) => {
    const b = await readJson(req);
    return { ok: telegram.setPairedUserRole(b.id, b.role) };
  }],
  ["DELETE", /^\/api\/telegram\/users\/([\w-]+)$/, (req, id) => ({ ok: telegram.revokePairedUser(id) })],

  // Reddit companion & connector
  ["GET", /^\/api\/reddit\/status$/, () => redditCompanion.status()],
  ["GET", /^\/api\/reddit\/health$/, () => redditCompanion.health()],
  ["POST", /^\/api\/reddit\/test$/, () => redditCompanion.testConnection()],
  ["PUT", /^\/api\/reddit\/credentials$/, async (req) => redditCompanion.saveCredentials(await readJson(req))],
  ["GET", /^\/api\/reddit\/users$/, () => ({ users: redditCompanion.getAllowedUsers() })],
  ["POST", /^\/api\/reddit\/users$/, async (req) => {
    const b = await readJson(req);
    return redditCompanion.addAllowedUser(b.username, b.role);
  }],
  ["DELETE", /^\/api\/reddit\/users\/([\w-]+)$/, (req, username) => redditCompanion.removeAllowedUser(username)],
  ["POST", /^\/api\/reddit\/poll$/, async () => {
    await redditCompanion.pollOnce();
    const matches = await redditWatcher.pollOnce().catch(() => []);
    return { ok: true, status: redditCompanion.status(), matchesCount: matches.length };
  }],

  // Notifications router
  ["GET", /^\/api\/notifications\/log$/, () => ({ log: notifications.getLog() })],
  ["POST", /^\/api\/notifications\/test$/, async (req) => {
    const b = await readJson(req);
    return notifications.dispatch("watch_alert", {
      title: b.title || "Test Notification",
      body: b.body || "This is a test notification from Friends.",
      urgent: true,
    });
  }],

  // Reddit watchers (the status and the poll are above: they cover the companion and the watchers both)
  ["POST", /^\/api\/reddit\/watchers$/, async (req) => {
    const b = await readJson(req);
    const s = settings.get();
    const r = s.reddit || {};
    const watchers = r.watchers || [];
    const newWatcher = {
      id: b.id || `w_${Date.now().toString(36)}`,
      name: b.name || b.subreddit || b.query || "Watcher",
      subreddit: b.subreddit || "",
      query: b.query || "",
      keywords: Array.isArray(b.keywords) ? b.keywords : (b.keywords || "").split(",").map((k) => k.trim()).filter(Boolean),
      scoreThreshold: Math.max(0, Number(b.scoreThreshold) || 0),
      flair: String(b.flair || "").trim(),
      minAgeMinutes: Math.max(0, Number(b.minAgeMinutes) || 0),
      enabled: b.enabled !== false,
    };
    const updated = [...watchers.filter((w) => w.id !== newWatcher.id), newWatcher];
    const saved = settings.set({ ...s, reddit: { ...r, watchers: updated } });
    const persisted = saved.reddit?.watchers?.find((w) => w.id === newWatcher.id) || newWatcher;
    return { ok: true, watcher: persisted };
  }],
  ["DELETE", /^\/api\/reddit\/watchers\/([\w-]+)$/, (req, id) => {
    const s = settings.get();
    const r = s.reddit || {};
    const updated = (r.watchers || []).filter((w) => w.id !== id);
    settings.set({ ...s, reddit: { ...r, watchers: updated } });
    return { ok: true };
  }],

  // v1.0 Studio Providers, Live Room Context & Text Sandbox
  ["GET", /^\/api\/studio\/providers$/, async () => ({
    catalog: voiceAdapter.PROVIDER_CATALOG,
    localEndpoints: await voiceAdapter.detectLocalEndpoints(),
  })],
  ["GET", /^\/api\/studio\/ollama\/detect$/, async () => ({ endpoints: await voiceAdapter.detectLocalEndpoints() })],
  ["GET", /^\/api\/studio\/room-context$/, () => roomContext.get()],
  ["POST", /^\/api\/studio\/room-context$/, async (req) => roomContext.update(await readJson(req))],
  ["POST", /^\/api\/studio\/voice\/sandbox$/, async (req) => {
    const body = await readJson(req);
    const text = String(body.text || "").trim().slice(0, 4000);
    if (!text) throw new Error("Message text is required.");
    const s = settings.get();
    const adapter = voiceAdapter.createAdapter("text-sandbox", { settings: s });
    const transcripts = [];
    const calls = [];
    const robotEvents = [];
    adapter.on("transcript", (t) => transcripts.push(t.text));
    adapter.on("tool_calls", (list) => calls.push(...list));
    await adapter.start();
    await adapter.sendText(text);
    for (const c of calls) {
      await tools.run(c.name, c.args || {}, {
        settings: s,
        source: "voice",
        onRobot: (ev) => robotEvents.push(ev),
      });
    }
    await adapter.stop();
    return { reply: transcripts.join(" "), calls, robotEvents, roomContext: roomContext.get() };
  }],
  ["GET", /^\/api\/studio\/state$/, () => studioBundle.loadStudioState()],
  ["PUT", /^\/api\/studio\/state$/, async (req) => studioBundle.saveStudioState(await readJson(req))],
  ["POST", /^\/api\/studio\/bundle\/import$/, async (req) => {
    const raw = await readBody(req, 32 * 1024 * 1024);
    return studioBundle.importStudioBundle(raw);
  }],

  // Missions: goals carried out in the background (server/missions/)
  ["GET", /^\/api\/missions$/, () => missions.overview()],
  ["POST", /^\/api\/missions$/, async (req) => {
    const b = await readJson(req);
    return missions.create(b.goal, {
      source: b.source === "chat" ? "chat" : "app",
      private: b.private === true,
      automation: b.automation || null,
      managerChoice: b.managerChoice || "auto",
      modelOverrides: b.modelOverrides || {},
      dryRun: b.dryRun === true,
      leastPrivilege: b.leastPrivilege || null,
      approvalPolicy: b.approvalPolicy || null,
      notificationRouting: b.notificationRouting || null,
      reportFormat: b.reportFormat || "vault",
    });
  }],
  ["POST", /^\/api\/missions\/stop-all$/, () => missions.stopAll()],
  ["GET", /^\/api\/missions\/([\w-]+)$/, (req, id) => missions.get(id)],
  ["DELETE", /^\/api\/missions\/([\w-]+)$/, (req, id) => missions.remove(id)],
  ["POST", /^\/api\/missions\/([\w-]+)\/answers$/, async (req, id) => missions.answer(id, (await readJson(req)).answers)],
  ["PUT", /^\/api\/missions\/([\w-]+)\/plan$/, async (req, id) => missions.editPlan(id, await readJson(req))],
  ["POST", /^\/api\/missions\/([\w-]+)\/approve$/, (req, id) => missions.approve(id)],
  ["POST", /^\/api\/missions\/([\w-]+)\/stop$/, (req, id) => missions.stop(id)],
  ["POST", /^\/api\/missions\/([\w-]+)\/pause$/, (req, id) => missions.pause(id)],
  ["POST", /^\/api\/missions\/([\w-]+)\/duplicate$/, (req, id) => missions.duplicate(id)],
  ["POST", /^\/api\/missions\/([\w-]+)\/archive$/, async (req, id) => missions.archive(id, (await readJson(req)).archived !== false)],
  ["POST", /^\/api\/missions\/([\w-]+)\/steps\/([\w-]+)\/retry$/, (req, id, url, stepId) => missions.retryStep(id, stepId)],
  ["POST", /^\/api\/missions\/([\w-]+)\/steps\/([\w-]+)\/skip$/, (req, id, url, stepId) => missions.skipStep(id, stepId)],
  ["PUT", /^\/api\/missions\/([\w-]+)\/steps\/([\w-]+)$/, async (req, id, url, stepId) => missions.editStepInRun(id, stepId, await readJson(req))],
  ["POST", /^\/api\/missions\/([\w-]+)\/resume$/, async (req, id) => missions.resume(id, { extend: (await readJson(req)).extend === true })],
  ["POST", /^\/api\/missions\/([\w-]+)\/decision$/, async (req, id) => {
    const b = await readJson(req);
    return missions.decide(id, String(b.requestId || ""), b.allow === true);
  }],
  ["POST", /^\/api\/missions\/([\w-]+)\/automate$/, async (req, id) => missions.automate(id, await readJson(req))],
  ["GET", /^\/api\/missions\/([\w-]+)\/audit$/, (req, id) => ({ entries: missions.audit(id) })],
  ["GET", /^\/api\/missions\/([\w-]+)\/audit\/verify$/, (req, id) => missions.verifyAudit(id)],
  ["GET", /^\/api\/missions\/([\w-]+)\/audit\/export\.json$/, (req, id) => ({ json: missions.exportAuditJson(id) })],
  ["GET", /^\/api\/missions\/([\w-]+)\/audit\/export\.csv$/, (req, id) => ({ csv: missions.exportAuditCsv(id) })],
  ["GET", /^\/api\/missions\/([\w-]+)\/report$/, (req, id) => ({ markdown: missions.report(id) })],

  // Mission templates
  ["GET", /^\/api\/mission-templates$/, () => ({ templates: missions.templates.list() })],
  ["GET", /^\/api\/mission-templates\/([\w-]+)$/, (req, id) => {
    const t = missions.templates.get(id);
    if (!t) throw new Error("Template not found");
    return t;
  }],
  ["POST", /^\/api\/mission-templates$/, async (req) => missions.templates.saveTemplate(await readJson(req))],
  ["DELETE", /^\/api\/mission-templates\/([\w-]+)$/, (req, id) => ({ ok: missions.templates.removeTemplate(id) })],
  ["GET", /^\/api\/mission-templates\/([\w-]+)\/export$/, (req, id) => ({ json: missions.templates.exportTemplate(id) })],
  ["POST", /^\/api\/mission-templates\/import$/, async (req) => {
    const b = await readJson(req);
    return missions.templates.importTemplate(b.json || JSON.stringify(b));
  }],
  // The specialists: local models with a job each, and how they fit the graphics card (Settings → AI → Specialists)
  ["GET", /^\/api\/specialists$/, () => specialistsApi.overview()],
  ["POST", /^\/api\/specialists$/, async (req) => specialistsApi.addRole(await readJson(req))],
  ["POST", /^\/api\/specialists\/reset$/, () => specialistsApi.reset()],
  ["PUT", /^\/api\/specialists\/([\w-]+)$/, async (req, id) => specialistsApi.saveRole(id, await readJson(req))],
  ["DELETE", /^\/api\/specialists\/([\w-]+)$/, (req, id) => specialistsApi.removeRole(id)],
  ["POST", /^\/api\/specialists\/([\w-]+)\/test$/, (req, id) => specialistsApi.test(id)],
  ["POST", /^\/api\/specialists\/([\w-]+)\/benchmark$/, (req, id) => specialistsApi.benchmark(id)],
  ["DELETE", /^\/api\/specialist-models\/(.+)$/, (req, name) => specialistsApi.deleteModel(decodeURIComponent(name))],
  ["GET", /^\/api\/automations$/, () => ({ automations: missions.overview().automations })],
  ["POST", /^\/api\/automations$/, async (req) => {
    const b = await readJson(req);
    return missions.automations.create({ name: b.name, goal: b.goal || "", schedule: b.schedule, trigger: b.trigger, watch: b.watch });
  }],
  ["PATCH", /^\/api\/automations\/([\w-]+)$/, async (req, id) => missions.automations.update(id, await readJson(req))],
  ["POST", /^\/api\/automations\/([\w-]+)\/run$/, async (req, id) => ({ started: Boolean(await missions.automations.runNow(id)) })],
  ["DELETE", /^\/api\/automations\/([\w-]+)$/, (req, id) => missions.automations.remove(id)],

  // Local Markdown Notes Vault (Obsidian/Logseq compatible)
  ["GET", /^\/api\/notes-vault$/, (req, id, url) => localNotes.listNotes({ ...settings.get(), limit: Number(url.searchParams.get("limit")) || 50 })],
  ["GET", /^\/api\/notes-vault\/search$/, (req, id, url) => localNotes.searchNotes(settings.get(), url.searchParams.get("q") || "")],
  ["GET", /^\/api\/notes-vault\/note$/, (req, id, url) => localNotes.readNote(settings.get(), url.searchParams.get("title") || "")],
  ["POST", /^\/api\/notes-vault\/note$/, async (req) => { const b = await readJson(req); return localNotes.writeNote(settings.get(), b.title, b.content, { tags: b.tags }); }],
  ["POST", /^\/api\/notes-vault\/append$/, async (req) => { const b = await readJson(req); return localNotes.appendToNote(settings.get(), b.title, b.text); }],
  ["DELETE", /^\/api\/notes-vault\/note$/, (req, id, url) => localNotes.deleteNote(settings.get(), url.searchParams.get("title") || "")],

  // Staying signed in to Google (google.js)
  ["GET", /^\/api\/google\/status$/, () => (settings.get().privacy.localOnly ? { private: true } : google.status())],
  ["PUT", /^\/api\/google\/client$/, async (req) => google.setClient(await readJson(req))],
  ["DELETE", /^\/api\/google\/client$/, () => google.removeClient()],
  ["GET", /^\/api\/google\/token$/, async () => ({ accessToken: await googleToken() })],
  ["POST", /^\/api\/google\/disconnect$/, () => google.disconnect()],

  // Connected apps (Settings → Connected Apps) and MCP servers
  ["GET", /^\/api\/connectors$/, () => ({ apps: connectors.list(settings.get()), mcp: mcp.list() })],
  ["PUT", /^\/api\/connectors\/([\w-]+)$/, async (req, id) => connectors.save(id, await readJson(req))],
  ["DELETE", /^\/api\/connectors\/([\w-]+)$/, (req, id) => connectors.remove(id)],
  ["POST", /^\/api\/connectors\/([\w-]+)\/test$/, (req, id) => connectors.test(id)],
  ["POST", /^\/api\/mcp$/, async (req) => mcp.save(await readJson(req))],
  ["DELETE", /^\/api\/mcp\/([\w-]+)$/, (req, id) => mcp.remove(id)],
  ["POST", /^\/api\/mcp\/([\w-]+)\/restart$/, async (req, id) => (await mcp.restart(id), mcp.list().find((s) => s.id === id))],

  // Is there a newer Friends? (GitHub Releases; it only tells you, and never in Private mode)
  ["GET", /^\/api\/updates$/, () => updates.state()],
  ["POST", /^\/api\/updates\/check$/, () => updates.check({ force: true })],
  ["GET", /^\/api\/backups$/, () => ({ dir: backup.dir, backups: backup.list() })],
  ["POST", /^\/api\/backups$/, () => backup.create("manual", { keep: settings.get().backup.keep })],
  ["POST", /^\/api\/backups\/import$/, async (req, id, url) => backup.restore(await readBody(req, 256 * 1024 * 1024), { mode: restoreMode(url) })],
  ["POST", /^\/api\/backups\/([\w.-]+)\/restore$/, (req, name, url) => backup.restoreSaved(name, { mode: restoreMode(url) })],
  ["DELETE", /^\/api\/backups\/([\w.-]+)$/, (req, name) => backup.remove(name)],

  ["GET", /^\/api\/robot\/model\/info$/, () => robot.info()],
  ["PUT", /^\/api\/robot\/model$/, (req) => uploadModel(req)],
  ["DELETE", /^\/api\/robot\/model$/, () => robot.removeModel()],
  ["GET", /^\/api\/robot\/background\/info$/, () => robot.backgroundInfo()],
  ["PUT", /^\/api\/robot\/background$/, (req) => uploadBackground(req)],
  ["DELETE", /^\/api\/robot\/background$/, () => robot.removeBackground()],
  ["POST", /^\/api\/robot\/mood$/, async (req) => smartMood(await readJson(req))],
];

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const { pathname } = url;

  // Liveness / readiness probe (accessible without strict host filtering)
  if (pathname === "/api/health" || pathname === "/healthz") {
    const storage = checkStorage();
    const ok = storage.ok;
    return sendJson(res, ok ? 200 : 503, {
      status: ok ? "ok" : "degraded",
      version,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      storage,
    });
  }

  if (!isTrusted(req)) return sendJson(res, 403, { error: "Forbidden" });

  // Session token exchange for HttpOnly cookie
  if (pathname === "/api/session" && req.method === "POST") {
    try {
      const body = await readJson(req);
      if (auth.validateToken(body.token)) {
        res.writeHead(200, securityHeaders({
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": auth.createSessionCookie(auth.getToken()),
        }));
        return res.end(JSON.stringify({ ok: true }));
      }
    } catch {}
    return sendJson(res, 401, { error: "Invalid session token." });
  }

  // Google OAuth callback: whitelisted so cross-site OAuth return navigation can complete
  if (pathname === "/api/google/callback" && req.method === "GET") {
    let ok = true;
    let message = "";
    try {
      await google.finish(Object.fromEntries(url.searchParams));
      for (const client of eventClients) client.write(`event: google\ndata: ${JSON.stringify(google.status())}\n\n`);
    } catch (err) {
      ok = false;
      message = err.message;
    }
    res.writeHead(200, securityHeaders({ "Content-Type": "text/html; charset=utf-8" }));
    return res.end(google.callbackPage(ok, message));
  }

  // Enforce session authentication for all other /api/* endpoints
  if (pathname.startsWith("/api/")) {
    if (serverRequiresAuth && !auth.validateSession(req)) {
      return sendJson(res, 401, { error: "Unauthorized: session required" });
    }
  }

  if (pathname === "/api/chat" && req.method === "POST") return chat(req, res);
  if (pathname === "/api/events" && req.method === "GET") return events(req, res);
  // The sign-in popup opens here (this app's own address, so the desktop app allows it) and goes on to Google
  if (pathname === "/api/google/signin" && req.method === "GET") {
    try {
      if (settings.get().privacy.localOnly) throw new Error("Private mode is on, so Google sign-in is off.");
      const { url: to } = google.start(`http://${req.headers.host}`);
      res.writeHead(302, securityHeaders({ Location: to }));
      return res.end();
    } catch (err) {
      res.writeHead(200, securityHeaders({ "Content-Type": "text/html; charset=utf-8" }));
      return res.end(google.callbackPage(false, err.message));
    }
  }
  if (pathname === "/api/voice/speak" && req.method === "POST") return speak(req, res);
  if (pathname === "/api/specialists/pull" && req.method === "POST") return pullModel(req, res);
  const boardPic = pathname.match(/^\/api\/whiteboards\/assets\/([\w-]+)\/([\w.-]+)$/);
  if (boardPic && (req.method === "GET" || req.method === "HEAD")) {
    const asset = whiteboard.readAsset(boardPic[1], boardPic[2]);
    if (!asset) return sendJson(res, 404, { error: "Not found" });
    res.writeHead(200, securityHeaders({ "Content-Type": asset.mime, "Cache-Control": "private, max-age=31536000, immutable", "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self'" }));
    if (req.method === "HEAD") return res.end();
    return pipeFile(asset.file, res);
  }
  const boardUpload = pathname.match(/^\/api\/whiteboards\/([\w-]+)\/assets$/);
  if (boardUpload && req.method === "POST") {
    try {
      return sendJson(res, 200, whiteboard.saveAsset(boardUpload[1], await readBody(req, 6 * 1024 * 1024 + 1)));
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  const file = pathname.match(/^\/api\/attachments\/([\w-]+)$/);
  if (file && req.method === "GET") return download(req, res, file[1]);
  if (pathname === "/api/robot/model" && (req.method === "GET" || req.method === "HEAD")) return sendModel(req, res);
  if (pathname === "/api/robot/background" && (req.method === "GET" || req.method === "HEAD")) return sendBackground(req, res);
  if (pathname === "/api/studio/bundle/export" && req.method === "GET") {
    const fmt = url.searchParams.get("format") === "zip" ? "zip" : "json";
    const out = studioBundle.exportBundleBuffer(fmt);
    res.writeHead(200, securityHeaders({
      "Content-Type": out.mime,
      "Content-Disposition": `attachment; filename="${out.filename}"`,
      "Content-Length": out.buffer.length,
    }));
    return res.end(out.buffer);
  }
  // Rooms: a room as a .friends-room file, a file brought in, and your own models
  const roomExport = pathname.match(/^\/api\/rooms\/([\w-]+)\/export$/);
  if (roomExport && req.method === "GET") {
    try {
      const out = rooms.exportRoom(roomExport[1]);
      res.writeHead(200, securityHeaders({ "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${out.filename}"`, "Content-Length": out.buffer.length, "Cache-Control": "no-store" }));
      return res.end(out.buffer);
    } catch (err) {
      return sendJson(res, err.http || 400, { error: err.message });
    }
  }
  if (pathname === "/api/rooms/import" && req.method === "POST") {
    try {
      return sendJson(res, 200, rooms.importRoom(await readBody(req, rooms.MAX_GLB * 4), { name: url.searchParams.get("name") || "" }));
    } catch (err) {
      return sendJson(res, err.http || 400, { error: err.message });
    }
  }
  if (pathname === "/api/room-assets" && req.method === "POST") {
    try {
      let meta = {};
      try {
        meta = JSON.parse(url.searchParams.get("meta") || "{}");
      } catch {}
      return sendJson(res, 200, rooms.saveAsset(await readBody(req, rooms.MAX_GLB + 1), meta));
    } catch (err) {
      return sendJson(res, err.http || 400, { error: err.message });
    }
  }
  // Photos for photo frames (rooms.js savePhoto): sent as the file itself
  if (pathname === "/api/room-photos" && req.method === "POST") {
    try {
      return sendJson(res, 200, rooms.savePhoto(await readBody(req, rooms.MAX_PHOTO + 1)));
    } catch (err) {
      return sendJson(res, err.http || 400, { error: err.message });
    }
  }
  const roomPhoto = pathname.match(/^\/api\/room-photos\/([\w-]+)$/);
  if (roomPhoto && (req.method === "GET" || req.method === "HEAD")) {
    const p = rooms.getPhoto(roomPhoto[1]);
    if (!p) return sendJson(res, 404, { error: "Photo not found" });
    res.writeHead(200, securityHeaders({ "Content-Type": p.type, "Content-Length": p.buffer.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }));
    return res.end(req.method === "HEAD" ? undefined : p.buffer);
  }
  if (roomPhoto && req.method === "DELETE") return sendJson(res, 200, { ok: rooms.removePhoto(roomPhoto[1]) });
  const roomAsset = pathname.match(/^\/api\/room-assets\/([\w-]+)$/);
  if (roomAsset && (req.method === "GET" || req.method === "HEAD")) {
    let buf = null;
    try {
      buf = rooms.getAsset(roomAsset[1]);
    } catch {}
    if (!buf) return sendJson(res, 404, { error: "Model not found" });
    res.writeHead(200, securityHeaders({ "Content-Type": "model/gltf-binary", "Content-Length": buf.length, "Cache-Control": "no-store" }));
    return res.end(req.method === "HEAD" ? undefined : buf);
  }
  const glbRoute = pathname.match(/^\/api\/studio\/asset-glb\/([\w-]+)$/);
  if (glbRoute) {
    const assetId = glbRoute[1];
    if (req.method === "POST") {
      try {
        return sendJson(res, 200, studioBundle.saveAssetGlb(assetId, await readBody(req, 26 * 1024 * 1024)));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const buf = studioBundle.getAssetGlb(assetId);
      if (!buf) return sendJson(res, 404, { error: "Custom GLB override not found." });
      res.writeHead(200, securityHeaders({ "Content-Type": "model/gltf-binary", "Content-Length": buf.length, "Cache-Control": "no-store" }));
      if (req.method === "HEAD") return res.end();
      return res.end(buf);
    }
    if (req.method === "DELETE") {
      studioBundle.deleteAssetGlb(assetId);
      return sendJson(res, 200, { ok: true, id: assetId });
    }
  }
  if (pathname === "/api/backups/export" && req.method === "GET") {
    const files = url.searchParams.get("files") === "1";
    return sendBackup(res, backup.exportBuffer({ files }), `friends-backup-${new Date().toISOString().slice(0, 10)}.json.gz`);
  }
  const saved = pathname.match(/^\/api\/backups\/([\w.-]+)\/download$/);
  if (saved && req.method === "GET") {
    try {
      return sendBackup(res, backup.read(saved[1]), saved[1]);
    } catch {
      return sendJson(res, 404, { error: "Backup not found." });
    }
  }

  if (pathname.startsWith("/api/")) {
    for (const [method, pattern, fn] of routes) {
      const match = pathname.match(pattern);
      if (match && req.method === method) {
        try {
          return sendJson(res, 200, await fn(req, match[1], url, match[2]));
        } catch (err) {
          return sendJson(res, err.http || 400, { error: err.message });
        }
      }
    }
    return sendJson(res, 404, { error: "Not found" });
  }

  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: "Method not allowed" });
  serveStatic(req, res, pathname);
}

function start(port = PORT, host = HOST, opts = {}) {
  serverRequiresAuth = opts.requireAuth ?? (!process.env.NODE_TEST_CONTEXT || process.env.FRIENDS_REQUIRE_AUTH === "1");
  allowedHosts = computeAllowedHosts(port, host);
  backup.schedule(settings.get);
  updates.schedule(settings.get);
  privacy.schedule(settings.get);
  hardware.get().catch(() => {}); // what this computer is, looked up once now so Settings and the missions know
  // Quiet conversations become memories, in the background (a local AI does it when there is one)
  episodes.schedule({ getBrain: () => brains.forTask(), getSettings: settings.get });
  // Reminders go off, and the morning briefing is made
  life.schedule();
  briefing.schedule(briefingReady);
  // Apps connected through MCP start in the background; they stop with Friends
  mcp.startAll();
  telegram.setHandlers({
    chat: (text, opts) => companion.reply(text, { ...opts, googleToken }),
    onPairingBurned: () => broadcast("telegram_pairing_invalidated", {}),
  });
  telegram.start();

  redditCompanion.setHandlers({
    chat: (text, opts) => companion.reply(text, { ...opts, googleToken }),
    missions: {
      start: (goal, opts) => missions.create(goal, opts),
      stopAll: () => missions.stopAll?.(),
    },
  });
  redditCompanion.start();

  // Unified Notification Router channels
  notifications.registerChannel("desktop", {
    send: async (item) => {
      if (nativeNotify) nativeNotify({ title: item.title, body: item.body, action: item.action });
      else if (!eventClients.size && process.platform === "linux") execFile("notify-send", ["--app-name=Friends", "-i", "friends", "--", item.title, item.body], () => {});
      return { ok: true };
    },
  });
  notifications.registerChannel("inapp", {
    send: async (item) => {
      push("notification", item);
      return { ok: true };
    },
  });
  notifications.registerChannel("telegram", {
    send: async (item) => {
      if (telegram.ready()) {
        await telegram.sendAlert(item.data?.telegramText || `${item.title}\n${item.body}`);
        return { ok: true };
      }
      return { ok: false, reason: "Telegram not ready" };
    },
  });
  notifications.registerChannel("reddit", {
    send: async (item) => {
      if (redditCompanion.ready()) {
        await redditCompanion.sendAlert(`${item.title}\n${item.body}`);
        return { ok: true };
      }
      return { ok: false, reason: "Reddit companion not ready" };
    },
  });
  notifications.init();

  // Reddit Watchers daemon
  redditWatcher.start(15);

  // The mission engine: it carries on after a restart, and runs its schedules and watches
  missions.init({
    push,
    notify: ({ event = "watch_alert", title, body, action }) => {
      notifications.dispatch(event, { title, body, action }, {
        channelOverrides: {
          telegram: false, // missions send their own rich interactive Telegram messages via telegram.onMissionEvent
          ...(settings.get().reddit?.notifyMissions === false ? { reddit: false } : {}),
        },
      });
    },
    telegram: { send: (text) => telegram.sendAlert(text), ready: () => telegram.ready(), event: (e) => telegram.onMissionEvent(e), alert: (text) => telegram.sendAlert(text) },
    googleToken,
  });
  process.once("exit", () => (mcp.stopAll(), telegram.stop(), redditWatcher.stop(), redditCompanion.stop(), notifications.stopDigestScheduler()));
  const connections = new Set();
  let isShuttingDown = false;

  const server = http.createServer((req, res) => {
    const startMs = performance.now();
    if (req.url.startsWith("/api/")) noteBrowser(req.headers["accept-language"]); // what "auto" means for the texts made here (say.js)
    res.on("finish", () => {
      logger.request(req, res, performance.now() - startMs);
    });

    handle(req, res).catch((err) => {
      logger.error("Unhandled error:", err);
      if (!res.headersSent) sendJson(res, 500, { error: err.message });
      else res.end();
    });
  });

  server.on("upgrade", (req, socket, head) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (pathname !== "/api/live" || !isTrustedUpgrade(req)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    if (serverRequiresAuth && !auth.validateSession(req)) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    live.handleUpgrade(req, socket, head);
  });

  server.on("connection", (conn) => {
    connections.add(conn);
    conn.on("close", () => connections.delete(conn));
  });

  server.listen(port, host, () => {
    const actualPort = server.address()?.port || port;
    allowedHosts = computeAllowedHosts(actualPort, host);
    const token = auth.getToken();
    logger.info(`Friends v${version} running at http://${host}:${actualPort}/#token=${token}`);
    logger.info(`Data folder: ${dataDir}`);
    logger.info(`Allowed hosts: ${allowedHosts.join(", ")}`);
  });

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      logger.error(`Port ${port} is already in use. Try: PORT=3001 npm start`);
    } else {
      logger.error("Server startup error:", err.message);
    }
    process.exit(1);
  });

  function gracefulShutdown(signal) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    logger.info(`Received ${signal}. Shutting down gracefully...`);
    mcp.stopAll();
    telegram.stop();
    redditCompanion.stop();
    redditWatcher.stop();
    notifications.stopDigestScheduler();

    server.close(() => {
      logger.info("Closed HTTP server. Exiting process.");
      process.exit(0);
    });

    const timeout = setTimeout(() => {
      logger.warn("Forcing shutdown after timeout with lingering connections.");
      for (const conn of connections) {
        conn.destroy();
      }
      process.exit(1);
    }, 5000);
    timeout.unref();
  }

  if (require.main === module) {
    process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
    process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  }

  return server;
}

if (require.main === module) start();

module.exports = { start, handle, computeAllowedHosts, setNativeNotify, setPower, setRequireAuthForTesting: (v) => (serverRequiresAuth = v) };
