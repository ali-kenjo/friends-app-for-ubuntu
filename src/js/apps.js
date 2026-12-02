// ---------- Settings → Connected Apps & Notification Router ----------
// The built-in cloud apps (server/connectors/) as cards you switch on, set up and test,
// plus the Desktop & In-App Notification Router matrix and audit log.
import { iconEl } from "./icons.js";
import { api } from "./api.js";
import { t } from "./i18n.js";
import { confirmDialog } from "./dialogs.js";
import { skeleton } from "./ui.js";
import { updateSettings, onSettings } from "./store.js";

const grid = document.getElementById("app-grid");

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ----- Built-in apps -----
function statusOf(app) {
  if (!app.config.enabled) return [t("Off"), "off"];
  if (!app.ready) return [t("Needs setting up"), "warn"];
  return [t("On"), "on"];
}

function card(app) {
  const c = el("div", "app-card");
  c.dataset.id = app.id;
  const head = el("div", "app-head");
  const toggle = Object.assign(document.createElement("input"), { type: "checkbox", className: "toggle", checked: app.config.enabled });
  toggle.setAttribute("aria-label", t("{name} on", { name: t(app.name) }));
  toggle.addEventListener("change", () => save(app.id, { enabled: toggle.checked }));
  const [label, kind] = statusOf(app);
  const title = el("div", "app-title");
  const name = el("strong", "");
  name.append(iconEl(app.icon && app.icon.length < 20 ? app.icon : "puzzle", { size: 18 }), document.createTextNode(` ${t(app.name)}`));
  title.append(name, el("span", `app-status ${kind}`, label));
  head.append(title, toggle);
  c.append(head, el("p", "row-desc", t(app.description)));

  if (app.fields.length) {
    const box = el("details", "app-setup");
    box.append(el("summary", "", app.ready ? t("Settings") : t("Set up")));
    if (!app.ready && app.config.enabled) box.open = true;
    if (app.help) box.append(el("p", "row-desc", t(app.help)));
    if (app.link) {
      const a = Object.assign(el("a", "app-link", t("Open the page ↗")), { href: app.link, target: "_blank", rel: "noopener noreferrer" });
      box.append(a);
    }
    const inputs = {};
    for (const f of app.fields) {
      const wrap = el("label", "form-field");
      wrap.append(el("span", "row-label", t(f.label)));
      let input;
      if (f.type === "select") {
        input = el("select", "field");
        for (const [value, text] of f.options) input.append(Object.assign(document.createElement("option"), { value, textContent: t(text) }));
        input.value = app.config[f.key] || f.options[0][0];
      } else {
        input = Object.assign(document.createElement("input"), { className: "field", type: f.secret ? "password" : "text", autocomplete: "off", spellcheck: false });
        input.placeholder = f.secret && app.config[f.key] ? t("Saved (type to replace)") : f.placeholder || "";
        if (!f.secret) input.value = app.config[f.key] || "";
      }
      if (f.help) wrap.append(el("span", "row-desc", t(f.help)));
      wrap.append(input);
      inputs[f.key] = input;
      box.append(wrap);
    }
    const bar = el("div", "form-test-bar");
    const saveBtn = el("button", "btn small btn-primary", t("Save"));
    const testBtn = el("button", "btn small", t("Test"));
    const feedback = el("span", "test-feedback");
    saveBtn.type = testBtn.type = "button";
    saveBtn.addEventListener("click", async () => {
      const body = { enabled: true };
      for (const f of app.fields) {
        const v = inputs[f.key].value;
        if (!f.secret || v.trim()) body[f.key] = v;
      }
      await save(app.id, body, feedback);
    });
    testBtn.addEventListener("click", () => test(app.id, feedback));
    bar.append(saveBtn, testBtn);
    if (app.fields.some((f) => f.secret && app.config[f.key])) {
      const forget = el("button", "btn small btn-danger", t("Disconnect"));
      forget.type = "button";
      forget.addEventListener("click", async () => {
        const ok = await confirmDialog({ title: t("Disconnect {name}?", { name: t(app.name) }), message: t("The saved token is removed from this computer. You can connect again at any time."), confirm: t("Disconnect"), danger: true });
        if (!ok) return;
        await api.connectors.remove(app.id).catch(() => {});
        refresh();
      });
      bar.append(forget);
    }
    bar.append(feedback);
    box.append(bar);
    c.append(box);
  } else {
    const bar = el("div", "form-test-bar");
    const testBtn = el("button", "btn small", t("Test"));
    testBtn.type = "button";
    const feedback = el("span", "test-feedback");
    testBtn.addEventListener("click", () => test(app.id, feedback));
    bar.append(testBtn, feedback);
    c.append(bar);
  }
  return c;
}

