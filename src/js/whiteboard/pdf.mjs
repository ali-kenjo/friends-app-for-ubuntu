// ---------- Pure-JS multi-page vector PDF 1.4 writer for Friends whiteboards (1.3, B.5) ----------
// Zero external dependencies, works offline in Node and browser. Each whiteboard page (1600 x 1000) is written
// as a landscape vector PDF page (792 x 495 pt) with crisp vector shapes, frames, connectors, arrows, strokes,
// sticky notes, checklists, tables, diagrams, and searchable text. Pictures and drawn diagrams come as JPEGs made by the
// page (art: one per item, placed in its box); a page with writing its fonts can't show comes as one JPEG (pictures).
import { ITEM_TYPES } from "./model.mjs";

const THEMES = {
  classic: { bg: "#ffffff", ink: "#1e293b" },
  paper: { bg: "#faf8f5", ink: "#1e293b" },
  midnight: { bg: "#0f172a", ink: "#f1f5f9" },
  chalkboard: { bg: "#1c3326", ink: "#f8fafc" },
};

const PAGE_W = 792; // pt (11 in)
const PAGE_H = 495; // pt (exact 16:10 aspect ratio for 1600 x 1000 board)
const BOARD_W = 1600;
const S = PAGE_W / BOARD_W; // 0.495 pt per board unit

const STICKY_COLORS = {
  yellow: "#fef08a",
  blue: "#bfdbfe",
  green: "#bbf7d0",
  pink: "#fbcfe8",
  orange: "#fed7aa",
  purple: "#e9d5ff",
};

const n = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
const bx = (x) => n(x * S);
const by = (y) => n(PAGE_H - y * S);

// Parse #rgb, #rrggbb, or named sticky/color token → [r, g, b] in 0..1
function hexToRgb(color, fallback = [0.12, 0.16, 0.23]) {
  if (!color || color === "none" || color === "transparent") return null;
  let c = String(color).trim().toLowerCase();
  if (STICKY_COLORS[c]) c = STICKY_COLORS[c];
  const NAMED = {
    black: "#000000", white: "#ffffff", red: "#dc2626", blue: "#2563eb", green: "#16a34a",
    yellow: "#eab308", orange: "#ea580c", purple: "#9333ea", pink: "#db2777", gray: "#64748b", grey: "#64748b",
  };
  if (NAMED[c]) c = NAMED[c];
  const m = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) return fallback;
  const h = m[1].length === 3 ? m[1].split("").map((x) => x + x).join("") : m[1];
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}

const rgbFill = (rgb) => `${n(rgb[0])} ${n(rgb[1])} ${n(rgb[2])} rg`;
const rgbStroke = (rgb) => `${n(rgb[0])} ${n(rgb[1])} ${n(rgb[2])} RG`;

// Whether the PDF's built-in fonts (Helvetica, WinAnsi) can write a text: Latin-1 and the few marks pdfStr maps.
// Arabic, Cyrillic, Greek, CJK, emoji… can't: such a page goes into the PDF as a picture of it (1.3).
const MAPPED = new Set([0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x2192, 0x2190]);
export function encodable(text) {
  for (const ch of String(text ?? "")) {
    const cp = ch.codePointAt(0);
    if (cp < 32 || (cp >= 32 && cp <= 126) || (cp >= 160 && cp <= 255) || MAPPED.has(cp)) continue;
    return false;
  }
  return true;
}

// Whether a page has writing the PDF's fonts can't show (anywhere in its items or its name)
const NOT_TEXT = new Set(["id", "src", "url", "href", "dataUrl", "image", "imageId", "fontFamily"]);
export function pageNeedsPicture(page) {
  const walk = (v, key = "") => {
    if (typeof v === "string") return !NOT_TEXT.has(key) && !encodable(v);
    if (Array.isArray(v)) return v.some((x) => walk(x, key));
    if (v && typeof v === "object") return Object.entries(v).some(([k, x]) => walk(x, k));
    return false;
  };
  return walk(page?.name) || walk(page?.items || []);
}

