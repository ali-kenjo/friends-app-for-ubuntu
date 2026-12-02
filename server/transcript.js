// Pieces of a live transcript → only what is new.
//
// Gemini Live sends what is said a piece at a time, but some models then send the
// turn's whole transcript once more at the end (a "final" version), and others send
// it growing (every message the turn so far). Added up naively, the captions and the
// saved chat show everything twice: "How are you?How are you?". This keeps only what
// wasn't there yet. Letters and digits are compared, so a final version with other
// spacing or punctuation still counts as the same words. (test/transcript.test.js)

const key = (text) => String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

const MIN_SAME = 6; // letters a piece needs before "the whole turn again" counts (a short "No." twice is just "No. No.")
const MIN_GROWN = 8; // letters the turn needs before a piece that starts with all of it counts as "the same, grown"
const MIN_REPEAT = 16; // letters a piece needs before "it's just the end of the turn again" counts

// sofar: the turn's transcript until now; incoming: the piece that just arrived.
// Returns the part of incoming to add ("" when it's only a repeat).
function transcriptDelta(sofar, incoming) {
  const text = String(incoming ?? "");
  const k = key(text);
  if (!k) return text; // spaces and punctuation are kept as they come
  const ks = key(sofar);
  if (!ks) return text;
  if (k === ks && k.length >= MIN_SAME) return ""; // the whole turn again
  if (k.length >= MIN_REPEAT && ks.endsWith(k)) return ""; // its last sentence again
  if (ks.length >= MIN_GROWN && k.startsWith(ks)) {
    // The turn so far, grown: only the new end
    let seen = 0;
    let at = 0;
    for (const ch of text) {
      if (seen >= ks.length) break;
      at += ch.length;
      if (key(ch)) seen++;
    }
    // What the turn so far ended with ("!", "?") isn't new either
    const tail = /[^\p{L}\p{N}]*$/u.exec(String(sofar))[0].trim();
    const rest = text.slice(at);
    return tail && rest.startsWith(tail) ? rest.slice(tail.length) : rest;
  }
  return text;
}

module.exports = { transcriptDelta, key };
