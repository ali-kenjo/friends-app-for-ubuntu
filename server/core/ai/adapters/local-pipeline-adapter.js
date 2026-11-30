// ---------- Local / OpenAI-Compatible Pipeline Adapter ----------
// Modular 100% local voice & tool pipeline:
//   PCM16 VAD -> Local STT (Faster-Whisper / Whisper.cpp HTTP) ->
//   OpenAI-compatible LLM (Ollama localhost:11434 / LM Studio / vLLM / LocalAI with tools) ->
//   Local TTS (Piper / Kokoro / system fallback).
const { VoiceProviderAdapter, detectLocalEndpoints } = require("../voice-adapter");
const roomContext = require("../room-context");
const openai = require("../../../openai");
const voice = require("../../../voice");

function computeRms(pcmBuffer) {
  if (!pcmBuffer || pcmBuffer.length < 2) return 0;
  let sum = 0;
  const count = Math.floor(pcmBuffer.length / 2);
  for (let i = 0; i < count; i++) {
    const sample = pcmBuffer.readInt16LE(i * 2) / 32768;
    sum += sample * sample;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

function pcmToWav(pcmBuffer, sampleRate = 16000) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function parseWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.subarray(0, 4).toString("ascii") !== "RIFF" || buf.subarray(8, 12).toString("ascii") !== "WAVE") {
    return { pcm: buf, sampleRate: 22050 };
  }
  let sampleRate = 22050;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.subarray(offset, offset + 4).toString("ascii");
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 16 <= buf.length) {
      sampleRate = buf.readUInt32LE(offset + 12) || 22050;
    } else if (id === "data") {
      const start = offset + 8;
      const end = size > 0 && start + size <= buf.length ? start + size : buf.length;
      return { pcm: buf.subarray(start, end), sampleRate };
    }
    if (size < 0) break;
    offset += 8 + size + (size % 2);
  }
  return { pcm: buf.subarray(44), sampleRate };
}

class LocalPipelineAdapter extends VoiceProviderAdapter {
  constructor(options = {}) {
    super("local-pipeline", options);
    const av = options.settings?.aiVoice || {};
    this.sttUrl = options.sttUrl || av.localSttUrl || "http://127.0.0.1:18492/v1/audio/transcriptions";
    this.llmUrl = options.llmUrl || av.localLlmUrl || "http://127.0.0.1:11434/v1/chat/completions";
    this.llmModel = options.model || av.localLlmModel || "llama3.2";
    this.ttsEngine = options.ttsEngine || av.localTtsEngine || "piper";
    this.ttsUrl = options.ttsUrl || av.localTtsUrl || "http://127.0.0.1:18492/v1/audio/speech";
    this.vadThreshold = Number(options.vadThreshold || av.vadThreshold || 0.035);
    this.systemPrompt = options.systemPrompt || "";
    this.tools = Array.isArray(options.tools) ? options.tools : [];

    this.speechChunks = [];
    this.speaking = false;
    this.silenceMs = 0;
    this.abortCtrl = null;
    this.history = [];
    this.latestRoomCtx = roomContext.get();
    this.sampleRate = 22050;
    this.pendingTools = null;
  }

  async start() {
    await super.start();
    try {
      const detected = await detectLocalEndpoints();
      const firstLlm = detected.find((d) => ["ollama", "lmstudio", "vllm", "localai"].includes(d.id));
      if (firstLlm && !this.options.llmUrl && !this.options.settings?.aiVoice?.localLlmUrl) {
        this.llmUrl = firstLlm.endpoint;
        if (firstLlm.models?.length && !this.llmModel) this.llmModel = firstLlm.models[0];
      }
    } catch {}
    this.emit("audio_format", { rate: this.sampleRate });
    this.emit("ready", { provider: this.id, model: this.llmModel, endpoint: this.llmUrl });
  }

  sendRoomContext(contextSummary) {
    this.latestRoomCtx = contextSummary || roomContext.get();
  }

  sendAudio(pcmBuffer) {
    if (this.closed) return;
    const buf = Buffer.from(pcmBuffer);
    const rms = computeRms(buf);
    if (rms >= this.vadThreshold) {
      if (!this.speaking) {
        this.speaking = true;
        if (this.interactionStatus === "IN_PROGRESS") this.interrupt();
      }
      this.silenceMs = 0;
      this.speechChunks.push(buf);
    } else if (this.speaking) {
      this.speechChunks.push(buf);
      this.silenceMs += Math.round((buf.length / 2 / 16000) * 1000);
      if (this.silenceMs >= 650) {
        this.endAudio();
      }
    }
  }

  endAudio() {
    if (!this.speechChunks.length) return;
    const audio = Buffer.concat(this.speechChunks.splice(0));
    this.speaking = false;
    this.silenceMs = 0;
    if (audio.length < 3200) return; // ignore tiny clicks < 100ms
    this.processVoiceUtterance(audio).catch((err) => this.emit("error", err));
  }

  async transcribeWav(wavBuffer, endpoint) {
    const form = new FormData();
    form.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "speech.wav");
    form.append("model", "whisper");
    form.append("response_format", "json");
    const res = await fetch(endpoint, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return "";
    const data = await res.json().catch(() => ({}));
    return String(data.text || "").trim();
  }

