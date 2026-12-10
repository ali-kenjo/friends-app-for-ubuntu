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

---

## Not verifiable here

(filled in as the release goes)