// A text string for the PDF's own fields (its title): WinAnsi when it can be, UTF-16 otherwise
function pdfText(text) {
  const s = String(text ?? "");
  if (encodable(s)) return pdfStr(s);
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

// WinAnsi-safe PDF string escaping (keeps ASCII + Latin-1 umlauts/accents; replaces unencodable glyphs cleanly)
function pdfStr(text) {
  let out = "(";
  for (const ch of String(text || "")) {
    const cp = ch.codePointAt(0);
    if (ch === "\\" || ch === "(" || ch === ")") out += "\\" + ch;
    else if (cp >= 32 && cp <= 126) out += ch;
    else if (cp >= 160 && cp <= 255) out += "\\" + cp.toString(8).padStart(3, "0");
    else if (cp === 0x2013 || cp === 0x2014) out += "-";
    else if (cp === 0x2018 || cp === 0x2019) out += "'";
    else if (cp === 0x201c || cp === 0x201d) out += '"';
    else if (cp === 0x2022) out += "\\225";
    else if (cp === 0x2026) out += "...";
    else if (cp === 0x2192) out += "->";
    else if (cp === 0x2190) out += "<-";
    else out += "?";
  }
  return out + ")";
}

// Greedy word-wrap into lines that fit maxWidth (in pt) for Helvetica at fontSizePt
function wrapText(text, maxWidthPt, fontSizePt) {
  const charW = fontSizePt * 0.54;
  const maxChars = Math.max(8, Math.floor(maxWidthPt / Math.max(2, charW)));
  const lines = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const words = raw.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let cur = "";
    for (const w of words) {
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= maxChars) cur += " " + w;
      else {
        lines.push(cur);
        cur = w;
      }
      while (cur.length > maxChars + 4) {
        lines.push(cur.slice(0, maxChars));
        cur = cur.slice(maxChars);
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

function drawTextLines(ops, lines, xPt, topYPt, fontSizePt, colorRgb, { bold = false, maxLines = 40 } = {}) {
  if (!lines.length) return;
  const lead = n(fontSizePt * 1.28);
  ops.push("BT");
  ops.push(`${bold ? "/F2" : "/F1"} ${n(fontSizePt)} Tf`);
  ops.push(rgbFill(colorRgb));
  let y = topYPt - fontSizePt;
  for (const line of lines.slice(0, maxLines)) {
    ops.push(`1 0 0 1 ${n(xPt)} ${n(y)} Tm ${pdfStr(line)} Tj`);
    y -= lead;
  }
  ops.push("ET");
}

function drawArrowhead(ops, x1, y1, x2, y2, sizePt, colorRgb) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const a1 = ang + Math.PI * 0.82;
  const a2 = ang - Math.PI * 0.82;
  ops.push(rgbFill(colorRgb));
  ops.push(`${n(x2)} ${n(y2)} m ${n(x2 + Math.cos(a1) * sizePt)} ${n(y2 + Math.sin(a1) * sizePt)} l ${n(x2 + Math.cos(a2) * sizePt)} ${n(y2 + Math.sin(a2) * sizePt)} l f`);
}

function drawEllipsePath(ops, cx, cy, rx, ry) {
  const k = 0.55228475;
  ops.push(
    `${n(cx + rx)} ${n(cy)} m`,
    `${n(cx + rx)} ${n(cy + ry * k)} ${n(cx + rx * k)} ${n(cy + ry)} ${n(cx)} ${n(cy + ry)} c`,
    `${n(cx - rx * k)} ${n(cy + ry)} ${n(cx - rx)} ${n(cy + ry * k)} ${n(cx - rx)} ${n(cy)} c`,
    `${n(cx - rx)} ${n(cy - ry * k)} ${n(cx - rx * k)} ${n(cy - ry)} ${n(cx)} ${n(cy - ry)} c`,
    `${n(cx + rx * k)} ${n(cy - ry)} ${n(cx + rx)} ${n(cy - ry * k)} ${n(cx + rx)} ${n(cy)} c`,
  );
}

function itemCenter(it) {
  const w = Number(it.width) || 120;
  const h = Number(it.height) || 80;
  return [bx((it.x || 0) + w / 2), by((it.y || 0) + h / 2)];
}

// place(item) → the name of its picture in the page's resources (art), or null: the labelled box
function renderPageStream(page, theme, place = () => null) {
  const ops = [];
  const bgRgb = hexToRgb(theme.bg, [1, 1, 1]);
  const inkRgb = hexToRgb(theme.ink, [0.12, 0.16, 0.23]);
  const mutedRgb = [0.42, 0.46, 0.53];

  // Page background
  ops.push("q", rgbFill(bgRgb), `0 0 ${PAGE_W} ${PAGE_H} re f`, "Q");

  const items = page.items || [];
  const byId = new Map(items.map((it) => [it.id, it]));

  // Draw frames first, then connectors, then everything else
  const isConn = (it) => it.type === "connector" || (it.type === ITEM_TYPES.SHAPE && it.shapeType === "connector");
  const order = [
    ...items.filter((it) => it.type === ITEM_TYPES.FRAME),
    ...items.filter(isConn),
    ...items.filter((it) => it.type !== ITEM_TYPES.FRAME && !isConn(it)),
  ];

  for (const it of order) {
    ops.push("q");
    const x = bx(it.x || 0);
    const w = n((it.width || 160) * S);
    const h = n((it.height || 100) * S);
    const yBottom = by((it.y || 0) + (it.height || 100));
    const yTop = by(it.y || 0);

    if (it.type === ITEM_TYPES.FRAME) {
      const stroke = hexToRgb(it.stroke, mutedRgb) || mutedRgb;
      ops.push("[4 3] 0 d", "1 w", rgbStroke(stroke), `${x} ${yBottom} ${w} ${h} re S`, "[] 0 d");
      if (it.title) drawTextLines(ops, [it.title], x + 6, yTop + 14, 10, stroke, { bold: true, maxLines: 1 });
    } else if (isConn(it)) {
      const from = byId.get(it.from?.id || it.fromId);
      const to = byId.get(it.to?.id || it.toId);
      if (from && to) {
        const [x1, y1] = itemCenter(from);
        const [x2, y2] = itemCenter(to);
        const stroke = hexToRgb(it.stroke || it.color, inkRgb) || inkRgb;
        if (it.dashed) ops.push("[4 3] 0 d");
        ops.push(`${n(Math.max(1, (it.strokeWidth || 2) * S))} w`, rgbStroke(stroke), `${x1} ${y1} m ${x2} ${y2} l S`);
        drawArrowhead(ops, x1, y1, x2, y2, 6, stroke);
        if (it.label) drawTextLines(ops, [it.label], (x1 + x2) / 2 - 30, (y1 + y2) / 2 + 10, 9, stroke, { maxLines: 1 });
      }
    } else if (it.type === ITEM_TYPES.STROKE || it.type === "path") {
      const pts = it.points || [];
      if (pts.length >= 2) {
        const stroke = hexToRgb(it.color || it.stroke, inkRgb) || inkRgb;
        const lw = n(Math.max(0.8, (it.strokeWidth || it.size || 3) * S));
        ops.push("1 J 1 j", `${lw} w`, rgbStroke(stroke));
        const p0 = Array.isArray(pts[0]) ? pts[0] : [pts[0].x, pts[0].y];
        ops.push(`${bx((it.x || 0) + p0[0])} ${by((it.y || 0) + p0[1])} m`);
        for (let i = 1; i < pts.length; i++) {
          const p = Array.isArray(pts[i]) ? pts[i] : [pts[i].x, pts[i].y];
          ops.push(`${bx((it.x || 0) + p[0])} ${by((it.y || 0) + p[1])} l`);
        }
        ops.push("S");
      }
    } else if (it.type === ITEM_TYPES.SHAPE) {
      const fill = hexToRgb(it.fill, null);
      const stroke = hexToRgb(it.stroke, inkRgb) || inkRgb;
      const lw = n(Math.max(0.8, (it.strokeWidth || 2) * S));
      if (it.dashed) ops.push("[4 3] 0 d");
      ops.push(`${lw} w`, rgbStroke(stroke));
      if (fill) ops.push(rgbFill(fill));
      const kind = it.shapeType || "rect";
      const paint = fill ? "B" : "S";
      if (kind === "line" || kind === "arrow" || kind === "double_arrow") {
        const x1 = bx(it.x || 0);
        const y1 = by(it.y || 0);
        const x2 = bx((it.x || 0) + (it.width || 120));
        const y2 = by((it.y || 0) + (it.height || 0));
        ops.push(`${x1} ${y1} m ${x2} ${y2} l S`);
        if (kind === "arrow" || kind === "double_arrow") drawArrowhead(ops, x1, y1, x2, y2, 6, stroke);
        if (kind === "double_arrow") drawArrowhead(ops, x2, y2, x1, y1, 6, stroke);
      } else if (kind === "circle" || kind === "ellipse") {
        drawEllipsePath(ops, x + w / 2, yBottom + h / 2, Math.abs(w / 2), Math.abs(h / 2));
        ops.push(paint);
      } else if (kind === "diamond") {
        ops.push(`${n(x + w / 2)} ${n(yTop)} m ${n(x + w)} ${n(yBottom + h / 2)} l ${n(x + w / 2)} ${n(yBottom)} l ${n(x)} ${n(yBottom + h / 2)} l h ${paint}`);
      } else if (kind === "triangle") {
        ops.push(`${n(x + w / 2)} ${n(yTop)} m ${n(x + w)} ${n(yBottom)} l ${n(x)} ${n(yBottom)} l h ${paint}`);
      } else {
        ops.push(`${x} ${yBottom} ${w} ${h} re ${paint}`);
      }
      if (it.label) {
        const fs = Math.max(8, Math.min(14, n((it.fontSize || 18) * S)));
        const lines = wrapText(it.label, Math.max(30, w - 10), fs);
        drawTextLines(ops, lines, x + 6, yTop - Math.max(4, (h - lines.length * fs * 1.28) / 2), fs, inkRgb, { maxLines: 6 });
      }
    } else if (it.type === ITEM_TYPES.STICKY) {
      const fill = hexToRgb(it.color || "yellow", [0.996, 0.941, 0.541]) || [0.996, 0.941, 0.541];
      ops.push("0.7 w", rgbFill(fill), rgbStroke([0.75, 0.72, 0.6]), `${x} ${yBottom} ${w} ${h} re B`);
      let curTop = yTop - 6;
      if (it.title) {
        drawTextLines(ops, wrapText(it.title, Math.max(30, w - 12), 10), x + 6, curTop, 10, [0.1, 0.12, 0.16], { bold: true, maxLines: 2 });
        curTop -= 15;
      }
      if (it.text) {
        drawTextLines(ops, wrapText(it.text, Math.max(30, w - 12), 9.5), x + 6, curTop, 9.5, [0.14, 0.16, 0.2], { maxLines: 14 });
      }
    } else if (it.type === ITEM_TYPES.TEXT) {
      const fs = Math.max(8, Math.min(34, n((it.fontSize || 24) * S)));
      const color = hexToRgb(it.color, inkRgb) || inkRgb;
      const lines = wrapText(it.text || "", Math.max(40, w || 220), fs);
      drawTextLines(ops, lines, x, yTop, fs, color, { maxLines: 36 });
    } else if (it.type === ITEM_TYPES.CHECKLIST) {
      ops.push("0.7 w", rgbFill([0.98, 0.98, 0.99]), rgbStroke([0.82, 0.84, 0.88]), `${x} ${yBottom} ${w} ${h} re B`);
      let curTop = yTop - 6;
      if (it.title) {
        drawTextLines(ops, [it.title], x + 8, curTop, 11, inkRgb, { bold: true, maxLines: 1 });
        curTop -= 16;
      }
      const listLines = (it.items || []).map((c) => `${c.checked ? "[x]" : "[ ]"} ${c.text || ""}`);
      drawTextLines(ops, listLines, x + 8, curTop, 9.5, inkRgb, { maxLines: 24 });
    } else if (it.type === ITEM_TYPES.TABLE) {
      const headers = it.headers || [];
      const rows = it.rows || [];
      const cols = Math.max(1, headers.length, ...rows.map((r) => (r || []).length));
      const allRows = headers.length ? [headers, ...rows] : rows;
      const rowH = Math.max(14, h / Math.max(1, allRows.length));
      const colW = w / cols;
      ops.push("0.6 w", rgbStroke([0.75, 0.78, 0.82]));
      allRows.forEach((row, rIdx) => {
        const ryTop = yTop - rIdx * rowH;
        const ryBot = ryTop - rowH;
        if (rIdx === 0 && headers.length) ops.push(rgbFill([0.93, 0.95, 0.98]), `${x} ${n(ryBot)} ${w} ${n(rowH)} re f`);
        ops.push(`${x} ${n(ryBot)} ${w} ${n(rowH)} re S`);
        for (let c = 0; c < cols; c++) {
          const cx = x + c * colW;
          if (c > 0) ops.push(`${n(cx)} ${n(ryBot)} m ${n(cx)} ${n(ryTop)} l S`);
          const cell = String((row || [])[c] ?? "");
          if (cell) drawTextLines(ops, wrapText(cell, Math.max(20, colW - 6), 8.5), cx + 3, ryTop - 3, 8.5, inkRgb, { bold: rIdx === 0 && headers.length > 0, maxLines: 2 });
        }
      });
    } else if ((it.type === ITEM_TYPES.DIAGRAM || it.type === ITEM_TYPES.IMAGE) && place(it)) {
      // Its picture, filling its box (the page drew it at that shape), and the caption under it as text
      ops.push(`q ${w} 0 0 ${h} ${x} ${yBottom} cm /${place(it)} Do Q`);
      if (it.caption) drawTextLines(ops, wrapText(String(it.caption), Math.max(40, w), 8.5).slice(0, 2), x, n(yBottom - 4), 8.5, mutedRgb, { maxLines: 2 });
    } else if (it.type === ITEM_TYPES.DIAGRAM) {
      ops.push("0.8 w", rgbFill([0.97, 0.98, 1]), rgbStroke([0.7, 0.76, 0.86]), `${x} ${yBottom} ${w} ${h} re B`);
      drawTextLines(ops, [`Diagram (${it.syntax || "mermaid"})`], x + 6, yTop - 4, 9.5, mutedRgb, { bold: true, maxLines: 1 });
      drawTextLines(ops, wrapText(it.code || "", Math.max(40, w - 12), 8.5), x + 6, yTop - 18, 8.5, inkRgb, { maxLines: 18 });
    } else if (it.type === ITEM_TYPES.IMAGE) {
      ops.push("0.7 w", rgbFill([0.95, 0.96, 0.98]), rgbStroke([0.78, 0.8, 0.85]), `${x} ${yBottom} ${w} ${h} re B`);
      drawTextLines(ops, [it.caption ? `Image: ${it.caption}` : "Image"], x + 8, yTop - 8, 9.5, mutedRgb, { maxLines: 2 });
    }
    ops.push("Q");
  }

  return ops.join("\n");
}

// A JPEG here is { data: bytes, width, height, components: 1 | 3 } (server/whiteboard-files.js decodeJpeg)
const usableJpeg = (pic) => Boolean(pic && pic.data?.length && pic.width > 0 && pic.height > 0 && (pic.components === 1 || pic.components === 3));

// Assemble a valid single- or multi-page PDF 1.4 Uint8Array. pictures[i] (a JPEG) puts page i in as that picture
// instead of its vector drawing (pages pageNeedsPicture finds); art[i] ({ [item id]: JPEG }) gives the pictures and
// diagrams on a vector page i their pictures, each in its box.
export function boardToPdf(doc, { theme = "classic", pictures = [], art = [] } = {}) {
  const th = THEMES[theme] || THEMES.classic;
  const pages = doc?.pages?.length ? doc.pages : [{ name: "Page 1", items: [] }];
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length; // 1-based object number
  };

  // Reserve 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  addObj(""); // 1
  addObj(""); // 2
  const f1 = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const infoId = addObj(`<< /Title ${pdfText(doc?.title || "Whiteboard")} /Producer (Friends Whiteboard) >>`);

  const addJpeg = (pic) =>
    addObj({
      head: `<< /Type /XObject /Subtype /Image /Width ${pic.width} /Height ${pic.height} /ColorSpace /${pic.components === 1 ? "DeviceGray" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${pic.data.length} >>\nstream\n`,
      data: pic.data,
      tail: "\nendstream",
    });

  const pageIds = [];
  pages.forEach((pg, i) => {
    const pic = pictures?.[i];
    let stream;
    let xobject = "";
    if (usableJpeg(pic)) {
      // The page as a picture, filling the page (the board's 16:10 page; a picture of another shape is fitted inside)
      const imgId = addJpeg(pic);
      const k = Math.min(PAGE_W / pic.width, PAGE_H / pic.height);
      const w = pic.width * k;
      const h = pic.height * k;
      stream = `q ${n(w)} 0 0 ${n(h)} ${n((PAGE_W - w) / 2)} ${n((PAGE_H - h) / 2)} cm /Im0 Do Q`;
      xobject = ` /XObject << /Im0 ${imgId} 0 R >>`;
    } else {
      // Its pictures and diagrams, each once, named A1, A2… in the page's resources
      const given = art?.[i] && typeof art[i] === "object" ? art[i] : {};
      const names = new Map(); // item id → name
      const used = [];
      const place = (it) => {
        if (names.has(it.id)) return names.get(it.id);
        const jpeg = Object.hasOwn(given, it.id) ? given[it.id] : null;
        const name = usableJpeg(jpeg) ? `A${used.length + 1}` : null;
        if (name) used.push(`/${name} ${addJpeg(jpeg)} 0 R`);
        names.set(it.id, name);
        return name;
      };
      stream = renderPageStream(pg, th, place);
      if (used.length) xobject = ` /XObject << ${used.join(" ")} >>`;
    }
    const bytes = new TextEncoder().encode(stream);
    const contentId = addObj(`<< /Length ${bytes.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xobject} >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  const enc = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const push = (str) => {
    const b = enc.encode(str);
    chunks.push(b);
    offset += b.length;
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    const o = objects[i];
    if (typeof o === "string") push(`${i + 1} 0 obj\n${o}\nendobj\n`);
    else {
      // (a picture: its bytes as they are)
      push(`${i + 1} 0 obj\n${o.head}`);
      chunks.push(o.data);
      offset += o.data.length;
      push(`${o.tail}\nendobj\n`);
    }
  }
  const xrefAt = offset;
  push(`xref\n0 ${objects.length + 1}\n`);
  push("0000000000 65535 f \n");
  for (let i = 1; i <= objects.length; i++) {
    push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const total = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) {
    total.set(c, pos);
    pos += c.length;
  }
  return total;
}
