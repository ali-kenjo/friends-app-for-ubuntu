// ---------- Settings → AI & privacy → Answers ----------
// The AI for small jobs, how it thinks, and the limits. Most of it is plain settings that bind themselves
// (data-setting, store.js); this adds the list of cloud AIs to pick from and the effort/context controls.
import { getSettings, onSettings, updateSettings } from "./store.js";
import { t, tp } from "./i18n.js";
import { h } from "./h.js";

const $ = (id) => document.getElementById(id);

// ----- The AI for small jobs: any cloud AI in the list -----
const taskSelect = $("task-brain");
function renderTaskBrains({ brains }) {
  const wanted = getSettings()?.routing?.taskBrain || 0;
  taskSelect.replaceChildren(
    h("option", { value: "0", text: t("Default AI") }),
    ...brains.filter((b) => b.enabled).map((b) => h("option", { value: String(b.id), text: `${b.name} (${b.model})` }))
  );
  taskSelect.value = brains.some((b) => b.id === wanted && b.enabled) ? String(wanted) : "0";
}
document.addEventListener("friends:brains-changed", (e) => renderTaskBrains(e.detail));

// ----- How it thinks -----
const reasoningGrid = $("reasoning-effort-grid");
const contextValLabel = $("context-val-label");

reasoningGrid.addEventListener("click", (e) => {
  const choice = e.target.closest("[data-effort]");
  if (!choice) return;
  updateSettings((s) => {
    s.aiControl ||= {};
    s.aiControl.reasoningEffort = choice.dataset.effort;
  });
});

$("context-window-slider").addEventListener("input", (e) => {
  contextValLabel.textContent = tp("{n} message", "{n} messages", Number(e.target.value));
});

onSettings((s) => {
  const ai = s.aiControl || {};
  reasoningGrid.querySelectorAll("[data-effort]").forEach((btn) => {
    const on = btn.dataset.effort === (ai.reasoningEffort || "balanced");
    btn.classList.toggle("selected", on);
    btn.setAttribute("aria-checked", String(on));
  });
  if (ai.contextWindow) contextValLabel.textContent = tp("{n} message", "{n} messages", ai.contextWindow);
});
