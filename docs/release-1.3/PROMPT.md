# Friends 1.3 "Hands On": handoff prompt

You are working on **Friends**, an open-source 3D desktop AI robot companion for Ubuntu (repo
`ali-kenjo/friends-app-for-ubuntu`, current version 1.2.2). The repository is the `chatting/` folder
next to this file. Stack: Electron 44 + a Node 22 server (`server/`) + a page in plain ES modules
(`src/js/`) using three.js r186. Voice mode talks to Gemini Live (`server/live.js`); chat mode can use
other providers. The owner tests on Ubuntu with a GTX 1660 Ti Max-Q (6 GB) laptop, but the app must work
for everyone (see the rules).

This release does four things, as **finished, fully working features** (no MVP, no "phase one"):

- **A.** The robot and the user can change *everything* in a room: furniture, architecture, outside
  world, atmosphere, cameras, by voice, by chat and by hand. The user decides in Settings what the
  robot may change.
- **B.** In voice mode the whiteboard lives *in* the 3D room. The floating panel is gone. The robot
  walks over and visibly writes every item, and the board saves itself into a folder as files.
- **C.** Free camera: WASD flying, mouse orbit/pan/zoom and voice commands ("zoom in", "look at me").
- **D.** The robot looks at you (the camera) by default, and you can tell it or show it where to go
  and where to look.

Two different AI coding tools will work on this one after the other (Claude Code and Antigravity).
Either one can run out of usage at any moment, mid-task. **Read "Section 0" first and follow it in
every session.** It is what lets the other tool continue exactly where you stopped.

---

## Section 0: Working across tools and sessions (mandatory)

### 0.1 The shared files (single source of truth)

All inside the repo (`chatting/`):

| File | Purpose |
|---|---|
| `docs/release-1.3/PLAN.md` | The checklist for this release and the **Status** block at the bottom. The only place progress is tracked. |
| `docs/release-1.3/DECISIONS.md` | Every non-obvious decision, numbered D1, D2… (what, why, alternatives). Also baseline numbers and anything that couldn't be verified. |
| `docs/release-1.3/PROMPT.md` | A verbatim copy of this prompt (so it travels with the repo). |
| `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` (repo root **and** the parent folder `chatting-app-free-of-personal-data/`) | Tiny, identical pointer files that each tool loads automatically. Content below. |

