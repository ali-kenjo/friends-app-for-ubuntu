// The whiteboard folder's page pictures (1.3, B.5): a save draws only the pages that changed since the last one
// (src/js/whiteboard/page-pictures.mjs).
const { test } = require("node:test");
const assert = require("node:assert/strict");

const page = (id, text) => ({ id, items: [{ id: `${id}-t`, type: "text", x: 10, y: 10, width: 200, height: 40, text }] });

async function load() {
  return import("../src/js/whiteboard/page-pictures.mjs");
}

// A stand-in for drawing: counts the pages drawn and makes a picture that tells which page and what was asked
function drawer() {
  const calls = [];
  const draw = (pg, want) => {
    calls.push({ id: pg.id, ...want });
    const text = pg.items.map((i) => i.text).join("|");
    return { png: want.png ? `png:${text}` : "", jpeg: want.jpeg ? `jpeg:${text}` : "" };
  };
  return { calls, draw };
}

test("the same content gives the same key; any change gives another", async () => {
  const { pageKey } = await load();
  assert.equal(pageKey(page("a", "Hello")), pageKey(page("a", "Hello")));
  assert.notEqual(pageKey(page("a", "Hello")), pageKey(page("a", "Hello!")));
  assert.notEqual(pageKey(page("a", "Hello")), pageKey(page("b", "Hello")));
  assert.notEqual(pageKey(page("a", "مرحبا")), pageKey(page("a", "مرحبه")));
});

test("a save draws only the pages that changed since the last save", async () => {
  const { createPagePictures } = await load();
  const pics = createPagePictures();
  const d = drawer();
  const pages = [page("p1", "One"), page("p2", "Two"), page("p3", "Three")];

  const first = pics.take(pages, { png: true, draw: d.draw });
  assert.equal(first.drawn, 3);
  assert.deepEqual(first.pngs, ["png:One", "png:Two", "png:Three"]);

  const again = pics.take(pages, { png: true, draw: d.draw });
  assert.equal(again.drawn, 0, "nothing changed: nothing drawn");
  assert.deepEqual(again.pngs, first.pngs, "every page's picture is still sent");

  const edited = [pages[0], page("p2", "Two, edited"), pages[2]];
  const third = pics.take(edited, { png: true, draw: d.draw });
  assert.equal(third.drawn, 1);
  assert.deepEqual(third.pngs, ["png:One", "png:Two, edited", "png:Three"]);
  assert.deepEqual(d.calls.slice(3).map((c) => c.id), ["p2"]);
});

test("pages moved around keep their pictures; a removed page's picture is forgotten", async () => {
  const { createPagePictures } = await load();
  const pics = createPagePictures();
  const d = drawer();
  const a = page("a", "A");
  const b = page("b", "B");
  pics.take([a, b], { png: true, draw: d.draw });
  const swapped = pics.take([b, a], { png: true, draw: d.draw });
  assert.equal(swapped.drawn, 0);
  assert.deepEqual(swapped.pngs, ["png:B", "png:A"]);
  pics.take([b], { png: true, draw: d.draw });
  const back = pics.take([b, a], { png: true, draw: d.draw });
  assert.equal(back.drawn, 1, "only what this save had is kept, so a page that left is drawn again");
});

test("the PDF's page pictures: drawn only for the pages that need one, and reused like the PNGs", async () => {
  const { createPagePictures } = await load();
  const pics = createPagePictures();
  const d = drawer();
  const pages = [page("en", "Plan"), page("ar", "خطة")];
  const picture = (pg) => pg.id === "ar";

  const pdfOnly = pics.take(pages, { png: false, picture, draw: d.draw });
  assert.equal(pdfOnly.drawn, 1, "a Latin page isn't drawn when no PNGs are wanted");
  assert.deepEqual(pdfOnly.pngs, []);
  assert.deepEqual(pdfOnly.pdfPictures, [null, "jpeg:خطة"]);
  assert.deepEqual(d.calls[0], { id: "ar", png: false, jpeg: true });

  // PNGs switched on: each page drawn once more for its PNG only; the Arabic page keeps its JPEG
  const both = pics.take(pages, { png: true, picture, draw: d.draw });
  assert.equal(both.drawn, 2);
  assert.deepEqual(d.calls[2], { id: "ar", png: true, jpeg: false });
  assert.deepEqual(both.pdfPictures, [null, "jpeg:خطة"]);
  assert.equal(pics.take(pages, { png: true, picture, draw: d.draw }).drawn, 0);
});

test("a page that couldn't be drawn is sent empty and tried again on the next save", async () => {
  const { createPagePictures } = await load();
  const pics = createPagePictures();
  let fail = true;
  const draw = (pg) => {
    if (fail) throw new Error("canvas lost");
    return { png: `png:${pg.id}`, jpeg: "" };
  };
  const broken = pics.take([page("x", "X")], { png: true, draw });
  assert.deepEqual(broken.pngs, [""]);
  fail = false;
  const fixed = pics.take([page("x", "X")], { png: true, draw });
  assert.equal(fixed.drawn, 1);
  assert.deepEqual(fixed.pngs, ["png:x"]);
});

test("a page drawn while a picture or diagram on it was still loading is drawn again once it's there", async () => {
  const { createPagePictures } = await load();
  const pics = createPagePictures();
  const d = drawer();
  const pages = [page("art", "With a picture"), page("plain", "Text only")];
  let loaded = "-";
  const variant = (pg) => (pg.id === "art" ? loaded : "");
  assert.equal(pics.take(pages, { png: true, draw: d.draw, variant }).drawn, 2);
  assert.equal(pics.take(pages, { png: true, draw: d.draw, variant }).drawn, 0, "still loading: nothing new to draw");
  loaded = "1";
  const now = pics.take(pages, { png: true, draw: d.draw, variant });
  assert.equal(now.drawn, 1, "the page with the picture, now loaded");
  assert.deepEqual(d.calls.slice(2).map((c) => c.id), ["art"]);
  assert.equal(pics.take(pages, { png: true, draw: d.draw, variant }).drawn, 0);
});
