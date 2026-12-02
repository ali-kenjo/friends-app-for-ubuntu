// ---------- Settings → AI & privacy → Your AIs ----------
// The list of cloud AIs, adding one (from a pasted key or address, or by picking a service;
// several models at once), and editing one (its own settings).
import { api as helper } from "./api.js";
import { t, tp, nf } from "./i18n.js";
import { announce } from "./a11y.js";
import { skeleton } from "./ui.js";
import { h } from "./h.js";
import { loadServices, services, cloudService, describe, logo } from "./ai-services.js";

const api = helper.brains;

let brains = [];
let loadedBrains = false;
let defaultBrainId = null;
let usage = {}; // today's calls per AI id
let confirmDeleteId = null;

const $ = (id) => document.getElementById(id);
const aiOverview = $("ai-overview");
const brainList = $("brain-list");
const listError = $("brain-list-error");
const aiAdd = $("ai-add");
const form = $("ai-form");
const formError = $("ai-form-error");
const saveBtn = $("ai-form-save");

const ICONS = {
  star: '<svg viewBox="0 0 24 24"><polygon points="12 3 14.8 8.8 21 9.6 16.5 14 17.6 20.2 12 17.2 6.4 20.2 7.5 14 3 9.6 9.2 8.8"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><line x1="13.5" y1="6.5" x2="17.5" y2="10.5"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><polyline points="4 7 20 7"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>',
  lightning: '<svg viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  up: '<svg viewBox="0 0 24 24"><polyline points="6 15 12 9 18 15"/></svg>',
  down: '<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>',
  check: '<svg viewBox="0 0 24 24"><polyline points="5 12 10 17 19 7"/></svg>',
};

const icon = (name) => h("span", { class: "ico", html: ICONS[name], "aria-hidden": "true" });

function showError(el, message) {
  if (!el) return;
  el.textContent = message ? t(message) : "";
  el.hidden = !message;
}

