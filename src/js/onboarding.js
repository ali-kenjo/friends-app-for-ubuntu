// ---------- First run ----------
// A new person meets the companion first: the robot and a greeting. Until a cloud AI is set up,
// a short guide under them takes an API key (Gemini, ChatGPT, Claude, OpenRouter…).
// "Not now" hides it; the status line under the message box brings it back.
import { api } from "./api.js";
import { getSettings, onSettings, updateSettings, flushSettings } from "./store.js";
import { announce } from "./a11y.js";
import { t } from "./i18n.js";
import { showView } from "./views.js";
import { playCelebrationSound } from "./sounds.js";

const main = document.getElementById("main");
const card = document.getElementById("onboarding");
const soundsIntro = document.getElementById("sounds-intro");
const whatsNewIntro = document.getElementById("whats-new-intro");
const cloudForm = document.getElementById("onb-cloud");
const keyInput = document.getElementById("onb-key");
const cloudSave = document.getElementById("onb-cloud-save");
const cloudError = document.getElementById("onb-cloud-error");
const chip = document.getElementById("ws-status-indicator");

let brains = null; // unknown until the helper has told us
let reopened = false; // asked for again after "Not now"

const hasAI = () => (brains || []).some((b) => b.enabled);

function shouldShow() {
  const s = getSettings();
  if (!s || brains === null || hasAI()) return false;
  return reopened || !s.onboarding?.done;
}

function sync() {
  const show = shouldShow();
  card.hidden = !show;
  main.classList.toggle("onboarding-open", show);
  syncIntro();
}

// Gentle one-time offers for soft sounds and welcome card
function syncIntro() {
  const s = getSettings();
  const baseReady = Boolean(s) && brains !== null && hasAI() && card.hidden && s.onboarding?.done === true && !main.classList.contains("has-chat");
  const showSounds = baseReady && s.onboarding?.sounds === false && !s.sound?.enabled;
  if (soundsIntro) soundsIntro.hidden = !showSounds;
  const showWhatsNew = baseReady && !showSounds && s.onboarding?.whatsNew07 !== true;
  if (whatsNewIntro) whatsNewIntro.hidden = !showWhatsNew;
}

function seenSounds(enable = false) {
  updateSettings((s) => {
    s.onboarding ||= {};
    s.onboarding.sounds = true;
    if (enable) {
      s.sound ||= {};
      s.sound.enabled = true;
    }
  });
  if (enable) playCelebrationSound({ force: true });
  syncIntro();
}

document.getElementById("sounds-intro-enable")?.addEventListener("click", () => {
  seenSounds(true);
  document.getElementById("composer-input").focus();
});
document.getElementById("sounds-intro-dismiss")?.addEventListener("click", () => {
  seenSounds(false);
  document.getElementById("composer-input").focus();
});

function seenWhatsNew() {
  updateSettings((s) => {
    s.onboarding ||= {};
    s.onboarding.whatsNew07 = true;
  });
  syncIntro();
}
document.getElementById("whats-new-intro-explore")?.addEventListener("click", () => {
  seenWhatsNew();
  showView("whiteboard");
});
document.getElementById("whats-new-intro-dismiss")?.addEventListener("click", () => {
  seenWhatsNew();
  document.getElementById("composer-input")?.focus();
});
new MutationObserver(syncIntro).observe(main, { attributes: true, attributeFilter: ["class"] });

// ----- A cloud AI: the key says which service it is -----
cloudForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = keyInput.value.trim();
  if (!key) return;
  cloudError.hidden = true;
  cloudSave.disabled = true;
  cloudSave.textContent = t("Checking the key…");
  try {
    const found = await api.services.recognise(key);
    const id = found.certain ? found.matches[0] : "gemini";
    if (found.kind === "key" && !found.certain && found.matches.length) {
      document.dispatchEvent(new CustomEvent("friends:open-settings", { detail: { tab: "ai-control" } }));
      document.dispatchEvent(new CustomEvent("friends:add-ai", { detail: { key, candidates: found.matches } }));
      keyInput.value = "";
      return;
    }
    const entry = (await api.services.list()).cloud.find((s) => s.id === id);
    const brain = id === "gemini" ? { provider: "gemini", name: "Gemini", model: "", key } : { provider: "openai", service: id, name: entry?.label, model: "", key };
    done(await api.brains.save(brain), entry?.label || "Gemini");
    keyInput.value = "";
  } catch (err) {
    cloudError.textContent = t(err.message);
    cloudError.hidden = false;
  } finally {
    cloudSave.disabled = false;
    cloudSave.textContent = t("Connect");
  }
});

// ----- Done, or later -----
function done(state, name) {
  brains = state.brains || [];
  document.dispatchEvent(new CustomEvent("friends:brains-apply", { detail: state }));
  updateSettings((s) => {
    s.onboarding ||= {};
    s.onboarding.done = true;
    s.onboarding.sounds = false;
  });
  flushSettings();
  reopened = false;
  sync();
  announce(t("{name} is ready. Say hello.", { name }));
  document.getElementById("composer-input").focus();
}

document.getElementById("onb-skip").addEventListener("click", () => {
  updateSettings((s) => {
    s.onboarding ||= {};
    s.onboarding.done = true;
    s.onboarding.sounds = false;
  });
  reopened = false;
  sync();
  document.getElementById("composer-input").focus();
});

export function openOnboarding() {
  reopened = true;
  sync();
  card.scrollIntoView({ block: "center" });
  keyInput.focus({ preventScroll: true });
}
export const onboardingShowing = () => !card.hidden;

chip.addEventListener("click", () => {
  if (!hasAI()) openOnboarding();
  else document.getElementById("model-picker").click();
});
document.addEventListener("friends:onboarding-open", openOnboarding);

document.addEventListener("friends:brains-changed", (e) => {
  brains = e.detail.brains || [];
  sync();
});
onSettings(sync);

// ----- Voice and the robot (the fold-out under the AI choice) -----
document.getElementById("onb-room")?.addEventListener("change", async (e) => {
  const id = e.target.value;
  if (!id) return;
  try {
    const { useTemplate } = await import("./room/client.js");
    await useTemplate(id);
    announce(t("The robot's room: {name}", { name: e.target.selectedOptions[0]?.textContent || "" }));
  } catch {
    announce(t("That room couldn't be made. Try again."));
  }
});
