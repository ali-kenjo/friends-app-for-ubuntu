// ---------- Quick voice commands (1.3, C.4) ----------
// Pure. Short control phrases for the camera, the robot's gaze and where it goes, in English, German and Arabic,
// are recognised here so the page can carry them out at once, without a Gemini Live tool call (which makes Live
// start its answer over: 46ad701). Only a whole, short utterance counts: fillers ("please", "bitte", "من فضلك"),
// the robot's name and a few common mis-hearings are tolerated, anything longer goes to the AI as usual.
//
//   match(text, { names }) → { intent, args, lang } | null
//
// Intents: camera.zoom {dir: in|out, amount: little|normal|lot}, camera.orbit {dir: left|right|up|down, amount},
// camera.robot, camera.show {target}, camera.whole, camera.above, camera.eye, camera.follow {on}, camera.shot {n|name},
// camera.save {name}, camera.reset, gaze.me, gaze.dir {dir: up|down|left|right}, gaze.at {target}, robot.come,
// robot.go {target}, robot.home, robot.sit {target?}, robot.charge, robot.turn, robot.stop {weak}
const AMOUNT = {
  little: "little", bit: "little", "a little": "little", "a bit": "little", "a little bit": "little", slightly: "little", "ein bisschen": "little", "ein wenig": "little", etwas: "little", wenig: "little", "قليلا": "little", "شوي": "little", "شويه": "little",
  lot: "lot", "a lot": "lot", much: "lot", "way more": "lot", viel: "lot", ganz: "lot", stark: "lot", "كثيرا": "lot", "كتير": "lot", "كثير": "lot",
  more: "normal", mehr: "normal", "اكثر": "normal",
};
const NUMBERS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, first: 1, second: 2, third: 3,
  eins: 1, ein: 1, eine: 1, zwei: 2, drei: 3, vier: 4, funf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, erste: 1, zweite: 2, dritte: 3,
  "واحد": 1, "اثنين": 2, "اثنان": 2, "ثلاثه": 3, "اربعه": 4, "خمسه": 5, "سته": 6, "سبعه": 7, "ثمانيه": 8, "تسعه": 9, "الاولى": 1, "الثانيه": 2, "الثالثه": 3,
};
const DIRS = { left: "left", right: "right", up: "up", down: "down", links: "left", rechts: "right", oben: "up", unten: "down", "اليسار": "left", "يسار": "left", "اليمين": "right", "يمين": "right", "فوق": "up", "الاعلى": "up", "تحت": "down", "الاسفل": "down" };

// ---------- Normalising what was heard ----------
const FILLERS = {
  en: ["please", "pls", "can you", "could you", "would you", "will you", "would you mind", "now", "just", "hey", "ok", "okay", "umm", "uh", "erm", "so", "go ahead and", "and"],
  de: ["bitte", "mal", "doch", "kannst du", "konntest du", "wurdest du", "jetzt", "hey", "ok", "okay", "ahm", "ah", "also", "ja", "na"],
  ar: ["من فضلك", "لو سمحت", "ممكن", "رجاء", "ارجوك", "يا", "هلا", "الان", "طيب", "بليز", "اوكي"],
};
// Heard often instead of what was said
const MISHEARD = [
  [/\bzoom ?and\b/g, "zoom in"], [/\bzoomin\b/g, "zoom in"], [/\bzoom it in\b/g, "zoom in"], [/\bzoomout\b/g, "zoom out"], [/\bsoon in\b/g, "zoom in"],
  [/\blook at mi\b/g, "look at me"], [/\blook at m\b/g, "look at me"], [/\bcome hear\b/g, "come here"], [/\bcome ear\b/g, "come here"], [/\bcomer\b/g, "come here"],
  [/\bkomm hier\b/g, "komm her"], [/\bkommer\b/g, "komm her"], [/\bschau mal mich an\b/g, "schau mich an"], [/\bstop\b/g, "stop"],
];

export function normalize(text) {
  let s = String(text || "").toLowerCase().slice(0, 300);
  // Arabic: no vowel marks or stretching, one form of alef, ya and ta marbuta, Arabic-Indic digits as digits
  s = s.replace(/[ً-ْٰـ]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/ة/g, "ه");
  s = s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  // Latin: umlauts and accents as plain letters ("näher" and "naher" both work), ß as ss
  s = s.replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "");
  s = s.replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  for (const [re, to] of MISHEARD) s = s.replace(re, to);
  return s;
}