  async processVoiceUtterance(pcm16) {
    this.setInteractionStatus("IN_PROGRESS");
    const wav = pcmToWav(pcm16, 16000);
    let text = "";
    try {
      text = await this.transcribeWav(wav, this.sttUrl);
    } catch {}
    if (!text) {
      try {
        const ownBase = await voice.ensure();
        if (ownBase) text = await this.transcribeWav(wav, `${ownBase}/audio/transcriptions`);
      } catch {}
    }
    if (!text) {
      this.setInteractionStatus("IDLE");
      return;
    }
    this.emit("transcript", { role: "user", text });
    await this.runLlmTurn(text);
  }

  async sendText(text) {
    const clean = String(text || "").trim();
    if (!clean || this.closed) return;
    this.setInteractionStatus("IN_PROGRESS");
    await this.runLlmTurn(clean);
  }

  trimHistory() {
    while (this.history.length > 24) {
      const nextUserIdx = this.history.findIndex((m, idx) => idx > 0 && m.role === "user");
      if (nextUserIdx <= 0) break;
      this.history = this.history.slice(nextUserIdx);
    }
  }

  async runLlmTurn(userText) {
    this.abortCtrl?.abort();
    const ctrl = new AbortController();
    this.abortCtrl = ctrl;

    this.history.push({ role: "user", content: userText });
    this.trimHistory();

    const persona = this.options.settings?.aiVoice?.systemPersona
      ? `\n\n${this.options.settings.aiVoice.systemPersona}`
      : "";
    const systemMsg = {
      role: "system",
      content: `${this.systemPrompt}${persona}\n\n${roomContext.formatPromptBlock(this.latestRoomCtx, { settings: this.options.settings })}`.trim(),
    };

    try {
      for (let round = 0; round < 5 && !this.closed && !ctrl.signal.aborted; round++) {
        const payload = {
          model: this.llmModel,
          messages: [systemMsg, ...this.history],
          ...(this.tools.length ? { tools: openai.toTools(this.tools), tool_choice: "auto" } : {}),
          stream: false,
        };
        const res = await fetch(this.llmUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          throw new Error(`Local LLM endpoint returned HTTP ${res.status}`);
        }
        const data = await res.json();
        const msg = data.choices?.[0]?.message || data.message || {};
        const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        const replyText = openai.stripThinking(String(msg.content || ""));

        if (calls.length) {
          const parsedCalls = calls.map((c, idx) => {
            let args = c.function?.arguments;
            if (typeof args === "string") {
              try {
                args = JSON.parse(args);
              } catch {
                args = {};
              }
            }
            return {
              id: c.id || `local-${Date.now()}-${round}-${idx}`,
              name: c.function?.name || c.name,
              args: args || {},
            };
          });
          this.history.push({
            role: "assistant",
            content: replyText || null,
            tool_calls: parsedCalls.map((c) => ({
              id: c.id,
              type: "function",
              function: { name: c.name, arguments: JSON.stringify(c.args || {}) },
            })),
          });
          if (replyText) {
            this.emit("transcript", { role: "model", text: replyText });
            await this.speakText(replyText);
          }
          await new Promise((resolve) => {
            const expected = new Set(parsedCalls.map((c) => c.id));
            const timer = setTimeout(resolve, 30000);
            timer.unref?.();
            this.pendingTools = {
              expected,
              done: () => {
                clearTimeout(timer);
                this.pendingTools = null;
                resolve();
              },
            };
            this.emit("tool_calls", parsedCalls);
          });
          continue;
        }

        if (replyText) {
          this.history.push({ role: "assistant", content: replyText });
          this.emit("transcript", { role: "model", text: replyText });
          await this.speakText(replyText);
        }
        break;
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        this.emit("error", err);
      }
    } finally {
      if (this.abortCtrl === ctrl) {
        this.setInteractionStatus("IDLE");
        this.emit("turn_complete");
      }
    }
  }

  async sendToolResult(callId, name, result) {
    this.history.push({
      role: "tool",
      tool_call_id: callId,
      name,
      content: JSON.stringify(result),
    });
    if (this.pendingTools) {
      this.pendingTools.expected.delete(callId);
      if (this.pendingTools.expected.size === 0) {
        this.pendingTools.done();
      }
    }
  }

  emitWavBuffer(buf) {
    const { pcm, sampleRate } = parseWav(buf);
    if (sampleRate && sampleRate !== this.sampleRate) {
      this.sampleRate = sampleRate;
      this.emit("audio_format", { rate: sampleRate });
    }
    this.emit("audio", pcm);
  }

  async speakText(text) {
    if (!text || this.closed) return;
    const signal = this.abortCtrl?.signal || AbortSignal.timeout(12000);
    // Try configured local TTS HTTP endpoint first
    try {
      const res = await fetch(this.ttsUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: text, text, voice: "female", engine: this.ttsEngine }),
        signal,
      });
      if (res.ok) {
        this.emitWavBuffer(Buffer.from(await res.arrayBuffer()));
        return;
      }
    } catch {}

    // Fallback to Friends' built-in voice/server.py if installed
    try {
      const ownBase = await voice.ensure();
      if (ownBase) {
        const res = await fetch(`${ownBase}/audio/speech`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input: text, voice: "female" }),
          signal,
        });
        if (res.ok) {
          this.emitWavBuffer(Buffer.from(await res.arrayBuffer()));
        }
      }
    } catch {}
  }

  interrupt() {
    this.abortCtrl?.abort();
    if (this.pendingTools) this.pendingTools.done();
    this.speechChunks.length = 0;
    this.speaking = false;
    super.interrupt();
  }
}

module.exports = LocalPipelineAdapter;