function maskKey(brain) {
  if (brain.service === "custom") return String(brain.baseUrl || "").replace(/^https?:\/\//, "");
  if (!brain.keyHint) return t("No key");
  if (brain.keyHint === "env") return t("System key (Google AI Studio)");
  return "••••" + brain.keyHint;
}

// ---------- The list ----------
function apply(state) {
  loadedBrains = true;
  brains = state.brains || [];
  defaultBrainId = state.defaultBrainId;
  renderBrains();
  updateBanner();
}

document.addEventListener("friends:brains-apply", (e) => apply(e.detail));

async function refreshUsage() {
  try {
    usage = (await helper.usage.get()).byBrain || {};
    renderBrains();
  } catch {}
}

function updateBanner() {
  const def = brains.find((b) => b.id === defaultBrainId) || brains[0];
  const name = $("ai-active-brain-name");
  const meta = $("ai-active-brain-meta");
  if (!def) {
    name.textContent = t("No AI connected");
    meta.textContent = t("Add an AI below to start chatting");
    return;
  }
  const d = describe(def);
  name.textContent = t("{name} (default)", { name: def.name });
  meta.textContent = `${d.label} · ${def.model} · ${maskKey(def)}`;
}

function usageLine(b) {
  const u = usage[b.id];
  const limit = b.params?.dailyLimit;
  if (!u || !u.calls) return limit ? t("Not used today · limit: {n} a day", { n: nf(limit) }) : t("Not used today");
  const bits = [limit ? t("{n} of {limit} requests today", { n: nf(u.calls), limit: nf(limit) }) : tp("{n} request today", "{n} requests today", u.calls)];
  if (u.avgMs) bits.push(t("{ms} ms on average", { ms: nf(u.avgMs) }));
  if (u.errors) bits.push(tp("{n} failed", "{n} failed", u.errors));
  return bits.join(" · ");
}

function brainRow(b, index) {
  const d = describe(b);
  const isDefault = b.id === defaultBrainId;
  if (confirmDeleteId === b.id) {
    return h(
      "li",
      { class: "brain confirm", "data-id": b.id },
      h("span", { role: "alert", text: t("Delete {name}?", { name: b.name }) }),
      h("div", { class: "brain-actions" }, h("button", { type: "button", class: "btn", "data-action": "cancel-delete", text: t("Cancel") }), h("button", { type: "button", class: "btn btn-danger", "data-action": "confirm-delete", text: t("Delete") }))
    );
  }
  const u = usage[b.id];
  const act = (action, name, labelText, body, extra = {}) => h("button", { type: "button", class: `icon-btn small ${extra.class || ""}`.trim(), "data-action": action, title: labelText, "aria-label": t("{action}: {name}", { action: labelText, name }), "aria-pressed": extra.pressed, disabled: extra.disabled }, body);
  return h(
    "li",
    { class: `brain${isDefault ? " is-default" : ""}${!b.enabled ? " is-off" : ""}`, "data-id": b.id },
    logo(d.label, d.color),
    h(
      "div",
      { class: "brain-info" },
      h("div", { class: "brain-name" }, h("span", { text: b.name }), isDefault ? h("span", { class: "badge", text: t("Default") }) : null, h("span", { class: "tag kind-cloud", text: t("Cloud") })),
      h("div", { class: "brain-meta", text: `${d.label} · ${b.model} · ${maskKey(b)}` }),
      h("div", { class: `brain-usage${u?.errors ? " has-errors" : ""}`, title: u?.lastError || "", text: usageLine(b) }),
      b.note ? h("div", { class: "brain-note row-desc", text: b.note }) : null
    ),
    h(
      "div",
      { class: "brain-actions" },
      act("test", b.name, t("Test the connection"), icon("lightning")),
      h("input", { type: "checkbox", class: "toggle", "data-action": "toggle", title: isDefault ? t("The default AI stays on") : t("On / off"), "aria-label": t("{name} on", { name: b.name }), checked: b.enabled, disabled: isDefault }),
      act("up", b.name, t("Move up"), icon("up"), { disabled: index === 0 }),
      act("down", b.name, t("Move down"), icon("down"), { disabled: index === brains.length - 1 }),
      act("default", b.name, isDefault ? t("The default AI") : t("Make default"), icon("star"), { class: isDefault ? "star-on" : "", pressed: String(isDefault) }),
      act("edit", b.name, t("Edit"), icon("edit")),
      act("delete", b.name, t("Delete"), icon("trash"), { class: "danger" })
    )
  );
}

function renderBrains() {
  brainList.replaceChildren();
  if (!loadedBrains) {
    brainList.append(skeleton("li"));
    return;
  }
  if (!brains.length) brainList.append(h("li", { class: "brain-empty", text: t("No AI yet. Add one to start chatting.") }));
  else brains.forEach((b, i) => brainList.append(brainRow(b, i)));
  document.dispatchEvent(new CustomEvent("friends:brains-changed", { detail: { brains, defaultBrainId } }));
}

async function update(action, { focus } = {}) {
  showError(listError, "");
  try {
    apply(await action());
    if (focus) document.querySelector(`.brain[data-id="${focus.id}"] [data-action="${focus.action}"]:not(:disabled)`)?.focus();
  } catch (err) {
    showError(listError, err.message);
    renderBrains();
  }
}

async function testSingleBrain(id, button) {
  const li = button.closest(".brain");
  const meta = li?.querySelector(".brain-meta");
  const original = meta ? meta.textContent : "";
  button.disabled = true;
  if (meta) {
    meta.textContent = t("Testing connection…");
    meta.classList.remove("error");
  }
  try {
    const res = await api.test(id);
    if (meta) {
      meta.textContent = `✓ ${t("{ms} ms latency", { ms: nf(res.latencyMs) })} · ${t("{model} verified", { model: res.model })}`;
      announce(meta.textContent);
    }
  } catch (err) {
    if (meta) {
      meta.textContent = t("Connection error: {message}", { message: t(err.message) });
      meta.classList.add("error");
      announce(meta.textContent, { urgent: true });
    }
  } finally {
    button.disabled = false;
    setTimeout(() => {
      if (meta && (meta.textContent.includes("✓") || meta.classList.contains("error"))) {
        meta.classList.remove("error");
        meta.textContent = original;
      }
    }, 4500);
  }
}

brainList.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.dataset.action === "toggle") return;
  const id = Number(btn.closest(".brain").dataset.id);
  switch (btn.dataset.action) {
    case "test":
      return testSingleBrain(id, btn);
    case "default":
      return update(() => api.setDefault(id));
    case "up":
    case "down":
      return update(() => api.move(id, btn.dataset.action), { focus: { id, action: btn.dataset.action } });
    case "edit":
      return openEdit(id);
    case "delete":
      confirmDeleteId = id;
      break;
    case "cancel-delete":
      confirmDeleteId = null;
      break;
    case "confirm-delete":
      confirmDeleteId = null;
      return update(() => api.remove(id));
  }
  renderBrains();
  if (btn.dataset.action === "delete") document.querySelector(`.brain[data-id="${id}"] [data-action="cancel-delete"]`)?.focus();
});

