const { test } = require("node:test");
const assert = require("node:assert");
const { transcriptDelta } = require("../server/transcript");

const addAll = (pieces) => pieces.reduce((sofar, piece) => sofar + transcriptDelta(sofar, piece), "");

test("pieces as they come are kept as they are", () => {
  assert.equal(addAll(["I'm very", " well, thank", " you!", " How are", " you?"]), "I'm very well, thank you! How are you?");
});

test("the whole turn sent again at the end is dropped", () => {
  const line = "I'm very well, thank you! It's good to see you. How are you doing this evening?";
  assert.equal(addAll(["I'm very well,", " thank you! It's good", " to see you. How are you doing this evening?", line]), line);
  // with other spacing or punctuation it's still the same words
  assert.equal(addAll(["Hmm. The cat", " looks comfy.", "Hmm the cat looks comfy"]), "Hmm. The cat looks comfy.");
});

test("its last sentence sent again is dropped", () => {
  assert.equal(addAll(["Sure thing.", " It's good to see you again."," It's good to see you again."]), "Sure thing. It's good to see you again.");
});

test("a transcript that grows (the turn so far each time) adds only the new end", () => {
  assert.equal(addAll(["Good evening", "Good evening, Sam", "Good evening, Sam! How was work?"]), "Good evening, Sam! How was work?");
});

test("short pieces that happen to repeat are real words, not a repeat", () => {
  assert.equal(addAll(["No.", " No."]), "No. No.");
  assert.equal(addAll(["I", " think so"]), "I think so");
  assert.equal(addAll(["Ha", " ha", " ha"]), "Ha ha ha");
});

test("Arabic and German", () => {
  const ar = "أنا بخير، شكراً لك! كيف حالك؟";
  assert.equal(addAll(["أنا بخير،", " شكراً لك!", " كيف حالك؟", ar]), ar);
  assert.equal(addAll(["Schön, dich", " zu sehen!", "Schön, dich zu sehen! Wie geht's?"]), "Schön, dich zu sehen! Wie geht's?");
});