async function save(id, body, feedback) {
  try {
    await api.connectors.save(id, body);
    if (feedback) {
      feedback.textContent = t("Saved.");
      feedback.className = "test-feedback ok";
    }
    setTimeout(refresh, feedback ? 700 : 0);
  } catch (err) {
    if (feedback) {
      feedback.textContent = err.message;
      feedback.className = "test-feedback error";
    }
  }
}

async function test(id, feedback) {
  feedback.textContent = t("Testing…");
  feedback.className = "test-feedback";
  try {
    const r = await api.connectors.test(id);
    feedback.textContent = r.message;
    feedback.className = "test-feedback ok";
  } catch (err) {
    feedback.textContent = err.message;
    feedback.className = "test-feedback error";
  }
}

grid.append(skeleton());

// ----- Notification Router Matrix & Log -----
const NOTIF_EVENTS = [
  { id: "reminder", label: t("Reminders & alarms") },
  { id: "focus_complete", label: t("Focus session complete") },
  { id: "briefing", label: t("Morning daily briefing") },
];

async function renderNotificationMatrix() {
  const tbody = document.getElementById("notif-matrix-tbody");
  if (!tbody) return;

  const s = await api.settings.get();
  const matrix = s?.notifications?.matrix || {};
  tbody.innerHTML = "";

  const chNames = { desktop: t("Desktop"), inapp: t("In-App") };
  for (const ev of NOTIF_EVENTS) {
    const row = document.createElement("tr");
    row.style.borderBottom = "1px solid var(--border)";

    const labelTd = document.createElement("th");
    labelTd.scope = "row";
    labelTd.style.fontWeight = "normal";
    labelTd.style.textAlign = "left";
    labelTd.style.padding = "8px 12px";
    labelTd.textContent = ev.label;
    row.appendChild(labelTd);

    for (const ch of ["desktop", "inapp"]) {
      const td = document.createElement("td");
      td.style.cssText = "padding: 8px 12px; text-align: center;";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.setAttribute("aria-label", `${ev.label} - ${chNames[ch] || ch}`);
      cb.checked = matrix[ev.id]?.[ch] !== false;
      cb.addEventListener("change", () => {
        updateSettings((settingsObj) => {
          if (!settingsObj.notifications) settingsObj.notifications = {};
          if (!settingsObj.notifications.matrix) settingsObj.notifications.matrix = {};
          if (!settingsObj.notifications.matrix[ev.id]) settingsObj.notifications.matrix[ev.id] = {};
          settingsObj.notifications.matrix[ev.id][ch] = cb.checked;
        });
      });
      td.appendChild(cb);
      row.appendChild(td);
    }
    tbody.appendChild(row);
  }
}

async function renderNotificationLog() {
  const logContainer = document.getElementById("notif-log-container");
  if (!logContainer) return;
  try {
    const res = await api.notifications.getLog();
    const list = res.log || [];
    if (!list.length) {
      logContainer.innerHTML = `<span class="hint">${t("No delivery logs yet.")}</span>`;
      return;
    }
    logContainer.replaceChildren(...list.slice(0, 30).map((e) => {
      const row = document.createElement("div");
      row.style.cssText = "padding: 3px 0; border-bottom: 1px dashed rgba(128,128,128,0.2);";
      const when = document.createElement("span");
      when.style.opacity = "0.6";
      when.textContent = `[${new Date(e.timestamp).toLocaleTimeString()}]`;
      const event = document.createElement("strong");
      event.textContent = String(e.event ?? "");
      const channels = Object.keys(e.destinations || {}).join(", ") || e.suppressed || "";
      row.append(when, " ", event, `: ${e.title ?? ""}${channels ? ` → ${channels}` : ""}`);
      return row;
    }));
  } catch (err) {
    console.debug("Failed to read notification log:", err);
  }
}

document.getElementById("notif-refresh-log-btn")?.addEventListener("click", renderNotificationLog);
document.getElementById("notif-test-btn")?.addEventListener("click", async () => {
  await api.notifications.sendTest({ title: "Test Notification", body: "Friends notification router test alert." });
  setTimeout(renderNotificationLog, 500);
});

onSettings(() => {
  renderNotificationMatrix();
});

async function refresh() {
  try {
    const { apps } = await api.connectors.list();
    grid.replaceChildren(...apps.map(card));
  } catch (err) {
    grid.replaceChildren(el("p", "form-error", err.message));
  }
}

document.addEventListener("friends:settings", (e) => {
  if (e.detail.open) {
    refresh();
    if (e.detail.tab === "notifications") {
      renderNotificationMatrix();
      renderNotificationLog();
    }
  }
});
