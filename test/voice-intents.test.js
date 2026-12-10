// Quick voice commands (src/js/voice/intents.mjs): many phrasings in English, German and Arabic, fillers, the
// robot's name and mis-hearings tolerated, longer sentences and everyday words left to the AI.
const { test, describe, before } = require("node:test");
const assert = require("node:assert/strict");

let I;
before(async () => (I = await import("../src/js/voice/intents.mjs")));
const is = (text, intent, args = null, opts = {}) => {
  const m = I.match(text, opts);
  assert.ok(m, `"${text}" should be ${intent}`);
  assert.equal(m.intent, intent, `"${text}"`);
  if (args) for (const [k, v] of Object.entries(args)) assert.deepEqual(m.args[k], v, `"${text}" ${k}`);
  return m;
};
const none = (text, opts = {}) => assert.equal(I.match(text, opts), null, `"${text}" should go to the AI`);

describe("quick voice commands: English", () => {
  test("camera", () => {
    is("Zoom in", "camera.zoom", { dir: "in", amount: "normal" });
    is("zoom in a little", "camera.zoom", { dir: "in", amount: "little" });
    is("Please zoom in a lot!", "camera.zoom", { dir: "in", amount: "lot" });
    is("closer", "camera.zoom", { dir: "in" });
    is("zoom out a bit", "camera.zoom", { dir: "out", amount: "little" });
    is("further away", "camera.zoom", { dir: "out" });
    is("move the camera left", "camera.orbit", { dir: "left" });
    is("camera up a little", "camera.orbit", { dir: "up", amount: "little" });
    is("orbit right", "camera.orbit", { dir: "right" });
    is("look at the robot", "camera.robot");
    is("show me the sofa", "camera.show", { target: "sofa" });
    is("show me my desk", "camera.show", { target: "desk" });
    is("show the whole room", "camera.whole");
    is("the whole room", "camera.whole");
    is("from above", "camera.above");
    is("bird's eye view", "camera.above");
    is("eye level", "camera.eye");
    is("follow the robot", "camera.follow", { on: true });
    is("stop following", "camera.follow", { on: false });
    is("go to shot 2", "camera.shot", { n: 2 });
    is("shot three", "camera.shot", { n: 3 });
    is("camera cozy corner", "camera.shot", { name: "cozy corner" });
    is("save this view as Cozy", "camera.save", { name: "cozy" });
    is("save this view", "camera.save", { name: "" });
    is("reset the camera", "camera.reset");
    is("back to auto", "camera.reset");
  });

  test("gaze and where it goes", () => {
    is("look at me", "gaze.me");
    is("Look at the camera", "gaze.me");
    is("look up", "gaze.dir", { dir: "up" });
    is("look at the window", "gaze.at", { target: "window" });
    is("come here", "robot.come");
    is("come hear", "robot.come"); // mis-heard
    is("go to the sofa", "robot.go", { target: "sofa" });
    is("walk over to your desk", "robot.go", { target: "desk" });
    is("sit down", "robot.sit");
    is("sit on the armchair", "robot.sit", { target: "armchair" });
    is("go to your charger", "robot.charge");
    is("go home", "robot.home");
    is("turn around", "robot.turn");
    is("stop moving", "robot.stop", { weak: false });
    is("stop", "robot.stop", { weak: true });
  });

  test("the robot's name and fillers are tolerated", () => {
    is("Hey Atlas, zoom in please", "camera.zoom", null, { names: ["Atlas"] });
    is("Mira come here", "robot.come", null, { names: ["Atlas", "Mira"] });
    is("okay can you look at me", "gaze.me");
    is("um, zoom out", "camera.zoom", { dir: "out" });
    is("zoomin", "camera.zoom", { dir: "in" });
    is("look at mi", "gaze.me");
  });

  test("sentences and everyday words go to the AI", () => {
    none("right");
    none("left");
    none("can you tell me why the sky is blue");
    none("I want to zoom in on that idea of yours later today maybe");
    none("show me");
    none("look at");
    none("what a nice room");
    none("");
    none("thank you");
  });
});

