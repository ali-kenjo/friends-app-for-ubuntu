// ---------- What the robot may change (Settings → Robot → "What the robot may change") ----------
// Pure; shared by the helper (server/settings.js cleans it, server/room-tools.js enforces it) and the page
// (the settings pane). One row per kind of change: off, ask first, allowed. These are for the robot's *own*
// ideas: when the user asks for a change themselves, it's made (and "Ask first" only holds when they turned on
// "Confirm my own changes too"). See DECISIONS D8, D9, D10.
export const PERMISSION_CATEGORIES = [
  { id: "things", label: "Things in the room", about: "Add, move, turn, recolor and remove furniture and things" },
  { id: "architecture", label: "Walls, floor and ceiling", about: "The room's size, walls, finishes and colors" },
  { id: "atmosphere", label: "Outside and atmosphere", about: "The view outside, the mood, time of day, season and what's in the air" },
  { id: "lights", label: "Lights", about: "Lamps on and off, their color and brightness, the room's light" },
  { id: "cameras", label: "Camera shots", about: "Save, rename and delete shots, and which one voice mode starts with" },
  { id: "whiteboard", label: "Whiteboard", about: "Put a board in the room when it wants to write" },
  { id: "rooms", label: "Rooms", about: "Switch rooms, make a new one, copy or rename one (never delete)" },
  { id: "robot", label: "Its home, spots and routes", about: "Where it lives, where it looks, its spots and routes" },
];
export const PERMISSION_IDS = PERMISSION_CATEGORIES.map((c) => c.id);
export const LEVELS = [
  { id: "off", label: "Off" },
  { id: "ask", label: "Ask first" },
  { id: "allowed", label: "Allowed" },
];
const LEVEL_IDS = LEVELS.map((l) => l.id);
export const DEFAULT_PERMISSIONS = Object.fromEntries(PERMISSION_IDS.map((id) => [id, "ask"]));

// Cleaned settings.robot.permissions. A 1.2 settings file has none: its "AI may rearrange" (robot.ai.rearrange)
// becomes the row for things (off → off, ask → ask, allowed → allowed); the other rows start at "Ask first".
export function sanitizePermissions(raw, legacyAi = null) {
  const out = { ...DEFAULT_PERMISSIONS };
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const id of PERMISSION_IDS) if (LEVEL_IDS.includes(raw[id])) out[id] = raw[id];
    return out;
  }
  if (LEVEL_IDS.includes(legacyAi?.rearrange)) out.things = legacyAi.rearrange;
  return out;
}

export function permissionsOf(settings) {
  return sanitizePermissions(settings?.robot?.permissions, settings?.robot?.ai);
}

// What happens to a change of this kind: "off" (refused), "ask" (the user approves it first) or "allowed".
// byUser: the user asked for it in their own words (see looksLikeRequest)
export function decide(settings, category, { byUser = false } = {}) {
  const level = permissionsOf(settings)[category] || "ask";
  if (!byUser) return level;
  return settings?.robot?.confirmOwn === true && level === "ask" ? "ask" : "allowed";
}

// ---------- Was it the user's own request? ----------
// The AI says so (by_user), and what the user just said or typed has to read like a request to change
// something: a verb of changing (English, German, Arabic). Anything else counts as the robot's own idea.
const REQUEST = [
  // English
  /\b(move|put|place|add|remove|delete|take (away|out)|get rid|make|paint|colou?r|change|turn|rotate|spin|switch|open|close|shut|hang|swap|replace|set|show|hide|bigger|smaller|larger|darker|brighter|lighter|dim|resize|rename|call it|name it|save|go to|use|new room|duplicate|copy|lock|unlock|group|push|pull|shift|bring|drop|clear|tidy|decorate|furnish|redo|rearrange|light|lamp|zoom|closer|further|camera|view|shot|angle|eye level|from above|whole room|follow)\b/i,
  // German (stems)
  /\b(verschieb|verrück|stell|setz|leg|füg|hinzu|entfern|lösch|weg|mach|mal|färb|farbe|änder|wechsel|dreh|schalt|öffne|offen|schließ|zu\b|häng|tausch|ersetz|zeig|versteck|größer|kleiner|dunkler|heller|umbenenn|nenn|speicher|geh|neuer raum|kopier|sperr|gruppier|schieb|bring|räum|einricht|licht|lampe|an\b|aus\b|zoom|kamera|ansicht|einstellung|naher|näher|augenh|von oben|ganzen raum|folge)/i,
  // Arabic
  /(حرّ?ك|انقل|نقل|ضع|حط|أضف|اضف|زِد|احذف|أزل|ازل|شيل|اجعل|خلّ?ي|لوّ?ن|لون|غيّ?ر|بدّ?ل|أدر|ادر|لف|شغّ?ل|أطفئ|اطف|افتح|أغلق|اغلق|سكّ?ر|علّ?ق|استبدل|أظهر|اظهر|أخف|اخف|أكبر|اكبر|أصغر|اصغر|أغمق|أفتح|سمّ?|احفظ|اذهب|روح|غرفة جديدة|انسخ|اقفل|رتّ?ب|ضوء|مصباح|نور|الكاميرا|كاميرا|قرّ?ب|ابعد|المنظر|لقطة|مستوى العين|من فوق|اتبع)/,
];
export function looksLikeRequest(text) {
  const s = String(text || "").slice(0, 2000);
  if (s.trim().length < 2) return false;
  return REQUEST.some((re) => re.test(s));
}

export function labels() {
  return [...PERMISSION_CATEGORIES.flatMap((c) => [c.label, c.about]), ...LEVELS.map((l) => l.label)];
}
