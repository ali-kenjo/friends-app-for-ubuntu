# Friends 1.3 "Hands On": plan and progress

Source: `docs/release-1.3/PROMPT.md` (verbatim copy of the handoff prompt). Binding rules:
`docs/release-0.7/RULES.md` ("0.7" paths there mean "1.3"). Decisions: `DECISIONS.md` (D1, D2…).
Branch `release/1.3-hands-on` from `cb75873` (main after 1.2.2).

Markers: `[ ]` not started, `[~]` started (what's left is written next to it), `[x]` built + tested +
verified on screen. After **each** finished sub-item: tick it, update the Status block at the bottom, commit
(code and this file in the same commit). Before anything big or risky: write it into Status → "In progress"
and commit that first. Never push, tag, rebase or amend.

Checks before a commit (RULES 9): `npm run check`, `npm test`, `npm run i18n`, `npm run lint`; e2e + a11y
(`npm run test:e2e`, `npm run test:a11y`) where Chrome is available. They take long: run them in a git
worktree snapshot (see Gotchas) so editing can go on.

---

## 1. Setup

- [x] 1.1 Branch `release/1.3-hands-on` from `cb75873`.
- [x] 1.2 Pointer files `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` in the repo root and in the parent folder (6 identical copies).
- [x] 1.3 `docs/release-1.3/` with `PROMPT.md` (copy), `PLAN.md`, `DECISIONS.md`.
- [x] 1.4 Baseline in DECISIONS.md: B1 (unit 738, i18n, lint, e2e 138/138), B2 (draw calls/triangles per tier,
      stats.json committed), B3 (a11y: 674 views, no serious or critical violations).

## 2. A.1–A.3 Command layer, AI tools, gating (foundation)

- [x] 2.1 `src/js/room/commands.mjs`: one pure command layer (D3–D8). Seen on screen: AI recolor/undo, tick list,
      camera save, room switch (test/e2e/hands-on.test.js screenshots) and a wall's own finish in voice mode. `run(room, cmd, ctx)` → `{ ok, room | action,
      words: [{ key, vars }], text, error, reason, category }`; `labels()` for i18n. Extends `editor/ops.mjs`
      (no duplicates). Categories and ops:
      - things: add (catalog id/name, custom model), remove, duplicate, move (exact `[x,y,z]`, relative
        "50 cm left", onto a surface, against a wall, next to/in front of/behind, to a spot, center/corner),
        rotate (absolute, relative, "face <thing>"), scale, variant, recolor (each slot), rename, hide/show,
        state (lamp on, door open, screen…), group/ungroup, lock/unlock. Collision + reachability via `nav.mjs`
        (never block the robot's path or home).
      - architecture: size, wall layout, cutaway, wall/floor/ceiling material + color, per-wall (accent) color.
      - atmosphere: outside, mood, time mode/hour, season, air (+ amount), backdrop layer, brightness.
      - lights: add a lamp, lamp on/off, color, intensity, auto at dusk; the room's light (brightness).
      - cameras: save view as shot, rename, delete, set default shot.
      - robot: home, gaze default, routes (wrap `editor/robot-ops.mjs`).
      - rooms: switch, new from template/empty, duplicate, rename (never delete by AI) → actions.
- [x] 2.2 Unit tests for every op (`test/room-commands.test.js`, 23 tests), incl. undo through `editor/history.mjs`.
- [x] 2.3 AI tools in `server/room-tools.js`: `room_things`, `room_architecture`, `room_atmosphere`,
      `room_lights`, `room_camera`, `room_robot`, `room_switch`, `room_describe`, `catalog_search`;
      `room_edit` kept as an alias (accepted, not offered) for one release. Token cost measured (D11).
- [x] 2.4 Gating fixed (A.3, D10, D12): room tools offered in chat and voice, any Live model, robot on screen or not,
      independent of `aiGestures`/`liveAsyncTools`; blocking normal tools. Tool-offering matrix tests
      (chat/voice × Live model kinds × robot shown/hidden × each permission) in `test/room-tools.test.js`.
- [x] 2.5 Page: AI room changes arrive through the command layer's result (`roomChanged`), undo toast lists
      the changes (every part translated); actions (switch room, save the view) carried out by the page (D14).
      Verified with the fake Gemini in `test/e2e/hands-on.test.js` (screenshots in docs/design/screenshots/1.3/e2e/).

## 3. A.4 Permissions

- [x] 3.1 Settings `robot.permissions` = { things, architecture, atmosphere, lights, cameras, whiteboard,
      rooms, robot: off|ask|allowed } and `robot.confirmOwn` (default off): defaults, validation, migration from
      `robot.ai.rearrange` (`src/js/room/permissions.mjs`, server/settings.js); fixture `test/fixtures/settings-1.2.json`;
      `test/migrations-1.3.test.js` (0.6, 0.7, 0.8, 1.0, 1.0-assets, 1.2). (`robot.changeStyle` show|instant
      comes with its feature in step 12, so no dead control ships.)
- [x] 3.2 Settings → Robot → Behaviour → "What the robot may change" (one row per category, Off/Ask first/Allowed,
      "Confirm my own changes too"; replaces "Rearrange the room"), translated (de/ar, RTL checked on screenshots),
      labelled selects. "Show it doing it" vs "Instant" is added with A.6 (step 12). axe run: with the gates.
- [x] 3.3 "Ask first": preview + approve with a tickable list of changes; the robot is told what was
      declined and doesn't retry (declined memory per chat/session, D13). Browser test + screenshot.
- [x] 3.4 Toast after any AI change: what changed + Undo (extends `voice/robot-place.js`). User request vs
      robot's own idea (D9) enforced server-side. Browser test. (Polish: on the chat page the toast sits over the
      top of the chat; consider placing it above the composer there → 14.)

## 4. C.1 + C.3 Free camera

- [x] 4.1 Key handler audit (all `keydown` listeners) → conflict list and the camera's key map in DECISIONS D15–D17.
- [x] 4.2 Pure camera controller `src/js/room/freecam.mjs` (orbit/pan/dolly/fly math, damping, bounds:
      floor, walls, open-air radius; near/far; no per-frame allocations) + unit tests (`test/room-freecam.test.js`).
- [x] 4.3 Live/voice view wiring (`robot/freecam-host.js`, `voice/freecam.js`): drag orbit, right/middle/Shift-drag
      pan, wheel dolly to the pointer, double-click focus, one-finger orbit, two-finger pan + pinch; keys per D15/D16
      (WASD, Q/E, PgUp/PgDn, Shift/Alt, arrows, T, Home, 1–9, Ctrl/Shift+1–9, C, V); manual overrides the room's shot
      until "Back to auto" (chip); remembered per room (`room.freeView`, schema 2, D18/D19); reduced motion cuts jumps;
      first-time hint; `?` sheet; the room view is focusable (D20); all tiers (D17). `test/e2e/freecam.test.js` (7).
      Not covered by a browser test yet: touch pinch (pointer events with two fingers) → add to touch.test.js in 14.
- [x] 4.4 Settings → Robot → Scene and camera → Free camera (on/off, how fast it turns, how fast it flies, invert Y,
      invert zoom) + validation + migration tests; seen in German. "The robot may move the camera" comes with the voice
      camera commands (6.3) and "follows during writing" with the board performer (11.2), so no dead control ships.

## 5. D.1 Eye contact

- [x] 5.1 Setting "Where it looks" (`robot.gaze`): At you (default) / Follow my face / Natural; validation + migration
      from 1.2's followFace (D21); the three-way choice in Settings → Robot → Behaviour and voice mode's scene popover.
- [x] 5.2 Gaze at the active camera position (D22): pure planner `src/js/robot/gaze.mjs` (+ tests), the animator's
      `setCameraGaze`, the behaviour engine's "you" = the camera on the floor (body turns in place); saccades and
      glances as before; face follow around the camera's direction. Browser test + screenshot (gaze-at-you.png).

## 6. C.4 + C.2 + D.2 + D.3 voice parts

- [x] 6.1 `src/js/voice/intents.mjs`: local intent matcher en/de/ar (fillers, robot name, please,
      mis-transcriptions); whole short utterances only; `test/voice-intents.test.js` (≈150 phrasings, translated
      help phrases checked to be the same commands).
- [x] 6.2 Wired on the page (`voice/quick.js`): Studio/Instant before asking the AI, Live after a 650 ms pause in its
      input transcription, typed text too (D23); the "quiet note" (D24: static prompt line + 8 s "already done" for a
      repeated robot tool call, tested on the helper); Settings → Voice → Quick voice commands + "What you can say".
- [x] 6.3 Camera commands (C.2), gaze commands (D.2 "look at me" turns to the camera and brings a far camera to eye
      level), robot commands (come here, go to, sit, charger, home, turn around, stop) done locally, verified in the
      browser. AI fallback for the camera: `room_camera` view ops → page actions (D26), "The robot may move the camera"
      (Off/Allowed) in Settings → Robot → Scene and camera; showing a thing keeps the robot out of the way (`avoid`).
      Gaze fallback in Live: decided against (D27). Browser: test/e2e/hands-on.test.js "AI can move the camera".

## 7. D.3 pointer parts + drive mode

- [x] 7.1 Click the floor → it walks there (a fading ring marks the spot; `engine.walkTo`, behaviour `point`); a click on
      a thing that doesn't switch walks to it (a rug: to that spot); lamps still switch; while it talks a tap only cuts
      it off. Right-click (no drag) → `voice/room-menu.js`: on a thing Go to / Look at / its own actions / Show it, on the
      floor Walk here, on the robot Come here / Go home / Turn around; arrows, Enter, Escape (doesn't end voice mode).
      Browser test + screenshot (room-menu.png).
- [x] 7.2 Drive mode (`G`, D29): behaviour `drive()` (+ unit test), the camera host's drive step (third person),
      keys/chip/`?` sheet; browser test + screenshot (drive-mode.png).

## 8. A.5 Edit in place

- [x] 8.1 Toggle button + `E`; select by click, light drag/turn gizmo (`robot/edit-host.js`, D30), Delete, Ctrl+D,
      Ctrl+Z / Ctrl+Shift+Z sharing one history per room with the Room Editor and AI (D31).
- [x] 8.2 Inspector (name, colors per part, its switches, turn, size, copy, lock, remove), "Add thing" (catalog search,
      added in front of the camera and picked), the right-click menu's editing items (Pick, Copy, Remove, Move … here).
- [x] 8.3 Keyboard path (D32: Tab, arrows, Shift+arrows, +/−, Delete, Ctrl+D, Ctrl+Z, Escape), announcements; drag the
      robot → it walks there; "Set as home" in its menu. Browser test (`freecam.test.js` "Edit in place") + screenshot.
      (axe on the inspector and popover: with the gates in 14.2.)

## 9. B.1–B.2 Board in the room

- [x] 9.1 With the robot shown, voice mode never shows or opens the floating board; the Whiteboard button (B), "show me
      the board" and the AI's show cue go to the room's board (`voice/board-room.js`); the panel stays only as the 2D board
      for voice mode without a 3D room (D33). Other pages unchanged. Browser test (no `.wb-win-voice` in the Robot style).
- [x] 9.2 Room document: asset id → board id mapping (`room.mainBoard`, `room.boards`, schema 2, `room/boards.mjs`),
      "This is my whiteboard" in the Room Editor and Edit in place inspectors, mirroring on by default in voice mode,
      privacy face ("Board hidden while filming") (D34).
- [x] 9.3 A whiteboard is put in the room (against the back wall, free spot) when the AI writes in voice mode and the
      room has none, under the Whiteboard row; Ask first asks once, a no is remembered (`room.noBoard`) (D35). Tests in
      `room-tools.test.js`; screenshot board-in-room.png. Wall things now find a free place along their wall.

## 10. B.4 Board focus

- [x] 10.1 Click the board / `B` / "show me the board": the camera flies to a frontal close-up (from the display mesh's
      box and facing); Escape / Back / B return to the camera you had (D36).
- [x] 10.2 Drawing on the board: its own editor over the projected surface, tools above it, pages (D36). Browser test
      (`freecam.test.js` "board focus") + screenshot board-focus.png. (axe on board focus: with the gates in 14.2.)

## 11. B.3 Board performer

- [x] 11.1 Pure planner `src/js/room/board-performer.mjs` (stand point, facing, walk or not: Low / reduced motion /
      there / busy → after; pen tip → hand; skip words en/de/ar) + `test/room-board-performer.test.js`.
- [x] 11.2 Playback `voice/board-performer.js`: the store holds the writing while the robot walks (`revealHold`,
      ≤ 8 s, unit test in whiteboard-store.test.js), keeps it at the board while writing, the 3D board redraws as it
      writes, marker prop (held.js, animator test), wipe/sweep/reach gestures (bridge.js), camera framing setting
      (Settings → Whiteboard), Escape / interrupt / "skip". Browser tests (`freecam.test.js` "the robot writes …").
      Found on the way: AO laid the wall's shading over the board (D39).
- [x] 11.3 Hand-drawn: the Writing style setting, no jitter (D38). Low: no walk, reveal on the room's board; no WebGL:
      Sunset + the 2D panel (D37).

## 12. A.6 "Show it doing it"

- [x] 12.1 Pure planner `src/js/room/change-show.mjs` + `test/room-change-show.test.js`; playback `src/js/voice/change-show.js`
      + `RoomRenderer.hold(..., { slide })` / `highlight()` + `animator.mjs` pushing pose (D40); setting `robot.changeStyle`
      (`show` | `instant`, default `show`) in `server/settings.js` + Settings → Robot → Behaviour + migration test; queue,
      skip on Esc / "just do it" / interrupt, reduced motion / Low / Instant → instant with highlight; browser test in
      `test/e2e/hands-on.test.js` + screenshot `show-it-doing-it.png`.

## 13. B.5 Whiteboard folder

- [x] 13.1 Setting Folder (`whiteboard.filesFolder`, XDG `xdg-user-dir DOCUMENTS` → `~/Dokumente/Friends/Whiteboards`,
      fallback `~/Documents/Friends/Whiteboards`, test-dir safe, D42), Change… (Electron native dialog / browser
      validated path field), Open folder (`shell.openPath`); strict server path checks (no traversal, no symlinks, no
      system dirs, atomic writes, size limits) in `server/whiteboard-files.js`; Electron policy tests in
      `test/electron-policy.test.js` (D43).
- [x] 13.2 Files per board in `<folder>/<safe title>/` (disambiguated on title clash): `<title>.friends-board` (always),
      `<title>.md` (YAML frontmatter + connectors as lists, `src/js/whiteboard/markdown.mjs`), `<title>.pdf` (real
      multi-page vector PDF 1.4, `src/js/whiteboard/pdf.mjs`, D41), `<title> - page N.png` (rendered per page in browser),
      optional `<title> - page N.svg` (`toSVG`).
- [x] 13.3 Settings → Robot → Whiteboard → Whiteboard folder: Formats (`md`, `pdf`, `png`, `svg`; `.friends-board`
      always on), Auto-save (`auto` debounced 5 s + on voice close vs `manual`), Keep history (`none` | `daily` | `every`
      in `history/`, capped at 50 MB / 50 snapshots). Verified in browser en/de/ar RTL (`test/e2e/whiteboard-folder.test.js`).
- [x] 13.4 Re-open (Settings dropdown + file picker + AI tool `whiteboard_save_files` action `open`/`list`/`save`/`where`/
      `open_folder`, works in Private mode); `.friends-board` MIME association (`application/x-friends-board`) in
      `scripts/build-deb.js`, `scripts/build-appimage.js`, and `electron/main.js` (launch & `second-instance`).

## 14. Polish

- [x] 14.1 i18n complete (de/ar, 5088/5088 each), RTL screenshots (`whiteboard-folder-{en,de,ar}.png`, permissions RTL).
- [x] 14.2 a11y: `scripts/a11y.js` extended to Edit in place, Add thing popover, Board focus, and all Settings → Robot subtabs; fixed ARIA role & light-theme popover contrast; 0 serious/critical violations in en/ar dark/light.
- [x] 14.3 Performance pass per tier (A1 in `DECISIONS.md`: 0 delta on 5/6 rooms, +3 calls / +1k tris on Living room from D39 AO on personal displays); ~12 Hz board texture throttling verified (D37).
- [x] 14.4 Screenshots in `docs/design/screenshots/1.3/` (en/de/ar e2e shots + `after/rooms/` Low/High lounge shots).
- [x] 14.5 README (`v1.3` + `FRIENDS_WHITEBOARD_DIR`), CHANGELOG (`## [Unreleased]` 1.3.0 "Hands On"), `docs/design/room.md`, `docs/design/whiteboard.md`.
- [x] 14.6 Version `1.3.0` in `package.json` (no tag, no push); final report in Status.
- [x] 14.7 Full sweeps (session 4, in a separate worktree at 4882d0c): `npm run test:e2e` 161/161 (16 files, 31 min),
      `npm run test:a11y` 684 views, 0 serious/critical. Looking at the screenshots found the 3D boards blank while the
      robot wrote: their surfaces' UVs run in meters, so only a corner of your board showed (whiteboard since 1.2,
      chalkboard/easel/pinboard since step 9). Fixed with picture UVs while a board shows a picture (D44);
      `test/room-board-surface.test.js` + browser test "the room's board shows your board the right way"
      (`freecam.test.js`, screenshot `board-shows-your-board.png`), which fails without the fix.
