# Friends 1.3 "Hands On": decisions

Every non-obvious decision, numbered D1, D2… (what, why, alternatives). Baseline numbers are B1, B2….
Things that could not be verified here are listed under "Not verifiable here" at the end.

---

## Baseline

- **B1 Checks at the start** (branch point `cb75873`, 2026-12-10, Node 24.19, Ubuntu 26.04, Chrome present):
  `npm run check` ok; `npm test` 738/738 (141 suites); `npm run i18n` de 4822/4822, ar 4822/4822;
  `npm run lint` clean; `npm run test:e2e` 138/138 (run in a worktree snapshot of `4fa0333`, which only adds
  docs and the room-shots flags). a11y: see B3.
- **B2 Draw calls / triangles per tier** at the start (`node scripts/room-shots.js baseline --release 1.3 --no-shots
  --quality low,medium,high,ultra --aspects 16x9`; software WebGL, voice mode 1280 × 720, summed over every pass of
  one frame; all 30 rooms in `docs/design/screenshots/1.3/baseline/rooms/stats.json`, no errors). Same as 1.1's R61
  within a few calls:

  | Room | Low | Medium | High | Ultra |
  |---|---|---|---|---|
  | Living room | 107 / 111k | 389 / 578k | 389 / 783k | 389 / 981k |
  | Podcast studio | 91 / 74k | 344 / 419k | 344 / 578k | 344 / 742k |
  | Library | 77 / 107k | 297 / 570k | 297 / 756k | 297 / 919k |
  | Café | 78 / 62k | 294 / 366k | 294 / 518k | 294 / 658k |
  | Spaceship | 57 / 69k | 209 / 310k | 209 / 417k | 209 / 526k |
  | Desk | 91 / 74k | 331 / 418k | 331 / 594k | 331 / 740k |
  | Creator studio desk | 80 / 66k | 313 / 353k | 329 / 474k | 329 / 580k |
- **B3 Accessibility at the start**: `npm run test:a11y` (page + Room Editor, en/de/ar, every theme pack in dark
  and light): 674 views checked, no serious or critical violations.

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

