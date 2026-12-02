// ---------- Settings → AI & privacy → Privacy ----------
// What could leave this computer right now, what Friends keeps locally and clearing it.
// The switches (what is hidden from cloud AIs, deleting old chats) are plain settings (data-setting).
import { api } from "./api.js";
import { reloadSettings, flushSettings } from "./store.js";
import { t, tp } from "./i18n.js";
import { h } from "./h.js";
import { confirmDialog } from "./dialogs.js";
import { announce } from "./a11y.js";

const $ = (id) => document.getElementById(id);

// ----- What could leave this computer -----
const FEATURES = {
  news: t("Headlines in your daily briefing"),
  updates: t("The daily check for a newer Friends (it sends nothing about you)"),
  room_describe: t("Describe a room (your words and the catalog's names, to your AI for small jobs)"),
};

function renderLeaving(summary) {
  const list = $("leaving-list");
  const items = summary.leaving || [];
  list.replaceChildren(
    ...items.map((x) => {
      const text = x.kind === "ai" ? t("{name} (a cloud AI): your messages, when it answers", { name: x.name }) : x.kind === "app" ? t("{name}: only when you ask for it", { name: x.name }) : FEATURES[x.name] || x.name;
      return h("li", { text });
    })
  );
  $("leaving-note").textContent = items.some((x) => x.kind === "ai")
    ? t("A cloud AI sees your message when it answers. Hide the private parts below.")
    : t("No cloud AI is connected yet. Your chats and memories are stored locally on this computer.");
  if (!items.length) list.append(h("li", { class: "none", text: t("Nothing.") }));
}

function renderCounts(s) {
  $("privacy-counts").textContent = t("Kept here: {chats}, {memories}, {notes}, {episodes}.", {
    chats: tp("{n} chat", "{n} chats", s.chats),
    memories: tp("{n} memory", "{n} memories", s.memories),
    notes: tp("{n} note", "{n} notes", s.notes),
    episodes: tp("{n} remembered conversation", "{n} remembered conversations", s.episodes),
  });
}

async function refresh() {
  try {
    await flushSettings();
    const s = await api.privacy.get();
    renderLeaving(s);
    renderCounts(s);
  } catch {}
}

// ----- Clearing -----
const ASK = {
  chats: { title: t("Delete all chats?"), message: t("Every conversation is deleted from this computer. This can't be undone."), done: t("Chats deleted.") },
  memories: { title: t("Delete your memories?"), message: t("The things you asked it to remember are deleted. This can't be undone."), done: t("Memories deleted.") },
  notes: { title: t("Delete its notes?"), message: t("The notes the AI saved about you are deleted. This can't be undone."), done: t("Notes deleted.") },
  episodes: { title: t("Forget past chats?"), message: t("What it remembers of earlier conversations (and the things it planned to ask about) is deleted. The chats themselves stay."), done: t("Forgotten.") },
  usage: { title: t("Reset the usage counts?"), message: t("Today's counts and daily limits start from zero."), done: t("Counts reset.") },
};

document.querySelector(".clear-row")?.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-clear]");
  if (!button) return;
  const what = button.dataset.clear;
  const ask = ASK[what];
  const feedback = $("clear-feedback");
  if (!(await confirmDialog({ title: ask.title, message: ask.message, confirm: t("Delete"), danger: true }))) return;
  button.disabled = true;
  try {
    const result = await api.privacy.clear(what);
    renderCounts(result);
    renderLeaving(result);
    feedback.className = "test-feedback ok";
    feedback.textContent = ask.done;
    announce(ask.done);
    if (what === "chats") document.dispatchEvent(new CustomEvent("friends:chats-changed"));
    if (what === "memories") reloadSettings();
  } catch (err) {
    feedback.className = "test-feedback error";
    feedback.textContent = t(err.message);
  } finally {
    button.disabled = false;
  }
});

document.addEventListener("friends:brains-changed", () => refresh());
document.addEventListener("friends:settings", (e) => e.detail.open && e.detail.tab === "ai-control" && refresh());
document.addEventListener("friends:subtab", (e) => e.detail.name === "privacy" && refresh());
document.addEventListener("input", (e) => e.target.closest?.('[data-setting^="privacy."]') && setTimeout(refresh, 450));