Pointer file content (create all six copies in the first session, keep them identical, don't add anything else):

```
# Friends: read this first
Active release: 1.3 "Hands On". Branch: release/1.3-hands-on.
Before doing anything: read chatting/docs/release-1.3/PROMPT.md (the task), then PLAN.md (Status block
at the bottom = where we are), then DECISIONS.md, then run `git status` and `git log --oneline -15`.
Rules: chatting/docs/release-0.7/RULES.md (binding; "0.7" paths there mean "1.3" now).
Follow Section 0 of PROMPT.md: update PLAN.md Status after every finished sub-item and commit.
```

### 0.2 Start of every session

1. Read the pointer, `PROMPT.md`, `PLAN.md` (Status block first), `DECISIONS.md`.
2. `git status`, `git log --oneline -15`, `git branch --show-current`. You must be on
   `release/1.3-hands-on`.
3. If the working tree is dirty, the previous session died mid-edit. Read the Status block's
   "In progress" line and the diff (`git diff`). Either finish that piece or commit it as
   `WIP(1.3): <what> (unfinished: <what's left>)`. Never `git reset --hard`, `git checkout -- .` or
   `git stash` someone else's work away.
4. Run `npm test` once to see the state is green (or record what's red and why in the Status block).
5. Write your session line into the Status block: `Session N (Claude Code|Antigravity, YYYY-MM-DD HH:MM): started at <commit>`.

### 0.3 While working: assume you can be cut off any minute

- Work in **small sub-items** (each fits in well under an hour). PLAN.md lists them. Write the list in the first session.
- After **each** finished sub-item: tick it in PLAN.md, update the Status block, commit
  (`<area>(1.3): <what>` + the attribution lines your tool uses). Code and PLAN.md go in the same commit.
- Before starting anything big or risky, first write into Status → "In progress": the item, the files
  you're about to touch, and your approach, then commit that PLAN.md change. If you die, the next
  tool knows what you were doing.
- Put a decision in DECISIONS.md *when you make it*, not at the end.
- Markers in PLAN.md: `[ ]` not started, `[~]` started (write what's left right next to it), `[x]` built + tested + verified on screen.
- Never push, tag, rebase, amend shared commits or rewrite history.

### 0.4 The Status block (bottom of PLAN.md, always current)

```
## Status
**Current step:** B.3 robot writing animation
**Last good commit:** abc1234 (all tests green)
**In progress:** B.3.2 progressive text reveal (files: src/js/room/board-writer.mjs, …). Approach: …
**Next action:** <the single next concrete thing to do>
**Known red / blocked:** …
**Gotchas for the next session:** … (things you learned the hard way)
**Sessions:** Session 1 (Claude Code, 2026-12-10 14:00) … Session 2 (Antigravity, …) …
```

### 0.5 End of session (or when you notice your usage running low)

Stop starting new things. Commit or WIP-commit everything, update the Status block (especially
**Next action** and **Gotchas**), commit. The tree must be clean when you leave.

### 0.6 Tool neutrality

Don't depend on features only one tool has (subagents, special slash commands, tool-specific
memory). Anything worth remembering goes into PLAN.md / DECISIONS.md / code comments. Both tools run
the same commands: `npm run check`, `npm test`, `npm run i18n`, `npm run lint`, `npm run test:e2e`,
`npm run test:a11y`. The dev server: `FRIENDS_DATA_DIR=<scratch dir> PORT=3123 KEYRING_BACKEND=file node server/server.js`
(never the owner's real `~/.config/friends`).

---

## Section 1: Rules

`docs/release-0.7/RULES.md` is binding (finished features only, works for everyone and falls back
gracefully, local-first/Private mode, offline, en/de/ar translations with correct RTL, accessibility,
follow existing architecture, untrusted content, tests for everything, verify by using it, migrations
for data, git discipline, keep PLAN.md current, don't ask unless truly blocked). Also:

- First session: create branch `release/1.3-hands-on` from the current `HEAD`. Record baseline numbers in DECISIONS.md:
  `npm test` count, e2e/a11y results, draw calls/triangles per graphics tier (as in 1.1, DECISIONS R61).
- Extend, don't rewrite. Much of what's needed exists (Section 2). Read it before designing.
- One owner decision is final and not to be second-guessed: **in voice mode the floating whiteboard panel goes away completely.**
- When the brief is ambiguous, choose the option that gives the user more control, write it down as a decision, and keep going.

---

## Section 2: What already exists (read these before designing)

- **Rooms:** documents in `src/js/room/model.mjs` (meters/degrees, assets with parent frames,
  `worldTransform`), catalog `room/catalog.mjs` (~hundreds of procedural assets, slots floor/wall/surface,
  actions like look/go/point/write/use), templates `room/templates.mjs` (including an **Empty room**),
  architecture/outside/mood/time choices `room/choices.mjs`, renderer `room/render/RoomRenderer.js`,
  outside world `room/render/outside.js`, navigation/pathfinding `room/nav.mjs`, custom GLB models
  `room/custom.js` + `editor/model-wizard.js`, server storage `server/rooms.js`.
- **Room Editor:** `room/editor/*`: pure ops in `editor/ops.mjs` (add/move/rotate/scale/recolor,
  parent frames, collision with `nav.mjs`), undo `editor/history.mjs`, viewport with free camera and
  gizmos `editor/viewport.js`, panels, robot panel (home, gaze, routes, rules) `editor/robot-panel.js`.
  Opened via `editor/open.js` (`editRoom()`), "overlay" form over voice mode.
- **AI room tools:** `server/tools.js`: `ROBOT_TOOLS` (robot_go_to, robot_use, robot_posture,
  robot_route, robot_look_at, robot_mood, robot_gesture) and `ROOM_EDIT_TOOL` (`room_edit`: move/add/remove/recolor with
  vague targets), applied by `src/js/room/ai.mjs` `applyEdit()`. Gating in `declarations()`:
  `robotToolsOn()` needs the robot on screen **and** `settings.robot.aiGestures.voice|chat === true`;
  `room_edit` is *inside* that gate and also needs `settings.robot.ai.rearrange !== "off"` (off/ask/allowed).
- **Why the robot told the owner "I can't move the whiteboard":** (a) in Live, `server/live.js` `setup()` offers
  robot tools (and therefore `room_edit`) only if `gemini.liveAsyncTools(model)`; on other Live models,
  or with the voice gesture switch off, the robot has *no* room tools at all; (b) the whiteboard he meant
  was the floating DOM panel, which no tool can move; (c) `room_edit` can't rotate, resize, place exactly,
  or touch walls/floor/outside/lights.
- **Live tool-call bug (important constraint):** commit `46ad701`: Gemini Live, when a tool is called
  mid-sentence, starts its answer over and says it twice. Therefore `LIVE_LEFT_OUT` removes
  robot_mood/gesture/look_at in Live, and `server/transcript.js` drops repeats. Any design that relies on
  many Live tool calls for camera/gaze will bring that bug back. See C.4 for the local-command approach.
- **Whiteboard:** model/ops/render in `src/js/whiteboard/*.mjs`, store `whiteboard/store.js`,
  server `server/whiteboard*.js`, AI tools `server/whiteboard-tools.js` (they already work in voice).
  The floating panel is `whiteboard/float.js` (`FloatingWindow`), voice-mode wiring in `src/js/voice/*`.
  Export already exists in `whiteboard/ui.js` (PNG, SVG, PDF via print, Markdown, whole board JSON).
- **3D whiteboard asset:** `room/render/assets/things.js` `whiteboard()`: has `b.named.display`; with the
  asset state `mirror: true` ("Show my whiteboard on it") the board is drawn onto it via
  `room/personal.js` (`renderPageTo`, CanvasTexture), under `RoomRenderer.applyPersonal` privacy rules
  (filming/recording). Catalog entry has actions `write`, `point`, `tidy`. Also `chalkboard`, `pinboard`, `easel`.
- **Cameras:** `room/cameras.mjs`: shots (fixed/follow/auto, relative to a thing), presets. The live
  view only switches shots; there is no free camera outside the Room Editor.
- **Robot:** animator `robot/animator.mjs` (has `lookAt()`), director `robot/director.mjs` (body follows
  speech, reacts to tool events), world/scene `robot/world.js`, `robot/scene.js`, `robot/room3d.js`,
  webcam face follow `robot/facetrack.js` (MediaPipe BlazeFace, local), keys `robot/keys.mjs`.
- **Shortcuts:** `src/js/shortcuts.js` and others. Audit all key handlers before adding WASD.
- **Settings:** `server/settings.js` (defaults ~line 160, validation ~line 551, saved as diffs, versioned
  fixtures in `test/fixtures/`), page settings UI in `src/js/settings.js`, `robot/settings-pane.js`,
  `room/settings-room.js`.

---

## Section 3: The features

### A. Changing everything in the room (robot and user)

**A.1 One command layer.** Create a pure module (e.g. `src/js/room/commands.mjs`) that every route
uses: the AI tools, the local voice commands (C.4), the chat, the live-view direct manipulation (A.5)
and, where it fits, the Room Editor. Each command is validated, produces a new room document (or a
camera/robot/UI action), a human sentence for "what changed" (translated), and is undoable through
`editor/history.mjs` semantics. Extend `editor/ops.mjs` rather than duplicating it. Command categories:

- **Things:** add (catalog id/name, or custom model), remove, duplicate, move (exact `[x,y,z]`, relative
  "50 cm left", onto a surface of another thing, against a wall, next to/in front of/behind a thing, to a
  named spot, to the center/corner), rotate (absolute or relative, "face the window"), scale, variant,
  recolor (each color slot), rename, hide/show, state (lamp on, door open, screen content…), group/
  ungroup, lock. Collisions and reachability checked with `nav.mjs` (no blocking the robot's path or home).
- **Architecture:** room size, wall layout, cutaway, wall/floor/ceiling materials and colors, per-wall
  color, windows/doors where the model supports them.
- **Outside world & atmosphere:** outside (`OUTSIDES`), mood, time mode/time of day, season, air
  (particles), backdrop layers, lights (add/move/color/intensity of lamps and the room's light).
- **Cameras:** save the current view as a shot, rename/delete shots, set the default shot (C).
- **Robot:** home position, gaze default, routes (wrap existing robot-panel logic).
- **Whole rooms:** switch room, new room from template/empty, duplicate, rename (never delete by AI).

**A.2 AI tools.** Replace the narrow `room_edit` with a complete, well-described tool set built on
A.1 (e.g. `room_things`, `room_architecture`, `room_atmosphere`, `room_camera`, `room_switch`). Keep
`room_edit` working as an alias for one release, like the 1.0 aliases in `room/ai.mjs`. The AI must get
an accurate, compact room description (ids, names, positions, sizes, free spots, the catalog's
categories, and a way to search the catalog) without bloating the prompt: add a `room_describe`/
`catalog_search` tool if the prompt would get too big; measure and record the token cost.

**A.3 Gating fixed.** Room-changing tools are *not* body tools. Offer them in every mode (chat, voice
on any Live model, robot on screen or not) according to their own permission. They must not depend on
`aiGestures` or `liveAsyncTools`. On Live models without async tools, offer them as normal blocking
tools between sentences (they are rare, so the repeat bug is acceptable there; still covered by
`transcript.js`). Add tests asserting which tools are offered for every combination (chat/voice ×
Live model kinds × robot shown/hidden × each permission).

**A.4 Permissions (Settings → Robot → "What the robot may change").** One row per category: Things,
Architecture, Outside & atmosphere, Lights, Cameras, Whiteboard, Rooms. Each row: Off / Ask first /
Allowed. Plus "Show it doing it" (the robot walks to a thing and carries/pushes it while it moves, see
below) vs "Instant". Migrate the old `robot.ai.rearrange` into these (off→all off for things, ask→ask, allowed→allowed).
"Ask first" shows the existing preview + approve flow, now with a list of changes the user can tick
individually. After any AI change: a toast with what changed + **Undo** (extend `voice/robot-place.js`).
The robot is told when the user says no, and doesn't retry the same thing.

**A.5 The user's side.** Everything the robot can do, the user can do too, three ways:
- By voice and chat ("move the sofa to the window", "make the walls dark green", "put a lamp next to the
  desk") goes through the AI tools. The owner's own requests are **not** gated by the robot permissions:
  when the user explicitly asks for a change, it's applied (respecting "Ask first" only if the user turned on
  "Confirm my own voice changes too", default off). Record how you tell a user request from the robot's own idea (D-entry).
- **Edit in place** in the live/voice view (no need to open the Room Editor): a toggle button + shortcut
  (`E`). Click a thing to select it, move/rotate/scale gizmo (reuse `editor/viewport.js` pieces),
  Delete, Ctrl+D duplicate, Ctrl+Z/Ctrl+Shift+Z, a small floating inspector (colors, state, name), an
  "Add thing" catalog popover, and right-click context menu (move here, look at, go to, use, color…).
  Full keyboard alternative (Tab through things, arrow keys move, Shift+arrows rotate) and announcements.
- The Room Editor keeps working and shares history with Edit in place.

**A.6 "Show it doing it".** When enabled and the robot is visible: for moves of floor things the robot
walks (nav path) to the thing, does a push/carry pose, and the thing moves along with it to the target;
for recolor/architecture/atmosphere it points or "waves" and the change fades in. Queue multiple changes,
keep speech flowing (non-blocking), let the user skip ("just do it"/Esc). Things too big to carry
slide with the robot pushing. Reduced motion → instant with a short highlight.

### B. The whiteboard in the room

**B.1 The panel goes.** In voice mode, never show the floating whiteboard window (`float.js`) or its
toggle. Other pages (chat page board, robot page) keep their current panels unless they're inside voice
mode. Remove only the voice-mode entry points; don't delete the whiteboard UI code used elsewhere.

**B.2 A board in every voice room.** The board is shown on a board asset in the room
(`whiteboard`, or `chalkboard`/`easel`/`pinboard` if that's what the room has; the user picks which in
the asset's settings, "This is my whiteboard"). If the room has none: when whiteboard tools are used, the robot
adds one at a sensible free wall/floor spot (through A.1, under the "Whiteboard" permission; if not allowed,
it asks the user once and remembers the answer per room). In voice mode, mirroring is on for the chosen board by default.
The existing privacy rules (filming/recording, "Show them while filming") still apply; when hidden,
the board shows a neutral "Board hidden while filming" face, and the robot still animates writing.
Several boards in a room can each show a different board document; map asset id → board id in the room document (migration).

**B.3 The robot writes every item.** Every change the AI makes to the board (whiteboard tool calls, as
they already work) is played out in the room:
- A page-side **board performer** (pure planning in `.mjs`, playback in the renderer) queues board ops.
  For each item: the robot walks to the board's stand point (`nav.mjs standPoint`), faces it, raises
  its arm with a marker (add a marker prop to `robot/outfit/held.js` or similar), and the hand follows
  the item's shape on the board surface while the item is revealed progressively: text letter by letter,
  shapes/arrows/connectors stroke by stroke (path length reveal), sticky notes "slapped on" then text written,
  images faded in. For distant parts of a big board, the robot steps sideways. Erase = wipe gesture;
  move = pick and drag; clear = wipe sweep.
- Timing: speed setting (Slow / Natural / Fast); long items are capped (e.g. at most ~2.5 s per item
  at Natural, more items → faster). The data is updated immediately (so the AI and exports see it);
  only the *display* is revealed over time. Interrupting voice, Esc or "skip" finishes the reveal at once.
- Speech is never blocked by the animation. If the robot is busy (walking somewhere else), it finishes, then writes.
- The camera optionally frames the board while writing (setting: "Look at the board while the robot writes": Auto/Never).
- Hand-drawn feel: slight jitter on strokes and handwriting-style text option (a bundled open-licensed
  handwriting font, subset, or procedural, per RULES 4). Off by default for readability? Decide and record.
- Low graphics tier/no WebGL: no walking animation, items still reveal progressively on a 2D fallback board view.

**B.4 Using the board yourself.** Click/tap the 3D board, or press `B`, or say "show me the board".
The camera flies to a frontal close-up shot of it (computed from the asset's transform and size). In
that "board focus" mode you draw directly on the 3D surface: raycast → UV → board coordinates, with
the full whiteboard tool set in a compact toolbar docked beside the board (reuse `whiteboard/editor.js`,
`tools.mjs`, `controls.js`), pages, zoom/pan within the board (wheel/pinch zooms the board view while in focus),
selection, typing text, sticky notes, undo. Keyboard and screen-reader access must be complete (reuse
the board editor's existing keyboard model). Esc / "back" returns to the previous camera. The robot can stand aside
or keep writing while you draw (concurrent edits merge as the board store already does).

**B.5 The whiteboard folder (files).**
- Setting **Settings → Whiteboard → Folder**: default `<XDG documents dir>/Friends/Whiteboards`
  (use `xdg-user-dir DOCUMENTS`, which is localized, e.g. `~/Dokumente`; fall back to `~/Documents`;
  on macOS/Windows the system Documents folder). "Change…" opens a folder picker (Electron dialog; in the
  plain browser: show the path field with server-side validation). "Open folder" button (Electron `shell.openPath`).
- Each board gets a subfolder named after its title (safe file names, unique). It contains:
  - `<title>.friends-board`: the whole board (the existing JSON export), **re-openable**: Settings and the
    voice command "open the board from my folder" can import it; double-clicking it in the file manager
    opens Friends with it (register the MIME type/`.desktop` association in the deb/AppImage builds if feasible; record if not).
  - `<title>.md`: the board's text as Markdown (titles, sticky notes, text, connectors as lists),
    with YAML frontmatter (title, updated, pages), good for Obsidian and search.
  - `<title>.pdf`: all pages, vector where possible. Generate a real PDF (Electron `webContents.printToPDF` of an
    offscreen render, or a small bundled open-licensed PDF writer for browser mode), not a print dialog.
  - `<title> - page N.png`: one picture per page.
  - Optional `.svg` per page (off by default).
- Settings: which formats (checkboxes; .friends-board always on), **Auto-save** (on change, debounced
  ~5 s, and when voice mode closes) vs "Only when I ask", and **Keep history** (none / daily snapshots in
  `history/` / every save, with a size cap).
- Voice/chat: "save the whiteboard", "where is the board saved", "open the folder". Add an AI tool
  `whiteboard_save_files` (respects Private mode: it writes local files only, nothing leaves the computer).
- Server side does the file writing (atomic writes like the existing storage code; strict path checks, no
  escapes outside the chosen folder, no symlink following, size limits). Files are generated in the page
  (PNG/PDF need the renderer) and posted to the server, or rendered server-side if that is cleaner. Decide and record.
- Backups (`server/backup.js`) include the folder *setting*, not the files (they're already the user's own files).

### C. Free camera

**C.1 Controls in the live and voice view** (a setting can turn them off; on by default):
- Mouse: left-drag orbit around the current target, right-drag or middle-drag pan, wheel dolly toward the
  pointer, double-click a thing to focus it.
- Keyboard: **W/A/S/D** fly forward/left/back/right, **Q/E** down/up, **Shift** faster, **Alt** slower,
  arrow keys turn, **F** focus the robot, **B** the board, **R** or **Home** reset to the room's default shot,
  **1–9** jump to saved shots, **Ctrl+1–9** save the current view into that slot, **C** cycle shots,
  **V** toggle "follow the robot".
- Touch: one finger orbit, two-finger pan, pinch zoom.
- Keys only act when the scene has focus and no text field/dialog is focused; never steal keys the voice
  dock or app shortcuts use (audit and list conflicts in DECISIONS). Show a small, dismissible hint the first time
  and add everything to the `?` shortcuts sheet.
- Smooth damping; the camera stays inside sensible bounds (above the floor, not through walls; in open-air rooms a radius),
  near/far planes adapt. Manual control temporarily overrides auto/follow shots. A "Back to auto" chip returns.
- The current free view is remembered per room. Reduced motion → no fly-through animations, cut instead.

**C.2 Voice commands for the camera:** zoom in/out (and "a lot/a little"), closer/further, move/orbit
left/right/up/down, "look at me" (see D.2), "look at the robot", "show me <thing>", "show the whole room",
"from above", "eye level", "follow the robot", "stop following", "go to shot <name/number>", "save this view as <name>", "reset the camera".

**C.3 Settings → Robot → Camera:** free camera on/off, mouse sensitivity, fly speed, invert Y, invert
zoom, "the robot may move the camera" (Off/Allowed), "camera follows during writing" (B.3).

**C.4 Local voice commands (avoid the Live repeat bug).** Short control phrases for camera, gaze and
robot movement must work instantly and **not** through a Gemini Live tool call. Build a pure, tested
`.mjs` intent matcher that runs on the user's live input transcript (Live already gives input
transcription; the classic engine has its own) in **English, German and Arabic**, with tolerant matching
(fillers, the robot's name, "please", common mis-transcriptions). When a phrase matches with high
confidence, execute it locally at once and give the model a quiet note so it doesn't also act on it
(reuse the quiet session-refresh mechanism from `46ad701`; never a note that makes it speak). Anything
that doesn't match confidently goes to the AI as usual, which has `room_camera`/robot tools as a fallback.
Settings: "Quick voice commands" on/off, and a help list of phrases (translated). Unit-test the matcher with many phrasings per language.

### D. The robot's gaze and your control over it

**D.1 Eye contact by default.** New setting **Settings → Robot → Where it looks:**
- *At you* (default): when listening or talking, head and eyes aim at the active camera's position
  (wherever the user flies it), with natural saccades and occasional glances away; idle → looks around.
- *Follow my face*: existing webcam face tracking (`facetrack.js`), mapped relative to the camera direction.
- *Natural*: the current behavior.
Limits: head turn limits, then the body turns in place; never break the director's speech gestures.

**D.2 "Look at me"** turns the robot to the camera *and* (if the camera is far) moves the camera to an
eye-level framing of the robot's face. "Look at <thing>/the window/the board/up/down" aims the gaze for a
while, then returns to the default. Handled by C.4 locally; the AI fallback is a gaze tool that is offered
in Live only if it's non-blocking and doesn't trigger the repeat (test it against the fake Gemini with the
repeat scenario from `test/live.test.js`); otherwise it's left out of Live and C.4 covers it.

**D.3 Telling and showing it where to go:**
- Click/tap the floor (when not in Edit in place) → the robot walks there (nav path, shows a target marker).
  Right-click a thing → Go to / Look at / Use / Sit / Lean (the thing's actions from the catalog).
- Drag the robot itself to a spot (in Edit in place) → it walks there; "Set as home" in its context menu.
- **Drive mode** (`G` toggles): WASD drives the robot instead of the camera, and the camera follows
  behind/beside it (third-person). Esc or `G` returns to the camera.
- Voice: "come here" (to the spot in front of the camera), "go to the sofa", "sit down", "go to your
  charger", "turn around", "stop" (C.4 locally; AI tools as fallback).
- All of these respect the existing per-body-part permissions (`robotAllowed`) only for the *robot's own*
  initiative; the user's direct commands always work.

---

## Section 4: Cross-cutting

- **Settings & migration:** new keys with defaults and validation in `server/settings.js`, saved as
  diffs, a new fixture `test/fixtures/settings-1.2.json`, migration tests from 0.6/0.7/0.8/1.0/1.2. Room
  documents: bump the schema version if you add fields (board mapping, saved free view, shot slots), migrate in `room/migrate.mjs`.
- **Translations:** every string through `t()`/`say()`; German and Arabic complete; `npm run i18n` clean; RTL checked on screenshots.
- **Accessibility:** keyboard paths for everything above (camera, Edit in place, board focus, drive
  mode), live-region announcements ("Camera: whole room", "Moved the sofa"), focus visible, 44 px
  targets, reduced motion, axe test extended to Edit in place, board focus and the new settings.
- **Performance:** measure draw calls/triangles/fps per tier before and after; the board texture
  updates only when something changed (and throttled during reveal); no per-frame allocations in the
  camera/gaze loops. Low tier and no-WebGL get graceful fallbacks (2D board view, shot buttons instead of free camera).
- **Privacy:** nothing new leaves the computer in Private mode; the whiteboard folder is local; the AI
  sees the room/board description only as before (and only what Settings → Privacy allows); webcam
  stays local; add any new data path to the "what could leave this computer" list if it applies.
- **Security:** folder paths validated server-side, no traversal, atomic writes, size limits, Electron
  policy tests (`test/electron-policy.test.js`) updated for the folder picker and `shell.openPath`.
- **Docs:** README sections (room editing, free camera keys, voice commands, whiteboard folder), `CHANGELOG.md` "Unreleased", `docs/design/room.md` and `whiteboard.md` updated.

---

## Section 5: Order of work (write this into PLAN.md as sub-items in the first session)

1. **Setup:** branch, pointer files (6), `docs/release-1.3/` with PROMPT.md copy, PLAN.md, DECISIONS.md, baseline.
2. **A.1–A.3:** command layer + AI tools + gating fix + tool-offering tests. (Foundation for everything.)
3. **A.4:** permissions settings + migration + preview/approve/undo.
4. **C.1 + C.3:** free camera, keys audit, settings.
5. **D.1:** eye contact by default + gaze settings.
6. **C.4 + C.2 + D.2 + D.3 voice parts:** local voice command matcher (en/de/ar) + camera/gaze/robot commands.
7. **D.3 pointer parts + drive mode.**
8. **A.5:** Edit in place + context menus.
9. **B.1–B.2:** remove voice panel, board asset mapping, auto-add board.
10. **B.4:** board focus + drawing on the 3D surface.
11. **B.3:** board performer (walk, marker, progressive reveal, wipe).
12. **A.6:** "show it doing it" for room changes (reuses B.3's walking/queue machinery).
13. **B.5:** whiteboard folder, formats, auto-save, history, re-open, file association.
14. **Polish:** i18n, a11y, performance pass on all tiers, screenshots
    (`docs/design/screenshots/1.3/`, en/de/ar, Low/High), docs, CHANGELOG, version 1.3.0 in `package.json`
    (no tag, no push).

## Section 6: Definition of done

A box is ticked only when the item is built, has unit/HTTP/browser tests, all checks pass
(`npm run check`, `npm test`, `npm run i18n`, `npm run lint`, and e2e + a11y where Chrome is available),
and you have **seen it working** in the running app (screenshots looked at). At the end, PLAN.md's Status block
contains a final report: what was built, what was verified and how, what could not be verified here
(e.g. real-GPU frame rates, a real Gemini Live model, the file-manager association) and exactly how the owner can check those.
