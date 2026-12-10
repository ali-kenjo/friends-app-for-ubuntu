// Gemini Live: real-time voice conversations (https://ai.google.dev/gemini-api/docs/live).
// The page streams your microphone to /api/live over a WebSocket. This helper
// keeps the API key, talks to Gemini Live, runs the AI's tools, saves every
// turn to the chat, and sends the AI's voice back as it arrives.
//
// Page → helper: {type:"start", chatId, brainId, googleAccessToken, robot} first
//   (robot: true when the robot body is on screen); then binary 16 kHz 16-bit
//   mono PCM (your voice), {type:"text", text}, {type:"audio-end"} (mic
//   paused), {type:"confirm", id, allow}, {type:"robot", on} (the robot body
//   appeared or went away: the AI gets or loses its robot tools), {type:"on-air", on}
//   (co-host mode), {type:"note", text} (the app tells the AI something, e.g. a reminder),
//   {type:"echo"} (what Gemini just "heard" was the AI's own voice coming back: that turn isn't saved),
//   {type:"mute", on} (the mic is muted: nothing of it is sent, and nothing is sent to end your turn),
//   {type:"style", style} (Settings → Voice → Conversation style changed: the session is resumed with it)
//   "start" also carries style, so a change that isn't saved yet counts
// Helper → page: {type:"ready", model, robotTools}; binary 16-bit mono PCM (the AI's voice,
//   24 kHz unless {type:"audio-format", rate} says otherwise);
//   {type:"transcript", role:"user"|"model", text} (pieces as they come),
//   {type:"interrupted"}, {type:"turn-complete"}, {type:"chat", id, title},
//   {type:"activity", text}, {type:"draft", draft}, {type:"confirm", id, summary, details},
//   {type:"robot", mood} or {type:"robot", gesture} (the AI moved its robot body),
//   {type:"reconnecting"}, {type:"resumed"}, {type:"error", error}
const crypto = require("crypto");
const { WebSocketServer, WebSocket } = require("ws");
const logger = require("./logger");
const brains = require("./brains");
const chats = require("./chats");
const settings = require("./settings");
const tools = require("./tools");
const roomTools = require("./room-tools");
const prompt = require("./prompt");
const redact = require("./redact");
const gemini = require("./gemini");
const summary = require("./summary");
const characters = require("./characters");
const roleData = require("../src/js/robot/roles.mjs");
const voiceStyle = require("./voice-style");
const whiteboard = require("./whiteboard");
const whiteboardTools = require("./whiteboard-tools");
const roomContext = require("./core/ai/room-context");
const voiceAdapter = require("./core/ai/voice-adapter");
const { transcriptDelta, key: words } = require("./transcript");

const UPSTREAM = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const MIC_TYPE = "audio/pcm;rate=16000";
const HISTORY = 30; // latest messages a new session gets as text
const EARLY_AUDIO = 50; // mic chunks (~2 s) kept while Gemini is still connecting
const RECONNECTS = 3; // tries in a row before giving up
const NEW_CHAT_TITLE = "Voice conversation";
const GREET_HOLD_MS = 4000; // the mic stays unheard this long at most while it says hello
const REFRESH_WAIT_MS = 2500; // a changed room or board: how long after the last change the AI's picture of it is renewed
const REFRESH_GAP_MS = 30000; // and not more often than this
// Called mid-sentence, a tool makes Gemini Live start its answer over and say it all again in the same turn (a known
// Live bug, whatever the tool's answer). The robot's face, arms and gaze already follow its words on the page
// (robot/director.mjs), so these three aren't offered in Live; going places and using things still are.
const LIVE_LEFT_OUT = new Set(["robot_mood", "robot_gesture", "robot_look_at"]);
const REPEAT_MIN = 4; // letters said before a tool call for a repeat to be watched for
const REPEAT_SURE = 10; // letters of the same words again that make it a repeat
const REPEAT_HOLD_MS = 1500; // its voice is held back at most this long while that's not clear yet
const REPEAT_DROP_MS = 3000; // and dropped at most this long without a word of transcript

// Tests point this at a fake Gemini
const upstreamUrl = () => process.env.FRIENDS_LIVE_UPSTREAM || UPSTREAM;

const toBuffer = (data) => (Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data));
const newTurn = () => ({ user: "", model: "", activity: [], drafts: [], echo: false });

// Why a Live connection failed, in words a person can act on
function liveError(reason) {
  if (reason === "NO_BRAIN") return reason;
  if (reason === "LIVE_NEEDS_GEMINI") return "Live voice needs a Gemini brain. With another AI, Studio voice is used.";
  if (/api key|api_key|permission|unauthori[sz]ed|401|403/i.test(reason)) return "Gemini Live didn't accept your API key.";
  if (/quota|exhausted|rate limit|429/i.test(reason)) return "Gemini Live's quota is used up for now.";
  if (/model|not found|not supported|unsupported|404/i.test(reason)) return "Your key can't use a Gemini Live model.";
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network/i.test(reason)) return "Couldn't reach Gemini Live. Check your internet connection.";
  return `Gemini Live stopped (${reason.slice(0, 160)}).`;
}

