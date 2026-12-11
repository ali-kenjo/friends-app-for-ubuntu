// ---------- The pictures of a board's pages for the whiteboard folder (1.3, B.5) ----------
// Saving a board sends a PNG of every page (and, for the PDF, a JPEG of each page its fonts can't show). Drawing a
// page and encoding it is the slow part of a save, and auto-save runs a few seconds after every change, so the
// pictures are remembered by what the page holds: a save draws only the pages that changed since the last one.
// Pure (no page needed): the drawing itself is passed in. A page's picture depends on its content and on which of its
// pictures and diagrams were loaded when it was drawn (files.js loads them first; variant below).

// A short fingerprint of a text (cyrb53, public domain: 53 bits, fast)
function fingerprint(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// What a page looks like, as a key: the same content gives the same key
export function pageKey(page) {
  let text = "";
  try {
    text = JSON.stringify(page) || "";
  } catch {
    return null;
  }
  return `${text.length}:${fingerprint(text)}`;
}

// Remembers the pictures of the pages last saved. take(pages, { png, picture, draw, variant }):
//   png: a PNG of every page is wanted; picture(page): this page needs a JPEG for the PDF;
//   variant(page): what else decides how the page looks (which of its pictures and diagrams were loaded), so a page
//   drawn while one was still loading is drawn again once it's there;
//   draw(page, { png, jpeg }): draws the page once and returns { png, jpeg } (data URLs) for what was asked.
// Returns { pngs, pdfPictures, drawn } (drawn: how many pages had to be drawn). Only the pages of this save are
// kept afterwards, so it holds no more than one save's pictures.
export function createPagePictures() {
  let known = new Map();
  return {
    take(pages, { png = true, picture = () => false, draw, variant = () => "" }) {
      const pngs = [];
      const pdfPictures = [];
      const next = new Map();
      let drawn = 0;
      for (const page of pages) {
        const jpeg = Boolean(picture(page));
        if (!png && !jpeg) {
          pdfPictures.push(null);
          continue;
        }
        const content = pageKey(page);
        const key = content && `${content}|${variant(page) || ""}`;
        let hit = (key && (next.get(key) || known.get(key))) || {};
        const want = { png: png && !hit.png, jpeg: jpeg && !hit.jpeg };
        if (want.png || want.jpeg) {
          let got = null;
          try {
            got = draw(page, want) || null;
          } catch {
            got = null;
          }
          drawn++;
          // A page that couldn't be drawn is tried again next time
          if (got) hit = { png: hit.png || got.png || "", jpeg: hit.jpeg || got.jpeg || "" };
          else hit = { png: hit.png || "", jpeg: hit.jpeg || "", failed: true };
        }
        if (key && !hit.failed) next.set(key, hit);
        if (png) pngs.push(hit.png || "");
        pdfPictures.push(jpeg ? hit.jpeg || null : null);
      }
      known = next;
      return { pngs, pdfPictures, drawn };
    },
    clear() {
      known = new Map();
    },
  };
}