describe("quick voice commands: German", () => {
  test("camera", () => {
    is("Zoom rein", "camera.zoom", { dir: "in" });
    is("näher ran bitte", "camera.zoom", { dir: "in" });
    is("zoom raus", "camera.zoom", { dir: "out" });
    is("weiter weg ein bisschen", "camera.zoom", { dir: "out", amount: "little" });
    is("Kamera nach links", "camera.orbit", { dir: "left" });
    is("schwenk nach oben", "camera.orbit", { dir: "up" });
    is("zeig mir den Roboter", "camera.robot");
    is("zeig mir das Sofa", "camera.show", { target: "sofa" });
    is("zeig den ganzen Raum", "camera.whole");
    is("von oben", "camera.above");
    is("auf Augenhöhe", "camera.eye");
    is("folge dem Roboter", "camera.follow", { on: true });
    is("nicht mehr folgen", "camera.follow", { on: false });
    is("Einstellung zwei", "camera.shot", { n: 2 });
    is("geh zu Kamera 4", "camera.shot", { n: 4 });
    is("speichere diese Ansicht als Gemütlich", "camera.save", { name: "gemutlich" });
    is("Kamera zurücksetzen", "camera.reset");
  });

  test("gaze and where it goes", () => {
    is("schau mich an", "gaze.me");
    is("guck mal her", "gaze.me");
    is("schau nach oben", "gaze.dir", { dir: "up" });
    is("schau dir das Fenster an", "gaze.at", { target: "fenster" });
    is("schau zum Fenster", "gaze.at", { target: "fenster" });
    is("komm her", "robot.come");
    is("komm mal her", "robot.come");
    is("komm hier", "robot.come"); // mis-heard
    is("geh zum Sofa", "robot.go", { target: "sofa" });
    is("setz dich hin", "robot.sit");
    is("setz dich auf den Sessel", "robot.sit", { target: "sessel" });
    is("geh zur Ladestation", "robot.charge");
    is("geh nach Hause", "robot.home");
    is("dreh dich um", "robot.turn");
    is("bleib stehen", "robot.stop", { weak: false });
    is("stopp", "robot.stop", { weak: true });
  });

  test("German sentences go to the AI", () => {
    none("ich finde den Raum schön");
    none("kannst du mir erklären warum der Himmel blau ist");
    none("rechts");
  });
});

describe("quick voice commands: Arabic", () => {
  test("camera", () => {
    is("قرّب", "camera.zoom", { dir: "in" });
    is("قرّب قليلاً", "camera.zoom", { dir: "in", amount: "little" });
    is("كبّر كثيراً", "camera.zoom", { dir: "in", amount: "lot" });
    is("ابتعد", "camera.zoom", { dir: "out" });
    is("حرّك الكاميرا إلى اليسار", "camera.orbit", { dir: "left" });
    is("الكاميرا فوق", "camera.orbit", { dir: "up" });
    is("أرني الروبوت", "camera.robot");
    is("أرني الكنبة", "camera.show", { target: "الكنبه" });
    is("الغرفة كلها", "camera.whole");
    is("من فوق", "camera.above");
    is("على مستوى العين", "camera.eye");
    is("اتبع الروبوت", "camera.follow", { on: true });
    is("توقف عن المتابعة", "camera.follow", { on: false });
    is("اللقطة رقم ٢", "camera.shot", { n: 2 });
    is("لقطة ثلاثة", "camera.shot", { n: 3 });
    is("احفظ هذا المنظر باسم الركن", "camera.save", { name: "الركن" });
    is("أعد ضبط الكاميرا", "camera.reset");
  });

  test("gaze and where it goes", () => {
    is("انظر إليّ", "gaze.me");
    is("بص لي", "gaze.me");
    is("انظر إلى فوق", "gaze.dir", { dir: "up" });
    is("انظر إلى النافذة", "gaze.at", { target: "النافذه" });
    is("تعال هنا", "robot.come");
    is("تعال", "robot.come");
    is("اذهب إلى المكتب", "robot.go", { target: "المكتب" });
    is("اجلس", "robot.sit");
    is("اذهب إلى الشاحن", "robot.charge");
    is("ارجع للبيت", "robot.home");
    is("استدر", "robot.turn");
    is("خليك مكانك", "robot.stop", { weak: false });
    is("توقف", "robot.stop", { weak: true });
    is("من فضلك تعال", "robot.come");
  });

  test("Arabic sentences go to the AI", () => {
    none("ما رأيك في هذه الغرفة الجميلة");
    none("اليمين");
  });
});

describe("normalising and the help list", () => {
  test("normalize: case, punctuation, umlauts, Arabic forms and digits", () => {
    assert.equal(I.normalize("  Zoom IN!!! "), "zoom in");
    assert.equal(I.normalize("Näher"), "naher");
    assert.equal(I.normalize("أُنظُر إلى"), "انظر الي");
    assert.equal(I.normalize("رقم ٣"), "رقم 3");
  });

  test("every phrase in the help list is recognised", () => {
    for (const [, list] of I.HELP) for (const phrase of list) assert.ok(I.match(phrase), phrase);
  });

  test("the language spoken is tried first", () => {
    assert.equal(I.match("zoom", { lang: "de" }).lang, "de");
    assert.equal(I.match("zoom", { lang: "en" }).lang, "en");
  });
});

describe("the help list in German and Arabic says phrases that work", () => {
  test("every translated phrase is the same command as the English one", async () => {
    const { pathToFileURL } = require("node:url");
    const path = require("node:path");
    for (const lang of ["de", "ar"]) {
      const catalog = (await import(pathToFileURL(path.join(__dirname, "..", "src", "js", "i18n", `${lang}.js`)).href)).default;
      for (const [, list] of I.HELP) {
        for (const phrase of list) {
          const translated = catalog[phrase];
          assert.ok(translated, `${lang}: "${phrase}" is translated`);
          const want = I.match(phrase).intent;
          const got = I.match(translated, { lang })?.intent;
          assert.equal(got, want, `${lang}: "${translated}" (for "${phrase}")`);
        }
      }
    }
  });
});
