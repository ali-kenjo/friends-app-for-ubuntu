// Local AI models, and anything else that speaks the OpenAI-compatible API:
// Ollama, LM Studio, llama.cpp (llama-server), vLLM, Jan, LocalAI, KoboldCpp,
// text-generation-webui... (open or closed source, on this computer, on your
// network, or anywhere you point it at). It offers the same functions as
// gemini.js, so the rest of the helper doesn't care which one answers.
//
// create({ baseUrl, speechUrl, speechModel, cloud, label, quirks }) → { listModels, checkModel,
//   streamChat, generateText, transcribe, speak }
// The API key is optional (most local servers have none) and is only ever
// sent to this brain's own address. With cloud set it's a service on the internet (OpenAI, Claude, Groq,
// OpenRouter…, see services.js) and the quirks say what that service needs (no temperature, a different name
// for the token limit, no tools, a fixed list of models). Whatever else a service refuses (a temperature, a
// token limit's name, a JSON mode) is learned from its answer once and left out afterwards.
const logger = require("./logger");
const voice = require("./voice");
const { say } = require("./say");

class LocalAiError extends Error {}

// Models in the list that can't chat
const NOT_CHAT = /embed|rerank|whisper|tts|stt|bge-|nomic-bert/i;
// A cloud service lists everything it has: pictures, speech, moderation too
const NOT_CHAT_CLOUD = /dall-e|moderation|davinci|babbage|-image|image-|realtime|transcribe|audio|search-preview|computer-use|sora|imagen|veo|guard/i;

