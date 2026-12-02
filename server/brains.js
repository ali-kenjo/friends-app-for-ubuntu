// Saved cloud AI brains, stored as brains.json in Friends' data folder.
// The API keys themselves are kept in the system keyring (see keys.js).
//
// A brain is one cloud AI Friends can use: a provider (providers.js: "gemini" for Google's API,
// "openai" for any cloud service with the OpenAI-style API), a model, and what that needs (a key,
// an address). It can have its own settings (params: temperature, the longest reply, a daily limit…).
const fs = require("fs");
const path = require("path");
const { dataDir, writeJson } = require("./config");
const gemini = require("./gemini");
const openai = require("./openai");
const providers = require("./providers");
const services = require("./services");
const keys = require("./keys");
const settings = require("./settings");
const usage = require("./usage");
const wrapper = require("./ai-wrapper");
const { say } = require("./say");

const PROVIDERS = new Proxy({}, { get: (_, name) => providers.has(name), has: (_, name) => providers.has(name) });

function apiFor(brain) {
  return providers.create(brain);
}

// A service of your own address may have no key; all known cloud services require one
const needsKey = (brain) => brain.service !== "custom";
const keyFor = (brain) => (needsKey(brain) ? keys.getKey(brain.id, { provider: brain.provider }) : keys.getOptionalKey(brain.id));
const file = path.join(dataDir, "brains.json");

let state = null;

function load() {
  if (state) return state;
  try {
    state = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    state = { brains: [], defaultBrainId: null, nextId: 1 };
  }
  // Drop any legacy non-cloud brains cleanly so old data folders keep working
  if (Array.isArray(state.brains)) {
    state.brains = state.brains.filter((b) => providers.has(b.provider));
    if (state.defaultBrainId && !state.brains.some((b) => b.id === state.defaultBrainId)) {
      state.defaultBrainId = state.brains[0]?.id ?? null;
    }
  } else {
    state.brains = [];
  }
  if (state.brains.length === 0 && process.env.GEMINI_API_KEY) {
    state.brains = [
      {
        id: 1,
        enabled: true,
        provider: "gemini",
        name: "Gemini",
        model: "gemini-3.8-flash",
        keyHint: "env",
      },
    ];
    state.defaultBrainId = 1;
    state.nextId = 2;
    persist();
  }
  return state;
}

function persist() {
  writeJson(file, state);
}

const kindOf = (b) => providers.kindOf(b.provider);

function publicState() {
  const { brains, defaultBrainId } = load();
  return { brains: brains.map((b) => ({ ...b, kind: kindOf(b) })), defaultBrainId };
}

function find(id) {
  const brain = load().brains.find((b) => b.id === id);
  if (!brain) throw new Error(say("That AI brain no longer exists."));
  return brain;
}

// Prefer the newest stable Flash model for Gemini (e.g. gemini-2.5-flash); for the others the first the service lists
function pickDefaultModel(models, provider = "gemini") {
  if (provider !== "gemini") return models[0];
  const version = (m) => parseFloat(m.match(/^gemini-([\d.]+)/)?.[1] || 0);
  const flash = models.filter((m) => /^gemini-[\d.]+-flash$/.test(m)).sort((a, b) => version(b) - version(a));
  return flash[0] || models[0];
}

// ---------- What a brain needs, checked ----------
// A cloud service of the OpenAI kind: which one (services.js), and its address (the service's, unless it is your own)
function serviceFields({ service, baseUrl }) {
  const entry = services.cloud(service);
  if (!entry || entry.native) throw new Error(say("That cloud service isn't known. Pick one from the list, or \"Any other service\" and give its address."));
  const address = entry.custom ? baseUrl : baseUrl || entry.baseUrl;
  return { service: entry.id, baseUrl: openai.cloudUrl(address) };
}

function providerFields(provider, input, existing = {}) {
  if (provider === "openai") return serviceFields({ service: input.service ?? existing.service, baseUrl: input.baseUrl ?? existing.baseUrl });
  return {};
}