brainList.addEventListener("change", (e) => {
  if (e.target.dataset.action !== "toggle") return;
  const id = Number(e.target.closest(".brain").dataset.id);
  update(() => api.setEnabled(id, e.target.checked));
});

const pingBtn = $("ai-ping-btn");
const pingStatus = $("ai-ping-status");
pingBtn?.addEventListener("click", async () => {
  pingBtn.disabled = true;
  pingBtn.querySelector("span").textContent = t("Pinging…");
  pingStatus.className = "ai-ping-status";
  pingStatus.hidden = false;
  pingStatus.textContent = t("Testing the connection and how fast it answers…");
  try {
    const res = await api.test(defaultBrainId || brains[0]?.id);
    pingStatus.className = "ai-ping-status ok";
    pingStatus.textContent = `✓ ${t("Online · answers in {ms} ms · {model} is ready for chat and voice", { ms: nf(res.latencyMs), model: res.model })}`;
    announce(pingStatus.textContent);
  } catch (err) {
    pingStatus.className = "ai-ping-status error";
    pingStatus.textContent = t("Connection error: {message}", { message: t(err.message) });
    announce(pingStatus.textContent, { urgent: true });
  } finally {
    pingBtn.disabled = false;
    pingBtn.querySelector("span").textContent = t("Test connection");
  }
});

// ---------- Adding and editing ----------
let editing = null;
let chosen = null; // { id, entry }
let modelNames = [];
let ticked = new Set();
let modelsRequest = 0;
let heldKey = "";

const pickView = $("ai-pick");
const providerOf = (c) => (c.id === "gemini" ? "gemini" : "openai");

function openAdd({ service = null, key = "", baseUrl = "", candidates = null } = {}) {
  editing = null;
  heldKey = key;
  aiOverview.hidden = true;
  aiAdd.hidden = false;
  $("ai-add-title").textContent = t("Add an AI");
  $("ai-add-result").hidden = true;
  showError(formError, "");
  loadServices().then(() => {
    const entry = service ? cloudService(service) : null;
    if (entry) chooseService(entry, { key, baseUrl });
    else showPicker(candidates);
  });
  aiAdd.scrollIntoView({ block: "start" });
}

function showPicker(candidates = null) {
  chosen = null;
  form.hidden = true;
  pickView.hidden = false;
  $("service-none").hidden = true;
  renderTiles(candidates);
  $("ai-search").value = "";
  $("ai-search").focus();
}

function tile(entry, { hint = false } = {}) {
  const b = h("button", { type: "button", class: `service-tile${hint ? " hint" : ""}`, "data-id": entry.id, "data-kind": "cloud", "aria-label": `${entry.label}: ${t(entry.about || "")}` }, logo(entry.label, entry.color || "#8a8499", "service-logo"), h("span", { class: "service-text" }, h("span", { class: "service-name", text: entry.label }), h("span", { class: "service-sub", text: t(entry.company || "") })));
  b.addEventListener("click", () => chooseService(entry, { key: heldKey }));
  return b;
}

function renderTiles(candidates = null) {
  const cat = services();
  if (!cat) return;
  const q = $("ai-search").value.trim().toLowerCase();
  const matches = (e) => !q || `${e.label} ${e.company || ""} ${e.about || ""}`.toLowerCase().includes(q);
  const cloud = cat.cloud.filter(matches);
  const first = new Set(candidates || []);
  const sortedCloud = [...cloud].sort((a, b) => Number(first.has(b.id)) - Number(first.has(a.id)));
  $("service-grid-cloud").replaceChildren(...sortedCloud.map((e) => tile(e, { hint: first.has(e.id) })));
  $("service-none").hidden = cloud.length > 0;
  if (candidates?.length) $("ai-add-result").hidden = true;
}
$("ai-search").addEventListener("input", () => renderTiles());
document.addEventListener("friends:services-ready", () => !pickView.hidden && renderTiles());