- **D9 How a user's request is told from the robot's own idea.** Every room tool has `by_user` ("true only when
  the user asked for exactly this change in their own words just now"). The helper only believes it when what the
  user last said or typed (`ctx.userText`: Live's input transcription of this turn or the turn before, the chat's
  last user message) reads like a request to change something: a verb of changing in English, German or Arabic
  (`permissions.looksLikeRequest`). Otherwise it's the robot's idea. Alternatives: trusting the model's flag alone
  (it can be talked into anything by text on a page or the board), or a second AI call to classify (slow, costs,
  and sends the words again). A wrong "robot's idea" only means an extra question; a wrong "user's request" can't
  happen without the user having said something change-like.
- **D10 The tools are offered even when a row is "Off".** A.3 says "offered according to their own permission",
  A.5 says the user's own requests are never gated by those rows. Both hold only if the tools stay offered: "Off"
  means the robot may not do it *on its own* (the helper refuses a call that isn't the user's request, with a
  sentence telling the AI so), the room block tells the AI each row. Only "What the AI knows of the room: nothing"
  removes `room_describe`.
- **D11 Prompt cost.** The nine room tool declarations are 10.4k characters, about 2.6k tokens (1.2's `room_edit`
  was about 250), on every request. The detail of the room is *not* in the prompt: `room_describe` returns it
  (lounge 3.6k characters) and `catalog_search` the catalog (194 entries never go into the prompt). The material,
  mood, outside and season ids stay in the tool descriptions (≈2k characters) because a miss costs a round trip,
  which in voice is a pause; the commands also accept the labels and say the valid ids when one is wrong.
- **D12 Room tools are normal (blocking) tools everywhere.** Also on Live models that keep talking while tools
  run: a change can wait for the user's yes, and the answer ("done", "the user said no to…") matters to what the
  AI says next. They're rare, so the repeat bug (46ad701) is acceptable, as the prompt says; `transcript.js` still
  drops repeats.
- **D13 "Ask first" can be answered change by change.** The confirmation for room changes lists each change
  (translated on the page), each with a tick box when there are several. The page answers `true`, `false` or
  `{ approved: [indices] }` (chat: `POST /api/confirm/:id { allow, approved }`, voice: the `confirm` message); the
  helper makes only the ticked ones, remembers the others as declined, and tells the AI what was turned down.
  A change the user turned down (whole or single) is refused at once for the rest of that conversation
  (chat: in memory per chat id; voice: per session).
- **D14 "Save this view" needs the room on screen.** The camera's view only exists on the page, so saving it is
  an action the page completes (`roomAction`, the engine's `currentView()`). When the room isn't drawn (chat
  without the robot next to it), the helper refuses with a sentence instead of the AI promising something the
  page can't do (`ctx.onScreen`: the chat's `robot` flag, the Live session's robot).

- **D15 Key audit and the camera's keys (C.1).** Keys already taken while voice mode is open (all skipped while a
  text field, select or dialog has focus): `M` mute, `F` filming mode (reserved, `filming.isFilmingKey`), `Space`
  the interrupt key (configurable), `Escape` (clean stage → close), the toolbar's own keys (configurable, defaults
  `R` the robot goes home, `H` clean stage, `B` whiteboard, `P` roam), `0` resets the robot's place (only inside
  "Move the robot"), `?` the shortcuts sheet, `Ctrl+,` settings, `Alt+N` new chat; outside voice mode `Alt+1–3`
  (views). The brief's camera keys collide with three of them, and the brief also says never to steal those:
  - **Focus the robot: `T`** (the brief's `F` is filming mode).
  - **Reset to the room's default shot: `Home`** (the brief's `R` is the toolbar's "go home"; `Home` was the
    brief's second choice anyway).
  - **The board: `B`** stays the toolbar's whiteboard key; in voice mode that key now means "show me the board"
    (board focus, B.4), since the floating board is gone there (B.1).
  - `W A S D` fly, `Q`/`E` down/up, `Page Down`/`Page Up` down/up as well, `Shift` faster, `Alt` slower, arrows
    turn, `1–9` saved shots, `Ctrl+1–9` saves into a slot (also `Shift+1–9`: in the plain browser Ctrl+digit
    switches tabs and can't be taken), `C` cycles shots, `V` follow the robot, `G` drive mode (D.3), `E` Edit in
    place (A.5).
- **D16 `E` is both "up" and "Edit in place".** The brief gives `E` to both. A short tap (released within 220 ms,
  no other fly key held) toggles Edit in place; holding it, or pressing it while flying, goes up. `Page Up` is a
  plain "up" for anyone who finds that fiddly.
- **D17 The free camera on every graphics tier.** Moving the camera costs nothing per frame, so Low gets it too
  (more control). Without WebGL there is no room to look at (voice mode uses the Sunset style), so there's nothing
  to fall back to; the saved shots stay reachable through the toolbar's Camera menu as before.

- **D18 Room schema 2.** `freeView` (where the free camera was left) and `architecture.wallLooks` (D6) are new
  fields, so `SCHEMA` is 2 and `migrateRoom` upgrades 1 → 2 (empty `wallLooks`, `freeView: null`). Later 1.3
  fields (the board mapping, B.2) go into the same schema 2: nothing of 1.3 has been released yet. A 1.2 app
  opening a schema 2 room keeps the note "made by a newer Friends" and drops the unknown fields.
- **D19 The free camera and the room's shots.** Moving the camera (drag, wheel, keys) takes over from the room's
  shot and the robot's framing until "Back to auto" (the chip, or `Home`). Picking a shot (the toolbar's Camera
  menu, `1–9`, `C`) hands the camera back to that shot, which also becomes the room's shot, as picking one did
  before. Where the camera was left is saved into the room 1.5 s after it stops (`freeView`), so voice mode opens
  there next time; "Back to auto" and picking a shot clear it. The free view isn't part of undo (it isn't a change
  to the room you made with the editor).
- **D20 The room view takes keys.** `#voice-robot` is `tabindex="0"`, `role="application"` with a label that
  says the main keys, so keyboard users Tab to it and fly; clicking the room focuses it. Its keys only act while it
  (or the page itself) has the focus: never on a toolbar button, a field, a menu or a dialog.

- **D21 "Where it looks" replaces "Follow my face".** One setting, `robot.gaze`: `you` (default), `face`,
  `natural`. A 1.2 file with "Follow my face" on becomes `face`; `robot.followFace` is kept in step with it (code
  and older bundles that read it still work). The two switches (Settings → Robot → Behaviour, voice mode's scene
  popover) became the three-way choice; the webcam indicator's "switch it off" now picks `you`.