// The settings of one AI (Settings → Your AIs → edit): only what differs from the defaults is kept
function cleanParams(input = {}) {
  const out = {};
  const number = (value, lo, hi) => {
    const n = Number(value);
    return value !== "" && value !== null && value !== undefined && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : undefined;
  };
  const temperature = number(input.temperature, 0, 2);
  if (temperature !== undefined) out.temperature = Math.round(temperature * 100) / 100;
  const maxTokens = number(input.maxTokens, 0, 200000);
  if (maxTokens) out.maxTokens = Math.round(maxTokens);
  const topP = number(input.topP, 0, 1);
  if (topP) out.topP = Math.round(topP * 100) / 100;
  const timeout = number(input.timeoutSeconds, 0, 3600);
  if (timeout) out.timeoutSeconds = Math.round(timeout);
  const limit = number(input.dailyLimit, 0, 1000000);
  if (limit) out.dailyLimit = Math.round(limit);
  const prefix = String(input.systemPrefix || "").trim().slice(0, 2000);
  if (prefix) out.systemPrefix = prefix;
  if (input.tools === "off") out.tools = "off";
  if (input.vision === "yes" || input.vision === "no") out.vision = input.vision;
  return out;
}

const cleanNote = (note) => String(note || "").trim().slice(0, 300);

function defaultName(provider, fields) {
  if (provider === "gemini") return "Gemini";
  if (provider === "openai") return services.cloud(fields.service)?.label || "Cloud AI";
  return "Cloud AI";
}

// ---------- Asking about models ----------
async function listModels({ id, key, provider = "gemini", baseUrl, service }) {
  key = typeof key === "string" ? key.trim() : "";
  if (id) {
    const brain = find(Number(id));
    return apiFor(brain).listModels(key || keyFor(brain));
  }
  if (!PROVIDERS[provider]) throw new Error(say("That kind of AI isn't supported."));
  if (provider === "gemini" && !key) return [];
  if (provider === "openai" && !key && services.cloud(service)?.models !== "static" && service !== "custom" && service !== "openrouter") return [];
  const fields = providerFields(provider, { baseUrl, service });
  return apiFor({ provider, ...fields }).listModels(key);
}

// ---------- Saving ----------
async function saveBrain(opts, internal = {}) {
  let { id, provider, name, model, key, baseUrl, service, params, note } = opts || {};
  key = typeof key === "string" ? key.trim() : key;
  id = id ? Number(id) : id;
  if (!PROVIDERS[provider]) throw new Error(say("That kind of AI isn't supported."));
  const existing = id ? find(id) : null;
  if (existing && existing.provider !== provider) throw new Error(say("A brain can't change its provider. Add a new one instead."));
  const extra = providerFields(provider, { baseUrl, service }, existing || {});
  const target = { provider, ...extra };
  const plainKey = key || (existing && keyFor(existing)) || "";
  const keyless = extra.service === "custom";
  if (!keyless && !plainKey) throw new Error(say("Paste an API key first."));

  const api = internal.api || apiFor(target);
  let models = internal.models;
  if (!Array.isArray(models)) {
    models = [];
    try {
      models = await api.listModels(plainKey);
    } catch (err) {
      if (!keyless || !model) throw err;
    }
  }
  if (!model) {
    model = pickDefaultModel(models, provider);
    if (!model) throw new Error(say("This AI service returned no models. Enter a model name manually."));
  }
  // A service with a fixed list of models still takes a name you type (it may have newer ones)
  const typed = services.cloud(extra.service)?.models === "static";
  if (models.length && !typed && !models.includes(model)) {
    throw new Error(say("The model \"{model}\" isn't available with this key.", { model }));
  }
  await api.checkModel({ key: plainKey, model });

  const s = load();
  const brainId = existing ? existing.id : s.nextId;
  const fields = { provider, name: name || existing?.name || defaultName(provider, extra), model, ...extra };
  if (params !== undefined) fields.params = cleanParams(params);
  if (note !== undefined) fields.note = cleanNote(note);
  if (key) {
    keys.setKey(brainId, key);
    fields.keyHint = key.slice(-4);
  }

  if (existing) {
    Object.assign(existing, fields);
    if (fields.params && !Object.keys(fields.params).length) delete existing.params;
  } else {
    s.nextId++;
    const brain = { id: brainId, enabled: true, ...fields };
    if (brain.params && !Object.keys(brain.params).length) delete brain.params;
    s.brains.push(brain);
    if (!s.defaultBrainId) s.defaultBrainId = brainId;
  }
  if (!internal.deferPersist) persist();
  return publicState();
}

