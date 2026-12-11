// Mermaid diagrams on the board (the kinds that are not flowcharts, which become real shapes): drawn once by
// Mermaid, kept as a picture, and shown on the canvas. Without foreignObject labels (those would make the canvas
// unusable for exports and the 3D board), and only when Mermaid can read the text.
let mermaidPromise = null;
const cache = new Map(); // key → { done, img } | { done, failed: true } | { done } (still being drawn)
let count = 0;

async function loadMermaid(dark) {
  mermaidPromise ||= import("/vendor/mermaid/mermaid.esm.min.mjs").then((m) => m.default);
  const mermaid = await mermaidPromise;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "default",
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    fontFamily: "Figtree, system-ui, sans-serif",
  });
  return mermaid;
}

const keyOf = (item, dark) => `${dark ? "d" : "l"}|${item.code}`;

// Draws a diagram once: its entry is { done: Promise → img | null }, plus img when drawn or failed when it can't be
function start(key, item, dark) {
  const entry = {};
  entry.done = (async () => {
    const id = `wb-diagram-${++count}`;
    try {
      const mermaid = await loadMermaid(dark);
      const { svg } = await mermaid.render(id, item.code);
      if (/<foreignObject/i.test(svg)) throw new Error("This diagram needs HTML labels.");
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error("The diagram couldn't be drawn."));
        img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      });
      entry.img = img;
    } catch {
      entry.failed = true;
      document.getElementById(`d${id}`)?.remove(); // Mermaid's leftover error box
    }
    return entry.img || null;
  })();
  cache.set(key, entry);
  if (cache.size > 60) cache.delete(cache.keys().next().value);
  return entry;
}

// A picture for the diagram if it's ready; otherwise null and a redraw is asked for when it is
export function diagramImage(item, dark, onReady) {
  const key = keyOf(item, dark);
  const hit = cache.get(key);
  if (hit) return hit.img || null;
  start(key, item, dark).done.then(() => onReady?.());
  return null;
}

// Where a diagram's picture is: "ready", "failed", "pending" (being drawn) or "" (not asked for)
export function diagramState(item, dark) {
  const hit = cache.get(keyOf(item, dark));
  return !hit ? "" : hit.img ? "ready" : hit.failed ? "failed" : "pending";
}

// The diagram's picture once it's drawn (null when it can't be): for a picture of a page made off screen
// (the whiteboard folder's page pictures), which has to wait for it
export function diagramReady(item, dark) {
  const key = keyOf(item, dark);
  return (cache.get(key) || start(key, item, dark)).done;
}
