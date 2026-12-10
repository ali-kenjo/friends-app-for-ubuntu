// Adds translations to src/js/i18n/<lang>.js from a JSON file { "<english>": { "de": "…", "ar": "…" } }.
//   node scripts/lib/add-translations.js <file.json> [--replace]
//   node scripts/lib/add-translations.js --prune        removes entries no text of the interface uses any more
// Existing entries are kept (pass --replace to overwrite them). Used while building a release.
const fs = require("node:fs");
const path = require("node:path");

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
const replace = process.argv.includes("--replace");
if (process.argv.includes("--prune")) {
  const { scan, loadCatalog, LANGS } = require("./i18n-scan");
  const { keys, plurals, html } = scan();
  const want = new Set([...keys, ...plurals, ...[...html.keys()].map((k) => `@${k}`)]);
  for (const lang of LANGS) {
    const p = path.join(__dirname, "..", "..", "src", "js", "i18n", `${lang}.js`);
    let src = fs.readFileSync(p, "utf8");
    const unused = Object.keys(loadCatalog(lang)).filter((k) => !want.has(k));
    for (const k of unused) {
      const at = src.indexOf(`\n  ${JSON.stringify(k)}: `);
      if (at < 0) continue;
      src = src.slice(0, at) + src.slice(src.indexOf("\n", at + 1));
    }
    fs.writeFileSync(p, src);
    console.log(`${lang}: ${unused.length} unused removed${unused.length ? `: ${unused.map((k) => JSON.stringify(k)).join(", ")}` : ""}`);
  }
  process.exit(0);
}
if (!file) {
  console.error("usage: node scripts/lib/add-translations.js <file.json> [--replace]");
  process.exit(2);
}
const table = JSON.parse(fs.readFileSync(file, "utf8"));
for (const lang of ["de", "ar"]) {
  const p = path.join(__dirname, "..", "..", "src", "js", "i18n", `${lang}.js`);
  let src = fs.readFileSync(p, "utf8");
  let added = 0;
  for (const [en, tr] of Object.entries(table)) {
    if (typeof tr?.[lang] !== "string") continue;
    const key = JSON.stringify(en);
    const line = `  ${key}: ${JSON.stringify(tr[lang])},\n`;
    const at = src.indexOf(`\n  ${key}: `);
    if (at >= 0) {
      if (!replace) continue;
      const end = src.indexOf("\n", at + 1);
      src = src.slice(0, at + 1) + line.slice(0, -1) + src.slice(end);
    } else {
      const close = src.lastIndexOf("};");
      src = src.slice(0, close) + line + src.slice(close);
    }
    added++;
  }
  fs.writeFileSync(p, src);
  console.log(`${lang}: ${added} added`);
}
