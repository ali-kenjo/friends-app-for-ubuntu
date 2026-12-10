// ---------- Whiteboard → Markdown with YAML frontmatter (1.3, B.5) ----------
// Pure. Good for Obsidian, search, and plain-text archives: YAML frontmatter (title, id, updated, pages),
// followed by each page's titles, text, sticky notes, checklists, tables, diagrams, shapes, and connectors as lists.
import { ITEM_TYPES } from "./model.mjs";

const yamlScalar = (v) => JSON.stringify(String(v ?? ""));

function labelOf(item) {
  if (!item) return "";
  if (item.title && item.text) return `${item.title}: ${item.text}`.slice(0, 60);
  if (item.title) return String(item.title).slice(0, 60);
  if (item.label) return String(item.label).slice(0, 60);
  if (item.text) return String(item.text).split(/\r?\n/)[0].slice(0, 60);
  return item.shapeType || item.type || item.id || "";
}

export function boardToMarkdown(doc) {
  if (!doc) return "";
  const title = doc.title || "Whiteboard";
  const updated = new Date(doc.updatedAt || Date.now()).toISOString();
  const pages = doc.pages || [];
  const lines = [
    "---",
    `title: ${yamlScalar(title)}`,
    ...(doc.id ? [`id: ${yamlScalar(doc.id)}`] : []),
    `updated: ${updated}`,
    `pages: ${pages.length}`,
    "---",
    "",
    `# ${title}`,
  ];

  pages.forEach((page, pIdx) => {
    lines.push("", `## Page ${pIdx + 1}: ${page.name || `Page ${pIdx + 1}`}`);
    const items = page.items || [];
    const byId = new Map(items.map((it) => [it.id, it]));
    const connectors = [];
    let wroteAny = false;

    for (const it of items) {
      const isConn = it.type === "connector" || (it.type === ITEM_TYPES.SHAPE && it.shapeType === "connector");
      if (isConn) {
        connectors.push(it);
        continue;
      }
      if (it.type === ITEM_TYPES.TEXT && it.text) {
        lines.push(`- ${it.text}`);
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.STICKY) {
        const head = it.title ? `**${it.title}:** ` : "";
        lines.push(`- [Sticky note] ${head}${it.text || ""}`.trimEnd());
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.CHECKLIST) {
        lines.push(`- **${it.title || "Checklist"}**`);
        (it.items || []).forEach((c) => lines.push(`  - [${c.checked ? "x" : " "}] ${c.text || ""}`));
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.TABLE) {
        if (it.title) lines.push(`- **${it.title}**`);
        const headers = it.headers || [];
        if (headers.length) {
          lines.push(`  | ${headers.join(" | ")} |`);
          lines.push(`  | ${headers.map(() => "---").join(" | ")} |`);
        }
        (it.rows || []).forEach((r) => lines.push(`  | ${(r || []).join(" | ")} |`));
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.DIAGRAM && it.code) {
        lines.push(`- Diagram (${it.syntax || "mermaid"}):`, `\`\`\`${it.syntax || "mermaid"}`, it.code, "```");
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.FRAME && it.title) {
        lines.push(`- **Section:** ${it.title}`);
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.IMAGE) {
        lines.push(`- [Image]${it.caption ? ` ${it.caption}` : ""}`);
        wroteAny = true;
      } else if (it.type === ITEM_TYPES.SHAPE && it.label) {
        lines.push(`- [${it.shapeType || "shape"}] ${it.label}`);
        wroteAny = true;
      }
    }

    if (connectors.length) {
      lines.push("", "### Connections");
      for (const c of connectors) {
        const fromId = c.from?.id || c.fromId;
        const toId = c.to?.id || c.toId;
        const a = labelOf(byId.get(fromId)) || fromId || "?";
        const b = labelOf(byId.get(toId)) || toId || "?";
        lines.push(`- ${a} → ${b}${c.label ? ` (${c.label})` : ""}`);
      }
      wroteAny = true;
    }

    if (!wroteAny) lines.push("(empty page)");
  });

  lines.push("");
  return lines.join("\n");
}
