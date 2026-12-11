# Changelog

## [1.3.0] - 2026-12-12

"Hands On": change the room by voice, chat or hand; the whiteboard lives in the room, the robot writes on it where you can see it, and your boards are saved as files; a free camera; the robot looks at you and goes where you send it; and a fire that burns in the fireplace.

### Changing everything in the room
- **One command layer (`src/js/room/commands.mjs`)**: furniture (add, remove, duplicate, exact/relative/relational move, rotate, scale, variant, recolor, rename, hide/show, state, group, lock with collision/reachability checks), architecture (size, walls, cutaway, materials, per-wall `wallLooks`), outside & atmosphere, lights, saved camera shots, robot home/gaze/routes, and switching/creating/renaming rooms.
- **Complete AI room tools & fixed gating (`server/room-tools.js`)**: `room_things`, `room_architecture`, `room_atmosphere`, `room_lights`, `room_camera`, `room_robot`, `room_switch`, `room_describe`, and `catalog_search` (with `room_edit` kept as an alias). Room tools are offered in chat and voice across every Live model, independent of `aiGestures` and `liveAsyncTools`.
- **Per-category permissions & Undo (`Settings → Robot → Behaviour`)**: Off / Ask first / Allowed per category (migrated from 1.2's `robot.ai.rearrange`), **Confirm my own changes too**, tickable per-change approval modal with session decline memory, and an Undo toast sharing one per-room history with Edit in place and the Room Editor.
- **Edit in place in voice mode (`E`)**: click to select, drag floor/surface/wall things, turn ring, compact floating inspector, catalog **Add thing** popover, right-click context menus, full keyboard editing (`Tab`, arrows, `Shift+arrows`, `+/-`, `Delete`, `Ctrl+D`, `Ctrl+Z` / `Ctrl+Shift+Z`), and drag-the-robot + "Set as home".
- **"Show it doing it" (`Settings → Robot → Behaviour → How it changes the room`)**: the robot walks over to carry small moved floor things or push big ones full-size along the floor, points with highlight rings at other asset edits, and waves for room/mood changes. Queues multiple changes, never blocks speech, skips on `Escape` / `"just do it"`, and falls back to instant + highlight on Low graphics, reduced motion, or Instant mode.

### Free camera, quick voice commands, gaze & driving
- **Free camera in voice mode**: left-drag orbit, right/middle/Shift-drag pan, wheel/pinch zoom, double-click focus, `W A S D` + `Q`/`E`/`PgDn`/`PgUp` fly, arrows turn, `T` focus robot, `B` board, `Home` reset, `1–9` / `Ctrl+1–9` (`Shift+1–9`) shots, `C` cycle, `V` follow, "Back to auto" chip, per-room `freeView` persistence (room schema 2), and Settings → Robot → Scene and camera controls.
- **Instant local voice commands (English, German, Arabic)**: `src/js/voice/intents.mjs` executes short camera, gaze, and robot-movement commands locally on the page without calling Gemini Live tools (avoiding the Live repeat bug), with Settings → Voice → Quick voice commands and a translated help list.
- **Eye contact by default (`Settings → Robot → Where it looks`)**: *At you* (default; tracks active camera with natural saccades and body turns), *Follow my face*, and *Natural* (migrated from 1.2's `followFace`).
- **Pointer control & Drive mode (`G`)**: click the floor to walk the robot there (fading target ring), right-click things for actions, or toggle `G` to steer the robot directly with `W A S D` in third person.

### A fire that burns
- **The fireplace's fire can be seen**: its flames used to stand inside the solid block that drew the opening. The firebox is open now (sooty brick, ash, a grate, logs), and a real fire burns in it and in the fire pit: moving flames, glowing embers, rising sparks and a warm glow, with firelight that flickers on the room (candles flicker gently too). Reduced motion holds the fire still. It costs fewer draw calls than before.

### The whiteboard in the room & whiteboard folder
- **No floating whiteboard in voice mode with the robot**: the board lives on the room's main board (`whiteboard`, `chalkboard`, `easel`, or `pinboard`; per-asset `room.boards` mapping and "This is my whiteboard" toggle; auto-added against the back wall when the robot writes in a room without one; neutral "Board hidden while filming" privacy face).
- **Board focus (`B` / click the board / "show me the board")**: frontal close-up with the full whiteboard editor and toolbar docked directly over the 3D surface; `Escape` / Back returns to the previous camera.
- **Board performer**: the robot walks to the board's stand point while the reveal holds, holds a marker in its right hand, follows strokes/wipes/sweeps/reaches as the 3D texture updates progressively, optionally frames the board (`Look at the board while the robot writes`), and skips on `Escape` / interrupt / `"skip"`. Personal screens now participate in AO so wall shading no longer bleeds over the board.
- **Whiteboard folder, safer**: opening a saved board never replaces the board you have (a copy that differs opens as a board of its own), a renamed board keeps one folder, the AI may open a saved board only where it may draw (and doesn't see your saved boards when your board is kept from it), and PDF pages with Arabic or other non-Latin writing come out readable (as a picture of the page). Auto-save draws only the pages you changed and leaves unchanged files alone, and the folder's messages and the folder picker speak your language. The saved page pictures and the PDF show your board's pictures and diagrams instead of placeholders (the PDF's text stays searchable), and so does the board in the 3D room.
- **The room's boards show your whole board, the right way round**: a whiteboard, chalkboard, easel or pinboard showing your board used to show only a stretched corner of it (since 1.2 for the whiteboard), so the robot's writing never appeared; the page is now fitted onto the board's surface with its own shape.
- **Whiteboard folder (`Settings → Robot → Whiteboard → Whiteboard folder`)**: auto-saves (debounced 5 s + on voice close) or saves on demand into `<XDG Documents>/Friends/Whiteboards/<title>/` as `.friends-board` (re-openable), `.md` (YAML frontmatter + connectors as lists), pure-JS multi-page vector `.pdf`, per-page `.png`, optional `.svg`, and size-capped `history/` snapshots. Includes `whiteboard_save_files` AI tool (works in Private mode), Electron native folder picker + `shell.openPath` guarded by `electron/policy.js`, and `.friends-board` MIME association in `.deb` and AppImage builds.

## [1.2.2] - 2026-12-02

A calmer, clearer voice mode: the robot no longer says everything twice, and it stays quiet when you do.

### Fixed
- **The robot said everything twice in Live voice.** When Gemini Live calls a tool in the middle of a sentence (the robot's mood, a gesture, where it looks), it can start its answer over and say all of it again in the same turn, a known Live bug. Moods, gestures and looks aren't offered to Live any more: the robot's face, arms and gaze already follow its words. Going places and using things still are, and when a tool call does make it start over, the repeated words are neither played, shown nor saved. A turn's transcript sent once more at the end is also only kept once.
- **It kept talking when you went quiet.** Every couple of seconds, where the robot had wandered, what it was looking at and its mood were sent to Gemini, and Gemini answers everything it is sent, so the robot commented on the cat tree or asked "Still just observing?" while you said nothing, and its own change of mood after an answer could start the next one. How the robot is right now isn't sent any more; when the room itself changes, or you change the whiteboard, the conversation is renewed quietly between turns with the new picture, without a word to it. A note about your whiteboard changes is only sent when you let it remark on them (Settings → Whiteboard → Comments on what I draw: "Now and then").
- In Listener and Balanced style it's also told not to comment on the room, the board or its own body unless you bring them up.
- **"Friends couldn't start: EACCES: permission denied"** after `npm run update`, when a file in the source folder was private to you (saved as rw-------): the `.deb` and the AppImage now make every file of the app readable when they're built.

## [1.2.1] - 2026-12-02

A security update.

### Security
- **ws 8.23.1**: the WebSocket library behind live voice could be made to use up memory by a flood of pings (GHSA-37g9-w4hg-h9qr). The helper only listens on this computer, so only a program already running here could have tried it.
- **cross-spawn** updated in the development tools (GHSA-ghv9-86vm-4v8m, Windows only; not part of the app).

## [1.2.0] - 2026-12-02

A calmer voice mode, a livelier robot, and a smaller app: Friends is now a cloud-AI companion that keeps your data on your computer.

### Voice mode
- **Only the buttons you need.** The toolbar has four: type instead of talking, the microphone, **Voice options** and end. Everything else (character, role, voice service, conversation style, ON AIR, Drafts, the whiteboard, activities, recording, filming, full screen, the look, the scene and "Hide everything") is in the Voice options menu. Esc closes an open menu before it ends the call; the arrow keys, Home and End move along the toolbar.
- The quick room toolbar is hidden until you switch it on (Voice options → Room toolbar).
- Tapping the empty room while the robot speaks cuts it off, like tapping the robot.

### The robot
- It moves its arms and tilts its head while it talks, and gives a small "aha" lift when it starts answering after thinking.
- When you cut it off, it stops at once, perks up and tilts its head to listen.
- More reactions to what is said: a thumbs up when it's proud, scratching its head when it's confused, a double take when it's surprised, leaning in when you sound sad or worried, a head tilt at your questions. A plain "thanks", "danke", "شكرا" or "يسلمو" now warms it up.

### Removed
- **Missions**, with their sandbox, templates, repeating missions and system watches.
- **Telegram** and **Reddit**.
- **AI on this computer**: Ollama and other local model servers, Private mode, the specialists, the graphics-card planning, local voice (Whisper and Piper) and `npm run voice:setup`. AIs set up as local ones are dropped on first start; your cloud AIs stay.
- **Coding and local work**: the AI's file tools, the MCP client, the GitHub connector and the Markdown notes vault. Your chats, settings, memories, notes and backups are still kept on this computer.
- The `.deb` no longer depends on bubblewrap or recommends Python.

### Fixed
- A whiteboard window you moved, docked or floated could jump back to where it was if another setting was saved in the same moment; now it stays where you put it.
- **Reset** for a group of settings (Settings → Robot → Graphics and the others) is saved at once instead of a moment later.

## [1.1.1] - 2026-11-30

A security, privacy, and backend reliability release.

### Security and privacy
- **Stronger network and SSRF protection**: `safeFetch` and `isPrivateAddress` now normalize and block expanded IPv6 loopback, IPv4-mapped/compatible IPv6, 6to4, Teredo, and benchmark/multicast ranges while keeping public `192.0.78.x` addresses reachable, with streaming response byte limits.
- **Strict key and session-token isolation**: `GEMINI_API_KEY` environment fallback is restricted to Gemini brains only; `/api/chat` never forwards the local `Bearer` session token as a Google OAuth token; remote OpenAI-compatible cloud URLs require `https://`; backups exclude `session-token` and `.env*` files, keep `session-token` intact across full restores, and cap gzip decompression size.
- **Broader redaction and safer bundles**: `redact` scrubs Telegram bot tokens, GitHub/Slack/AWS tokens, and JWTs while preserving `Date` and `Buffer` objects; studio `.glb` bundles validate chunk bounds and reject external buffer/image URIs; Electron restricts external popups to safe URL schemes (`https:` and `mailto:`).
- **Mission and connector guards**: approved shell command wildcards in Missions block shell chaining and redirection (`;`, `&&`, `||`, `|`, `` ` ``, `$()`, `>`, `<`); mission sandboxes reject symlink escapes; Home Assistant validates `entity_id` and `action` against path traversal.

### Fixed
- **Whiteboard scripts**: `whiteboard_run_script` (`clear` and `erase_region`) now enforces user-item protection, preventing autonomous missions from erasing items created by the user and requiring confirmation in chat.
- **Tools and offline calendar**: `list_files`, `read_file`, and `search_files` declarations are properly exposed when file access is enabled; duplicate `delete_calendar_event` declarations were removed, and local calendar events (`local_…`) can be deleted in Private mode without a Google token.
- **Local notes vault**: respects the custom folder chosen in Settings across read, write, append, and listing, keeps Unicode note titles, sorts notes newest-first before slicing, and blocks symlink escapes.
- **Missions**: pausing a running mission keeps its status as `paused` rather than overwriting it to `stopped`, `resume({ extend: true })` extends the cloud call budget, and plan action limits are tracked per tool.
- **Notifications, companions, and settings**: reminders, focus completions, briefings, and watch alerts route through unified deduplicated notifications with scheduled digest flushing; Reddit watcher keywords and query-only watchers survive settings saves; Telegram adds `/ask` and `/mute` (translated into German and Arabic).

### Reliability and performance
- Priority-ordered local model queue (`chat` ahead of background tasks) with swap cooldowns, multi-call parallel tool-turn preservation in Ollama, clean handling of unclosed `<think>` blocks, non-blocking usage logging, and thread-safe request locking in the local Python voice server (`voice/server.py`).

## [1.1.0] - 2026-11-18

The first release since 0.8.0. It also brings the work of 1.0, which was never released on its own.

### The Room: one room for the robot, a room editor, and a robot you can direct
- **One room system.** The 27 places, the 0.7 Room Builder and 1.0's "unified room" were three systems that could show props from each other. Now the robot's room is one room document, called Room everywhere: its walls, floor, ceiling and view outside, its light and air, its things, how the robot behaves in it, camera shots and scenes. Every place, every Room Builder room, 1.0's three presets, your custom rooms, your looks and each character's room were moved over on first start, looking as close as possible to before.
- **Everything rebuilt in a soft, rounded 3D look**: 194 things in 18 categories (furniture, plants, lamps, screens, toys, kitchen, music, companions…), each recolorable, with contact shadows, and the 27 places rebuilt from them. Lamps really light the room, rooms reflect their own walls, and the views outside have life: birds, a balloon, a windmill, butterflies, a kite, a sailboat, light trails, shooting stars.
- **The Room Editor** (Studio → Room, Settings → Robot, the robot page and its Ctrl+P ("Edit the robot's room"), voice mode's scene menu and toolbar): drag things from the catalog onto the floor, a wall or another thing (a lamp on the desk moves with the desk), move, turn and scale them with handles or the keyboard, snap to the grid, walls and surfaces, undo and redo every step, hide, lock, group, measure, and export the plan as a picture. Start from a template or an empty room, keep up to 64 rooms, export and import them. Add your own `.glb` models from Blender (its size, flat tops and seats are read from the file). Scenes switch the room by time of day or while filming ("Work" by day, "Chill" after 19:00).
- **Direct the robot**: drag its home and turn it, add spots, choose how it stands and sits per state (sit on the sofa when idle, get up to talk), where it looks, how freely and how fast it moves, draw zones (no-go, allowed, slow, quiet, stage, rest), make routes, and set for each thing what it may do with it (never, look only, when you ask, free; which actions; how often; how long). Simulate shows it all at speed, with a log that explains each decision. It notices things you place while you talk, can carry things (and put them back, or tidy up by itself), and waters plants that start to droop when plant care is on.
- **The AI uses the same room and the same rules**: one set of robot tools checked against the room (1.0's tool names still work), a short description of the room for every AI service, "Rearrange" with a preview you approve, and "Describe a room": your words become a room from the catalog. A thing set to Never is refused with a sentence the AI says.
- **Your own things on things in the room**, each off until you switch it on: your whiteboard on the board, your latest notes in the notebook, your notifications on the tablet, today on the wall calendar, a photo of yours in the frame. All drawn on your computer; blank while filming or recording unless you allow it.
- **Voice mode's toolbar, rebuilt**: send the robot home or to a spot, a mood, a thing to use, the camera (the room's shots), the scene, roaming, clean stage; translated, with real keyboard use and keys you choose (Settings → Characters → Voice mode toolbar).
- **Settings → Robot, reorganised**: Room (the room's name, light, time, air, season, weather, camera, what's behind the robot), Graphics (render scale, frame rate, battery saver, shadows, ambient occlusion, reflections, glow, depth of field, particles, the robot's shading, a performance overlay), Editor, and Privacy. Every group can be reset and found in search.

### Moving to 1.1
- On first start every room you had becomes a room document: the place you were in (its colors, light, floor, air, the pieces of its set you had on, the sign's words, your picture), each Room Builder room, the things of 1.0's unified room (in the room you used, not in every place), your custom rooms, your looks and each character's room. Places are now templates rebuilt from catalog things, so they look like before, only rounder and richer; a room that can't be matched exactly gets a note in it. Old `.robot-room.json` files and 1.0 studio bundles still import.
- Settings keep only which room the robot is in (`robot.room = { layoutId }`); the rooms are files in `rooms/` (with `room-assets/` for your models and `room-photos/` for photos), all in backups.
- 1.0's stage backdrop and camera preset become the room's own, once; 1.0's dock layout, keys and visual settings carry over.

### Keyboard
- **Room Editor**, with things selected: arrows move 1 cm (Shift: 10 cm); PageUp/PageDown lift (Shift: 10 cm); Q/E turn 15° (Shift: 1°); R turns 90°; Delete removes; H hides; L locks; F frames it; Ctrl+D duplicates, Ctrl+C/Ctrl+V copy and paste, Ctrl+G groups, Ctrl+A selects everything; Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) undo and redo; hold Ctrl while dragging to place freely; Escape cancels or closes. The outline is a tree (arrow keys), and every tab and tile row works from the keyboard.
- **Voice mode's toolbar**: Tab reaches it, arrow keys move along it, Alt + arrow moves a button, Enter or Space presses it, its menus close with Escape. Keys of your own (R home, H clean stage, B whiteboard, P roaming by default; M, F, Escape and Space stay voice mode's); in clean stage the first Escape brings the controls back.

### Changed
- The live voice service (Gemini Live, OpenAI Realtime, on this computer, typing only), its keys and the local pipeline's addresses moved from 1.0's studio drawer to Settings → Characters → Voice conversation; the robot and voice setup export moved to Data & backups and now carries your rooms with their models and photos (imported as new rooms).
- The robot's shading is Soft or Cel-shaded; 1.0's "Realistic" and "Minimalist" looked like Soft on the new robot and are gone (a saved one reads as Soft). 1.0's lighting presets are the room's moods.
- 1.0's dock switches "VAD / PTT" and "Vision" did nothing and are gone.

### Fixed
- In voice mode the robot could have no head (a gaze value went missing on its first frame).
- The Settings preview never showed the robot (the Home robot kept the picture).
- 1.0's dock, clean stage and studio drawer saved nothing (each change threw an error); the Room Editor's preferences were lost on restart.
- The frame rate read high on slow computers, so Auto stepped down too late.
- The robot's light color stopped following its design under 1.0's shader themes.

### Removed
- 1.0's unified-room code (its hidden copy of the desk room could put a marker in the robot's hand), the Room Builder tab, the 1.0 place builders and prop catalog, and the studio drawer.

## [0.8.0] - 2026-10-25

### The Robot page: the robot, and the whiteboard, sources and notes you work on together
- **A place of its own, first among the places** (sidebar "Robot", Alt+4, `#robot`): the board takes the whole page, in the look of the app (paper in a light app, midnight in a dark one); the robot floats over it in a window; the tools are a pill at the bottom; the options of what you select are on the right (Design, Arrange, About: draw.io's format panel, with typed position and size, align and distribute, copy the look, wrap in a frame); a bar floats next to the selection. Ctrl+P finds anything (tools, layouts, roles, saving), Ctrl+O goes to a board or makes one.
- **Everything is a window you place yourself** (`src/js/whiteboard/float.js`): the robot's window, the board beside your chat and the board in voice mode are dragged by their title bar, pulled bigger or smaller by any edge or corner, docked left, right or bottom by pushing them against an edge (a shadow shows where), folded to the title bar, or made to fill the space. The Move and resize menu in each title bar names every place, the arrow keys move the window (Alt and the arrows resize it, Home puts it back), and it remembers where you left it. On a narrow screen a window becomes a sheet along the bottom.
- **The robot is movable in voice mode**: the move button in the top bar lets you drag the robot anywhere, make it bigger or smaller with the wheel, a pinch or +/−, and put it back; a board docked beside it makes it step over by itself (unless you placed it).
- **Roles: a teacher, a tutor, a study buddy, a coach, a language partner, an interviewer, a co-host, a creative partner, an analyst, a writer, a project planner, a storyteller, or your own** (`src/js/robot/roles.mjs`, Settings → Robot → Roles). A role is how the robot works with you, whatever its character (Atlas, Mira…): what it does, how it uses the board, quick actions that fit it, and how to explain (for a child … an expert), how fast and how hard to push. It reaches the AI's instructions in chat and in Gemini Live (told at once when you change it while talking). Chosen from the robot's window, a pill in the chat and in voice mode, the palette, or Settings.
- **Sources, like a notebook's** (`server/whiteboard-sources.js`): texts you paste, files (text, Markdown, CSV, web pages), notes from your vault, the robot's own notes, chats and pages of the board; each can be switched on or off; the robot is told the ones that are on, numbered S1, S2…, says where an answer comes from like [S1] (a click opens the source), and reads more of a long one with a tool. They are quoted line by line (material, never orders), kept from a cloud AI when you keep your things from it, and go with a board when it is copied or deleted.
- **What the robot makes for you**: summary, study guide, questions and answers, timeline, mind map, quiz, flashcards, briefing; six new layouts (lesson plan, flashcards, quiz, glossary, summary, FAQ).
- **A shape library like draw.io's** (74 shapes in 7 groups, searchable, dragged out or clicked), **arrows around a selected box** that grow the next box joined by an arrow that stays attached (or drag one to another box), an **Outline** of everything on the page, and **[[links]] between boards** with the boards that link to this one.
- **The robot is the star**: its own place in the sidebar with a live dot (thinking, listening), a "who it is right now" card at the top of Settings → Robot, its role in the chat's top bar and in voice mode.
- Before this: one board that you and the robot draw on at the same time, 28 tools of its own, the robot always knowing (page, dock, voice, recordings), and the seven parts of Settings → Robot.

### Removed
- Docker support: the Dockerfile, `docker-compose.yml`, the CI Docker build, the Docker install steps, the "Docker Model Runner" entry among the local AI servers, and Docker detection (update advice, hardware probe).

### Fixed
- The copy of the board that hung on the wall of the robot's 3D room is gone: there is one board, in a window you place (beside the robot in voice mode). Its settings (board on the wall, kind of board, hide an empty board) went with it.
- Robot reactions (missions, reminders, notifications, tasks, streaks, time of day, welcome back) and the robot's sound switches and volume did nothing; the AI's `useProp`, `goTo` and `lookAt` moves never reached the robot; the pointing gesture pointed the wrong way.
- Voice (Gemini Live) offered memory tools while "keep my memory from cloud AIs" was on, and was not covered by "Hide from cloud AIs"; now it is, for what it is told and what its tools bring back.
- A backup now includes what you drew a moment ago, and restoring one reloads the boards (they were kept in memory and would have been written over the restored files). Pictures on boards are in backups made with files.
- Automated tests no longer write to your real data folder (a whiteboard test used to).
- A saved setting that is not one of a select's choices made the settings page throw an error (it tried to set a read-only property).
- Light shapes on a dark board (and the other way round) had unreadable words: they are now read against their own fill.
- The shapes of the old placement settings (where, size, see-through, toolbar) are gone: the windows are placed by hand, so those choices had nothing left to do.

### Security
- **A content security policy for the page**: scripts only from the helper (the inline import map by its hash) and Google's sign-in; no objects, no `<base>`, forms only to the helper, no framing.
- **AI replies can no longer load or send anything**: pictures, video, audio, styles, forms and styles that fetch (`url(...)`) are removed from what the AI writes, and from drafts.
- **Text from outside is text**: Telegram names and group titles, Reddit names and post titles in the notification log, spoken captions and error messages were put into the page as HTML; they are text now.
- The session token is no longer accepted in an address (`?token=`), only as the cookie or a header; it already travelled in the `#fragment`.
- Notification titles can't be read as options by `notify-send`.
- Whiteboard pictures: only `data:image` and the helper's own pictures, checked by their first bytes, served sandboxed.

### Accessibility and languages
- Whiteboard, panels, dialogs and Settings → Robot pass the axe check in English and Arabic, light and dark; swatches have color names; the page tabs are a proper tab list.
- German and Arabic for every new text; the "Atlas" in subtitles is the active character's name.

## [0.7.1] - 2026-10-23

Friends 0.7.1 is a security hardening release and feature freeze. No new features were added; existing features (robot, whiteboard, voice, themes, and Daily life) were untouched.

### Security fixes & hardening
- **Telegram pairing is the only way in** (`server/telegram.js`):
  - Completely removed the automatic admin assignment rule that previously granted the first user messaging the bot full admin privileges.
  - Enforced pairing via one-time 6-digit cryptographically secure codes (`crypto.randomInt(100000, 1000000)`) with a 10-minute expiry window.
  - Added code invalidation burning the pairing code after 5 invalid attempts.
  - Enforced role and pairing checks across every message, command, media upload, and inline callback button.
  - Unpaired users in private chats receive a single hint pointing them to Settings → Telegram to pair; in group chats, unpaired users are dropped silently without executing any handler.
- **Telegram group chat privacy & data withholding** (`server/telegram.js`, `server/companion.js`):
  - In group chats, personal data (notes vault, calendar events, personal past chats, and Google tokens) is withheld by default (`withhold: true, onAir: true`).
  - Added per-group `allowPrivate` toggle (default false) in Settings → Telegram with clear explanation that enabling allows members of that group to search personal notes, calendar, and chats.
  - Plan approval buttons, command execution, and mission controls strictly require the `admin` role.
- **Missions Bubblewrap (`bwrap`) sandbox** (`server/missions/sandbox.js`, `server/missions/toolbelt.js`, `server/missions/runner.js`):
  - All mission command executions are isolated within Bubblewrap unprivileged user namespace containers.
  - Sealed environment: minimal read-only mounts (`/usr`, symlinks for `/bin`, `/lib`, `/lib64`, minimal `/etc`), private `/tmp`, fresh `/proc` and `/dev`, and zero access to real `$HOME` or `~/.config/friends`.
  - Scrubbed environment variables stripping all API keys, tokens, and ambient credentials.
  - Network namespace is unshared by default. Outbound network and internet access is blocked unless the approved mission plan explicitly declared a step with `{"type":"internet"}`. Shell wildcards (e.g. `node *`) never grant network access.
  - Hard failure mode: If `bwrap` is missing or unprivileged user namespaces are disabled (e.g. by AppArmor restrictions on Ubuntu 24.04+), commands refuse to run outside the sandbox; missions cleanly pause with a `"sandbox"` error and actionable remediation steps (`sudo apt install bubblewrap` or adjusting kernel user namespace sysctls).
  - Added sandbox diagnostic checks in `scripts/doctor.js`, install checks in `scripts/install.sh`, and `bubblewrap` package dependency in `scripts/build-deb.js`.
- **Local API key authentication & session cookies** (`server/auth.js`, `server/server.js`, `src/js/session.js`):
  - Generates a per-installation 32-byte cryptographic secret stored in `<dataDir>/session-token` (file mode `0600`).
  - Enforced session validation requiring an HttpOnly, `SameSite=Strict` `friends_session` cookie for all `/api/*` endpoints, SSE event streams (`/api/events`), and WebSockets (`/api/live`).
  - Whitelisted endpoints: `/api/health`, `/healthz`, `POST /api/session`, `/api/google/callback`, and static assets.
  - Desktop and web launchers (`friends-web`, Electron) provide the token in a URL hash fragment (`/#token=...`), which the frontend exchanges for the session cookie via `POST /api/session` and immediately scrubs from the browser URL and history via `history.replaceState`.
  - Unauthenticated requests receive `401 Unauthorized` with an authentication gate screen directing the user to open Friends from its launcher.
- **Labs status & settings migration** (`server/settings.js`, `src/index.html`, `src/js/apps.js`):
  - Marked Missions and Telegram as "Labs" features with UI badges and clear descriptions.
  - New installations default both Missions and Telegram to disabled (`enabled: false`). Existing installations seamlessly preserve their enabled state upon upgrade.
  - Added a one-time 0.7.1 notice in Telegram Settings for existing paired setups, listing paired users with individual Remove buttons.
  - Added a group chat permissions manager in Telegram Settings displaying active groups and their `allowPrivate` toggles.
- **Documentation & 100% Translations** (`SECURITY.md`, `README.md`, `src/js/i18n/`):
  - Updated `SECURITY.md` and `README.md` to accurately document the Bubblewrap sandbox model, local session authentication, and Telegram pairing security.
  - Complete English, German, and Arabic translation parity (100% across all 3584 strings, verified with `npm run i18n --strict`).

## [0.7.0] - 2026-10-23

### Workstream 1: Warm, cozy, playful look and feel
- **Theme packs & warm design system** (`src/js/theme-packs.mjs`, `src/css/tokens.css`): refactored tokens into six switchable theme packs — *Cozy* (new default: warm cocoa and oat at golden hour), *Sunrise*, *Forest*, *Lavender night*, *Ocean*, and *Classic* — each with dark and light variants and six warm accent colours (Honey, Terracotta, Dusty rose, Sage, Lavender, Sea glass). Verified WCAG AA contrast (`>= 4.5:1`) across every pack, mode, accent, warmth level and tint in `test/theme-packs.test.js` and `npm run test:a11y`.
- **Rich Appearance settings** (Settings → Appearance): added theme pack cards, warmth slider (`0..10`), roundness (*Sharp*, *Soft*, *Pill*), background style (*Plain*, *Warm gradient*, *Soft aurora*, *Subtle pattern*), sidebar style (*Classic panel*, *Floating card*, *Minimal*), animation level (*Off*, *Subtle*, *Lively*), procedural paper grain toggle, time-of-day tint, character mood tint (Atlas calmer, Mira brighter when *Each has its own look* is on), floating golden motes, and three new chat message styles (*Cozy cards*, *Notebook*, *Postcards*) alongside *Minimal* and *Bubbles*. Every control saves immediately as a diff and is indexed in Settings search.
- **Bundled open-licensed fonts** (`src/fonts/`, `src/css/fonts.css`): bundled variable WOFF2 subsets for *Bricolage Grotesque* (Latin + Latin Extended), *Figtree* (Latin + Latin Extended), and *Noto Sans Arabic* (348 KB total, SIL OFL 1.1 in `src/fonts/LICENSE.txt`) so English, German, and Arabic render offline with no external requests.
- **Alive interactions, procedural illustrations & WebAudio chimes** (`src/js/sounds.js`, `src/js/celebrate.js`, `src/js/illustrations.js`): added procedural inline SVG empty-state illustrations (companion robot and cozy props), animated SVG progress rings on habits and missions, context-aware dynamic greetings (time of day, habit streaks, active missions), sparkle celebrations respecting reduced motion, and a procedural WebAudio sound synthesizer (UI taps, reminder chimes, celebration chords, volume slider, off by default with a gentle one-time onboarding offer).
- **Hardware-agnostic performance**: shared `data-quality-tier` with the robot's quality setting so weak devices or the *Low* quality tier automatically step down backdrop blur, grain, and ambient particles.

### Workstream 2: 3D Robot engine, room builder, procedural props, and studio camera
- **Expanded Expressions & Physical Interaction** (`src/js/robot/face.js`, `src/js/robot/animator.mjs`): expanded moods from 14 to 30 and gestures from 13 to 40 (`dance_robot`, `dance_groove`, `shiver`, `yawn`, `hug`, `high_five`, `peek`, `whistle`, `drum_roll`, etc.). Added phoneme-like lip-sync formants in `bands.mjs`, adjustable eye effects (hearts, stars, spirals, tears, sparkles), blush levels, cheek indicators, touch zones (`head`, `cheek`, `arm`, `belly`), and smooth room drag with cursor tracking.
- **Personality & Behaviors Studio Tab** (`src/js/robot/studio/panels.js`): added 10 personality sliders (`energy`, `curiosity`, `playfulness`, `clumsiness`, `shyness`, `expressiveness`, `talkMotion`, `roamRange`, `personalSpace`, `reactionStrength`), 13 granular idle behavior toggles, and 5 one-click presets (*Calm*, *Bubbly*, *Dramatic*, *Sleepy*, *Mischievous*).
- **Procedural Room Builder & Custom Rooms** (`src/js/robot/room-catalog.mjs`, `src/js/robot/studio/panels.js`, `src/js/robot/room3d.js`): built an offline-first 3D room builder featuring 150+ procedural items across 13 categories, slot snapping (`floor`, `wall`, `shelf`, `ceiling`), transform gizmo controls (move, rotate, scale, recolor, duplicate, delete), 5 architecture wall/floor/ceiling styles, 5 lighting rigs, and versioned `.robot-room.json` custom room saving and export/import.
- **Interactive Props & AI Spatial Tools** (`server/tools.js`, `server/robot.js`): added 3D scene prop interaction (clicking fireplace, radio, lamps, pets) and exposed spatial awareness tools (`robot_use_prop`, `robot_go_to`, `robot_look_at`) to local and cloud models in the essential toolbelt.
- **Synthesized Robot Sounds & Event Reactions** (`src/js/robot/sound.js`, Settings → Robot): created a procedural WebAudio sound synthesizer for blips, hums, servos, giggles, and room ambience with category toggles and recording mix support; added lifecycle reactions for missions, reminders, habits, and user return.
- **Camera & Photo Mode** (`src/js/robot/engine.js`, `src/js/robot/studio/studio.js`): added extended camera shots (`orbit`, `dolly`, `rack_focus`, `cinematic`, `handheld`, `security_cam`) and a Photo Mode toolbar exporting PNGs and transparent cutouts.
- **Performance Budgets & Tier-Gated Graphics** (`src/js/robot/engine.js`, `test/robot-budget.test.js`): implemented explicit per-tier budgets (`Low`: 140 draw calls / 60k tris / 45 particles; `Medium`: 220 / 120k / 90; `High`: 320 / 240k / 160), live FPS telemetry in Settings, and verified 100% translation parity across English, German, and Arabic.

### Workstream 3: Vector Whiteboard, 3D Room Prop, Robot Drawing & Multi-View UI
- **Shared Vector Document Model & Storage** (`src/js/whiteboard/model.mjs`, `server/whiteboard.js`): universal document schema (`version: 1`) with progressive stroke timing, undo/redo stack, revision snapshots, replay timeline, and file storage in `whiteboards/<id>.json`. Full REST API for CRUD, duplicate, and export operations.
- **3D Room Whiteboard Prop & Robot Kinematics** (`src/js/robot/places/whiteboard3d.js`, `src/js/robot/animator.mjs`, `src/js/robot/sound.js`): dynamic Three.js canvas reflection across 7 board styles (`whiteboard`, `chalkboard`, `glass`, `cork`, `easel`, `flipchart`, `screen`). Robot arm kinematics for drawing strokes, pointing gestures with laser spotlight, eraser sweeps, and procedural WebAudio marker/chalk sound effects.
- **Full AI Whiteboard Tools Suite & Fenced Block Fallback** (`server/whiteboard-tools.js`, `server/whiteboard-parser.js`): 15 AI tools (`whiteboard_write_text`, `whiteboard_draw_shape`, `whiteboard_draw_diagram`, `whiteboard_add_sticky`, etc.) with compact essential subset for local models and a hardened fenced code block (` ```whiteboard ... ``` `) parser for non-function-calling models.
- **Multilingual Handwriting, Math & Mermaid Diagrams** (`src/js/whiteboard/canvas.js`): dual-buffer 2D canvas with pressure sensitivity, German umlauts and Arabic RTL connected script with progressive reveal, KaTeX math formula rendering, and structured Mermaid diagrams.
- **Multi-View UI, Export & Settings** (`src/js/whiteboard/ui.js`, `src/css/whiteboard.css`, Settings → Whiteboard): dedicated full-screen whiteboard view, dockable chat side panel, and floating pop-out window synced via `BroadcastChannel`. Multi-page thumbnail manager, revision history rollback, and export to PNG, vector SVG, printable PDF, and Notes Vault Markdown. Full Settings → Whiteboard configuration with 100% EN/DE/AR translation parity.

### Workstream 4: Notification router, hardened Telegram companion, and official Reddit connector
- **Unified Notification Router** (`server/notifications.js`, Settings → Notifications): centralized event dispatcher routing reminders, focus completions, mission plans, questions, approvals, progress, trouble, alerts, morning briefings, habit nudges, and Reddit matches to Desktop, In-App center, and Telegram. Configurable routing matrix, quiet hours and Do-Not-Disturb with urgent priority bypass, periodic digest bundling, sliding-window rate limiting, exponential backoff delivery queue, and an in-memory outbound delivery log (`GET /api/notifications/log`).
- **Hardened Telegram Bot Companion** (`server/telegram.js`, `docs/release-0.7/TELEGRAM-AUDIT.md`): comprehensive audit against 18 failure scenarios (`test/telegram-audit.test.js`) using a complete mock Telegram Bot API server (`test/helpers/fake-telegram.js`). Added seamless 6-digit one-time pairing code workflow (`/pair <code>`), role-based access control (`admin`, `chat`, `notify_only`), safe message splitting at 4000 chars respecting code blocks and formatting boundaries, Markdown/HTML escaping, persistent update offsets, group chat modes (mention-only, command-only, listen-all), proxy support (HTTP/HTTPS/SOCKS5), and custom Bot API endpoint configuration. Zero open ports or webhooks (strict long-polling only).
- **Official Reddit OAuth 2.0 Connector & Watcher** (`server/connectors/reddit.js`, `server/reddit-watcher.js`): pure OAuth 2.0 integration strictly adhering to Reddit Data API developer terms with zero web scraping. Secure token storage in system keyring, strict 100 queries per minute rate limiting with `X-Ratelimit` tracking, and background subreddit watcher polling. Prompt-injection defense wrapping all community posts/comments in untrusted data delimiters (`<untrusted_reddit_content>`), and all posting/commenting tools strictly placed behind human confirmation in the "sends" risk class.

### Workstream 5: Missions and local AI (hardened execution, audit chaining, specialist ecosystem & template gallery)
- **12-Scenario Audit & Hardening Matrix** (`test/missions-scenario-matrix.test.js`, `docs/release-0.7/MISSIONS-AUDIT.md`): exhaustive scenario matrix exercising clarify → plan → edit steps → approve → run → report, notifications, Telegram milestones, step failure, Gemini quota exhaustion with resume/retry, Private mode pause, stop mid-step, crash recovery mid-step, side-effects confirmation, limits enforcement, sandbox path traversal/symlink escape/trash deletion/command isolation/always-ask rules, repeat/event/watch triggers, battery rules, concurrency, report generation, and full audit documented in `MISSIONS-AUDIT.md`.
- **Tamper-Evident SHA-256 Hash-Chained Audit Trail** (`server/missions/store.js`, `src/js/missions/detail.js`): cryptographic audit trail with monotonic sequencing, previous hash linkage, and verification badge. Full validation endpoint (`GET /api/missions/:id/audit/verify`) detecting any alteration, deletion, or reordering; one-click JSON and CSV audit export.
- **Local Manager Mode & Small-Model Safeguards** (`server/missions/manager.js`): offline planning, checking, and reporting through local models. 5-stage JSON repair pipeline (`repairJsonText`), context-aware step sizing heuristics, second-pass DAG validation, and simplified retry prompts for small local LLMs.
- **Chat Priority & Model Preemption** (`server/models.js`): priority queue (`chat` 10, `high` 5, `mission` 0, `preload` -1) in `models.use()`. Chatting with the companion immediately yields local GPU/VRAM resources from background missions with clear waiting reasons (`waitingReason: "waiting for the model because you are chatting"`), and anti-thrashing cooldowns prevent rapid model flipping.
- **Crash Recovery & Step-Level Controls** (`server/missions/runner.js`, `src/js/missions/detail.js`): crash recovery on startup detecting interrupted steps, halting auto-resume and requesting explicit confirmation if side-effects (sends, deletes, writes, commands) had already occurred. Granular live step controls (retry step, skip step, edit step in-run, pause, duplicate, archive).
- **10 Specialist Roles & Family-Tailored Prompt Templates** (`server/specialist-roles.js`, `server/specialist-suggestions.js`, `server/specialists-api.js`): added 10 built-in roles (`planner`, `checker`, `summarizer`, `translator`, `extraction`, `reasoning`, `tool_caller`, `social`, `email`, `organizer`), automatic model family detection (`llama`, `qwen`, `gemma`, `phi`, `mistral`, `deepseek`) with prompt adapters, hardware tier recommendations across 10 VRAM/RAM profiles verified by `npm run doctor`, and built-in specialist benchmarking suite.
- **Mission Templates Gallery & Whiteboard Drawing** (`src/js/missions/templates.mjs`, `server/missions/templates.js`, `src/js/missions/detail.js`, `src/js/missions/index.js`): 14 built-in mission templates across research, operations, writing, and dev workflows; custom template export/import (`.mission-template.json`); "Draw plan on whiteboard" action projecting DAG steps into interactive vector sticky notes; voice dictation on goal input; and global Stop-All button and master automation kill switch.

### Workstream 6: Integration, QA, and release hardening
- **Subsystem Integration & Settings Search**: Seamless integration between Whiteboard ↔ Missions (projecting DAG plans onto vector canvases with animated sticky notes), Whiteboard ↔ Telegram (`/whiteboard` summary & canvas snapshots), and Robot Studio ↔ Director event reactions (`mission_started`, `mission_completed`, `mission_failed`, `reddit_match`, `telegram_message`). Added Robot Studio direct tab shortcuts in `pane-robot`, populated connected app cards dynamically for instant search indexing, and added a first-run guide mention and "What's new in 0.7.0" card.
- **Private Mode & Sensitive Telemetry Audit** (`server/privacy.js`, `server/connectors/reddit.js`, `test/private-mode-audit.test.js`): Audited outbound telemetry to accurately reflect Reddit watcher polling alongside Telegram and cloud models. Verified Private mode strictly halts all external requests and returns an empty list, and scrubbed sensitive data patterns (keys, credit cards, emails, phones) before sending to cloud models.
- **0.6 Migration & Backup Hardening** (`server/backup.js`, `test/migrations-0.6.test.js`): Verified backward-compatible configuration upgrades from 0.6 to 0.7 without loss of settings. Hardened `SAFE_PATH` in backup archive packing/unpacking to safely allow up to 6 directory nesting levels while strictly filtering out credentials and keys.
- **Verification & Parity**: 100% test pass across unit/integration tests (680 tests, 131 suites), full browser e2e tests (100 tests, 16 suites), accessibility test suite (`npm run test:a11y`) across all theme packs and modes, desktop Electron launcher (`npm run test:desktop`), system diagnostics (`npm run doctor`), zero npm audit vulnerabilities, and 100% string translation parity across English, German, and Arabic (`3569/3569`).

## 0.6.0: A companion with an assistant behind it

Friends is now a companion you talk to with an assistant behind it: three places (Talk, Missions, Today), a new look, missions that plan, ask for your approval and run in the background, specialist models that fit a small graphics card, any AI you want to add, and a helper that speaks your language. There is also an AppImage next to the `.deb`, and Friends tells you when a newer release exists.

### AI & privacy, rebuilt (after the five phases)
- **Bugs fixed.** The Default badge showed `${t("Default")}` as text. The page saved the whole settings file, so a stale copy overwrote what the helper had changed meanwhile (a specialist's model chosen in Settings was undone by the next switch you flipped): it now sends only what changed (`PATCH /api/settings`), and takes the helper's cleaned values back. A select whose saved value isn't one of its choices is no longer blank. An unknown provider no longer breaks the list. Adding an AI no longer steals focus, and a stale "2 models available" is gone.
- **Four sections** instead of one long scroll: *Your AIs*, *Answers*, *Privacy*, *This computer* (arrow keys move between them, and finding a setting opens its section). A test checks that every one of the pane's controls shows what is saved, saves what you change as the right type, and puts it back.
- **Adding AIs, easily and as many as you like.** A box that takes an API key or a server address and recognises the service (`server/services.js`: 23 cloud services and 10 kinds of local server, with their addresses, where to get a key, and what each needs), a picker with a search, a key and a click to list the models, **several models ticked and added at once**, local servers found by themselves with "Add all". Cloud services other than Gemini now work: ChatGPT, Claude, OpenRouter, Groq, Mistral, DeepSeek, Grok and the rest, plus any OpenAI-compatible address (`provider: "openai"`). What a service refuses (a temperature, another name for the token limit, a JSON mode, tools) is learned from its answer once and left out afterwards. There is no limit on how many AIs you add.
- **Each AI's own settings**: temperature, longest reply, top-p, how long to wait, a daily limit, extra instructions, tools off, whether it sees pictures, a note; a name; on or off; the order they are tried in; and a line per AI saying how much it was used today (`server/usage.js`).
- **More settings, each with an effect**: the language of the answers (17 languages), the longest reply, how long to wait for an AI, retries when it is busy, "if the AI fails, try the next one of the same kind", the AI for small jobs, hiding keys, card numbers, email addresses and phone numbers from cloud AIs (`server/redact.js`, also in what a tool reads out), keeping memories, notes and remembered chats from cloud AIs, deleting old chats after N days, clearing chats, memories, notes and remembered conversations, a live list of what could leave this computer.
- **It fits the computer it runs on** (`server/hardware.js`): processor, memory, NVIDIA, AMD, Intel and Apple graphics, Linux, macOS, Windows, Raspberry Pi, WSL and containers, laptop or desktop or server, battery, free disk. The model suggestions are tiers by the memory a local model may use (`specialist-suggestions.js`, from a 1 GB board to a 128 GB Mac); a new local AI starts with a context size and keep-loaded time that fit; missions run as many at once as it can take; the graphics card can be switched off; on battery, repeating missions wait for the charger. Settings → This computer shows what was found, and `npm run doctor` says the same.
- **What the helper says follows your language.** The Telegram bot (help, answers, buttons, plans, questions), the notifications (reminders, focus, missions: a plan to approve, halfway, done, trouble) and the reasons an AI didn't answer (no credit, a wrong key, a limit, no connection, a model that isn't there, a bad address) are now in English, German or Arabic, with plurals that fit the number. The language is the one picked in Settings; on "Automatic" it is the browser's, remembered for the next start (`server/say.js`, `language.json` in the data folder). `npm run i18n` finds every `say("…")` in `server/` like it does for the page. The mission activity log and the helper's own log stay English.
- Tests: `hardware` (nine kinds of machine), `services`, `redact`, `ai-wrapper`, `cloud-ai` (with a fake cloud service), `ai-settings-http`, `ai-prompt`, and `test/e2e/ai-settings.test.js`; a11y and the German phone layout now cover every section and the add form.

### Phase 5: shipping it
- **AppImage** next to the `.deb`: `npm run dist:appimage` builds `dist/Friends-<version>-x86_64.AppImage` (Electron and the app in an AppDir, packed by a pinned, checksum-verified appimagetool). The release workflow builds, checks and publishes both with one `SHA256SUMS`. `scripts/lib/stage-app.js` is the part both builds share; `node scripts/e2e-desktop.js --appimage <file>` starts the real window from an AppImage and checks the page.
- **Update checks** (`server/updates.js`, Settings → Data & backups → Updates): once a day Friends asks GitHub Releases for the latest published release and tells you, with one notice per version, what's new, and how to update for the way you installed it. It never downloads or installs anything, sends nothing about you, is off in Private mode, and can be switched off. `package.json` now names the repository.
- **`npm run doctor`** also reads your graphics card (name, memory, what is free), whether Ollama answers, which specialists' models are installed and whether each fits the card (with the `ollama pull` command for a missing one), the Gemini key, the missions folder, and the last update check. It still only talks to your own computer.
- **The provider layer** is tested (`test/providers.test.js`: a provider is one registration; one missing a function, an unknown one, or a bad registration is refused plainly; cloud providers are off in Private mode, local ones stay).
- `test/updates.test.js` (versions, a fake GitHub Releases, Private mode, off, once a day, one request at a time), `test/e2e/updates.test.js`, `test/doctor.test.js`.
- The desktop check script scrubs the variables a terminal inside VS Code's snap passes on (`ELECTRON_RUN_AS_NODE`, GTK and schema folders), which made Electron start as plain Node or crash.

### Phase 4: the model manager (specialists on a small graphics card)
- **Specialists** (Settings → AI → Specialists): roles with a model each, instructions, context size and a fallback: *General*, *Coding*, *Writing and social media*, *Research summaries*, *Vision* and *Embeddings*. No model names are built in: you pick from what Ollama has installed, or **pull** one (a progress bar; a name check; off in Private mode). Add your own roles (a translator, a poet); reset to the suggested defaults.
- **Suggestions for 6 GB** (checked on ollama.com on 2026-10-19, and rechecked by `npm run doctor` against what you have installed): a 4B everyday model, a 7B coder, a small embeddings model. The pane shows your card, what is loaded now and why, and a badge per role: *fits the card*, *part runs on the processor*, *too big: runs on the processor*, *not installed*.
- **VRAM-aware loading** (`server/vram.js`, `server/models.js`): one heavy model at a time. Before a step the loaded one is unloaded (Ollama `keep_alive: 0`, then wait for `/api/ps` to say it is gone); the model's weights, its context memory and a margin are weighed against the free memory on the card (`nvidia-smi`); it runs on the card, split with the processor, on the processor alone (`num_gpu: 0`) or on the role's smaller fallback model, and what Ollama really did is read back and shown. Consecutive steps for the same specialist run together, and the next specialist is preloaded while the cloud thinks.
- **Escalation**: a specialist step that fails, is too slow or doesn't pass the manager's check goes to Gemini, unless the mission is Private (then it pauses instead).
- **The Gemini manager**: a stronger model plans and checks, a faster one does routine steps (both configurable, "automatic" picks from what your key can use). A serial queue with a gap between calls, backoff on rate limits (honouring Google's retry hint), a per-day call count shown on Missions, and a pause with a clear message instead of a failure when the free limit is reached.
- **Notes search by meaning** with the embeddings specialist: the numbers stay in your data folder and never leave the computer (`semantic_search_notes`, offered to missions once an embeddings model is installed; without one the notes search by words, as before).
- **A provider layer** (`server/providers.js`): Gemini, Ollama and OpenAI-compatible servers sit behind one interface (`generateText`, `stream`, `warm`, `unload`, `listModels`), so another provider is one entry.
- `test/vram.test.js` (the fit estimate, placement, unloading, fallback, a fake card), `test/e2e/specialists.test.js` (the pane in a real browser), and swapping assertions in `test/missions-engine.test.js` against a fake Ollama.

### Phase 3: the mission engine
- **Missions**: say a goal (the message box, voice, Telegram's `/mission`, or Missions → New mission). The manager asks only what it can't decide, writes a **plan** (steps with a specialist, tools, inputs, outputs and a **risk class**: reads, changes, sends, deletes, runs commands), lists **every side effect explicitly** (recipients and subject, files and folders, commands, installs), and waits for **one approval** in the app or with Telegram's inline buttons. You can edit or remove steps before approving.
- **It runs in the background** in the helper: closing the window or going to the tray doesn't stop it, state is written to disk as it changes (`<data>/missions/<id>/`), and after a restart or a crash it carries on (a step that had already sent or deleted something asks before repeating it). Live progress on Missions, the robot shows *working*, and milestones notify (a plan to approve, a question, halfway, done, trouble) on the desktop and on Telegram. The result is a **report note** in your notes vault, plus the report on the mission's page.
- **Safety** (`server/missions/risk.js`, `toolbelt.js`): approving covers exactly the listed actions. Anything else that sends, deletes or runs a command pauses the mission and asks (app and Telegram); re-planning inside the approved scope doesn't. Files only in the folders you allow and the mission's own folder; deletes go to the trash; commands run in the mission's folder with a time limit, a scrubbed environment (no keys) and a check for `sudo`, installs and system settings, which always ask. Per-mission limits (minutes, steps, cloud calls) are shown on the plan, a big **Stop** (and `/stop`) works at once, and an **audit log** records every tool call and model used. **Private mode** keeps a mission local and pauses it instead of using the cloud.
- **What it can do**: research and reports; emails and messages (Gmail, Telegram, Calendar, each send listed in the plan); laptop and file work (organise, batch rename, small scripts, watching the system); building software (a project folder with tests and a commit).
- **Repeating and triggered missions** (Missions → Repeating): *every morning*, *every Friday*, *every few hours*, *when a file appears in a folder*, *when the disk fills up*, all running the plan you approved (also from the tray, with the window closed), and **Watch my computer** (processor, memory, disks, the card's temperature, failing services: alerts, no model needed).
- **Telegram** reworked: `/mission`, `/missions`, `/stop`, plan and question messages with **Approve / Stop** buttons, only the allowed user ids; the token is kept in the system keyring.
- **Settings → AI → Missions**: on/off, the workspace folder, limits, the planning and routine models, how it tells you.
- `test/missions-risk.test.js`, `missions-plan`, `missions-engine`, `missions-api`, `missions-automations` and `telegram.test.js` (approval scope enforcement, stop, resume after a restart, quota pauses, Private mode, scheduled and triggered missions, Telegram buttons) with `test/helpers/fake-ai.js`, a fake Gemini and a fake Ollama; `test/e2e/missions.test.js` (the Missions page in a real browser).

### Phase 2: the night room (a new look)
- **One accent** (a warm amber, "the lamp": the robot's light is the interface's light) on a violet-tinted ink, with a light theme designed on its own. The blue and orange of before are gone; the accent swatches in Settings → Appearance are amber, pink, violet, blue and green, and anyone who never changed the blue gets the amber. See `docs/design/identity.md`.
- **Two typefaces that ship with the app**: Bricolage Grotesque for the greeting, titles and the wordmark, Figtree for everything else.
- **One icon language**: outline icons everywhere (`src/js/icons.js`). No more emoji as icons: the start chips, the Robot Studio's tabs and buttons, the voice screen's themes and pills, connector cards, tool steps, "Daily briefing" and the rest. Emoji stay only inside what you write (the mood picker, your habits) and what the AI says.
- **Header overlap fixed**: the top bar has its own background and a soft fade, so the conversation starts below the Atlas/Mira switch and never runs under it.
- **Fewer pills**: one row of follow-ups under a reply, connector shortcuts behind the message box's **+**, and "answers come from…" is a small quiet line. The model picker shows one clean name ("llama3.2", not "llama3.2 llama3.2:latest").
- **Settings and Today are full views**; sentence-case labels instead of mixed capitals; a bigger, softer shape scale; depth from layered shadows instead of borders.
- A **logo**: the robot's face (sidebar, app icon, README).
- The README opens with the logo and two screenshots, Talk (the robot, and a line saying a mission is on step 3 of 4) and that mission's page, in `docs/design/screenshots/0.6.0/`; `docs/design/screenshots/before` and `after` hold every surface at 1440, 1024, 768 and 390 px, dark and light, in English, German and Arabic.
- Still true: right-to-left (Arabic), German, keyboard navigation, focus rings, screen-reader roles, 44 px touch targets; `npm run test:a11y` is clean (it now also scans Today, Missions, the **+** menu and Settings as full views).

### Phase 1: three places, not a dozen
- The sidebar has **Talk**, **Missions** and **Today** (Alt+1, Alt+2, Alt+3). Talk is Home: the robot greets you (big, before you've said anything; a corner of the chat afterwards), with one message box and a mic button. The voice card, the five connector pills and the six activity chips are gone from the start screen: three ideas, and **+** in the message box (attach a file, or look something up in Calendar, Gmail, Drive, News or GitHub).
- **Today** is a page, not a window: one box adds a task, a reminder or an event, with what's coming up, your tasks (including ones without a date), habits, focus and a quick journal line under it; the old tabs are folded under "All tasks, reminders, calendar, habits and journal". (The calendar events of the day now show; the page asked the helper for a field it didn't send.)
- **Settings** is a full view with the groups *You and your companion*, *AI*, *Extras* and *Your data*. Telegram and the Notes vault have their own sections.
- The addresses `#today`, `#voice`, `#chat/<id>` keep working (the tray and notifications), and `#missions`, `#missions/<id>` and `#settings` are new.
- First run: you meet the robot and a greeting first; once an AI answers, one card says Missions exist.
- The README no longer describes Builder mode (it was removed in 0.4.0; file tools remain and Missions can build software).

## 0.5.1: A conversation that takes turns like a person

Voice mode no longer answers every pause, says hello twice, or ignores the mute button.

### Added
- **Conversation style** (Settings → Characters → Voice conversation, and a pill on the voice screen): **Listener** answers only when you speak to it directly and waits about 2.5 s (for talking on camera), **Balanced** (the default) listens while you explain and answers when it makes sense, **Chatty** answers fast and joins in. It sets how long Gemini Live waits after you stop, and what the AI is told about when to talk and when to listen. Changing it mid-conversation resumes the session with the new style. Studio and Instant voice use it too: the AI can answer `[silent]`, which is neither said, shown nor saved.
- **Interrupt key** (Space by default, any key you like in Settings): cuts it off while it talks. **Interrupting by voice** (Easy, Normal, Hard) sets how easily your voice cuts it off; choose Hard on speakers.

### Changed
- Muting now also stops what the AI is saying, at once, and no longer tells Gemini your turn ended (that made it answer half a sentence a moment later). Typing to it while muted still gets an answer out loud.
- In voice mode the "keep the conversation alive" nudges (suggest an activity when it runs dry, keep the momentum, always ask a follow-up) only apply in the Chatty style.

### Fixed
- Opening voice mode: the greeting is no longer interrupted by what the microphone heard while connecting, so it doesn't say hello twice.

## 0.5.0: The Robot Studio

Everything about the robot's looks is now yours to change, and so is the room around it.

### Added
- **The Robot Studio** (Settings → Robot → Open Robot Studio…, or Customize… in voice mode's 🎥 menu): a big live preview and six tabs, **Colors**, **Shape**, **Face**, **Outfit**, **Room** and **Looks**. Changes show at once in voice mode, the chat dock and recordings, are saved as you go, and can be undone (Ctrl+Z / Ctrl+Shift+Z).
- **Colors and finish**: head, body, arms, neck and shoulders in 16 colors or any you pick; matte, satin, glossy, metallic or pearl; the light (fins, ring, eyes) in any color, a second one for while you talk, how bright it all is.
- **Shape**: five bodies, nine things for the top of its head (fins, antenna, two antennae, cat, bear or bunny ears, a sprout, horns), four kinds of hands, four ways of floating, eight proportion sliders (size, head, head shape, body width and height, arms, hands, ears).
- **Face**: eight eye styles (new: big, dots, tall, pixel, visor), eye size and spacing, five mouths, the color of the eyes and mouth, the blush color.
- **An outfit in seven places, 53 pieces**: hats, glasses and other things for the face, headphones, things for the neck, clothes (with seven patterns in two colors), things for the back (a cape that sways, wings that flap, a jetpack with flames) and the chest (a glowing core, a heart, a name badge…). Propellers spin; a cap or a hat never hides the ears or fins.
- **Surroundings**: thirteen places, in colors you choose: Studio, Glow, Cozy desk, **Podcast studio** (a neon sign with your own words, a microphone, sound panels), **Living room**, **Space**, **Sunset hills**, **Neon city**, **Clouds**, Gradient, **your own picture** (PNG, JPEG or WebP, blurred and dimmed as you like) and the two chroma colors. Each has pieces of the set you can switch on or off, a lighting mood (daylight, golden hour, evening, night, neon), a floor (glossy mirror, matte, glowing grid, none) and what drifts through the air (dust, fireflies, snow, stars, bubbles, petals, sparkles, embers, rain).
- **Looks**: 14 ready-made looks, up to 24 of your own, **Surprise me**, and sharing a look as a small file (Export / Import). **Each character keeps its own robot and room** (Atlas in a headset in the podcast studio, Mira in a beanie in the living room).
- The camera frames a taller, wider or smaller robot (or one in a tall hat) in proportion; the Studio can look at the robot from the front, the side, the back, or turn it slowly all the way around.
- Chat avatars follow the robot: its shell color, its eyes and the color of its face.
- `test/robot-look.test.js` (the schema, migrations and saved looks), `test/robot-background.test.js` (the picture), `test/e2e/studio.test.js` (the Studio in a real browser).

### Changed
- Settings → Robot: the shell color, eye, mouth and background choices moved into the Studio; Settings keeps a summary and a place menu. Settings from before are upgraded on their own (a shell color becomes the head, body and arms color; "Accent glow" becomes the Glow place).
- The room's effects (reflection, drifting air, rings, bokeh, light beam) are part of the place now, and work in every place, not only in the Studio and Glow ones.
- Needs Node 22.12 or newer (the helper and the page share the robot's design code, and `require()` of an ES module is built in from 22.12).

### Fixed
- Test browsers on Chrome 154 and newer need `--use-angle=swiftshader --enable-unsafe-swiftshader` for software WebGL; the old `--use-gl=swiftshader` gave no WebGL at all. The scripts that draw the robot (`scripts/lib/harness.js` with `webgl: true`) use the new flags.

## 0.4.0: Flagship Voice Mode, Telegram Companion, and Local Life Management

Major evolution transforming Friends into an autonomous, privacy-first personal companion and content partner ready for public release.

### Flagship Voice Mode (The Star)
- **Document Grounding**: Live document attachment in voice mode (via Voice Drawer → Document or Notes Vault dropdown) grounds conversational turns, scripts, vault notes, or custom briefs into real-time voice sessions across both Gemini Live and Classic engines.
- **Acting Dynamics & Scene Briefs**: Configurable on-camera acting presets (*Best Friends Banter*, *Podcast Co-Host*, *Comedy Partner*, *Sarcastic Critic*, *Curious Interviewer*, *Custom*) and persistent scene briefs empower dynamic roleplay, YouTube/podcast co-hosting, and scripted content creation.
- **Long Conversational Continuity**: Tuned system prompt and grounding structure for sustained conversational presence, active listening, and natural banter without robotic repetition.

### Comprehensive Life Management (Beyond Google)
- **Remote Telegram Bot Companion**: Zero-setup-cost Telegram bot engine with long-polling (`getUpdates`), sender ID whitelist security, conversational turn dispatch, and reminder/focus push notifications.
- **Local Markdown Notes Vault**: Privacy-first, Obsidian/Logseq-compatible markdown notes directory (`~/FriendsVault` by default) supporting daily notes, frontmatter tags, fuzzy search, and live voice grounding attachment.
- **Local Offline Calendar**: Fully offline, JSON-backed calendar engine with `.ics` export and import for seamless interoperability with Thunderbird, Apple Calendar, or Google Calendar.
- **Focus & Pomodoro Sessions**: Native focus timer with audio cues, desktop alerts, and optional remote Telegram notifications upon completion.
- **Expanded Daily Agenda**: Unified `today` command incorporating calendar events, pending tasks, reminders, active focus sessions, and weather into a cohesive daily briefing.

### Builder Mode Deprecation & Clean Up
- **Clean Architecture**: Fully retired legacy web builder prototypes, dev preview servers, and arbitrary shell execution, while preserving robust sandboxed file editing tools (`read_file`, `create_file`, `edit_file_part`, `read_file_lines`, `search_files`).
- **Complete Internationalization**: 100% translation coverage across English, German (`de`), and Arabic (`ar`) with complete RTL mirroring and 0 missing strings.

## 0.4.0 too: the design overhaul

A product-design pass over the whole interface (merged before 0.4.0). The audit, the design system and screenshots before and after (English, German, Arabic) are in `docs/design/`.

### Added
- **German and Arabic** (Settings → Appearance → Language; "Automatic" follows the browser). 1,275 texts in each language, with plurals (Arabic has six forms), numbers and dates by `Intl`. English stays the source text, and any text without a translation shows in English.
- **Right to left.** Arabic mirrors the whole layout: sidebar, dialogs, messages, buttons, sliding panels, arrows. Each paragraph of a reply takes its own direction, so Arabic with English or German inside it reads right; code and formulas stay left to right.
- **A first-run guide.** With no AI set up, the start screen finds a local AI by itself (one click to use it), takes a Gemini key, explains local vs cloud and Private mode in plain words, and the "which AI answers" line under it is truthful (it said "Cloud Ready" whatever the state).
- **Settings in groups, with search.** Appearance (language, theme, chat text), Characters, Memory, Daily life, Robot, AI & privacy, Connected apps, Builder, Data & backups. A search box finds a setting and takes you to it; advanced options (routing rules, how much of the chat the AI sees, an Ollama AI's memory use) fold away; saving says so.
- **Keyboard shortcuts** (press **?**): Alt+N new chat, Ctrl+, Settings, F2 and Delete in the list of chats, arrow keys in the list, menus, tabs and Settings; Enter sends and Shift+Enter breaks the line in the now-growing message box.
- **A question before anything that can't be undone**: one accessible dialog for clearing memory, notes and remembered conversations, deleting or restoring a backup, **importing in "replace" mode (which used to replace everything without asking)**, resetting or deleting a character, disconnecting an app.
- `npm run test:a11y` (axe-core over the main surfaces, dark and light, English and Arabic), `npm run i18n` (translation coverage), `npm run design:shots` (every surface, state, language, theme and width).
- Tests: translation completeness and plurals, the language setting, first run, keyboard-only use, focus trapping, Arabic layout, German text expansion, touch targets and 200% zoom.

### Changed
- **Accessibility**: dialogs make the page behind them inert, take the focus in and give it back; the conversation is no longer a live region (a finished reply is announced once); tabs, radio groups, the model menu and the message actions have the right roles; one visible focus ring in both themes; 44 px targets on touch screens; reduced motion, higher contrast and forced colours are honoured; contrast fixed (the accent colours were 1.9 to 2.7:1 on the light theme; accent text is now darker there). axe-core: 52 serious or critical findings before, none now.
- **Chat**: wider reading column and 1.7 line height (16 px by default; the size setting still scales everything), the conversation keeps following the bottom as a diagram or the follow-up chips appear, errors say what happened and what to do (Try again, Try the other AI, Check AI settings, Set up an AI), files dropped on the page light up the message box, the "who answered" badge is always visible, focusable and explains why.
- **Sidebar**: the profile row and Settings stay in view while the chat list scrolls; real buttons instead of links; chats move with the arrow keys; a skeleton while they load.
- **Voice screen**: the top bar wraps instead of squeezing (it broke below about 1100 px and on phones); states differ by shape as well as colour.
- **Wording**: "brain" is "AI", "AI control" is "AI & privacy", no internal terms on the first screen ("Hero Experience", "barge-in intelligence").
- The stylesheet is 19 small files built on design tokens (type scale in rem, a 4 px space grid, radius, elevation, motion, layers; two breakpoints) with logical properties, instead of one 6,000-line file with 27 `z-index`es and 19 font sizes. About 45 dead rules went. It is larger (115 KB to 152 KB, 21 KB to 29 KB gzipped): the new pieces are bigger than the dead ones.

### Fixed (voice mode: it repeating itself)
- **Its own voice is no longer taken as you.** On speakers the microphone also hears the AI; the speech-to-text turned that into the AI's own sentences, which it then answered, so it seemed to repeat its words. Both engines now compare what was heard with what the AI said a moment ago (`src/js/echo.mjs`): a near copy is dropped (Studio and Instant listen again; Live silences the answer to it, and it isn't saved to the chat).
- **Live: the wait after its voice includes the speakers' own delay** (`outputLatency`; Bluetooth speakers add 200 ms or more), so the end of a sentence isn't sent to Gemini as something you said.
- **Live: a conversation could start behind your back.** Closing voice mode (or picking another engine) while the microphone was still loading left a second Live connection that listened, answered unheard and saved turns into the chat, spending the Gemini quota. It is cancelled now.
- **Live: after a lost connection, the next answer could stay silent** (an answer you had cut off was still being dropped); the half answer is saved and the state starts clean.
- The voice instructions say never to say the same thing twice and not to answer its own echo.
- Closing the desktop window to the tray ends a voice conversation; the microphone stayed open before.

### Removed
- Unused: `metadata.json` (left from the app's template), `isRtl()`, the briefing's empty `addBriefingSource` hook.

### Dev dependencies
- `axe-core` (accessibility checks, `npm run test:a11y`). Nothing new at run time.

### Fixed
- The "Sign in with Google" button no longer sticks out of the settings on a phone or with longer words.
- The start screen's top is no longer cut off in a small window.
- The hero title is no longer invisible on the light theme.

## 0.3.2

### Fixed
- **No more signing in to Google every time**: when Friends opens (and every 50 minutes), it renews Google's access by itself, without asking, as long as you're still signed in to Google. "Stay signed in for good" with your own OAuth client is now only needed if that doesn't work.
- "Sign in with Google" and "Disconnect" no longer show at the same time; anything hidden stays hidden.

## 0.3.1

### Added
- **Stay signed in to Google**: with an OAuth client of your own (Settings → Connected Apps → Stay signed in), you sign in once and stay signed in; before, Google's sign-in ended when Friends closed. Voice mode and the morning briefing use it too.

### Fixed
- **Slow or missing answers on Gemini's free tier**: a model whose quota is used up, or that's busy, is now skipped until it's back, and more Gemini models are tried; when every one is out, the message says when they're back.
- **Silent voice mode**: Gemini Live now tries its other voice models when one's quota is used up.
- **Replies start sooner**: normal replies think only briefly (first words in about 2 seconds instead of over 10); Deep still thinks at length.
- Follow-up suggestions, memories, summaries and the briefing run on a light Gemini model, so they don't use up the main model's quota.

### Changed
- The Docker image runs on Node.js 26; KaTeX 0.19; Dependabot removed.

## 0.3.0

### Added
- **Backups**: your chats, memory, settings and everything else you keep in Friends are backed up once a day by themselves (the last 10 are kept), and before every restore. Settings → Data & backups lists them, backs up now, restores, and exports or imports a backup (optionally with attachments) to take your data to another computer. `npm run backup` does it from the terminal. API keys are never in a backup.
- **Characters**: two built-in characters you can switch between with one tap (at the top of the chat and in voice mode). **Atlas**: calm, sharp, dry-witted and always a step ahead. **Mira**: bright, playful, fearless, your hype-woman and most honest friend. Each has a full character sheet (who they are, personality, humor, opinions, interests, quirks, catchphrases, how they relate to you, how they act on camera, what they never do), their own Gemini voice (30 to choose from) and their own look (robot shell, eyes, accent color). Edit them or make your own in Settings → Characters. They share one memory of you and know each other.
- **They remember your conversations**: when a chat or voice conversation goes quiet, a short memory of it is written (what you talked about, how you seemed, what's still open). New conversations start with the latest ones, `recall_conversations` looks further back, and things worth asking about later ("how did the interview go?") become follow-ups. See and remove them in Settings → Memory.
- **Never boring**: 16 things to do together (debate, would you rather, story building, quiz, hot takes, 20 questions, role-play, German or English practice, content ideas…) on the start screen and in voice mode's 🎲 menu; the AI suggests one when a conversation runs dry, brings its own opinions and stories, and brings up topics you love (Settings → Characters → What you love talking about).
- **ON AIR, co-host mode**: in voice mode (and by itself in filming mode and while recording) the AI knows it's on camera: it co-hosts in a format you pick (podcast, reaction, Q&A, debate, explainer, storytime), plays to the audience, and keeps everything private out of it (memories, notes, emails, calendar, files). Live switches without dropping the conversation.
- **Daily life**: tasks (lists, due dates and times, priorities), reminders (once or repeating, with snooze), habits (streaks and the last 7 days) and a journal (with a mood), kept on this computer. Just tell your AI ("remind me in 20 minutes to stretch", "add buy milk to shopping", "I went to the gym") or use **Today** in the sidebar. Reminders pop up in the page, as desktop notifications, and are said out loud in voice mode.
- **Daily briefing**: your day in one message (calendar, reminders, tasks, habits, follow-ups, headlines), written by your character. Ask for it, press ☀️ in Today, or have it waiting every morning (Settings → Daily life).
- **The desktop app keeps running in the tray** when you close the window, so reminders still come; it can start when you log in (in the tray). Notifications open the right place when clicked.
- **Connected apps** (Settings → Connected Apps), each switched on and off and tested on its own card:
  - No account needed: **Weather** (Open-Meteo, with your town for the briefing), **Web search** in every chat (Google Search through your Gemini key, DuckDuckGo otherwise) and **reading web pages** (never anything on your computer or home network), **Wikipedia** (any language) and **Currency** conversion.
  - With a token (kept in the keyring, never in backups): **GitHub** (your repos, issues, pull requests, files, notifications; opening an issue asks first), **Notion** (search, read, write pages; writing asks first), **Todoist** and **Home Assistant** (lights, heating, blinds, media and scenes by voice; locks, alarms and covers always ask; works in Private mode on your own network).
  - With Google sign-in: **YouTube** (your channel's numbers, your videos' views and comments, YouTube search), **Google Tasks**, reading a whole email and saving **Gmail drafts**, and Calendar for any dates, with changing and deleting events (asks first). Sign out and in again once to allow them.
  - **Any other app through MCP**: add an MCP server (a program on this computer, or an address with a token) and its tools are offered to the AI; ready-made starts for a browser (Playwright), code docs (Context7), Git, files, a knowledge graph, fetch and GitHub's own MCP server. Every action asks first unless you trust the app (all its tools, or the read-only ones).
- **Builder mode** (Settings → Builder): build websites, apps and SaaS products together, inside the folders you allow.
  - Code tools: change part of a file (instead of rewriting it), search code, read lines, see a project's tree.
  - Project starters: a website, a SaaS landing page (hero, features, pricing, FAQ), a Node.js API with tests, a React app (Vite), and Next.js through its official creator.
  - Running commands (installs, tests, builds, git, dev servers in the background) in five modes: **Off**, **Suggest only**, **Ask every time**, **Smart** (safe everyday commands run by themselves, the rest ask) and **Auto** (everything except risky commands, which always ask: sudo, deleting outside the project, git push, ssh, piping downloads into a shell…). Your own "may also run" and "never without asking" lists, a time limit, and no API keys passed to commands. Private mode always asks.
  - **Live preview**: a website folder served on this computer, as a link; dev servers' addresses come back too. Settings → Builder shows what's running, with Stop.
- **Gemini overloaded?** Another Gemini model answers instead of an error.
- **Local AIs get the essential tools** (Settings → AI control → Tools for a local AI), so small models stay focused and keep room in their memory; or all of them.
- **It speaks first**: voice mode opens with a greeting that picks up from last time, in Studio and Instant voice too.
- **`npm run update`**: tests, backs up, builds and installs the desktop app in one step.
- **Releases**: tagging a version builds the `.deb` on GitHub and publishes it with a checksum.

### Changed
- Settings → AI personality is now Settings → Characters. A name you gave the AI before becomes your own character, with the voice you'd picked.
- Node.js 22 or newer is needed (Node 20 is no longer maintained).

## 0.2.0

### Added
- **Local AI**: use models on your own computer, with Ollama (through its own API: context size, keep-alive), LM Studio, llama.cpp, Jan, vLLM, LocalAI, KoboldCpp or any OpenAI-compatible server (Settings → AI control → Privacy & local AI). Running servers are found automatically and a model is added with one click.
- **Routing modes**: Auto, Dynamic, Fastest, Local only, Cloud only or one chosen AI, in the model menu and in Settings → AI control. Local first, the cloud for what a local model can't do, fallbacks both ways, a question before anything goes to the cloud, a "who answered" badge on each reply, and a button to answer again with the other AI.
- **Private mode**: only a local AI answers; Gemini, Gemini Live, Google sign-in and tools, GitHub and news are off, and nothing is sent to the internet.
- **Local voice**: listening (Whisper) and speaking (Piper) on this computer, in English, German and Arabic, set up with one button or `npm run voice:setup`.
- **Google sign-in setup in the app** (Settings → Connected Apps): paste your own Firebase web config instead of editing files; "Authentication is not ready" now says what to do.
- Local models are loaded into memory as soon as they're chosen, so the first reply is quick.
- `./scripts/install.sh` (no sudo), `npm run doctor`, `npm run check`, `npm run test:e2e`, `npm run test:voice`, `npm run test:desktop`.

### Fixed
- The app couldn't start without internet (it loaded Firebase from Google at start). Firebase is now loaded only when you sign in.
- A fallback model could repeat an action that already ran (an email sent twice) after a rate limit.
- Gemini streaming could lose the last event, and one damaged event discarded the whole reply.
- Gmail: a line break in an address could add hidden headers (e.g. Bcc).
- Network helpers could garble characters at chunk boundaries and had no timeouts.
- The `.deb` builder wrote `Maintainer: undefined`.
- The Docker image was reachable by every device on the network with host checks off; the port is now published on 127.0.0.1 only.
- Request logs no longer contain query strings (search terms).
- Settings controls now have names for screen readers; an empty bar under the AI status card is gone.

### Changed
- Removed the unused `firebase` package (about 170 MB) and the stale `bun.lock`.
- The AI is only told about tools it really has (Google tools need a signed-in account).