- [x] 14.8 Review of the whiteboard folder (027e097), fixes (D45): opening never replaces a board; the AI's "open"
      only where it may draw, the folder tool withheld with the board; one folder per board across renames; picture
      pages in the PDF for Arabic and other scripts; the page saves the board asked for. `test/whiteboard-files.test.js`
      (+5), `test/e2e/whiteboard-folder.test.js` (+1, `whiteboard-pdf-arabic-page.jpg`); PDF checked with poppler.
      Left for later (review nits): auto-save draws every page on each save; folder errors and the picker title in English
      (both done in 14.9).
- [x] 14.9 The two review nits (D46): a save draws only the pages that changed since the last one
      (`whiteboard/page-pictures.mjs`) and leaves files whose content didn't change as they are; the folder's messages
      and the folder picker's title in the app's language (`say()`, 22 texts in de/ar). `test/whiteboard-page-pictures.test.js`
      (5), `test/whiteboard-files.test.js` (+2), `test/e2e/whiteboard-folder.test.js` (+1, `whiteboard-folder-error-de.png`).
      Found on the way: the page pictures (PNG, the PDF's picture pages) showed pictures and diagrams on a board as
      placeholders, as since step 13 (done in 14.10).
- [x] 14.10 The page pictures show the board's pictures and diagrams (D47): before drawing, the page loads every
      picture and Mermaid diagram on the pages it draws (all local: no network) and waits for them (≤ 15 s; something
      later is drawn again on the next save, which follows by itself); which were loaded is part of a page's fingerprint.
      A save asked for while one runs follows it instead of being dropped. `test/whiteboard-page-pictures.test.js` (+1),
      `test/e2e/whiteboard-folder.test.js` (+1, `whiteboard-page-picture-art.png`), which fails without the fix.
      Still placeholders: pictures and diagrams on the PDF's text pages (labelled boxes) and on the 3D room's board
      (both done in 14.11).
- [x] 14.11 Pictures and diagrams everywhere a board is shown (D48): the 3D room's board loads and draws them
      (`room/personal.js`, one redraw when they arrive); the PDF's text pages keep their text and get each picture and
      diagram as a JPEG of its own in its box (`files.js` draws each alone, remembered by its content; `pdf.mjs` art;
      `whiteboard-files.js` decodeArt, only the page's own items, ≤ 60 a page). `test/whiteboard-files.test.js` (+1),
      `test/e2e/whiteboard-folder.test.js` (PDF checks, `whiteboard-pdf-art-page.png` drawn by poppler),
      `test/e2e/freecam.test.js` (+1, `board-shows-pictures.png`). PDF checked with pdfinfo/pdftotext/pdfimages.
- [x] 14.12 A real fire (owner's request, D49): the fireplace's fire was never seen (its flames stood inside the solid
      block that drew the opening). The firebox is now open (back, sides, top, ash, a grate, logs across), and a shared
      fire (`room/render/kit/fire.js`) burns in it and in the fire pit: shader flames (one mesh), glowing embers, sparks
      (Medium+), a warm halo (Medium+); fire and candle lights flicker (`catalog` light.flicker, RoomRenderer). Reduced
      motion holds it still. Fewer draw calls and triangles than B2 in the five fire rooms except Library (+1 call);
      `test/room-fire.test.js` (7), screenshots `docs/design/screenshots/1.3/fire/`. The free camera's two board-picture
      tests now look at the board from the front after sending the robot home (they failed when the robot's idle walk
      left it in the line of view and the framing swung round it to an edge-on view; their checks are unchanged).

- [x] 14.13 CI after the release (2026-12-12): GitHub's first run of 1.3 failed. Node 22 hit the job's 40-minute
      limit (the browser tests take about 35 minutes on a runner now: limit 60), and on Node 24/26 the whiteboard
      folder's first browser test saw no "Saved to" after clicking Save now (it passes here every time, also with the
      CPU slowed 6×). Save now no longer quietly does nothing when the page has no board loaded yet (it saves the
      helper's current board); the test waits for the button to stop moving before the click and, if it fails,
      says what the status shows, what is under the button and which board each side has.
      The next run told why: the click hit the 3D robot's canvas. GitHub's Chrome has WebGL, so Settings → Robot
      draws its live preview, which stays pinned at the top while the settings scroll (since 0.8.0) and is about
      500 px tall: a setting scrolled to the middle (Settings search does that, so did the test) sat behind it. The
      settings window now gets scroll-padding as tall as the pinned preview (`robot/settings-pane.js`), so a setting
      scrolled to lands below it. The folder test now runs with software WebGL like GitHub's (it reproduced the
      failure here first), and the free camera and folder tests wait three times as long on CI (`T()`), where one
      runner was twice as slow as the others (six free camera waits ran out); the job limit is 90 minutes.
- [x] 14.14 CI run 3 (2026-12-12): the folder test passed; the free camera tests failed instead, on all three
      runners (and on different tests in earlier runs). Drive mode moved the robot 0.09 m in 1.5 s, one frame's worth
      (a frame moves things at most 0.1 s worth), so the runners drew about one frame in 1.5 s. The tests assumed
      more: a key held for a fixed time; a line written in 1.7 s watched for a frame in the middle (it went from
      nothing to all of it between two frames); and Escape pressed during a 6 s batch, which had ended by the time
      the key got through, so Escape ended the conversation (as it should) and the tests after it had no room.
      The app is right; the test now holds a key until it has done something, watches the writing on a slowed board
      clock, and stops that clock while Escape is pressed (`boardClock`, always put back after each test).
      `E2E_FRAME_MS=2000` draws a frame every 2 s here: it reproduced both failures with the old test and the new
      one passes. (Slowing the CPU didn't: the software WebGL runs in Chrome's GPU process.)

---

## Status
**Current step:** Complete — Friends 1.3 "Hands On" reviewed and approved by the owner (2026-12-12); merged into `main` and tagged `v1.3.0`.
**Last good commit:** Step 14 final commit (see `git log -1`).
**In progress:** none.
**Next action:** none for 1.3 (released); optional hardware/live-API checks (see `DECISIONS.md` → "Not verifiable here").
**Known red / blocked:** none.

### Final Report (Friends 1.3 "Hands On")
- **What was built:**
  - **A. Hands on the room (A.1–A.6):** Unified pure command layer (`src/js/room/commands.mjs`) with shared per-room undo (`editor/history.mjs`), 9 blocking AI room tools (`server/room-tools.js`, `room_edit` alias kept) offered consistently across chat/voice/Live, 8-category room permissions + per-change tick-list approval + declined-memory + undo toast (`src/js/room/permissions.mjs`), Edit in place (`src/js/robot/edit-host.js`, `src/js/voice/edit-in-place.js`), and "Show it doing it" carry/push/point/wave animations (`src/js/room/change-show.mjs`, `src/js/voice/change-show.js`, `robot.changeStyle`).
  - **B. The whiteboard, in the room and in your files (B.1–B.5):** Removed floating voice-mode whiteboard when 3D robot is shown (`voice/board-room.js`), multi-board room mapping (`room.mainBoard`, `room.boards`, auto-add under Whiteboard permission, privacy masking), Board performer walking/writing/wiping/marker prop with ~12 Hz texture updates (`room/board-performer.mjs`, `voice/board-performer.js`), Board focus full overlay editor (`B`/click/Escape), and Whiteboard folder auto-save/manual export (`.friends-board`, YAML+Markdown, zero-dep multi-page vector PDF 1.4, page PNGs, SVGs, `history/` snapshots, XDG Documents default, Electron folder picker/Open folder/`.friends-board` MIME association, `whiteboard_save_files` AI tool).
  - **C. Free camera & voice camera commands (C.1–C.4):** Pure damped free camera (`src/js/room/freecam.mjs`, `robot/freecam-host.js`, `voice/freecam.js`) with WASD/arrows/mouse/touch, saved shots `1–9`, `Ctrl/Shift+1–9`, `T`, `Home`, `V`, `Back to auto`, remembered `room.freeView` (schema 2), en/de/ar quick voice commands (`src/js/voice/intents.mjs`, `voice/quick.js`) with Live dedupe, and AI `room_camera` view fallback.
  - **D. Eye contact & robot direction (D.1–D.3):** `robot.gaze` (`you` | `face` | `natural`) tracking active camera with head/eyes + body turn (`src/js/robot/gaze.mjs`), click-to-walk + right-click context menu (`voice/room-menu.js`), and third-person Drive mode (`G`).
  - **Polish (Step 14):** 100% en/de/ar translations (`5088/5088`), extended axe checks (0 serious/critical violations), per-tier draw-call/triangle comparison vs B2, updated `README.md`, `CHANGELOG.md`, `docs/design/room.md`, `docs/design/whiteboard.md`, and `package.json` `1.3.0`.
- **How it was verified:**
  - `npm run check`, `npm run i18n` (`de` 5088/5088, `ar` 5088/5088), `npm run lint`, and `npm test` (unit/HTTP/policy/migration tests) all green.
  - Full sweeps (session 4): `npm run test:e2e` 161/161 in all 16 files, `npm run test:a11y` 684 views with 0 serious/critical; the 3D board fix that came out of it (14.7, D44) has its own unit and browser tests. Again at the final commit (2026-12-12, a clean worktree): `npm run test:e2e` 166/166 (16 files, 34 min), `npm run test:a11y` 686 views, 0 serious/critical; `npm test` 878/878.
  - Before the push the branch's history was rewritten (owner's choice) so the prompt copy no longer names the owner or the laptop's CPU (`docs/release-1.3/PROMPT.md`, first commit); nothing else changed, and the commit references in these docs were updated to the new commit IDs.
  - Browser e2e suites verified with screenshots inspected visually: `test/e2e/hands-on.test.js`, `test/e2e/freecam.test.js`, `test/e2e/whiteboard-folder.test.js` (en/de/ar RTL).
  - Accessibility: extended `scripts/a11y.js` passed with 0 serious/critical violations on WebGL voice/editor surfaces (incl. Edit in place, Add thing popover, Board focus) and all pages/settings subtabs in en/ar dark/light (`cozy`).
  - Performance: `scripts/room-shots.js after --release 1.3` matches B2 on 5/6 benchmark rooms and adds +3 draw calls / +1k tris on Living room from D39 AO on personal displays (`DECISIONS.md` A1).
- **Not verifiable here:** See `docs/release-1.3/DECISIONS.md` → `## Not verifiable here` (real GTX 1660 Ti Max-Q fps, live Gemini Live API round-trip, native Electron folder dialog/OS `.friends-board` double-click, physical touch pinch, and optional full multi-pack `test:e2e`/`test:a11y` sweep).

**Gotchas for the next session:**
- Commits: author `ali-kenjo <285495463+ali-kenjo@users.noreply.github.com>` (the repo's local git config);
  the owner wants **no** `Co-Authored-By` / "Generated with" lines in this repo's history (D1).
- Long gates (e2e ~20 min, a11y ~15–20 min): run them in a worktree snapshot
  (`git worktree add <scratch>/wt HEAD`, symlink `node_modules`), never edit files a running suite serves.
- Harness scripts: set the UI language through `/api/settings` (`ui.language`), open voice mode with
  `?voice=1`, and set `localStorage["friends.voiceTheme"]="robot"` to see the robot.
- `server/config.js` reads `FRIENDS_DATA_DIR` when first required: set it before requiring any server module.
- New translations: put `{ "English": { "de": …, "ar": … } }` in a JSON file and run
  `node scripts/lib/add-translations.js <file>`; register new `labels()` modules in `scripts/lib/i18n-scan.js`.
- The fake Gemini for browser tests (`test/helpers/fakes.js`) can call tools: `fakes.behave.cloud.parts = (body, round) => [...]`.
- In browser tests pick chat messages with `.msg.model.msg-new` (the settings pane has a hidden sample `.msg.model`).
- The robot next to the chat needs a wide window (≥ ~1500 px with the sidebar) to show.
- `node scripts/lib/add-translations.js --prune` removes translations nothing uses any more (after replacing UI text).
**Sessions:** Session 1 (Claude Code, 2026-12-10 13:05): started at cb75873; ended at dd2fd42 (usage limit),
steps 1–6 done, tree clean, nothing half-done. Session 2 (Claude Code, 2026-12-10): started at de0a232, finished
steps 7–11 (hit usage limit before committing step 11, after starting 12.1 planner). Session 3 (Antigravity,
2026-12-10 19:45): started at 7c87211 (fixed board-performer camera framing and freecam e2e setup, committing step 11
and continuing steps 12–14). (Session 2 was still running then, in the same checkout: two tools at once clash; take
turns or use separate worktrees.) Session 4 (Claude Code, 2026-12-11): full e2e + a11y sweeps, the 3D board fix (14.7), the whiteboard folder review and fixes (14.8), its two nits (14.9), real pictures and diagrams in the page pictures (14.10), in the PDF's text pages and on the 3D board (14.11), a real fire in the fireplace (14.12).