// Several models of one service at once: the key is checked once, each model once.
async function saveMany({ provider, key, baseUrl, service, models, params } = {}) {
  if (!Array.isArray(models) || !models.length) throw new Error(say("Pick at least one model."));
  if (models.length > 60) throw new Error(say("That's a lot at once: pick up to 60 models."));
  if (!PROVIDERS[provider]) throw new Error(say("That kind of AI isn't supported."));
  const out = { added: [], skipped: [], failed: [] };
  const same = (b, extra, model) => b.provider === provider && b.model === model && (b.baseUrl || "") === (extra.baseUrl || "") && (b.service || "") === (extra.service || "");
  const fields = providerFields(provider, { baseUrl, service });
  const uniqueModels = [...new Set(models.map(String))];
  const pending = [];
  for (const model of uniqueModels) {
    if (load().brains.some((b) => same(b, fields, model))) out.skipped.push(model);
    else pending.push(model);
  }
  if (!pending.length) return { state: publicState(), ...out };

  const cleanKey = typeof key === "string" ? key.trim() : "";
  const keyless = fields.service === "custom";
  const api = apiFor({ provider, ...fields });
  let prefetchedModels = null;
  if (keyless || cleanKey) {
    try {
      prefetchedModels = await api.listModels(cleanKey);
    } catch (err) {
      if (!keyless) {
        out.failed.push({ model: pending[0], error: err.message });
        return { state: publicState(), ...out };
      }
      prefetchedModels = [];
    }
  }

  for (const model of pending) {
    try {
      await saveBrain(
        { provider, key, baseUrl, service, model, params },
        { api, models: prefetchedModels ?? undefined, deferPersist: true }
      );
      out.added.push(model);
    } catch (err) {
      out.failed.push({ model, error: err.message });
      if (!out.added.length && /key|reach|answer in time|isn't supported/i.test(err.message)) break;
    }
  }
  if (out.added.length) persist();
  return { state: publicState(), ...out };
}

function updateBrain(id, { name, enabled, params, note } = {}) {
  const brain = find(id);
  if (name !== undefined) brain.name = String(name).trim().slice(0, 60) || brain.name;
  if (enabled !== undefined && id !== load().defaultBrainId) brain.enabled = !!enabled;
  if (params !== undefined) {
    brain.params = cleanParams(params);
    if (!Object.keys(brain.params).length) delete brain.params;
  }
  if (note !== undefined) brain.note = cleanNote(note);
  persist();
  return publicState();
}

function moveBrain(id, direction) {
  const s = load();
  const at = s.brains.findIndex((b) => b.id === id);
  if (at < 0) throw new Error(say("That AI brain no longer exists."));
  const to = at + (direction === "up" ? -1 : 1);
  if (to >= 0 && to < s.brains.length) [s.brains[at], s.brains[to]] = [s.brains[to], s.brains[at]];
  persist();
  return publicState();
}

function deleteBrain(id) {
  const s = load();
  s.brains = s.brains.filter((b) => b.id !== id);
  keys.deleteKey(id);
  usage.forget(id);
  if (s.defaultBrainId === id) {
    s.defaultBrainId = s.brains[0]?.id ?? null;
    if (s.brains[0]) s.brains[0].enabled = true;
  }
  persist();
  if (settings.get().routing?.taskBrain === id) settings.patch({ routing: { taskBrain: 0 } });
  return publicState();
}

function setDefault(id) {
  find(id).enabled = true;
  load().defaultBrainId = id;
  persist();
  return publicState();
}

function setEnabled(id, enabled) {
  if (id === load().defaultBrainId) enabled = true;
  find(id).enabled = !!enabled;
  persist();
  return publicState();
}

const materialize = (b) => {
  const brain = { ...b, key: keyFor(b), kind: kindOf(b) };
  brain.api = wrapper.wrap(apiFor(b), brain, settings.get);
  return brain;
};

function ofKind(kind, preferId) {
  if (kind !== "cloud") return [];
  const s = load();
  const rank = (b) => (b.id === preferId ? 0 : b.id === s.defaultBrainId ? 1 : 2);
  return s.brains.filter((b) => b.enabled && kindOf(b) === kind).sort((a, b) => rank(a) - rank(b) || s.brains.indexOf(a) - s.brains.indexOf(b));
}

const has = (kind) => ofKind(kind).length > 0;
const othersOfKind = (kind, exceptId) => ofKind(kind).filter((b) => b.id !== exceptId).map(materialize);
const getByKind = (kind, preferId) => {
  const b = ofKind(kind, preferId)[0];
  return b ? materialize(b) : null;
};

// The brain for small jobs (follow-up chips, moods, summaries)
function forTask() {
  const s = settings.get();
  const chosen = s.routing?.taskBrain ? load().brains.find((b) => b.id === s.routing.taskBrain && b.enabled) : null;
  const brain = chosen ? materialize(chosen) : getForChat(null);
  return brain?.provider === "gemini" ? { ...brain, model: gemini.TASK_MODEL } : brain;
}

// The brain for listening and speaking
function forVoice() {
  return getForChat(null);
}

// The brain to chat with, including its key (server only, never sent to the page)
function getForChat(id) {
  const s = load();
  const brain =
    s.brains.find((b) => b.id === id && b.enabled) ||
    s.brains.find((b) => b.id === s.defaultBrainId && b.enabled) ||
    s.brains.find((b) => b.enabled);
  if (!brain) return null;
  return materialize(brain);
}

async function testBrain(id) {
  const brain = id ? find(id) : getForChat(null);
  if (!brain) throw new Error(say("No active AI brain configured."));
  const plainKey = keyFor(brain);
  if (!plainKey && needsKey(brain)) throw new Error(say("No API key found for this brain."));

  const api = apiFor(brain);
  const start = Date.now();
  const keyless = !needsKey(brain);
  const models = await api.listModels(plainKey).catch((err) => {
    if (keyless) return [];
    throw err;
  });
  await api.checkModel({ key: plainKey, model: brain.model });
  const latencyMs = Date.now() - start;
  const typed = services.cloud(brain.service)?.models === "static";
  const isAvailable = !models.length || typed || models.includes(brain.model);
  return {
    ok: true,
    latencyMs,
    model: brain.model,
    name: brain.name,
    provider: brain.provider,
    isAvailable,
    modelsCount: models.length,
  };
}

async function testConfig({ key, provider = "gemini", model, baseUrl, service }) {
  key = typeof key === "string" ? key.trim() : key;
  if (!PROVIDERS[provider]) throw new Error(say("That kind of AI isn't supported."));
  const fields = providerFields(provider, { baseUrl, service });
  const keyless = fields.service === "custom";
  if (!keyless && !key) throw new Error(say("Paste an API key first."));
  const api = apiFor({ provider, ...fields });
  const start = Date.now();
  const models = await api.listModels(key || "");
  const chosen = model || pickDefaultModel(models, provider);
  if (chosen) await api.checkModel({ key, model: chosen });
  const latencyMs = Date.now() - start;
  return { ok: true, latencyMs, model: chosen, modelsCount: models.length };
}

function reload() {
  state = null;
}

module.exports = {
  apiFor,
  reload,
  publicState,
  listModels,
  saveBrain,
  saveMany,
  updateBrain,
  moveBrain,
  deleteBrain,
  setDefault,
  setEnabled,
  getForChat,
  getByKind,
  ofKind,
  othersOfKind,
  has,
  kindOf,
  forTask,
  forVoice,
  testBrain,
  testConfig,
};