- **D22 How it looks at the camera.** While it listens or talks, "you" for the behaviour engine is the camera's
  place on the floor: its hold-facing follows the camera, so the body turns in place when you fly round it (that's
  the "head limit, then the body turns" of the brief: the head and eyes take the camera's direction at once through
  the animator, and the body catches up at its turn rate). Idle and thinking it looks around as before. A thing it
  is using (`out.gaze.point`) still wins, and so does an explicit "look at …" (`lookAt`), the director's speech
  gestures are added on top as before. With `face`, the webcam face moves the look around the camera's direction;
  in `you` and `face` the camera wins over the pointer (the pointer still steers it in `natural`).

- **D23 Where quick commands are recognised.** On the page, from both engines: Studio/Instant check the
  transcribed utterance before asking the AI (a match isn't sent to the AI at all: the robot nods, a short note
  says what was done); Gemini Live's input transcription is checked once it stops growing for 650 ms (once per
  utterance); text typed in voice mode too. Only a whole, short utterance (≤ 9 words after fillers and the robot's
  name) that fits a phrase counts; English, German and Arabic are all tried (the page's language first), so mixing
  works. The phrases in Settings → Voice → "What you can say" are translated as phrases that work in that language
  (a test checks every translated phrase is the same command).
- **D24 The "quiet note" to Live.** Every text sent to Gemini Live is a turn it answers out loud, and a forced
  session refresh per command would be a reconnect each time. So: (1) the voice system prompt always says that the
  app carries out short commands itself and that it shouldn't call a tool for them (static, no extra turn), and
  (2) the page tells the helper `{ type: "handled", intent }`; a robot tool call for the same kind of thing within
  8 s is answered "already done" (`SILENT`) without moving the robot again. Camera commands have no Live tool at all,
  so they can't be doubled. Live may still say a word ("sure"), which is fine.
- **D25 Resolving what you named.** "The sofa", "das Sofa", "الكنبة" are matched against each thing's own name, its
  catalog label, that label translated into the page's language, and its tags (plus spots by name). A command
  whose thing isn't found isn't a quick command: the words go to the AI. A bare "stop"/"halt"/"توقف" only stops the
  robot while it's going somewhere (otherwise it probably means "stop talking", which the interrupt handles);
  "stop moving", "bleib stehen", "خليك مكانك" always do.

- **D26 The AI moves the camera through `room_camera`.** Its view ops (zoom, orbit, show the robot or a thing, the
  whole room, from above, eye level, follow, reset, go to a shot) become a page action the quick-command code carries
  out, so a camera request the matcher doesn't recognise ("could you show me the fireplace up close…") still works.
  Settings → Robot → Scene and camera → "The robot may move the camera": Allowed by default (it can show you what it
  talks about); the user's own request is always done; the robot's own idea never while filming, and only in voice
  mode (the free camera only exists there; in chat the AI is told so). Saving/renaming/deleting shots stays under the
  Camera shots row of D8.
- **D27 No gaze tool in Live.** `robot_look_at` stays in `LIVE_LEFT_OUT`: looking happens often, and any tool call
  mid-sentence brings the repeat back (46ad701); test/live.test.js's repeat scenario shows exactly that for blocking
  and non-blocking calls alike. "Look at me / at the window / up" are quick commands (local), "At you" makes eye
  contact the default, and the robot's own looks come from the behaviour engine. Chat and the other voice services
  keep `robot_look_at` as before.

- **D28 Clicking in the room.** A click on the floor sends the robot there (a ring marks the spot and fades). A click
  on a thing that switches (a lamp) still switches it, as in 1.2; a click on anything else sends the robot to it (a
  rug counts as floor). While it talks, a tap only cuts it off, as before. A right-click without a drag opens the
  menu; with a drag it moves the camera (D15), so both live on the right button.
- **D29 Drive mode.** `G` hands W A S D to the robot, steering as the camera sees it (W is "away from me" on screen,
  like third-person games); it turns to where it goes and stops at furniture, walls and no-go zones (the behaviour
  engine's own grid, so it never ends up somewhere it couldn't walk). Its own ideas wait while you steer (0.5 s after
  the last key). The camera keeps it in the middle and swings in behind it while it goes forward. `G`, `Escape` or the
  chip end it; Escape then doesn't end the conversation. Shift is faster.

- **D30 Edit in place is its own light layer, not the Room Editor's viewport.** The editor's viewport owns its
  camera and every pointer gesture of its host; dropped into voice mode it would fight the free camera (both orbit
  on a drag). So `robot/edit-host.js` does only what editing in place needs: picking (outline), dragging a picked
  thing (floor things across the floor, things on furniture along their surface, wall things along their wall), a
  ring to turn floor things (15° steps, Shift for 1°), and the robot dragged → it walks there. Size, colors, switches,
  copy, lock and remove are in the small inspector and on keys; the Room Editor keeps its full handles (lift, size
  knob, snapping, guides). A drag shows live without saving and is checked on release like any move (a place that
  isn't free becomes the nearest one that is, or it goes back with a sentence), then becomes one history step.
- **D31 One history per room.** `robot.history(roomId)` is shared by Edit in place, the Room Editor (which used to
  make its own and clear it when switching rooms) and the AI's changes (each one a step), so Ctrl+Z anywhere takes
  back the last change, whoever made it.
- **D32 Keys while editing.** With the room focused and editing on: Tab / Shift+Tab pick the next/previous thing
  (past the ends Tab leaves the room as usual: no trap), arrows move the picked thing 10 cm (Alt: 1 cm), Shift+arrows
  turn it, + and − size it, Delete removes, Ctrl+D copies, Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) undo/redo, Escape lets go and
  a second Escape ends editing (it never ends voice mode while editing). With nothing picked, the arrows turn the
  camera as usual. `E`: a tap toggles editing (D16).

- **D33 Where the floating board goes (B.1).** With the robot shown (the Robot style), voice mode never shows the
  floating board or opens it: the Whiteboard button (B), "show me the board" and the AI's "show" cue take the camera to
  the room's board, and the robot's writing is played on that board (B.3). The voice-mode board panel stays only as
  the 2D board for voice mode *without* a 3D room (the other visual styles, no WebGL), which is B.3's "2D fallback
  board view"; the chat's and the Robot page's boards are unchanged.
- **D34 The room's board (B.2).** Board-like things: the whiteboard (its styles already include chalk, cork, paper,
  glass, dark, neon), the chalkboard, the easel and the pinboard; the last three got a drawable surface (their
  decorations are left off while they show your board). `room.mainBoard` is the one you chose ("This is my
  whiteboard", in the Room Editor's and Edit in place's inspectors, and the `my_board` command), else the first that
  shows your board, else the first board-like thing; it always shows your board (privacy rules apply: while hidden it
  shows "Board hidden while filming"). The first time voice mode needs it, it's chosen for real (mirroring on), as
  the brief says ("mirroring is on for the chosen board by default"). `room.boards` maps a board-like thing to a
  board document; without one it shows the open board. Boards can be added by the AI although they're "personal" things
  (the board is shared with the AI anyway); inbox, notes, photos and calendar things still can't.
- **D35 A board when the robot needs one (B.2).** When the AI writes on the whiteboard in voice mode with the robot
  shown and the room has no board-like thing, a whiteboard is put on the back wall (else on the floor towards the
  back) and made the room's board, under the "Whiteboard" row: Allowed → done; Ask first → asked once, a no stored in
  the room (`noBoard`) so it's never asked again there; Off → not done. The writing itself always goes to the board
  document (the board stays usable from the chat or the Robot page).

- **D36 Drawing on the 3D board: the board's own editor laid over the surface.** In board focus the camera looks
  straight at the board, so its surface is a flat rectangle on the screen; the board's full editor (BoardView with its
  tool pill) is placed exactly over that rectangle (its four corners projected), showing the board with the same look
  as the room draws it (classic, no pattern). This gives every tool, pages, zoom/pan, selection, text, sticky notes,
  undo and the board's keyboard and screen-reader model at once, which a raycast → UV → board-coordinates layer would
  have had to rebuild. The camera is held while in focus (`freeCam.locked`); the tools sit in one row above the board
  (or below it); Escape, "Back" or the B key return to the camera you had (your free view, else the room's shot). A
  click on the room's board, the B key and "show me the board" open focus; the AI's "show" cue only frames the board.

- **D37 The board performer: the store's reveal, played in the room; the writing waits for the robot, not a guess.**
  The board store already wrote the AI's items out one by one (its reveal, with the pen tip). In voice mode with the
  robot shown, `voice/board-performer.js` sends the robot to the main board's stand point when a reveal starts and the
  store *holds* the writing while it's on its way (or finishing a walk you asked for), at most 8 s
  (`REVEAL_HOLD_MAX`); a time estimate was wrong on slow machines, where the walk takes longer than the clock says.
  The room's board texture is redrawn about 12 times a second while it writes (not every frame). It holds a marker
  (outfit/held.js) in its right hand while writing, wipes for removals (a long sweep for clearing), reaches to where
  a moved thing went. Text is capped at 2.5 s at Normal (was 5 s). Escape, interrupting it or "skip"/"überspringen"/
  "تخطى" show the rest at once. Camera: "Look at the board while the robot writes" Auto (frames board and robot, then
  back to your camera; not while you're moving it, driving or in board focus) / Never. Low graphics and reduced motion:
  no walk, the writing still appears bit by bit on the room's board; no WebGL: voice mode is Sunset with the 2D board
  panel, which reveals as before. Room boards are at most ~1.8 m wide, so it doesn't step sideways: the reach covers it.
- **D38 Hand-drawn feel: the Writing style setting, no stroke jitter.** The board already has Writing style
  (Marker, Chalk, Print, Cursive, Plain) for the robot's text; that stays the hand-drawn option (default Marker). Strokes
  are not jittered: the board is also read back by the AI, exported and edited, and a wobble would make shapes
  harder to read and to line up. Nothing new to bundle.
- **D39 Screens showing your things take part in ambient occlusion.** The AO composite multiplies shading into every
  pixel; things left out of the AO pass (unlit materials) got the shading of whatever is behind them. Pre-1.3 this
  was barely visible (small screens); the white room board next to a wall showed the wall's AO like a grey photo
  (seen at Medium). Personal displays are flat solid surfaces, so they now render into the AO depth/normals.
- **D40 "Show it doing it" plays out saved AI room changes on the display (`room/change-show.mjs`, `voice/change-show.js`).**
  The room is still saved and pushed to undo immediately (`robot.room` always holds the final room, so AI, Room Editor,
  and undo never see half-applied state). In voice mode with the robot shown (`robot.changeStyle === "show"`, default),
  a floor thing moved is carried (`≤ 0.75 m`, scaled to fit its hands) or pushed (`> 0.75 m`, full size sliding along
  the floor with a forward-leaning push pose) via `RoomRenderer.hold(..., { slide })`; other asset edits get a point
  gesture and a fading accent floor ring (`RoomRenderer.highlight`); room-level changes (walls, atmosphere, lights) get
  a wave. Multiple changes queue cleanly, speech is never blocked, and Escape / "just do it" / "skip" / interrupting
  voice / user edits skip straight to the final room. Instant mode, Low graphics, reduced motion, or > 8 changes apply
  at once with a brief highlight ring on what changed.
- **D41 Whiteboard folder: pure-JS vector PDF + page-rendered PNGs, written atomically server-side (`server/whiteboard-files.js`).**
  `src/js/whiteboard/pdf.mjs` writes real multi-page vector PDF 1.4 directly from the board document (zero external
  dependencies, works identically offline in Node, browser, and Electron, searchable text and crisp vector shapes/paths/
  connectors/tables/checklists). `src/js/whiteboard/markdown.mjs` writes YAML frontmatter (`title`, `id`, `updated`,
  `pages`) + Obsidian-friendly Markdown including connectors as lists. SVGs use `render.mjs`'s `toSVG`. PNGs are
  rendered per page in the page via `renderPageTo` (offscreen 1600×1000 canvas) and posted to
  `POST /api/whiteboards/:id/files/save` (validated for PNG magic bytes and ≤ 10 MB per file). All writes are atomic
  (`.tmp` + rename) with strict path-escape and symlink rejection (`lstatSync`). Local files only — works in Private
  mode; backups include the folder setting in `settings.json`, not the external folder contents.
- **D42 Default whiteboard folder resolves XDG Documents (`xdg-user-dir DOCUMENTS`) and stays isolated in tests.**
  For real users on Linux, `xdg-user-dir DOCUMENTS` finds the localized folder (e.g. `~/Dokumente/Friends/Whiteboards`),
  falling back to `~/Documents/Friends/Whiteboards` (same on macOS/Windows). When `FRIENDS_DATA_DIR` points to a
  non-default/scratch folder (tests), the default stays inside `<FRIENDS_DATA_DIR>/whiteboard-files` unless overridden
  via `FRIENDS_WHITEBOARD_DIR` or `settings.whiteboard.filesFolder`, so test runs never touch the user's Documents folder.
- **D43 Desktop folder picker, Open folder, and `.friends-board` file association.**
  Electron registers `setDesktopWhiteboard({ pickFolder, openFolder })` on `server/server.js` (no preload/IPC surface
  added), guarded by `electron/policy.js` (`folderPathAllowed`, `openFolderAllowed`, `boardFileArgAllowed`). Both
  `scripts/build-deb.js` and `scripts/build-appimage.js` add `%f`, `MimeType=application/x-friends-board;`, and
  `usr/share/mime/packages/friends-board.xml`; `electron/main.js` imports and opens a `.friends-board` passed on launch
  or `second-instance`.
- **D44 A board shows a picture with UVs of its own (picture UVs), only while it shows one.** The four boards'
  surfaces are rounded boxes whose UVs run in meters (kit/geometry.js boxUV, for their own plaster/cork/fabric looks),
  so a canvas on them showed a stretched corner. While RoomRenderer.applyPersonal puts a picture on a display whose UVs
  aren't 0..1, the display gets a copy of its geometry with UVs 0..1 over its front and the picture fitted inside with
  its own shape (a tall chalkboard: bars above and below, in the page's background colour); its own geometry comes
  back when the picture goes, both are freed with the thing. Flat screens (planes, UVs 0..1 already) are untouched.
- **D45 The whiteboard folder after review (session 4): nothing is overwritten, one folder per board, readable PDFs.**
  (a) Opening a saved board never replaces one: the same board unchanged since the file is just shown; anything else
  (an older copy, a history snapshot, a file from elsewhere with the same board) opens as a board of its own and the page
  says so. (b) The AI's `whiteboard_save_files` "open" is refused where only the user draws; the tool isn't offered (or
  run) when the board is kept from a cloud AI (its answers name saved boards and where they are), and it gives paths as
  `~/…`. (c) A board keeps one folder: renamed, its folder is renamed with it (found by board id), the files under its
  old name and the pictures of pages it no longer has are removed (only the names Friends writes); the Open list shows
  each board once. (d) The PDF's built-in fonts write Latin-1 only, so a page with other writing (Arabic, Cyrillic, CJK,
  emoji) goes into the PDF as a JPEG picture of the page, drawn by the page; its title is stored in Unicode. A save made
  with no page open (the AI, nothing on screen) still writes such pages as before, with "?"; the page's own save follows
  and replaces it. Embedding a Unicode font with Arabic shaping would keep the text searchable: a later release.
  (e) The page saves the board it was asked to save (the AI may name one that isn't on screen).
- **D46 Auto-save draws only what changed; the folder speaks your language (session 4, the D45 review's two nits).**
  (a) The page remembers the pictures of the pages it last saved by a fingerprint of each page's content
  (`src/js/whiteboard/page-pictures.mjs`, cyrb53 over the page's JSON) and draws only pages that are new or changed;
  every page's picture is still sent, so the server needs no memory of its own and a renamed board's folder gets all
  its pictures. Only one save's pictures are kept. Safe because the page pictures are drawn from the page's content
  alone (no loaded images or diagram art). (b) The server writes the Markdown, page PNGs and SVGs only when their bytes
  changed, so an unchanged board doesn't rewrite its pictures every few seconds (disk wear, sync tools copying them
  again); `.friends-board` and the PDF carry the save time and are written each save. (c) The folder's messages are
  made with `say()` in the app's language (Settings, or the browser's on "auto"); the folder picker's title comes from
  the server too (`pickFolder(current, { title })`), so `npm run i18n` checks all of them. When the desktop can't open
  the folder, its own reason (English, from the system) goes to the log and you get "Couldn't open the folder.".
  Not changed here: the page pictures showed a board's pictures and diagrams as placeholders (drawn without loaded
  images, since step 13): D47.
- **D47 The page pictures wait for the board's pictures and diagrams (session 4).** Before drawing, `files.js` loads
  every picture (`data:` or `/api/whiteboards/assets/`, the only sources `model.mjs` IMAGE_SRC allows, so nothing is
  fetched from elsewhere and the canvas is never tainted) and every Mermaid diagram (`diagrams.js diagramReady`, the
  vendored Mermaid) on the pages it draws, and waits for them, at most 15 s. Which of them were loaded is part of the
  page's fingerprint (`page-pictures.mjs` variant), so a page drawn while something was still loading is drawn again
  once it's there; the shown board is saved again by itself when late art arrives. Only one save's pictures are kept.
  One save runs at a time; a save asked for meanwhile follows it (it used to be dropped). The PDF's text pages and the
  3D room's board still drew placeholders for them: D48.
- **D48 Pictures and diagrams on the PDF's text pages and on the 3D room's board (session 4).** (a) The room's board
  (`room/personal.js`, the main board and boards mapped to other documents) draws with an image cache and the diagram
  drawer of its own; when something arrives, every board texture is redrawn once (50 ms coalescing), as the 2D view
  does. Nothing new is fetched from elsewhere (the same local sources as D47), and the filming rule is unchanged.
  (b) A PDF text page keeps its vector text and shapes; each picture or drawn diagram on it is a JPEG the page draws
  of that item alone, at its place and shape on the board (about twice the board's size, at most 1600 px a side,
  quality 0.9), placed with `cm … Do` to fill the item's box; the caption is text under it. A picture page (D45) is
  unchanged: its one JPEG has them already. The page sends `pdfArt[i] = { item id: JPEG }`; the server keeps only items
  of that page that are pictures or diagrams, only real JPEGs (decodeJpeg), at most 60 a page; anything else keeps
  its labelled box. Item pictures are remembered by the item's content like the pages (D46). The save request may
  now be up to 48 MB (all local). Rotation of a picture is not shown in the PDF, as before.
- **D49 A fire that burns (session 4, the owner's request "fire effects for the fireplace").** The fireplace had
  flames, but they stood inside the one dark box that drew its opening, so no fire was ever seen. (a) The firebox is
  open: a back, sides and a top of sooty brick, ash, an iron grate and logs lying across (plain boxes and one
  material: hidden edges need no rounding). (b) `room/render/kit/fire.js` `addFire` is one fire for the fireplace and
  the fire pit: flames are crossed planes drawn by a noise shader (additive, no depth writes, all tongues one mesh);
  embers are faceted coals (80 triangles each) with a slow glowing-patches shader; sparks are points that rise and fade,
  computed in the shader (no CPU work per frame), from Medium up; a warm halo sprite from Medium up. Shared materials
  and the halo texture are kept (`userData.shared`); fire parts cast and take no shadow (`userData.noShadow`, kit
  `finish`). One clock drives every fire. (c) The light it throws is the asset's practical light, which now flickers
  (catalog `light.flicker`: fireplace and fire pit 0.3, candles 0.12; RoomRenderer.update multiplies its base by
  `flicker(t)`, 1 − amount … 1); the fireplace's light moved into the opening so the fire lights its own firebox.
  (d) Reduced motion: flames and embers hold still, no sparks, a steady light. (e) Cost, `room-shots fire` vs B2
  (Low / Medium / High, calls / triangles): Living room −2/−0.2k, −2/−4.3k, −5/−4.9k; Library +1/0, +1/−2.4k,
  +1/−2.8k; Rooftop and Campfire −1/−0.3k, −2/−4.4k, −2/−5.9k; Cabin −2/−0.2k, −5/−5.2k, −5/−4.9k (the old flames
  were four meshes, now one). The fire pit's flames are at most 0.4 m so it keeps its catalog size. (f) Flames, sparks
  and the halo can't be clicked (`raycast` off): a click goes through light to what's behind it (a spark, a point,
  caught clicks a metre around it). (g) The free camera's board-picture tests frame the board from its front after
  sending the robot home: "show me the board" framing swings round a robot in the way, which (depending on where its
  idle walk left it) could leave the board edge-on; seen twice in a row after this change, though render times in the
  room views are unchanged (`room-shots fire` ms vs B2).

---

## 1.3 After-pass numbers

- **A1 Draw calls / triangles per tier vs Baseline B2** (`node scripts/room-shots.js after --release 1.3 --no-shots --quality low,medium,high,ultra --aspects 16x9 --only lounge,podcast,library,cafe,spaceship,desk`, software WebGL, 1280 × 720, summed over every pass of one frame):

  | Room | Low (vs B2) | Medium (vs B2) | High (vs B2) | Ultra (vs B2) |
  |---|---|---|---|---|
  | Living room | 107 / 111k (0 / 0) | 392 / 579k (+3 / +1k) | 392 / 784k (+3 / +1k) | — |
  | Podcast studio | 91 / 74k (0 / 0) | 344 / 419k (0 / 0) | 344 / 578k (0 / 0) | 344 / 742k (0 / 0) |
  | Library | 77 / 107k (0 / 0) | 297 / 570k (0 / 0) | 297 / 756k (0 / 0) | — |
  | Café | 78 / 62k (0 / 0) | 294 / 366k (0 / 0) | 294 / 518k (0 / 0) | — |
  | Spaceship | 57 / 69k (0 / 0) | 209 / 310k (0 / 0) | 209 / 417k (0 / 0) | — |
  | Desk | 91 / 74k (0 / 0) | 331 / 418k (0 / 0) | 331 / 594k (0 / 0) | 331 / 740k (0 / 0) |

  Only rooms with personal displays (e.g. Living room) show +3 calls / +1k tris at Medium/High from D39 (rendering personal displays into the AO pass so wall AO does not bleed through the 3D whiteboard). Board texture redraws while the robot writes are throttled to ~12 Hz (`src/js/room/personal.js`, D37).

- **A2 Accessibility after 1.3** (`scripts/a11y.js` extended to cover `voice-edit-in-place`, `voice-edit-add-popover`, `voice-board-focus`, and all `settings-robot-*` subtabs):
  - `node scripts/a11y.js --editor --langs en --themes light` (28 WebGL views incl. Edit in place, Add thing popover, Board focus): **0 serious/critical violations** (fixed `aria-allowed-role` on `.voice-edit-results` buttons and light-theme `--bg-sidebar` contrast in `.voice-mode`).
  - `node scripts/a11y.js --langs en,ar --themes dark,light --packs cozy --hero-packs ""` (all pages & settings subtabs in English + Arabic RTL, dark + light): **0 serious/critical violations**.

---

## Not verifiable here

- **Real-GPU frame rates** (GTX 1660 Ti Max-Q target: ≥ 60 fps Low/Medium, ≥ 45 fps High, ≥ 30 fps Ultra): headless Chrome here runs software WebGL (SwiftShader). Draw calls and triangle counts match B2 within +3 calls / +1k tris (A1). To verify on hardware: open Friends in voice mode (Robot style), toggle FPS/DevTools Performance across Low/Medium/High/Ultra while orbiting, driving (`G`), and watching the robot write on the room board.
- **Live Gemini API / Live audio end-to-end call**: tests use the local fake Gemini server (`test/helpers/fakes.js`) and `test/live.test.js` repeat-detection fixtures. To verify live: connect a real Gemini API key, start a Live voice session, test quick commands (`"zoom in"`, `"come here"`, `"look at me"`), an AI room change (`"put a blue lamp on the desk"`), and a whiteboard draw (`"draw a flowchart on the board"`).
- **Native Electron folder dialog, OS file manager open, and `.friends-board` desktop double-click**: Electron policy guards (`electron/policy.js`) and HTTP endpoints are covered by unit/HTTP tests (`test/electron-policy.test.js`, `test/whiteboard-files.test.js`). To verify on desktop: launch the Electron app (`npm start` or installed `.deb`/AppImage), open Settings → Robot → Whiteboard → Whiteboard folder, click **Change…** and **Open folder**, and double-click a saved `.friends-board` file from the OS file manager.
- **Physical two-finger touch pinch & pan**: pointer-event math is unit-tested (`test/room-freecam.test.js`), not driven on a real touchscreen here. To verify: open voice mode on a touch device or Chrome DevTools touch emulation and test one-finger orbit + two-finger pan/pinch.
- **Full multi-pack a11y sweep and full e2e regression sweep**: done in session 4 (2026-12-11) in a clean worktree: `npm run test:e2e` 161/161, `npm run test:a11y` 684 views, 0 serious/critical (PLAN 14.7); again at the final commit (2026-12-12): 166/166 and 686 views, 0 serious/critical.