function strip(s, names = []) {
  let out = ` ${s} `;
  for (const n of names) {
    const nn = normalize(n);
    if (nn) out = out.replace(new RegExp(` (hey |hi |ok |okay |يا )?${nn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} `, "g"), " ");
  }
  // A hesitation at the start ("um, zoom out"; "um" elsewhere is German: "dreh dich um")
  out = out.replace(/^ (?:um|uhm|uh|ahm|eh) /, " ");
  for (const list of Object.values(FILLERS)) for (const f of list) out = out.split(` ${f} `).join(" ");
  return out.replace(/\s+/g, " ").trim();
}

const amount = (v) => (v ? AMOUNT[v.trim()] || "normal" : "normal");
const dir = (v) => DIRS[v?.trim()] || null;
const numberOf = (v) => {
  const t = String(v || "").trim();
  if (/^[1-9]$/.test(t)) return Number(t);
  return NUMBERS[t] || null;
};
const target = (v) => String(v || "").trim().replace(/^(the|my|your|a|den|die|das|dem|der|dein|deine|deinen|meine|mein|ال)\s+/u, "").trim();
const shot = (v) => (numberOf(v) ? { n: numberOf(v) } : { name: target(v) });

// ---------- The phrases ----------
// [intent, regex on the normalised, stripped text (whole), (match) → args]; the first that matches wins
const AM_EN = "(?: (a little bit|a little|a bit|slightly|a lot|much|way more|more))?";
const AM_DE = "(?: (ein bisschen|ein wenig|etwas|viel|ganz|stark|mehr))?";
const AM_AR = "(?: (قليلا|شوي|شويه|كثيرا|كتير|كثير|اكثر))?";
const RULES = {
  en: [
    ["camera.save", /^(?:save|keep|remember|store) (?:this|the|that) (?:view|shot|camera|angle)(?: as (.{1,40}))?$/, (m) => ({ name: m[1] ? m[1].trim() : "" })],
    ["camera.reset", /^(?:reset (?:the )?(?:camera|view)|camera reset|back to auto|automatic camera|auto camera|normal view|default view|reset view)$/, () => ({})],
    ["camera.zoom", new RegExp(`^(?:zoom (?:in|closer)|closer|move closer|get closer|go closer|zoom)${AM_EN}$`), (m) => ({ dir: "in", amount: amount(m[1]) })],
    ["camera.zoom", new RegExp(`^(?:zoom out|further|farther|further away|farther away|pull back|zoom back|get further)${AM_EN}$`), (m) => ({ dir: "out", amount: amount(m[1]) })],
    ["camera.orbit", new RegExp(`^(?:(?:move|turn|rotate|orbit|pan|swing|go) )?(?:the )?camera (?:to the )?(left|right|up|down)${AM_EN}$`), (m) => ({ dir: dir(m[1]), amount: amount(m[2]) })],
    ["camera.orbit", new RegExp(`^(?:move|orbit|rotate|pan|swing) (?:to the )?(left|right|up|down)${AM_EN}$`), (m) => ({ dir: dir(m[1]), amount: amount(m[2]) })],
    ["camera.shot", /^(?:go to |switch to |show |use |show me )?(?:shot|camera|view) (?:number )?([\w ]{1,30})$/, (m) => shot(m[1])],
    ["camera.whole", /^(?:show (?:me )?(?:the )?whole room|(?:the )?whole room|wide shot|show everything|zoom all the way out|the entire room|show (?:me )?the entire room)$/, () => ({})],
    ["camera.above", /^(?:(?:show it |view it |view |look )?from above|top view|bird'?s eye(?: view)?|overhead(?: view)?|from the top)$/, () => ({})],
    ["camera.eye", /^(?:(?:at |to )?eye level|eye height)$/, () => ({})],
    ["camera.follow", /^(?:follow (?:the robot|him|her|it|you|yourself)|keep (?:the robot|it|him|her|yourself) in (?:the )?(?:frame|shot|view|picture))$/, () => ({ on: true })],
    ["camera.follow", /^(?:stop following|don'?t follow(?: (?:the robot|him|her|it))?|unfollow|stop following (?:the robot|him|her|it))$/, () => ({ on: false })],
    ["gaze.me", /^(?:look at me|look here|eyes on me|look at the camera|look into the camera|look me in the eyes?)$/, () => ({})],
    ["camera.robot", /^(?:show (?:me )?(?:the )?robot|focus on (?:the )?robot|look at (?:the )?robot|show yourself)$/, () => ({})],
    ["camera.show", /^(?:show me|let me see|zoom (?:in )?on|focus on|show) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["gaze.dir", /^look (up|down|left|right)$/, (m) => ({ dir: dir(m[1]) })],
    ["gaze.at", /^look (?:at|towards?) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.come", /^(?:come here|come over here|come to me|come closer|come over|come back here|come)$/, () => ({})],
    ["robot.charge", /^(?:go to (?:your )?(?:charger|charging pad|charging station|pad)|go (?:and )?(?:charge|recharge)|charge|recharge|go (?:and )?rest)$/, () => ({})],
    ["robot.home", /^(?:go home|go back home|back home|go back to your place)$/, () => ({})],
    ["robot.go", /^(?:go|walk|move|head|fly|hover) (?:over )?(?:to|towards) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.sit", /^(?:sit|sit down|take a seat|have a seat)$/, () => ({})],
    ["robot.sit", /^(?:sit|sit down) on (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.turn", /^(?:turn around|spin around|turn round|turn yourself around)$/, () => ({})],
    ["robot.stop", /^(?:stop moving|stay there|stay put|freeze|stop walking|stop right there|hold still|stand still)$/, () => ({ weak: false })],
    ["robot.stop", /^(?:stop|wait|stay)$/, () => ({ weak: true })],
  ],
  de: [
    ["camera.save", /^(?:speicher|speichere|merk dir|behalte|sichere) (?:diese|die|das|den) (?:ansicht|einstellung|bild|perspektive|blick)(?: als (.{1,40}))?$/, (m) => ({ name: m[1] ? m[1].trim() : "" })],
    ["camera.reset", /^(?:kamera zurucksetzen|setz die kamera zuruck|setze die kamera zuruck|zuruck auf automatisch|automatische kamera|normale ansicht|kamera automatisch|ansicht zurucksetzen)$/, () => ({})],
    ["camera.zoom", new RegExp(`^(?:zoom (?:rein|hinein|ran|naher|in)|reinzoomen|ranzoomen|naher(?: ran| heran)?|ran|heran|zoom)${AM_DE}$`), (m) => ({ dir: "in", amount: amount(m[1]) })],
    ["camera.zoom", new RegExp(`^(?:zoom (?:raus|heraus|out)|rauszoomen|weiter weg|weiter raus|weiter zuruck)${AM_DE}$`), (m) => ({ dir: "out", amount: amount(m[1]) })],
    ["camera.orbit", new RegExp(`^(?:(?:dreh|drehe|beweg|bewege|schwenk|schwenke) )?(?:die )?kamera (?:nach )?(links|rechts|oben|unten)${AM_DE}$`), (m) => ({ dir: dir(m[1]), amount: amount(m[2]) })],
    ["camera.orbit", new RegExp(`^(?:schwenk|schwenke|dreh|drehe) (?:nach )?(links|rechts|oben|unten)${AM_DE}$`), (m) => ({ dir: dir(m[1]), amount: amount(m[2]) })],
    ["camera.shot", /^(?:geh |wechsel |wechsle |zeig )?(?:zu |auf |zur )?(?:einstellung|kamera|ansicht|shot) (?:nummer )?([\p{L}\d ]{1,30})$/u, (m) => shot(m[1])],
    ["camera.whole", /^(?:zeig (?:mir )?den ganzen raum|den ganzen raum|ganzer raum|totale|zeig alles|alles zeigen|der ganze raum)$/, () => ({})],
    ["camera.above", /^(?:von oben|vogelperspektive|draufsicht|ansicht von oben|zeig es von oben)$/, () => ({})],
    ["camera.eye", /^(?:auf augenhohe|augenhohe|in augenhohe)$/, () => ({})],
    ["camera.follow", /^(?:folge (?:dem roboter|ihm|ihr|dir)|folg (?:dem roboter|ihm|ihr)|verfolge (?:den roboter|ihn|sie))$/, () => ({ on: true })],
    ["camera.follow", /^(?:nicht mehr folgen|hor auf zu folgen|horauf zu folgen|folgen aus|nicht folgen)$/, () => ({ on: false })],
    ["gaze.me", /^(?:schau mich an|guck mich an|sieh mich an|schau zu mir|guck zu mir|schau in die kamera|guck in die kamera|schau her|guck her|sieh her)$/, () => ({})],
    ["camera.robot", /^(?:zeig (?:mir )?(?:den )?roboter|zeig dich)$/, () => ({})],
    ["camera.show", /^(?:zeig mir|zeige mir|zeig) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["gaze.dir", /^(?:schau|guck|sieh) (?:nach )?(oben|unten|links|rechts)$/, (m) => ({ dir: dir(m[1]) })],
    ["gaze.at", /^(?:schau|guck|sieh) (?:dir )?(?:auf |zum |zur |zu )?(.{1,40}?) an$/, (m) => ({ target: target(m[1]) })],
    ["gaze.at", /^(?:schau|guck|sieh) (?:auf|zum|zur|zu) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.come", /^(?:komm (?:her|hierher|zu mir|naher|mal her|naher ran|ran|hier her)|komm)$/, () => ({})],
    ["robot.charge", /^(?:geh (?:zu deiner |zur |an deine |an die |zu der )?ladestation|geh laden|lad dich auf|aufladen|geh dich aufladen|ruh dich aus)$/, () => ({})],
    ["robot.home", /^(?:geh nach hause|nach hause|geh heim|geh zuruck an deinen platz)$/, () => ({})],
    ["robot.go", /^(?:geh|lauf|flieg|fahr|schweb) (?:zu |zum |zur |an den |an die |ans |in die |ins |zu dem |zu der )(.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.sit", /^(?:setz dich(?: hin)?|hinsetzen|nimm platz)$/, () => ({})],
    ["robot.sit", /^setz dich (?:auf|aufs|in) (?:den |die |das )?(.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.turn", /^(?:dreh dich um|umdrehen|dreh dich herum|dreh dich rum)$/, () => ({})],
    ["robot.stop", /^(?:bleib stehen|bleib da|bleib hier|steh still|anhalten|halt an|stehen bleiben)$/, () => ({ weak: false })],
    ["robot.stop", /^(?:stopp|stop|halt|warte)$/, () => ({ weak: true })],
  ],
  ar: [
    ["camera.save", /^(?:احفظ|خزن|احتفظ ب) (?:هذا المنظر|هذه اللقطه|المنظر|اللقطه|هذا)(?: باسم (.{1,40}))?$/, (m) => ({ name: m[1] ? m[1].trim() : "" })],
    ["camera.reset", /^(?:اعد ضبط الكاميرا|ارجع الكاميرا|الكاميرا تلقائي|كاميرا تلقائيه|رجوع للتلقائي|ارجع للتلقائي|المنظر العادي)$/, () => ({})],
    ["camera.zoom", new RegExp(`^(?:قرب|قربي|كبر|كبري|اقترب|اقتربي|زوم ان|زوم|قرب الكاميرا|كبر الصوره)${AM_AR}$`), (m) => ({ dir: "in", amount: amount(m[1]) })],
    ["camera.zoom", new RegExp(`^(?:بعد|بعدي|ابعد|ابتعد|ابتعدي|صغر|صغري|زوم اوت|بعد الكاميرا|صغر الصوره)${AM_AR}$`), (m) => ({ dir: "out", amount: amount(m[1]) })],
    ["camera.orbit", new RegExp(`^(?:حرك الكاميرا|لف الكاميرا|دور الكاميرا|ادر الكاميرا|الكاميرا) (?:الى |ل)?(اليسار|يسار|اليمين|يمين|فوق|الاعلى|تحت|الاسفل)${AM_AR}$`), (m) => ({ dir: dir(m[1]), amount: amount(m[2]) })],
    ["camera.shot", /^(?:اذهب الى |روح على |روح ل |اعرض |بدل الى )?(?:اللقطه|لقطه|الكاميرا|كاميرا|المنظر) (?:رقم )?([\p{L}\d ]{1,30})$/u, (m) => shot(m[1])],
    ["camera.whole", /^(?:(?:ارني |اريني |وريني |اعرض )?(?:الغرفه كلها|كل الغرفه|الغرفه كامله))$/, () => ({})],
    ["camera.above", /^(?:من فوق|من الاعلى|منظر علوي|من الاعلي|من الاعلى للاسفل)$/, () => ({})],
    ["camera.eye", /^(?:على مستوى العين|مستوى العين|بمستوى العين)$/, () => ({})],
    ["camera.follow", /^(?:اتبع الروبوت|تابع الروبوت|اتبعه|تابعه|لاحق الروبوت|اتبع نفسك)$/, () => ({ on: true })],
    ["camera.follow", /^(?:توقف عن المتابعه|لا تتبعه|بطل تتبع|اوقف المتابعه|كفى متابعه)$/, () => ({ on: false })],
    ["gaze.me", /^(?:انظر الي|انظري الي|بص لي|بص علي|بصلي|شوفني|طالعني|انظر الى الكاميرا|بص للكاميرا|انظر هنا|طالع فيني)$/, () => ({})],
    ["camera.robot", /^(?:ارني الروبوت|اريني الروبوت|وريني الروبوت|اعرض الروبوت)$/, () => ({})],
    ["camera.show", /^(?:ارني|اريني|وريني|فرجيني|اعرض) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["gaze.dir", /^(?:انظر|بص|طالع|انظري) (?:الى |ل)?(فوق|الاعلى|تحت|الاسفل|يمين|اليمين|يسار|اليسار)$/, (m) => ({ dir: dir(m[1]) })],
    ["gaze.at", /^(?:انظر الى|انظري الى|بص على|بص ل|طالع|طالع على) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.come", /^(?:تعال|تعالي|تعال هنا|تعال الي|تعال لعندي|اقترب مني|تعالى هنا|تعالى|تعالي هنا)$/, () => ({})],
    ["robot.charge", /^(?:اذهب الى الشاحن|روح على الشاحن|روح للشاحن|اشحن|اشحن نفسك|اذهب لتشحن)$/, () => ({})],
    ["robot.home", /^(?:ارجع للبيت|روح البيت|اذهب الى البيت|ارجع مكانك|ارجع لمكانك)$/, () => ({})],
    ["robot.go", /^(?:اذهب الى|روح على|روح ل|روح الى|امش الى|اذهب ل|اذهبي الى) (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.sit", /^(?:اجلس|اقعد|اجلسي|اقعدي)$/, () => ({})],
    ["robot.sit", /^(?:اجلس|اقعد|اجلسي|اقعدي) على (.{1,40})$/, (m) => ({ target: target(m[1]) })],
    ["robot.turn", /^(?:استدر|استديري|لف حالك|دور حالك|لف نفسك|استدر للخلف)$/, () => ({})],
    ["robot.stop", /^(?:خليك مكانك|ابق مكانك|ابقى مكانك|اثبت|قف مكانك)$/, () => ({ weak: false })],
    ["robot.stop", /^(?:توقف|قف|اوقف|استنى|وقف)$/, () => ({ weak: true })],
  ],
};

// The Arabic phrases are written with the letters normalize() leaves (ى → ي, أ/إ/آ → ا, ة → ه)
RULES.ar = RULES.ar.map(([intent, re, args]) => [intent, new RegExp(re.source.replace(/ى/g, "ي").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه"), re.flags), args]);
const PRONOUNS = new Set(["me", "it", "him", "her", "this", "that", "mich", "es", "ihn", "sie", "das", "مني", "هذا", "ني"]);

export const LANGS = Object.keys(RULES);

// The whole utterance must be one command (fillers and the robot's name aside). The language you speak first,
// then the others (people mix them). names: the robot's/characters' names, ignored where they appear.
export function match(text, { names = [], lang = "" } = {}) {
  const heard = strip(normalize(text), names);
  if (!heard || heard.split(" ").length > 9) return null;
  const order = [lang, ...LANGS].filter((l, i, a) => l && RULES[l] && a.indexOf(l) === i);
  for (const l of order) {
    for (const [intent, re, args] of RULES[l]) {
      const m = re.exec(heard);
      if (m) {
        const a = args(m);
        // A target that's empty after the little words is no target
        if ("target" in a && (PRONOUNS.has(a.target) || (!a.target && !intent.startsWith("robot.sit")))) continue;
        if (intent === "camera.orbit" && !a.dir) continue;
        if (intent === "camera.shot" && !a.n && !a.name) continue;
        return { intent, args: a, lang: l, heard };
      }
    }
  }
  return null;
}

// The phrases shown in Settings → Voice → Quick voice commands (English source; translated on the page)
export const HELP = [
  ["Camera", ["zoom in", "zoom out a lot", "move the camera left", "show me the sofa", "show the whole room", "from above", "eye level", "follow the robot", "stop following", "go to shot 2", "save this view as cozy", "reset the camera"]],
  ["Where it looks", ["look at me", "look at the window", "look up"]],
  ["Where it goes", ["come here", "go to the desk", "sit down", "go to your charger", "go home", "turn around", "stop moving"]],
];

export function labels() {
  // (and the directions the page says: "Camera: left", "Looking up")
  return [...HELP.flatMap(([title, list]) => [title, ...list]), "left", "right", "up", "down"];
}