// ---------- Messages ----------
// Gemini-shaped contents ({ role, parts }) → OpenAI messages. Same-role
// neighbours are merged, since some chat templates insist on alternation.
function toMessages(contents, system) {
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  for (const { role, parts = [] } of contents) {
    const content = [];
    for (const part of parts) {
      if (part.text) content.push({ type: "text", text: part.text });
      else if (part.inlineData?.mimeType?.startsWith("image/")) {
        content.push({ type: "image_url", image_url: { url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}` } });
      } else if (part.inlineData) {
        content.push({ type: "text", text: `[An attached ${part.inlineData.mimeType} file that this model can't read]` });
      }
    }
    if (!content.length) continue;
    const mapped = role === "model" ? "assistant" : "user";
    const last = messages.at(-1);
    if (last && last.role === mapped && mapped !== "system") {
      last.content = [...asParts(last.content), ...content];
    } else {
      messages.push({ role: mapped, content });
    }
  }
  // Plain text stays a string: every server takes that, not every one takes parts
  for (const m of messages) {
    if (Array.isArray(m.content) && m.content.every((c) => c.type === "text")) m.content = m.content.map((c) => c.text).join("\n\n");
  }
  return messages;
}

const asParts = (content) => (Array.isArray(content) ? content : [{ type: "text", text: content }]);

// Gemini tool declarations ("type": "STRING") → OpenAI tools
function lowerTypes(schema) {
  if (Array.isArray(schema)) return schema.map(lowerTypes);
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [key, value] of Object.entries(schema)) out[key] = key === "type" && typeof value === "string" ? value.toLowerCase() : lowerTypes(value);
  return out;
}

const toTools = (declarations) =>
  declarations.map((d) => ({ type: "function", function: { name: d.name, description: d.description, parameters: lowerTypes(d.parameters) } }));

// ---------- Reasoning models ----------
// Some models write their thinking as <think>…</think> inside the reply. It
// isn't part of the answer, so it's dropped as it streams.
class ThinkFilter {
  constructor() {
    this.buffer = "";
    this.thinking = false;
    this.emitted = false; // some non-whitespace text was already shown
  }

  // The longest ending of `text` that could still become `tag`
  static partial(text, tag) {
    for (let n = Math.min(tag.length - 1, text.length); n > 0; n--) if (tag.startsWith(text.slice(-n))) return n;
    return 0;
  }

  push(piece) {
    this.buffer += piece;
    let out = "";
    for (;;) {
      if (this.thinking) {
        const end = this.buffer.indexOf("</think>");
        if (end < 0) {
          this.buffer = this.buffer.slice(this.buffer.length - ThinkFilter.partial(this.buffer, "</think>"));
          return this.show(out);
        }
        this.buffer = this.buffer.slice(end + 8);
        if (!this.emitted && !out.trim()) this.buffer = this.buffer.replace(/^\s+/, ""); // the blank line after leading thoughts
        this.thinking = false;
      } else {
        const start = this.buffer.indexOf("<think>");
        if (start < 0) {
          const keep = ThinkFilter.partial(this.buffer, "<think>");
          out += this.buffer.slice(0, this.buffer.length - keep);
          this.buffer = this.buffer.slice(this.buffer.length - keep);
          return this.show(out);
        }
        out += this.buffer.slice(0, start);
        this.buffer = this.buffer.slice(start + 7);
        this.thinking = true;
      }
    }
  }

  show(text) {
    if (text && text.trim()) this.emitted = true;
    return text;
  }

  flush() {
    // If max_tokens cut off inside <think> and nothing visible was ever emitted, drop thoughts;
    // otherwise flush remaining buffered visible characters.
    const rest = this.thinking ? "" : this.buffer;
    this.buffer = "";
    this.thinking = false;
    return this.show(rest);
  }
}

const stripThinking = (text) => {
  const filter = new ThinkFilter();
  return (filter.push(text) + filter.flush()).trim();
};

// ---------- The connection ----------
function create({ baseUrl, speechUrl = "", speechModel = "", cloud = false, label = "", quirks = {} } = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const speechBase = String(speechUrl || "").replace(/\/+$/, "");
  const where = base.replace(/^https?:\/\//, "").replace(/\/v1$/, "");
  const who = label || where;
  const noTools = new Set(); // models that said they can't take tools: not asked again
  const learned = new Map(); // model → { drop: Set of body fields it refused, tokens: the name it wants for the token limit }

  const headers = (key, extra = {}) => ({ ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(quirks.headers || {}), ...extra });

  // What this service takes: the quirks, and what it has refused before
  function shape(body) {
    const out = { ...body };
    const l = learned.get(body.model);
    if (quirks.noTemperature) delete out.temperature;
    if (quirks.noTools) delete out.tools;
    const tokens = l?.tokens || quirks.tokensParam || "max_tokens";
    const given = out.max_tokens ?? out.max_completion_tokens;
    delete out.max_tokens;
    delete out.max_completion_tokens;
    if (given !== undefined) out[tokens] = given;
    for (const field of l?.drop || []) delete out[field];
    return out;
  }

  // The change that answers a 400 ("temperature isn't supported", "use max_completion_tokens"…), or null when there is none
  function adapt(body, detail) {
    const l = learned.get(body.model) || { drop: new Set(), tokens: "" };
    const text = String(detail || "");
    let changed = false;
    const drop = (field) => {
      if (body[field] !== undefined && !l.drop.has(field)) {
        l.drop.add(field);
        changed = true;
      }
    };
    if (/max_tokens/i.test(text) && /max_completion_tokens/i.test(text)) {
      const want = body.max_completion_tokens !== undefined ? "max_tokens" : "max_completion_tokens";
      if (l.tokens !== want && (body.max_tokens !== undefined || body.max_completion_tokens !== undefined)) {
        l.tokens = want;
        changed = true;
      }
    } else if (/max_tokens|max_completion_tokens/i.test(text)) drop(body.max_completion_tokens !== undefined ? "max_completion_tokens" : "max_tokens");
    if (/temperature/i.test(text)) drop("temperature");
    if (/top_p/i.test(text)) drop("top_p");
    if (/response_format|json_object|json mode/i.test(text)) drop("response_format");
    if (/\btools?\b|function/i.test(text) && body.tools) {
      noTools.add(body.model);
      drop("tools");
    }
    if (changed) learned.set(body.model, l);
    return changed;
  }

  async function toError(res, model) {
    let detail = "";
    try {
      const text = await res.text();
      try {
        const data = JSON.parse(text);
        detail = data.error?.message || data.error || data.message || "";
        if (typeof detail !== "string") detail = JSON.stringify(detail);
      } catch {
        detail = text.slice(0, 300);
      }
    } catch {}
    logger.warn(`AI ${where} answered ${res.status}: ${detail || res.statusText}`);
    let err;
    if (res.status === 401 || res.status === 403) err = new LocalAiError(cloud ? say("{who} didn't accept the API key. Check it in Settings → AI & privacy.", { who }) : say("This AI server wants an API key, or didn't accept yours. Check it in Settings → AI & privacy."));
    else if (res.status === 402 || (cloud && /insufficient|quota|billing|credit|balance/i.test(detail))) err = new LocalAiError(`${say("{who} says there's no credit or quota left on this key.", { who })} ${detail ? detail.slice(0, 160) : ""}`.trim());
    else if (res.status === 429) err = new LocalAiError(say("{who} is limiting requests right now (too many, or a daily limit). Wait a moment, or use another AI.", { who }));
    else if (res.status === 404 || /model .*(not found|does not exist)|not found, try pulling/i.test(detail)) {
      err = new LocalAiError(`${say("The model \"{model}\" isn't available on this AI server.", { model: model || "" })} ${/ollama|11434/i.test(where + detail) ? say("Get it with: ollama pull {model}", { model: model || "<model>" }) : say("Load it in the server, or pick another model in Settings → AI & privacy.")}`);
    } else if (/context|too long|too many tokens|exceeds/i.test(detail)) err = new LocalAiError(say("The conversation doesn't fit into the model's context window. Start a new chat, lower the context window in Settings → AI & privacy, or raise the context size in your AI server."));
    else if (res.status >= 500) err = new LocalAiError(say("The AI server had a problem: {detail}", { detail: detail || res.status }));
    else err = new LocalAiError(detail || say("The AI server returned an error ({status}).", { status: res.status }));
    err.status = res.status;
    err.detail = detail;
    err.retryable = res.status === 429 || res.status >= 500;
    return err;
  }

  async function request(url, options, model) {
    let res;
    try {
      res = await fetch(url, options);
    } catch (err) {
      if (err.name === "AbortError") throw err;
      if (err.name === "TimeoutError") throw Object.assign(new LocalAiError(cloud ? say("{who} didn't answer in time.", { who }) : say("The AI server at {where} didn't answer in time.", { where })), { retryable: true });
      throw Object.assign(new LocalAiError(cloud ? say("Couldn't reach {who}. Check your internet connection.", { who }) : say("Couldn't reach the AI server at {where}. Is it running?", { where })), { retryable: true });
    }
    if (!res.ok) throw await toError(res, model);
    return res;
  }

  const post = (path, key, body, signal, model) =>
    request(`${base}${path}`, { method: "POST", signal, headers: headers(key, { "Content-Type": "application/json" }), body: JSON.stringify(body) }, model);

  // A request that is shaped for this service; when it answers 400 about a field, that field is changed or left out
  // (and remembered for this model), and the request goes again: at most 4 times, each with something different
  async function postChat(key, body, signal) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await post("/chat/completions", key, shape(body), signal, body.model);
      } catch (err) {
        if (err.status === 400 && attempt < 4 && adapt(body, err.detail)) {
          logger.info(`${who} refused part of the request (${String(err.detail).slice(0, 100)}); trying again without it`);
          continue;
        }
        throw err;
      }
    }
  }

  async function listModels(key) {
    // A service with no list of its own: the models it is known to have (any other name can still be typed)
    if (quirks.staticModels) return [...quirks.staticModels];
    const res = await request(`${base}/models`, { headers: headers(key), signal: AbortSignal.timeout(15000) });
    const data = await res.json();
    const items = Array.isArray(data) ? data : data.data || data.models || [];
    const ids = items.map((m) => (typeof m === "string" ? m : m.id || m.name)).filter((id) => typeof id === "string" && id && !NOT_CHAT.test(id) && !(cloud && NOT_CHAT_CLOUD.test(id)));
    return cloud ? [...new Set(ids)].sort((a, b) => a.localeCompare(b)) : ids;
  }

  // A tiny real request, so a model that's listed but can't load is noticed
  async function checkModel({ key, model }) {
    await postChat(key, { model, messages: [{ role: "user", content: "Hi" }], max_tokens: 8, stream: false });
  }

  async function generateText({ key, model, system, prompt, temperature = 0.3, maxTokens, topP, signal, json = false }) {
    const messages = toMessages([{ role: "user", parts: [{ text: prompt }] }], system);
    const res = await postChat(key, { model, messages, temperature, stream: false, ...(maxTokens ? { max_tokens: maxTokens } : {}), ...(topP !== undefined ? { top_p: topP } : {}), ...(json ? { response_format: { type: "json_object" } } : {}) }, signal);
    const data = await res.json();
    return stripThinking(String(data.choices?.[0]?.message?.content || ""));
  }

  // Server-sent events: "data: {json}" lines, ended by "data: [DONE]". Returns
  // the tool calls the model made (if any) after streaming its text to onText.
  async function readStream(res, onText) {
    const decoder = new TextDecoder();
    const think = new ThinkFilter();
    const calls = [];
    let visibleText = "";
    let buffer = "";

    const handle = (line) => {
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") return;
      let chunk;
      try {
        chunk = JSON.parse(payload);
      } catch {
        return;
      }
      if (chunk.error) throw new LocalAiError(chunk.error.message || String(chunk.error));
      const delta = chunk.choices?.[0]?.delta;
      if (!delta) return;
      if (typeof delta.content === "string" && delta.content) {
        const visible = think.push(delta.content);
        if (visible) {
          visibleText += visible;
          onText(visible);
        }
      }
      for (const call of delta.tool_calls || []) {
        const at = call.index ?? calls.length;
        const slot = (calls[at] ||= { id: "", name: "", arguments: "" });
        if (call.id) slot.id = call.id;
        if (call.function?.name) slot.name += call.function.name;
        if (call.function?.arguments) slot.arguments += call.function.arguments;
      }
    };

    for await (const bytes of res.body) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      lines.forEach(handle);
    }
    buffer += decoder.decode();
    if (buffer) handle(buffer);
    const rest = think.flush();
    if (rest) {
      visibleText += rest;
      onText(rest);
    }
    return { calls: calls.filter((c) => c && c.name), text: visibleText };
  }

  // Streams a reply and runs tool calls, like gemini.streamChat: at most 8
  // rounds, plus up to 4 in which only free tools (the robot's) were called.
  async function streamChat({ key, model, contents, system, temperature, maxTokens, topP, tools = [], runTool, isFreeTool = () => false, signal, onText }) {
    const messages = toMessages(contents, system);
    let rounds = 0;
    let freeRounds = 0;
    let free = false;
    for (;;) {
      if (free ? ++freeRounds > 4 : ++rounds > 8) return;
      const body = { model, messages, stream: true };
      if (temperature !== undefined) body.temperature = temperature;
      if (maxTokens) body.max_tokens = maxTokens;
      if (topP !== undefined) body.top_p = topP;
      if (tools.length && !noTools.has(model) && !quirks.noTools) body.tools = toTools(tools);

      const { calls, text } = await readStream(await postChat(key, body, signal), onText);
      if (!calls.length) return;

      const withIds = calls.map((c, i) => ({ ...c, id: c.id || `call_${rounds}_${freeRounds}_${i}` }));
      messages.push({
        role: "assistant",
        content: text || null,
        tool_calls: withIds.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments || "{}" } })),
      });
      for (const call of withIds) {
        let args = {};
        try {
          args = JSON.parse(call.arguments || "{}") || {};
          // Small models fill optional parameters with null or "null"; that means "not given"
          for (const [k, v] of Object.entries(args)) if (v === null || typeof v === "string" && /^(null|none|undefined|n\/a)$/i.test(v.trim())) delete args[k];
        } catch {}
        const result = await runTool(call.name, args);
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
      }
      free = withIds.every((c) => isFreeTool(c.name));
    }
  }

  // Where speech goes: a speech server set for this brain (Voice in its settings),
  // else Friends' own local voice (see voice.js) when it's installed
  async function speechTarget() {
    if (speechBase) return { base: speechBase, own: false };
    const own = await voice.ensure();
    return own ? { base: own, own: true } : null;
  }

  const noVoice = () => say("Listening needs local voice. Set it up in Settings → AI & privacy (Local voice), or fill in a speech server under Voice in this brain's settings. You can also use a Gemini brain for voice.");

  // Speech to text: POST /audio/transcriptions, as OpenAI, LocalAI, speaches and Whisper servers offer it
  async function transcribe({ key, audio }) {
    const target = await speechTarget();
    if (!target) throw new LocalAiError(noVoice());
    const form = new FormData();
    form.append("file", new Blob([Buffer.from(audio, "base64")], { type: "audio/wav" }), "speech.wav");
    form.append("model", speechModel || (target.own ? "whisper" : "whisper-1"));
    form.append("response_format", "json");
    // Never forward the brain's API key to Friends' own local voice daemon
    const speechKey = target.own ? "" : key;
    const res = await request(`${target.base}/audio/transcriptions`, { method: "POST", headers: headers(speechKey), body: form }, speechModel);
    const data = await res.json().catch(() => ({}));
    return String(data.text || "").trim();
  }

  // Text to speech, with a configured OpenAI-compatible speech server or Friends' own local voice.
  async function speak({ key, text, voice: wanted, gender } = {}) {
    if (speechBase) {
      const res = await request(`${speechBase}/audio/speech`, {
        method: "POST",
        headers: headers(key, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          model: speechModel || "tts-1",
          input: text,
          voice: wanted || (gender === "male" ? "onyx" : "nova"),
          response_format: "wav",
        }),
      });
      return Buffer.from(await res.arrayBuffer());
    }
    const own = await voice.ensure();
    if (!own) throw new LocalAiError("NO_TTS");
    const res = await request(`${own}/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Piper has a female and a male voice per language: the character's gender picks one
      body: JSON.stringify({ input: text, voice: gender === "male" || (!gender && wanted === "Charon") ? "male" : "female" }),
    });
    return Buffer.from(await res.arrayBuffer());
  }

  return { name: cloud ? "cloud" : "local", listModels, checkModel, generateText, streamChat, transcribe, speak };
}

// "http://localhost:11434" → "http://localhost:11434/v1" (what most servers expect)
// For Ollama's own API (protocol "ollama") the address has no /v1: "http://localhost:11434"
function normalizeUrl(value, { required = true, protocol = "openai" } = {}) {
  const text = String(value || "").trim();
  if (!text) {
    if (required) throw new Error(say("Enter the address of your AI server, e.g. http://127.0.0.1:11434/v1"));
    return "";
  }
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    throw new Error(say("\"{text}\" isn't a valid address.", { text }));
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error(say("The address must start with http:// or https://"));
  if (url.username || url.password) throw new Error(say("Put the API key in the key field, not in the address."));
  let pathname = url.pathname.replace(/\/+$/, "");
  if (protocol === "ollama") return `${url.origin}${pathname.replace(/\/(v1|api)$/, "")}`;
  if (!pathname) pathname = "/v1";
  return `${url.origin}${pathname}`;
}

// The address of a cloud service as it is: https (or loopback in tests/tunnels), no key in it, no /v1 added
function cloudUrl(value) {
  const text = String(value || "").trim();
  if (!text) throw new Error(say("Enter the address of the service, e.g. https://api.example.com/v1"));
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error(say("\"{text}\" isn't a valid address.", { text }));
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new Error(say("The address must start with https://"));
  }
  if (url.username || url.password) throw new Error(say("Put the API key in the key field, not in the address."));
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

module.exports = { create, normalizeUrl, cloudUrl, toMessages, toTools, lowerTypes, ThinkFilter, stripThinking, LocalAiError };