async function chooseService(entry, { key = "", baseUrl = "" } = {}) {
  chosen = { id: entry.id, entry };
  const f = form.elements;
  form.reset();
  pickView.hidden = true;
  form.hidden = false;
  showError(formError, "");
  $("ai-add-result").hidden = true;
  const d = { label: entry.label, color: entry.color || "#8a8499" };
  $("ai-form-head").replaceChildren(logo(d.label, d.color, "service-logo big"), h("div", { class: "ai-form-title" }, h("strong", { text: t("Connect {name}", { name: entry.label }) }), h("span", { class: "row-desc", text: t(entry.company || "") })));
  $("ai-form-about").textContent = t(entry.about || "");
  modelsRequest++;
  $("ai-connect-status").textContent = "";
  $("ai-connect-status").className = "test-feedback";
  f.name.value = "";
  f.name.placeholder = entry.label;
  f.key.value = key;
  f.key.type = "password";

  const custom = Boolean(entry.custom);
  $("field-baseurl").hidden = !custom;
  f.baseUrl.value = baseUrl || "";
  f.baseUrl.required = custom;
  $("baseurl-label").textContent = t("Service address");
  $("baseurl-desc").textContent = t("The address of the service's OpenAI-style API, for example {example}", { example: "https://api.example.com/v1" });

  const keyless = entry.id === "custom";
  $("field-key").hidden = false;
  $("key-label").textContent = keyless ? t("API key (optional)") : t("API key");
  f.key.required = !keyless;
  f.key.placeholder = keyless ? t("Usually none") : entry.keyHint || t("Paste your API key");
  const desc = $("key-desc");
  desc.replaceChildren();
  if (keyless) desc.append(t("Leave empty if the service needs none."));
  else if (entry.keyUrl) desc.append(t("Get one at"), " ", h("a", { href: entry.keyUrl, target: "_blank", rel: "noopener noreferrer", text: entry.keyUrl.replace(/^https?:\/\//, "") }));

  $("field-models").hidden = true;
  $("models-label").textContent = t("Models");
  $("ai-add-title").textContent = t("Add an AI");
  saveBtn.textContent = t("Add");
  saveBtn.disabled = true;
  modelNames = [];
  ticked = new Set();
  renderModels();

  if (key || entry.id === "openrouter") connect();
  else f.key.focus();
}

const query = () => {
  const f = form.elements;
  const c = chosen;
  const q = { provider: providerOf(c), key: f.key.value.trim() };
  if (q.provider === "openai") Object.assign(q, { service: c.id, baseUrl: f.baseUrl.value.trim() });
  return q;
};

async function connect() {
  const status = $("ai-connect-status");
  const mine = ++modelsRequest;
  const q = query();
  showError(formError, "");
  status.className = "test-feedback";
  status.textContent = t("Connecting…");
  $("ai-connect-go").disabled = true;
  try {
    const models = await api.models(q);
    if (mine !== modelsRequest) return;
    modelNames = models;
    status.className = "test-feedback ok";
    status.textContent = models.length ? `✓ ${tp("{n} model available", "{n} models available", models.length)}` : t("Enter your key, then connect.");
    $("field-models").hidden = false;
    ticked = new Set();
    const preferred = editing ? [editing.model] : models.length ? [models[0]] : [];
    for (const m of preferred) if (m) ticked.add(m);
    renderModels();
    updateSave();
    if (models.length) announce(status.textContent);
  } catch (err) {
    if (mine !== modelsRequest) return;
    status.className = "test-feedback error";
    status.textContent = "";
    showError(formError, err.message);
    $("field-models").hidden = q.provider !== "openai";
    renderModels();
    updateSave();
  } finally {
    if (mine === modelsRequest) $("ai-connect-go").disabled = false;
  }
}

$("ai-connect-go").addEventListener("click", connect);
form.elements.key.addEventListener("change", () => {
  if (chosen && form.elements.key.value.trim() && !editing) connect();
});
form.elements.baseUrl.addEventListener("change", () => {
  if (chosen && !$("field-baseurl").hidden && (form.elements.key.value.trim() || chosen.entry.custom)) connect();
});

function renderModels() {
  const list = $("ai-model-list");
  const q = $("ai-model-filter").value.trim().toLowerCase();
  const single = Boolean(editing);
  const names = modelNames.filter((m) => !q || m.toLowerCase().includes(q));
  const shown = names.slice(0, 200);
  list.replaceChildren(
    ...shown.map((m, i) => {
      const id = `model-${i}`;
      const present = !single && chosen && brains.some((b) => b.model === m && b.provider === providerOf(chosen) && (b.service || "") === (chosen.id === "gemini" ? "" : chosen.id));
      const input = h("input", { type: single ? "radio" : "checkbox", name: "pick", id, value: m, checked: ticked.has(m), disabled: present });
      input.addEventListener("change", () => {
        if (single) ticked = new Set([m]);
        else if (input.checked) ticked.add(m);
        else ticked.delete(m);
        updateSave();
      });
      return h("li", { class: "model-item" }, input, h("label", { for: id }, h("span", { class: "model-name", text: m }), present ? h("span", { class: "tag", text: t("Already added") }) : null));
    })
  );
  $("ai-model-count").textContent = names.length > shown.length ? t("Showing {n} of {total}. Filter to find the rest.", { n: shown.length, total: names.length }) : "";
  $("ai-model-none").hidden = single;
}
$("ai-model-filter").addEventListener("input", renderModels);
$("ai-model-none").addEventListener("click", () => {
  ticked = new Set();
  renderModels();
  updateSave();
});
form.elements.model.addEventListener("input", updateSave);

function pickedModels() {
  const typed = form.elements.model.value.trim();
  const all = [...ticked];
  if (typed && !all.includes(typed)) all.push(typed);
  return all;
}

function updateSave() {
  const n = pickedModels().length;
  saveBtn.disabled = n === 0;
  if (editing) saveBtn.textContent = t("Save");
  else saveBtn.textContent = n > 1 ? tp("Add {n} models", "Add {n} models", n) : t("Add");
  $("field-name").hidden = !editing && n > 1;
}

function ownParams() {
  const f = form.elements;
  const params = {};
  for (const key of ["temperature", "maxTokens", "topP", "timeoutSeconds", "dailyLimit"]) if (f[key].value !== "") params[key] = Number(f[key].value);
  if (f.systemPrefix.value.trim()) params.systemPrefix = f.systemPrefix.value.trim();
  if (f.tools.value === "off") params.tools = "off";
  if (f.vision.value !== "auto") params.vision = f.vision.value;
  return params;
}

function fillOwn(brain) {
  const f = form.elements;
  const p = brain.params || {};
  for (const key of ["temperature", "maxTokens", "topP", "timeoutSeconds", "dailyLimit"]) f[key].value = p[key] ?? "";
  f.systemPrefix.value = p.systemPrefix || "";
  f.tools.value = p.tools || "auto";
  f.vision.value = p.vision || "auto";
  f.note.value = brain.note || "";
  $("ai-own-settings").open = Boolean(Object.keys(p).length || brain.note);
}

function openEdit(id) {
  const brain = brains.find((b) => b.id === id);
  if (!brain) return;
  editing = brain;
  confirmDeleteId = null;
  aiOverview.hidden = true;
  aiAdd.hidden = false;
  pickView.hidden = true;
  form.hidden = false;
  showError(formError, "");
  $("ai-add-result").hidden = true;
  loadServices().then(() => {
    const d = describe(brain);
    const entry = brain.provider === "gemini" ? cloudService("gemini") : cloudService(brain.service) || { id: brain.service || "custom", label: d.label, color: d.color, about: "" };
    chosen = { id: brain.provider === "gemini" ? "gemini" : brain.service, entry };
    const f = form.elements;
    form.reset();
    $("ai-add-title").textContent = t("Edit this AI");
    $("ai-form-head").replaceChildren(logo(d.label, d.color, "service-logo big"), h("div", { class: "ai-form-title" }, h("strong", { text: brain.name }), h("span", { class: "row-desc", text: `${d.label} · ${maskKey(brain)}` })));
    $("ai-form-about").textContent = "";
    f.name.value = brain.name;
    f.key.value = "";
    f.key.type = "password";
    $("field-baseurl").hidden = brain.service !== "custom";
    f.baseUrl.value = brain.baseUrl || "";
    f.baseUrl.required = false;
    $("baseurl-label").textContent = t("Service address");
    $("baseurl-desc").textContent = "";
    const keyless = brain.service === "custom";
    $("key-label").textContent = keyless ? t("API key (optional)") : t("API key");
    f.key.required = false;
    f.key.placeholder = brain.keyHint ? `${maskKey(brain)} — ${t("leave empty to keep")}` : keyless ? t("Usually none") : t("Paste your API key");
    $("key-desc").textContent = t("Leave empty to keep the saved key.");
    fillOwn(brain);
    $("field-models").hidden = false;
    $("models-label").textContent = t("Model");
    $("field-model-typed").hidden = false;
    f.model.value = "";
    modelNames = [brain.model];
    ticked = new Set([brain.model]);
    renderModels();
    updateSave();
    $("ai-connect-status").textContent = "";
    api.models({ id: brain.id, key: "" }).then((models) => {
      modelNames = [...new Set([brain.model, ...models])];
      renderModels();
    }, () => {});
    f.name.focus();
  });
}

function closeAdd() {
  aiAdd.hidden = true;
  aiOverview.hidden = false;
  editing = null;
  chosen = null;
  heldKey = "";
  renderBrains();
  refreshUsage();
  $("brain-add").focus();
}

$("brain-add").addEventListener("click", () => openAdd());
$("ai-add-back").addEventListener("click", closeAdd);
$("ai-form-cancel").addEventListener("click", () => (editing ? closeAdd() : showPicker()));

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!chosen) return;
  const f = form.elements;
  const models = pickedModels();
  if (!models.length) return;
  const base = { ...query(), params: ownParams(), note: f.note.value.trim() };
  if (!base.key) delete base.key;
  showError(formError, "");
  saveBtn.disabled = true;
  const label = saveBtn.textContent;
  saveBtn.textContent = t("Checking the key…");
  try {
    if (editing) {
      apply(await api.save({ ...base, id: editing.id, name: f.name.value.trim() || editing.name, model: models[0] }));
      closeAdd();
    } else if (models.length === 1) {
      apply(await api.save({ ...base, name: f.name.value.trim() || undefined, model: models[0] }));
      closeAdd();
    } else {
      const result = await api.bulk({ ...base, models });
      apply(result.state);
      showResult(result);
    }
  } catch (err) {
    showError(formError, err.message);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = label;
    updateSave();
  }
});

function showResult(result) {
  const box = $("ai-add-result");
  box.replaceChildren(
    result.added.length ? h("p", { class: "ok", text: `✓ ${tp("{n} AI added", "{n} AIs added", result.added.length)}` }) : null,
    result.skipped.length ? h("p", { class: "row-desc", text: t("{n} were already there: {names}", { n: result.skipped.length, names: result.skipped.join(", ") }) }) : null,
    ...result.failed.map((f) => h("p", { class: "form-error", text: `${f.model}: ${t(f.error)}` })),
    h("button", { type: "button", class: "btn btn-primary", id: "ai-add-done", text: t("Done"), onclick: closeAdd })
  );
  box.hidden = false;
  announce(box.textContent);
  $("ai-add-done").focus();
  ticked = new Set();
  renderModels();
  updateSave();
}

$("key-toggle").addEventListener("click", () => {
  const input = form.elements.key;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  const label = show ? t("Hide the key") : t("Show the key");
  $("key-toggle").title = label;
  $("key-toggle").setAttribute("aria-label", label);
});

// ---------- Paste a key or a service address ----------
const smart = $("smart-add");
const smartInput = $("smart-input");
const smartHint = $("smart-hint");

smart.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = smartInput.value.trim();
  if (!text) return openAdd();
  smartHint.textContent = t("Looking…");
  await loadServices();
  let found;
  try {
    found = await helper.services.recognise(text);
  } catch (err) {
    smartHint.textContent = err.message;
    return;
  }
  smartInput.value = "";
  smartHint.textContent = t("Friends works out which cloud service it belongs to.");
  const id = found.matches[0];
  if (found.kind === "key" && found.certain) openAdd({ service: id, key: text });
  else if (found.kind === "key") {
    openAdd({ key: text, candidates: found.matches });
    if (found.matches.length) announce(t("That key could belong to more than one service. Pick yours."));
  } else if (found.kind === "address") {
    openAdd({ service: found.certain ? id : "custom", baseUrl: text.startsWith("http") ? text : `https://${text}` });
  } else openAdd({ key: "" });
});

document.addEventListener("friends:add-ai", (e) => openAdd({ key: e.detail.key, candidates: e.detail.candidates }));

// ---------- Start ----------
document.addEventListener("friends:services-ready", () => renderBrains());
document.addEventListener("friends:settings", (e) => {
  if (e.detail.open && e.detail.tab === "ai-control") refreshUsage();
});

renderBrains();
loadServices();
helper.brains.list().then(
  (state) => {
    apply(state);
    refreshUsage();
  },
  (err) => {
    loadedBrains = true;
    renderBrains();
    showError(listError, err.message);
  }
);