class LiveSession {
  constructor(client) {
    this.client = client;
    this.upstream = null;
    this.ready = false; // the current Gemini connection finished its setup
    this.everReady = false;
    this.started = false;
    this.closed = false;
    this.brain = null;
    this.chatId = null;
    this.models = [];
    this.modelIndex = 0;
    this.system = null; // kept for reconnects, so a resumed session sees the same instructions
    this.handle = null; // Gemini's session resumption handle
    this.reconnects = 0;
    this.goingAway = false;
    this.lastError = "";
    this.rate = 24000;
    this.earlyAudio = [];
    this.earlyText = []; // typed before Gemini was ready
    this.micHeld = false; // while it says hello your mic isn't sent: a rustle would "interrupt" the greeting, and it would say it again
    this.micTimer = null;
    this.muted = false;
    this.style = null; // the conversation style the page asked for; else the one in the settings
    this.turn = newTurn();
    this.repeat = null; // a repeat being watched for (see watchRepeat)
    this.turns = 0;
    this.toolsRunning = 0;
    this.confirmations = new Map(); // id → answer(allowed)
    this.cancelled = new Set(); // tool call ids Gemini gave up on
    this.toolChain = Promise.resolve();
    this.boardNote = { timer: null, last: 0, tries: 0 }; // telling it that you changed the whiteboard (only when it may remark on it)
    this.onBoardOps = (event) => this.boardChanged(event);
    whiteboard.events.on("ops", this.onBoardOps);
    // What the AI knows of the room and the board is renewed between turns, without a word to it (see refreshContext)
    this.refresh = { timer: null, last: 0 };
    // The room itself changed (you moved things, or picked another room). How the robot is right now (where it
    // wandered, what it looks at, its mood) changes every few seconds and isn't sent at all: each note is a turn
    // Gemini answers out loud, so the robot would comment on its own wandering and keep talking while you're quiet.
    // The next connection's setup has it (setup() adds the room as it is then).
    this.onRoomChange = (_latest, kind) => {
      if (kind === "room") this.roomChanged();
    };
    roomContext.on("change", this.onRoomChange);

    client.on("message", (data, isBinary) => this.fromPage(data, isBinary));
    client.on("close", () => this.close());
    client.on("error", () => this.close());
  }

  // ---------- The page ----------
  toPage(event) {
    if (this.client.readyState === WebSocket.OPEN) this.client.send(JSON.stringify(event));
  }

