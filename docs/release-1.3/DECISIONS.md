# Friends 1.3 "Hands On": decisions

Every non-obvious decision, numbered D1, D2… (what, why, alternatives). Baseline numbers are B1, B2….
Things that could not be verified here are listed under "Not verifiable here" at the end.

---

## Baseline

- **B1 Checks at the start** (branch point `cb75873`, 2026-12-10, Node 24.19, Ubuntu 26.04, Chrome present):
  `npm run check` ok; `npm test` 738/738 (141 suites); `npm run i18n` de 4822/4822, ar 4822/4822;
  `npm run lint` clean. e2e and a11y: see below (filled in when the snapshot run finishes).
- **B2 Draw calls / triangles per tier**: measured with `scripts/room-shots.js` (software WebGL, voice mode
  1280 × 720, summed over every pass of one frame), see below.

---

## Decisions

- **D1 Commit attribution.** The prompt says "+ the attribution lines your tool uses". The owner's standing
  rule for this repository is no `Co-Authored-By: Claude` / "Generated with" lines and commits authored as
  `ali-kenjo` with the GitHub noreply address. That rule wins; both tools commit that way.
- **D2 Per-tier numbers without pictures.** `scripts/room-shots.js` gets `--release <x.y>` (output folder
  `docs/design/screenshots/<x.y>/…`, default 1.1 as before) and `--no-shots` (only `stats.json`), so the
  baseline doesn't add a hundred JPEGs to the repository.

- **D3 One command layer, `src/js/room/commands.mjs`.** `run(room, cmd, ctx)` returns a new room document (or
  an *action* for what only the page or the helper can do: switching rooms, making a new one, saving the camera's
  current view) plus `words: [{ key, vars }]` the page translates (vars are translated too, so "left", mood and
  material labels come out in the UI language). Undo is the editor's `History` over two room documents, so every
  route (AI, voice, Edit in place, Room Editor) undoes the same way. It builds on `editor/ops.mjs` and
  `editor/robot-ops.mjs`; nothing there is duplicated. Categories: things, architecture, atmosphere (outside
  included, as the prompt groups "Outside world & atmosphere"), lights, cameras, robot, rooms.
- **D4 Directions.** "Left/right" are as you see the room (−x/+x), "front" is towards you (+z), "back" the back
  wall. "In front of / behind a thing" use the thing's own front (where it faces: "in front of the TV" is where
  the TV looks), "left of / right of" are as seen. "Next to" picks the side with more room (towards the middle).
- **D5 Placement is strict about the robot.** A floor thing is only put where `placementCheck` says "ok" (no
  overlap, inside the walls, not on the robot's home, not cutting it off from anything it reaches now); if the
  named place isn't, the nearest place that is gets used (rings around it); if none is, the command fails with
  a sentence. While building this, `placementCheck`'s "stands where the robot lives" only measured the corners
  of a footprint, so a long thing could cover the home with an edge; it now measures the edges (fixes the
  Room Editor's warning too).
- **D6 One wall's own finish (`architecture.wallLooks`).** The prompt asks for per-wall colors; the room had
  only one accent wall. `wallLooks: { back|left|right|front: { material, color } }` is added (cleaned by the
  model, drawn by `render/architecture.js`, wins over the accent wall). No schema bump: an old room has `{}`.
- **D7 Plain color names.** Commands take `#rrggbb` and a small set of plain names with dark/light/pale/deep/
  warm/soft ("dark green"), so chat and the quick commands work without the AI translating colors.
- **D8 An eighth permission row: "Its home, spots and routes" (robot).** The prompt lists seven rows; changing
  the robot's home, gaze, spots and routes is neither "things" nor "rooms". A separate row gives the user more
  control (rule: when ambiguous, more control).

---

## Not verifiable here

(filled in as the release goes)