  fromPage(data, isBinary) {
    if (isBinary) {
      if (!this.started || this.muted) return;
      const chunk = toBuffer(data);
      if (this.micHeld) return;
      if (this.adapter) {
        this.adapter.sendAudio(chunk);
        return;
      }
      if (this.ready) this.toGemini({ realtimeInput: { audio: { data: chunk.toString("base64"), mimeType: MIC_TYPE } } });
      else if (this.earlyAudio.length < EARLY_AUDIO) this.earlyAudio.push(chunk);
      return;
    }
    let msg;
    try {
      msg = JSON.parse(toBuffer(data).toString("utf8"));
    } catch {
      return;
    }
    if (msg.type === "start" && !this.started) this.start(msg);
    else if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) this.sendText(msg.text.trim().slice(0, 8000));
    else if (msg.type === "audio-end") this.adapter ? this.adapter.endAudio() : this.toGemini({ realtimeInput: { audioStreamEnd: true } });
    else if (msg.type === "interrupt") this.adapter?.interrupt();
    else if (msg.type === "room_context" && msg.context) this.updateRoomContext(msg.context);
    else if (msg.type === "mute") this.muted = msg.on === true;
    else if (msg.type === "style") this.setStyle(msg.style);
    else if (msg.type === "confirm") this.confirmations.get(msg.id)?.(roomTools.confirmAnswer(msg.allow, msg.approved));
    else if (msg.type === "robot") this.setRobot(msg.on === true);
    else if (msg.type === "on-air") this.setOnAir(msg.on === true);
    else if (msg.type === "role") this.sendRoleNote();
    else if (msg.type === "doc") this.setDoc(msg.doc || { name: msg.name, content: msg.content });
    else if (msg.type === "echo") this.turn.echo = true;
    // The page did a quick command itself (voice/quick.js): a robot tool call for the same thing right after it is
    // answered without doing it twice
    else if (msg.type === "handled" && typeof msg.intent === "string") this.handled = { intent: msg.intent.slice(0, 40), at: Date.now() };
    // Something the app tells the AI (a reminder went off): it says it, and it isn't saved as yours
    else if (msg.type === "note" && typeof msg.text === "string" && msg.text.trim() && this.ready) {
      const noteText = msg.text.trim().slice(0, 1000);
      if (this.adapter) {
        const isCloudAdapter = this.providerId && this.providerId !== "text-sandbox";
        this.adapter.sendText(isCloudAdapter ? this.scrub(noteText) : noteText);
      } else {
        this.toGemini({ realtimeInput: { text: this.scrub(prompt.appNote(this.settings || settings.get(), noteText)) } });
      }
    }
  }

  // How the robot is now, from the page (where, doing, posture): the registry says when it changed
  updateRoomContext(ctx) {
    roomContext.update(ctx);
  }

  // Between turns: nothing is being said, heard or done
  idle() {
    return this.ready && !this.turn.model && !this.turn.user && !this.toolsRunning;
  }

  roomChanged() {
    if (this.closed || !this.robot) return;
    if (this.adapter) {
      // The other services take the room as a silent item (it starts no answer); a few seconds after the last change
      clearTimeout(this.refresh.timer);
      this.refresh.timer = setTimeout(() => !this.closed && this.adapter?.sendRoomContext(roomContext.get()), REFRESH_WAIT_MS);
      this.refresh.timer.unref?.();
      return;
    }
    this.refreshContext();
  }

  // The room or the board changed: the AI gets the new picture of it without being told about it. With Gemini Live
  // every text it is sent is a turn it answers out loud, however it's worded, so the session is resumed with a new
  // setup instead (which describes the room and the board as they are now), quietly and between turns, like a
  // changed conversation style. A few seconds after the last change, and at most every half a minute.
  refreshContext() {
    if (this.closed || this.adapter || !this.everReady) return;
    clearTimeout(this.refresh.timer);
    const wait = Math.max(REFRESH_WAIT_MS, this.refresh.last + REFRESH_GAP_MS - Date.now());
    this.refresh.timer = setTimeout(() => {
      if (this.closed) return;
      // Reconnecting already: the new connection's setup has it
      if (!this.ready) return;
      this.refresh.last = Date.now();
      this.switchSetup = true; // in the middle of a turn: done when it ends (onContent)
      if (this.idle()) this.reconnect({ quiet: true });
    }, wait);
    this.refresh.timer.unref?.();
  }

  // The person changed what the robot is to them (a teacher, a coach…) while talking: the AI is told what that means now.
  // (A session built later starts from the new role by itself.)
  sendRoleNote() {
    if (!this.ready) return;
    const current = settings.get();
    this.settings = current;
    this.system = null;
    const user = prompt.userName(current);
    const section = roleData.promptSection(current.roles, user).filter(Boolean).join("\n").slice(0, 3500);
    const text = section
      ? `${user} just changed what you are to them. From now on, until they change it again:\n${this.scrub(section)}`
      : `${user} took your special role away: you are simply their companion again.`;
    const notePayload = prompt.appNote(current, text);
    if (this.adapter) {
      const isCloudAdapter = this.providerId && this.providerId !== "text-sandbox";
      this.adapter.sendText(isCloudAdapter ? this.scrub(notePayload) : notePayload);
      return;
    }
    this.toGemini({ realtimeInput: { text: notePayload } });
  }

  // Active grounding document for voice discussion / acting
  setDoc(doc) {
    this.doc = doc && doc.content ? doc : null;
    if (this.adapter) return;
    this.system = null;
    if (this.everReady) {
      this.switchSetup = true;
      if (this.ready && !this.turn.model && !this.turn.user && !this.toolsRunning) this.reconnect({ quiet: true });
    }
  }

  // The conversation style changed (it sets the pauses Gemini waits and what it's told about
  // when to talk): resumed with a new setup between turns, like the robot and co-host mode
  setStyle(style) {
    if (!this.started || !voiceStyle.STYLES.includes(style) || style === this.style) return;
    this.style = style;
    if (this.adapter || !this.everReady) return;
    this.system = null;
    this.switchSetup = true;
    if (this.ready && !this.turn.model && !this.turn.user && !this.toolsRunning) this.reconnect({ quiet: true });
  }

  // Co-host mode went on or off (filming, recording, or the On air button).
  // What the AI may say and use changes, so the session is resumed with a new
  // setup between turns, the same way as for the robot.
  setOnAir(on) {
    if (!this.started || on === this.onAir) return;
    this.onAir = on;
    if (this.adapter || !this.everReady) return;
    this.system = null; // rebuilt for the new mode
    this.switchSetup = true;
    if (this.ready && !this.turn.model && !this.turn.user && !this.toolsRunning) this.reconnect({ quiet: true });
  }

  // The robot body appeared or went away (e.g. the Robot style was picked after
  // voice mode opened). Its tools are part of the session's setup, so the
  // session is resumed with a new setup, between turns so nothing is cut off.
  setRobot(on) {
    if (!this.started || on === this.robot) return;
    this.robot = on;
    if (this.adapter) return;
    const model = this.models[this.modelIndex];
    if (!this.everReady || !gemini.liveAsyncTools(model) || on === this.robotTools) return;
    this.switchSetup = true;
    if (this.ready && !this.turn.model && !this.turn.user && !this.toolsRunning) this.reconnect({ quiet: true });
  }

  async start({ chatId, brainId, googleAccessToken, robot, onAir, doc, style, provider }) {
    this.started = true;
    this.style = voiceStyle.STYLES.includes(style) ? style : null;
    this.robot = robot === true;
    this.onAir = onAir === true;
    this.doc = doc && doc.content ? doc : null;
    this.googleAccessToken = typeof googleAccessToken === "string" ? googleAccessToken : null;
    this.pageToken = Boolean(this.googleAccessToken); // otherwise the one Friends keeps (renewed per tool call)
    const currentSettings = settings.get();
    this.settings = currentSettings;
    const chosenProvider = provider || currentSettings.aiVoice?.provider || "gemini-live";
    this.providerId = chosenProvider;
    if (chatId) {
      try {
        chats.get(chatId);
        this.chatId = chatId;
      } catch {} // deleted meanwhile: a new chat starts with the first turn
    }

    if (chosenProvider !== "gemini-live") {
      return this.startAdapterSession(chosenProvider, currentSettings);
    }

    try {
      this.brain = brains.getForChat(Number(brainId) || null);
    } catch (err) {
      return this.fail(err.message);
    }
    if (!this.brain) {
      const v1Key = voiceAdapter.resolveProviderKey("gemini-live", currentSettings);
      if (v1Key) this.brain = { provider: "gemini", key: v1Key };
    }
    if (!this.brain) return this.fail("NO_BRAIN");
    if (this.brain.provider !== "gemini") return this.fail("LIVE_NEEDS_GEMINI");
    const extendedThinking = currentSettings.aiVoice?.extendedThinking === true;
    this.models = await gemini.liveModels(this.brain.key, { extendedThinking });
    if (!this.closed) this.connect();
  }

  async startAdapterSession(providerId, current) {
    const withTools = this.robot;
    const isCloudAdapter = providerId !== "text-sandbox";
    this.withhold = isCloudAdapter && current.privacy?.shareMemoryWithCloud === false;
    this.offered = tools.declarations(current, { voice: true, robot: withTools, nonBlocking: true, onAir: this.onAir, live: false, withhold: this.withhold, source: "voice" });
    this.robotTools = this.offered.some((t) => tools.isRobotTool(t.name));
    const apiKey = voiceAdapter.resolveProviderKey(providerId, current);
    const av = current.aiVoice || {};
    const rawSys = prompt.build(current, { voice: true, live: true, toolsOffered: this.offered, onAir: this.onAir, chatId: this.chatId, doc: this.doc, style: this.currentStyle(), withhold: this.withhold });
    const sys = isCloudAdapter ? this.scrub(rawSys) : rawSys;

    try {
      this.adapter = voiceAdapter.createAdapter(providerId, {
        settings: current,
        apiKey,
        model: av.openaiModel,
        voiceName: av.openaiVoice,
        vadThreshold: av.vadThreshold,
        systemPrompt: sys,
        tools: this.offered,
      });
    } catch (err) {
      this.toPage({ type: "error", error: String(err?.message || err) });
      this.client.close();
      return;
    }

    this.adapter.on("ready", ({ model }) => {
      this.ready = true;
      this.everReady = true;
      this.toPage({ type: "ready", provider: providerId, model: model || providerId, robotTools: this.robotTools });
    });
    this.adapter.on("audio_format", ({ rate }) => this.toPage({ type: "audio-format", rate }));
    this.adapter.on("audio", (pcm) => {
      if (this.client.readyState === WebSocket.OPEN) this.client.send(pcm, { binary: true });
    });
    this.adapter.on("transcript", ({ role, text, delta }) => {
      // Only what's new (see transcript.js)
      const fresh = transcriptDelta(role === "user" ? this.turn.user : this.turn.model, text);
      if (!fresh) return;
      if (role === "user") {
        this.turn.user += (this.turn.user ? " " : "") + fresh;
      } else if (delta) {
        this.turn.model += fresh;
      } else {
        this.turn.model += (this.turn.model && !/\s$/.test(this.turn.model) && !/^\s/.test(fresh) ? " " : "") + fresh;
      }
      this.toPage({ type: "transcript", role, text: fresh });
    });
    this.adapter.on("interaction_status", ({ status }) => this.toPage({ type: "interaction_status", status }));
    this.adapter.on("interrupted", () => {
      this.toPage({ type: "interrupted" });
      this.finishTurn();
    });
    this.adapter.on("turn_complete", () => {
      this.finishTurn();
      this.toPage({ type: "turn-complete" });
    });
    this.adapter.on("tool_calls", (calls) => {
      for (const call of calls) {
        this.toolChain = this.toolChain.then(() => this.runOneAdapterTool(call)).catch(() => {});
      }
    });
    this.adapter.on("error", (err) => this.toPage({ type: "error", error: String(err?.message || err) }));

    try {
      await this.adapter.start();
    } catch (err) {
      this.toPage({ type: "error", error: String(err?.message || err) });
      this.client.close();
    }
  }

  async runOneAdapterTool(call) {
    if (this.closed || !this.adapter) return;
    const isCloudAdapter = this.providerId && this.providerId !== "text-sandbox";
    const result = await tools.run(call.name, call.args || {}, {
      settings: this.settings || settings.get(),
      userText: this.userText(),
      declined: (this.declined ||= new Set()),
      onScreen: this.robot === true,
      source: "voice",
      onAir: this.onAir,
      withhold: this.withhold === true,
      googleAccessToken: null,
      confirm: (s, d) => this.confirm(s, d),
      onActivity: (text) => {
        this.turn.activity.push(text);
        this.toPage({ type: "activity", text });
      },
      onDraft: (draft) => {
        this.turn.drafts.push(draft);
        this.toPage({ type: "draft", draft });
      },
      onRobot: (event) => this.toPage({ type: "robot", ...event }),
      onWhiteboard: (event) => this.toPage({ type: "whiteboard", ...event }),
    });
    this.adapter.sendToolResult(call.id, call.name, isCloudAdapter ? this.scrub(result) : result);
  }

  // Typed in voice mode: Gemini answers it like something you said
  sendText(text) {
    if (this.adapter) {
      this.turn.user += (this.turn.user ? " " : "") + text;
      const isCloudAdapter = this.providerId && this.providerId !== "text-sandbox";
      this.adapter.sendText(isCloudAdapter ? this.scrub(text) : text);
      return;
    }
    if (!this.ready) {
      if (this.earlyText.length < 5) this.earlyText.push(text);
      return;
    }
    this.turn.user += (this.turn.user ? " " : "") + text;
    this.toGemini({ realtimeInput: { text: this.scrub(text) } });
  }

  fail(reason) {
    this.toPage({ type: "error", error: liveError(reason) });
    this.client.close();
  }

  // ---------- Gemini ----------
  toGemini(msg) {
    if (this.ready && this.upstream?.readyState === WebSocket.OPEN) this.upstream.send(JSON.stringify(msg));
  }

  connect() {
    if (this.closed || this.adapter || !this.brain) return;
    const model = this.models[this.modelIndex];
    const upstream = new WebSocket(upstreamUrl(), { headers: { "x-goog-api-key": this.brain.key } });
    this.upstream = upstream;
    this.ready = false;
    this.lastError = "";
    upstream.on("open", () => upstream.send(JSON.stringify({ setup: this.setup(model) })));
    upstream.on("message", (data) => this.upstream === upstream && this.fromGemini(data, model));
    upstream.on("error", (err) => {
      this.lastError = err.message;
      logger.debug("Gemini Live connection error:", err.message);
    });
    upstream.on("close", (code, reason) => this.upstream === upstream && this.upstreamClosed(code, String(reason || "")));
  }

  currentStyle() {
    return voiceStyle.styleOf(this.style || (this.settings || settings.get()).voice?.style);
  }

  setup(model) {
    const current = settings.get();
    this.settings = current;
    // The robot's tools only on models that keep talking while they're
    // answered; the others would pause mid-sentence (see gemini.liveAsyncTools).
    // There, the robot follows the captions instead.
    const robotTools = this.robot && gemini.liveAsyncTools(model);
    // Live is Gemini, a cloud AI: what the person keeps from cloud AIs (Settings → Privacy) stays out of it too
    this.withhold = current.privacy?.shareMemoryWithCloud === false;
    this.offered = tools.declarations(current, { voice: true, robot: robotTools, nonBlocking: true, onAir: this.onAir, live: true, withhold: this.withhold, source: "voice" }).filter((t) => !LIVE_LEFT_OUT.has(t.name));
    this.robotTools = this.offered.some((t) => tools.isRobotTool(t.name));
    if (!this.system || this.systemRobot !== this.robotTools) {
      this.systemRobot = this.robotTools;
      let chat = null;
      if (this.chatId) {
        try {
          chat = chats.get(this.chatId);
        } catch {}
      }
      this.system = prompt.build(current, {
        voice: true,
        live: true,
        toolsOffered: this.offered,
        summary: chat?.summary?.text,
        history: chat ? chat.messages.slice(summary.windowStart(chat, HISTORY)) : [],
        onAir: this.onAir,
        chatId: this.chatId,
        doc: this.doc,
        style: this.currentStyle(),
        withhold: this.withhold,
      });
    }
    // The whiteboard as it is at this moment (new on every connection; changes after that arrive as quiet notes)
    const board = this.offered.some((t) => t.name.startsWith("whiteboard_")) ? whiteboardTools.awareness(current, { source: "voice", user: prompt.userName(current), withhold: this.withhold, maxChars: 3000 }) : null;
    const boardBlock = board ? `${board.text ? `\n\n## The board right now (as of this connection)\n${board.text}` : ""}${board.sources ? `\n\n${board.sources}` : ""}` : "";
    const toolList = [];
    if (current.aiControl?.searchGrounding !== false) toolList.push({ googleSearch: {} });
    if (this.offered.length) toolList.push({ functionDeclarations: this.offered });
    return {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        // Lowest latency for normal; extended-thinking takes thinkingConfig cleanly
        ...(gemini.liveSupportsThinking(model)
          ? { thinkingConfig: { thinkingLevel: "medium" } }
          : /^gemini-3\.1-flash-live/.test(model)
            ? { thinkingConfig: { thinkingLevel: "minimal" } }
            : {}),
        temperature: prompt.temperature(current),
        // The active character's voice (a session keeps the voice it started with)
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: (this.voiceName ||= current.aiVoice?.geminiVoice || characters.voiceOf(characters.active(current)).name) } } },
      },
      systemInstruction: {
        parts: [
          {
            text: this.scrub(
              this.system +
                boardBlock +
                (current.aiVoice?.systemPersona ? `\n\n## Custom Personality\n${current.aiVoice.systemPersona}` : "") +
                (this.robot ? ((block) => (block ? `\n\n${block}` : ""))(roomContext.formatPromptBlock(undefined, { settings: current })) : "")
            ),
          },
        ],
      },
      tools: toolList,
      // Patience before answering, so a pause to think doesn't end your turn: how much
      // depends on the conversation style (voice-style.js). Every ms is added to each answer's delay.
      realtimeInputConfig: { automaticActivityDetection: voiceStyle.detection(this.currentStyle(), model) },
      ...(voiceStyle.proactive(this.currentStyle(), model) ? { proactivity: { proactiveAudio: true } } : {}),
      // Long conversations: older context is compressed instead of the session ending
      contextWindowCompression: { slidingWindow: {} },
      sessionResumption: this.handle ? { handle: this.handle } : {},
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    };
  }

  fromGemini(data, model) {
    let msg;
    try {
      msg = JSON.parse(toBuffer(data).toString("utf8"));
    } catch {
      return;
    }
    const status = msg.interactionStatus || msg.serverContent?.interactionStatus;
    if (status === "IN_PROGRESS" || status === "IDLE") this.toPage({ type: "interaction_status", status });
    if (msg.setupComplete) this.onReady(model);
    if (msg.serverContent) this.onContent(msg.serverContent);
    if (msg.toolCall?.functionCalls?.length) this.onToolCall(msg.toolCall.functionCalls);
    for (const id of msg.toolCallCancellation?.ids || []) this.cancelled.add(id);
    const update = msg.sessionResumptionUpdate;
    if (update?.newHandle && update.resumable !== false) this.handle = update.newHandle;
    if (msg.goAway) this.onGoAway();
  }

  onReady(model) {
    const first = !this.everReady;
    this.ready = true;
    this.everReady = true;
    this.reconnects = 0;
    this.goingAway = false;
    gemini.preferLiveModel(this.brain.key, model);
    if (first) {
      this.toPage({ type: "ready", model, robotTools: this.robotTools });
      if ((this.settings || settings.get()).companion?.greeting !== false) this.greet();
    } else {
      this.toPage({ type: "resumed" });
    }
    // What the mic heard while connecting is sent, unless it's about to say hello: then it's old news,
    // and it would only make Gemini think you cut the greeting off
    const early = this.earlyAudio.splice(0);
    if (!this.micHeld && !this.muted) for (const chunk of early) this.toGemini({ realtimeInput: { audio: { data: chunk.toString("base64"), mimeType: MIC_TYPE } } });
    for (const text of this.earlyText.splice(0)) this.sendText(text);
  }

  // It speaks first, like someone picking up. The note is from the app, and
  // isn't saved: only what you say (transcribed) or type counts as yours.
  greet() {
    this.holdMic();
    const text = prompt.greeting(this.settings || settings.get(), { chatId: this.chatId, onAir: this.onAir, withhold: this.withhold });
    this.toGemini({ realtimeInput: { text: this.scrub(text) } });
  }

  // Your mic isn't sent until its voice is on its way (then the page holds the mic itself while
  // it plays and lets you cut in), or a few seconds have passed
  holdMic() {
    this.micHeld = true;
    clearTimeout(this.micTimer);
    this.micTimer = setTimeout(() => this.releaseMic(), GREET_HOLD_MS);
  }

  releaseMic() {
    clearTimeout(this.micTimer);
    this.micHeld = false;
  }

  onContent(content) {
    // Only what's new: some models send a turn's whole transcript again at the end (see transcript.js)
    const heard = transcriptDelta(this.turn.user, content.inputTranscription?.text);
    if (heard) {
      this.turn.user += heard;
      this.toPage({ type: "transcript", role: "user", text: heard });
    }
    for (const part of content.modelTurn?.parts || []) {
      const audio = part.inlineData;
      if (!audio?.data || (audio.mimeType && !audio.mimeType.startsWith("audio/"))) continue;
      const rate = Number(/rate=(\d+)/.exec(audio.mimeType || "")?.[1]) || 24000;
      if (rate !== this.rate) {
        this.rate = rate;
        this.toPage({ type: "audio-format", rate });
      }
      if (this.micHeld) this.releaseMic();
      this.sendVoice(Buffer.from(audio.data, "base64"));
    }
    const piece = content.outputTranscription?.text;
    if (piece) this.repeat ? this.repeatText(piece) : this.sayText(piece);
    if (content.interrupted) {
      this.endRepeat(false);
      this.releaseMic();
      this.toPage({ type: "interrupted" });
      this.finishTurn();
    }
    if (content.turnComplete) {
      this.endRepeat(true);
      this.releaseMic();
      this.finishTurn();
      this.toPage({ type: "turn-complete" });
      if (this.goingAway) this.reconnect();
      else if (this.switchSetup && !this.toolsRunning) this.reconnect({ quiet: true });
    }
  }

  // Its voice to the page (held back or dropped while a repeat is watched for)
  sendVoice(chunk) {
    if (this.repeat) {
      if (!this.repeat.dropping) this.repeat.held.push(chunk);
      return;
    }
    if (this.client.readyState === WebSocket.OPEN) this.client.send(chunk, { binary: true });
  }

  // What it says, to the turn and the captions: only what's new (see transcript.js)
  sayText(text) {
    const said = transcriptDelta(this.turn.model, text);
    if (!said) return;
    this.turn.model += said;
    this.toPage({ type: "transcript", role: "model", text: said });
  }

  // A tool call in the middle of an answer: what it says next is compared with what it said before. While it's the
  // same words again, neither its voice nor its words go on; something else, and what was held back is sent after all.
  watchRepeat() {
    if (this.repeat || words(this.turn.model).length < REPEAT_MIN) return;
    this.repeat = { before: this.turn.model, after: "", pending: "", held: [], dropping: false, timer: null };
    this.repeatTimer();
  }

  repeatTimer() {
    const r = this.repeat;
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this.endRepeat(!r.dropping), r.dropping ? REPEAT_DROP_MS : REPEAT_HOLD_MS);
    r.timer.unref?.();
  }

  // release: what was held back (not yet known to be a repeat) is sent
  endRepeat(release) {
    const r = this.repeat;
    if (!r) return;
    this.repeat = null;
    clearTimeout(r.timer);
    if (!release || r.dropping) return;
    for (const chunk of r.held) this.sendVoice(chunk);
    if (r.pending) this.sayText(r.pending);
  }

  repeatText(piece) {
    const r = this.repeat;
    r.after += piece;
    const before = words(r.before);
    const after = words(r.after);
    if (before.startsWith(after)) {
      // The same words again, so far
      if (!r.dropping && after.length >= Math.min(before.length, REPEAT_SURE)) {
        r.dropping = true;
        r.held = [];
        r.pending = "";
      }
      if (!r.dropping) r.pending += piece;
      if (r.dropping && after.length === before.length) return this.endRepeat(false); // all of it again: what follows is new
      return this.repeatTimer();
    }
    if (r.dropping) {
      // All of it again and then something new, or it changed course midway: only what's new goes on
      const fresh = after.startsWith(before) ? transcriptDelta(r.before, r.after) : piece;
      this.endRepeat(false);
      return this.sayText(fresh);
    }
    // Not a repeat
    r.pending += piece;
    this.endRepeat(true);
  }

  // Saves the turn (what you said, what it said, what it did) to the chat
  finishTurn() {
    const turn = this.turn;
    this.turn = newTurn();
    // An echo of its own voice: neither that nor its answer to it is part of the conversation
    const user = turn.echo ? "" : turn.user.replace(/\s+/g, " ").trim();
    if (user) this.lastUserText = user; // a tool call that comes after the turn still knows what you asked for
    const model = turn.echo ? "" : turn.model.replace(/\s+/g, " ").trim();
    if (!user && !model && !turn.activity.length && !turn.drafts.length) return;

    let chat = null;
    if (this.chatId) {
      try {
        chat = chats.get(this.chatId);
      } catch {}
    }
    if (!chat) {
      chat = chats.create(user || turn.drafts[0]?.title || NEW_CHAT_TITLE);
      this.chatId = chat.id;
      this.toPage({ type: "chat", id: chat.id, title: chat.title });
    } else if (chat.title === NEW_CHAT_TITLE && user) {
      // Started with its greeting: name the chat after the first thing you said
      chat.title = chats.titleFrom(user);
      this.toPage({ type: "chat", id: chat.id, title: chat.title });
    }
    const at = Date.now();
    if (user) chat.messages.push({ role: "user", text: user, at, voice: true });
    if (model || turn.activity.length || turn.drafts.length) {
      const message = { role: "model", text: model, at, voice: true, by: (this.settings || settings.get()).characters.active };
      if (turn.activity.length) message.activity = turn.activity;
      if (turn.drafts.length) message.drafts = turn.drafts;
      chat.messages.push(message);
    }
    chats.save(chat);
    if (++this.turns % 10 === 0) this.summarize();
  }

  summarize() {
    if (!this.chatId) return;
    const taskBrain = brains.forTask() || this.brain;
    if (!taskBrain) return;
    const cur = this.settings || settings.get();
    if (taskBrain.kind === "cloud" && cur.privacy?.shareMemoryWithCloud === false) return;
    summary.update(this.chatId, { api: taskBrain.api || gemini, key: taskBrain.key, model: taskBrain.model || gemini.TASK_MODEL, window: HISTORY }).catch((err) => logger.debug("Summary skipped:", err.message));
  }

  // ---------- Tools ----------
  // Robot moves are answered at once, never behind a slower tool (a file
  // waiting for your OK); everything else runs in order.
  onToolCall(calls) {
    this.watchRepeat();
    const robotCalls = calls.filter((c) => tools.isRobotTool(c.name));
    const rest = calls.filter((c) => !tools.isRobotTool(c.name));
    if (robotCalls.length) this.answerRobot(robotCalls);
    if (rest.length) this.toolChain = this.toolChain.then(() => this.runTools(rest)).catch((err) => logger.warn("Live tool error:", err.message));
  }

  // Shows the move on the page and answers "SILENT": Gemini takes note and
  // carries on talking, without a new turn about it
  // A robot tool call for what the page just did from a quick command (within 8 s): already done
  alreadyHandled(name) {
    const h = this.handled;
    if (!h || Date.now() - h.at > 8000) return false;
    const intent = h.intent;
    const tool = { robot_go_to: ["robot.go", "robot.come", "robot.home", "robot.charge"], robot_posture: ["robot.sit", "robot.charge"], robot_look_at: ["gaze.me", "gaze.at", "gaze.dir"] }[name] || [];
    return tool.includes(intent);
  }

  answerRobot(calls) {
    const functionResponses = calls.map((call) => {
      let response;
      if (this.alreadyHandled(call.name)) {
        response = { ok: true, note: "The app already did this when the user said it.", scheduling: "SILENT" };
        return call.id ? { id: call.id, name: call.name, response } : { name: call.name, response };
      }
      try {
        if (!tools.robotAllowed(this.settings || settings.get(), call.name)) throw new Error("The user doesn't let you use that part of your body. Leave it be.");
        this.toPage({ type: "robot", ...tools.robotEvent(call.name, call.args || {}, this.settings || settings.get()) });
        response = { ok: true, scheduling: "SILENT" };
      } catch (err) {
        response = { error: err.message, scheduling: "SILENT" };
      }
      return call.id ? { id: call.id, name: call.name, response } : { name: call.name, response };
    });
    this.toGemini({ toolResponse: { functionResponses } });
  }

  async runTools(calls) {
    this.toolsRunning++;
    const functionResponses = [];
    try {
      if (!this.pageToken) this.googleAccessToken = await require("./google").token().catch(() => null);
      for (const call of calls) {
        if (this.cancelled.has(call.id)) continue;
        const result = await tools.run(call.name, call.args || {}, this.toolContext());
        if (this.cancelled.has(call.id) || this.closed) continue;
        const response = { name: call.name, response: this.scrub(result) };
        if (call.id) response.id = call.id;
        functionResponses.push(response);
      }
    } finally {
      this.toolsRunning--;
    }
    if (functionResponses.length) this.toGemini({ toolResponse: { functionResponses } });
  }

  // What you said last (this turn's words, or the turn before when it has ended): room changes check that
  // you asked for them yourself (server/room-tools.js)
  userText() {
    return (this.turn.echo ? "" : this.turn.user.trim()) || this.lastUserText || "";
  }

  toolContext() {
    return {
      settings: this.settings || settings.get(),
      userText: this.userText(),
      declined: (this.declined ||= new Set()),
      onScreen: this.robot === true,
      source: "voice",
      batch: `live-${this.turns}`,
      withhold: this.withhold === true,
      googleAccessToken: this.googleAccessToken,
      confirm: (summaryText, details) => this.confirm(summaryText, details),
      onActivity: (line) => {
        this.turn.activity.push(line);
        this.toPage({ type: "activity", text: line });
      },
      onDraft: (draft) => {
        this.turn.drafts.push(draft);
        this.toPage({ type: "draft", draft });
      },
      onRobot: (event) => this.toPage({ type: "robot", ...event }),
      onWhiteboard: (event) => this.toPage({ type: "whiteboard", ...event }),
    };
  }

  // Asks you on the page (Allow / Deny); no answer in 5 minutes counts as no
  confirm(summaryText, details) {
    const id = crypto.randomUUID();
    this.toPage({ type: "confirm", id, summary: summaryText, details });
    return new Promise((resolve) => {
      const finish = (allowed) => {
        clearTimeout(timer);
        this.confirmations.delete(id);
        resolve(allowed);
      };
      const timer = setTimeout(() => finish(false), 5 * 60 * 1000);
      this.confirmations.set(id, finish);
    });
  }

  // Live is a cloud AI: what Settings → AI & privacy hides from cloud AIs is swapped out of what it is told and of what
  // its tools bring back (a key typed on the whiteboard, a card number in a note)
  scrub(value) {
    const options = (this.settings || settings.get()).privacy?.redact;
    return redact.active(options) ? redact.redactDeep(value, options) : value;
  }

  // ---------- The whiteboard ----------
  // You changed the shared board while talking: after you pause, the AI is told quietly (it may stay silent about it).
  // What it did itself isn't news to it.
  boardChanged(event) {
    if (this.closed || event.actor === "ai" || !this.ready) return;
    const cur = this.settings || settings.get();
    const wb = cur.whiteboard || {};
    if (wb.awareness === "off" || wb.awareness === "onRequest" || !whiteboardTools.permitted(cur, { source: "voice" }) || this.withhold) return;
    try {
      if (whiteboard.current().id !== event.boardId) return;
    } catch {
      return;
    }
    // Unless it may remark on your changes (Settings → Whiteboard → Comments on what I draw: "Now and then"), it isn't told
    // about them out loud: a note would be a turn it answers. Its picture of the board is renewed quietly instead.
    if (wb.reactToEdits !== "comment" || this.adapter) return this.refreshContext();
    this.boardNote.tries = 0;
    clearTimeout(this.boardNote.timer);
    this.boardNote.timer = setTimeout(() => this.sendBoardNote(), 2500);
    this.boardNote.timer.unref?.();
  }

  sendBoardNote() {
    if (this.closed || !this.ready) return;
    const cur = this.settings || settings.get();
    const gap = cur.whiteboard?.reactToEdits === "comment" ? 8000 : 20000;
    // Not while it is talking, while you are speaking, or just after the last note: try again shortly
    if (this.turn.model || this.turn.user || this.toolsRunning || Date.now() - this.boardNote.last < gap) {
      if (++this.boardNote.tries <= 4) {
        this.boardNote.timer = setTimeout(() => this.sendBoardNote(), 3500);
        this.boardNote.timer.unref?.();
      }
      return;
    }
    let doc;
    try {
      doc = whiteboard.current();
    } catch {
      return;
    }
    const user = prompt.userName(cur);
    const d = whiteboard.describeFor(doc.id, { user, maxChars: 1500, markSeen: true });
    if (!d.changes) return;
    this.boardNote.last = Date.now();
    const lines = d.text.split("\n").filter((l) => l.startsWith("Changes since") || /\b(is looking|has selected)\b/.test(l));
    this.toGemini({
      realtimeInput: {
        text: this.scrub(`(App note, not from ${user}: ${user} just changed the shared whiteboard. ${lines.join(" ")} You may add one short, natural remark if it adds something. If you have nothing to say, say nothing at all.)`),
      },
    });
  }

  // ---------- Staying connected ----------
  // Gemini ends each connection after about 10 minutes and warns first.
  // Switch between turns, so nothing is cut off; the session continues.
  onGoAway() {
    this.goingAway = true;
    if (!this.turn.model && !this.turn.user && !this.toolsRunning) this.reconnect();
  }

  // quiet: a planned switch (see setRobot), not worth a "Reconnecting…" note
  reconnect({ quiet = false } = {}) {
    if (this.closed || this.adapter || !this.brain) return;
    this.endRepeat(false);
    const old = this.upstream;
    this.upstream = null; // its close event is ignored from here on
    this.ready = false;
    this.goingAway = false;
    this.switchSetup = false;
    if (old) {
      old.removeAllListeners();
      old.on("error", () => {});
      old.close();
    }
    if (!quiet) this.toPage({ type: "reconnecting" });
    this.connect();
  }

  upstreamClosed(code, reason) {
    const wasReady = this.ready;
    this.upstream = null;
    this.ready = false;
    if (this.closed) return;
    const why = reason || this.lastError || `code ${code}`;
    logger.warn(`Gemini Live connection closed (${this.models[this.modelIndex]}): ${why}`);

    if (!this.everReady) {
      // The first setup failed: try the next model when it was about the model
      // Another Live model has its own quota, so a used-up one isn't the end
      const quota = /quota|exhausted|rate limit|429/i.test(why);
      if (quota) gemini.markExhausted(this.brain.key, this.models[this.modelIndex], null, 30 * 60 * 1000);
      if ((quota || /model|not found|not supported|unsupported/i.test(why)) && this.modelIndex < this.models.length - 1) {
        this.modelIndex++;
        return this.connect();
      }
      return this.fail(why);
    }
    // What was said so far is kept; the new connection starts a new turn instead of
    // adding the rest of an answer that Gemini will not finish to this one
    this.endRepeat(false);
    this.finishTurn();
    if (this.reconnects++ >= RECONNECTS) return this.fail(why);
    if (!wasReady && this.handle) {
      // Resuming didn't work: a fresh session that gets the chat so far as text
      this.handle = null;
      this.system = null;
    }
    this.toPage({ type: "reconnecting" });
    this.connect();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.endRepeat(false);
    clearTimeout(this.micTimer);
    clearTimeout(this.boardNote.timer);
    whiteboard.events.off("ops", this.onBoardOps);
    clearTimeout(this.refresh.timer);
    roomContext.off("change", this.onRoomChange);
    this.adapter?.stop().catch(() => {});
    this.adapter = null;
    this.finishTurn();
    for (const answer of [...this.confirmations.values()]) answer(false);
    const upstream = this.upstream;
    this.upstream = null;
    if (upstream) {
      upstream.removeAllListeners();
      upstream.on("error", () => {});
      upstream.close();
    }
    if (this.turns) this.summarize();
  }
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

// Takes over an HTTP upgrade request for /api/live (already checked by server.js)
function handleUpgrade(req, socket, head) {
  wss.handleUpgrade(req, socket, head, (client) => new LiveSession(client));
}

module.exports = { handleUpgrade, liveError, LiveSession };
