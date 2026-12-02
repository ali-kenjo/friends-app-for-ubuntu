// Tools the AI may use: Google Workspace, Live News, connected cloud apps, memory notes,
// Today (tasks/reminders/habits/journal/calendar), whiteboard, and the 3D robot.
const crypto = require("crypto");
const notes = require("./notes");
const workspace = require("./workspace");
const news = require("./news");
const robot = require("./robot");
const episodes = require("./episodes");
const life = require("./life");
const connectors = require("./connectors");
const whiteboardTools = require("./whiteboard-tools");
const rooms = require("./rooms");
const roomAI = require("../src/js/room/ai.mjs");

const str = (description) => ({ type: "STRING", description });
const num = (description) => ({ type: "NUMBER", description });
const fn = (name, description, properties, required = Object.keys(properties)) => ({
  name,
  description,
  parameters: { type: "OBJECT", properties, required },
});

const WORKSPACE_TOOLS = {
  search_drive: fn(
    "search_drive",
    "Search your Google Drive for files, Google Docs, Google Sheets, and Google Slides presentations.",
    { query: str("Search term, title, or keyword to find") },
    ["query"]
  ),
  read_drive_file: fn(
    "read_drive_file",
    "Read or export the text content of a file from Google Drive (Google Docs, Sheets, Slides, or text).",
    { fileId: str("The ID of the file to read") },
    ["fileId"]
  ),
  get_calendar_events: fn(
    "get_calendar_events",
    "Check the user's Google Calendar: upcoming events, or the events between two dates.",
    { maxResults: num("Maximum number of events to return (1-50, default 10)"), from: str("Optional start date YYYY-MM-DD (default now)"), to: str("Optional end date YYYY-MM-DD") },
    []
  ),
  update_calendar_event: fn(
    "update_calendar_event",
    "Change an event on Google Calendar (the user confirms first). Get the event id from get_calendar_events.",
    { eventId: str("The event's id"), summary: str("New title"), start: str("New start (ISO 8601)"), end: str("New end (ISO 8601)"), location: str("New location"), description: str("New description") },
    ["eventId"]
  ),
  delete_calendar_event: fn("delete_calendar_event", "Delete an event from Google Calendar (the user confirms first).", { eventId: str("The event's id") }),
  read_gmail: fn("read_gmail", "Read one whole email (its full text) by the id search_gmail gave.", { id: str("The message id") }),
  draft_gmail: fn(
    "draft_gmail",
    "Save an email as a draft in Gmail, for the user to review and send themselves.",
    { to: str("Recipient email address"), subject: str("Subject line"), body: str("Message body text") }
  ),
  youtube_my_channel: fn("youtube_my_channel", "The user's own YouTube channel: subscribers, views, and their recent videos with views, likes and comments.", {}, []),
  youtube_video: fn("youtube_video", "Details and numbers of a YouTube video (title, views, likes, comments, description, tags).", { video: str("Video id or link") }),
  youtube_comments: fn("youtube_comments", "The top comments on a YouTube video (to see what viewers think or find ideas).", { video: str("Video id or link"), max: num("How many (default 20)") }, ["video"]),
  youtube_search: fn("youtube_search", "Search YouTube for videos, channels or playlists (research, trends, competitors).", { query: str("What to search for"), type: { type: "STRING", enum: ["video", "channel", "playlist"], description: "Default video" } }, ["query"]),
  google_tasks: fn("google_tasks", "The user's Google Tasks lists (synced with their phone).", { show_completed: { type: "BOOLEAN", description: "Also completed ones" } }, []),
  google_add_task: fn("google_add_task", "Add a task to Google Tasks (shows up on their phone).", { title: str("The task"), notes: str("Optional details"), due: str("Optional due date YYYY-MM-DD") }, ["title"]),
  google_complete_task: fn("google_complete_task", "Mark a Google Tasks task as done.", { id: str("The task's id"), listId: str("Its list id (default list if left out)") }, ["id"]),
  create_calendar_event: fn(
    "create_calendar_event",
    "Schedule a new event on Google Calendar. Requires user confirmation before adding.",
    {
      summary: str("Title or summary of the event"),
      start: str("Start date/time in ISO 8601 format (e.g. 2026-09-27T10:00:00Z or 2026-09-27)"),
      end: str("End date/time in ISO 8601 format"),
      description: str("Optional description or agenda"),
      location: str("Optional location or video call link"),
    },
    ["summary", "start", "end"]
  ),
  search_gmail: fn(
    "search_gmail",
    "Search your Gmail inbox and messages for specific senders, topics, or keywords.",
    { query: str("Search query (e.g. 'is:unread', 'from:alice', 'flight booking', 'project update')") },
    ["query"]
  ),
  send_gmail: fn(
    "send_gmail",
    "Send an email via Gmail on behalf of the user. Requires explicit user confirmation before sending.",
    {
      to: str("Recipient email address"),
      subject: str("Subject line"),
      body: str("Message body text"),
    },
    ["to", "subject", "body"]
  ),
  get_news: fn(
    "get_news",
    "Fetch current news headlines and breaking stories across technology, science, world news, or any topic.",
    { query: str("Topic or keyword to search (leave blank for top headlines)") },
    []
  ),
};

// Voice conversations: writing goes into the drafts panel instead of being read out
const DRAFT_KINDS = ["script", "post", "caption", "outline", "ideas", "email", "other"];
const DRAFT_TOOL = fn(
  "write_draft",
  "Put a piece of writing (a script, post, caption, outline, list of ideas, email...) into the user's drafts panel, where they can read and copy it. Use this for anything longer than a few sentences instead of reading it out. Writing a draft with the same title again adds a new version.",
  {
    title: str("A short title, e.g. 'YouTube intro: morning routine'"),
    kind: { type: "STRING", enum: DRAFT_KINDS, description: "What kind of writing it is" },
    content: str("The complete draft, formatted in Markdown"),
  },
  ["title", "kind", "content"]
);

const NOTE_TOOLS = {
  save_note: fn(
    "save_note",
    "Save something to your long-term memory so you remember it in future chats. Pass the id of an existing note to update it.",
    {
      id: str("Id of the note to update. Leave out to create a new note."),
      type: { type: "STRING", enum: notes.TYPES, description: "user = about the person; feedback = how they want you to act; project = ongoing work or plans; reference = where to find something" },
      title: str("Short title"),
      description: str("One-line summary"),
      content: str("The full note"),
    },
    ["type", "title", "description", "content"]
  ),
  delete_note: fn("delete_note", "Delete one of your memory notes that is wrong or no longer useful.", { id: str("Note id") }),
};

// Your life (life.js): tasks, reminders, habits, journal; all on this computer
const bool = (description) => ({ type: "BOOLEAN", description });
const LIFE_TOOLS = {
  add_task: fn(
    "add_task",
    "Add a task to the user's to-do list.",
    {
      title: str("What to do, short, e.g. 'Call the bank'"),
      due: str("Optional: when it's due: YYYY-MM-DD, YYYY-MM-DDTHH:MM, today, tomorrow or a weekday"),
      list: str("Optional list name, e.g. work, shopping, home (default: inbox)"),
      priority: { type: "STRING", enum: life.PRIORITIES, description: "Optional priority" },
      notes: str("Optional details"),
    },
    ["title"]
  ),
  list_tasks: fn(
    "list_tasks",
    "List the user's open tasks (and done ones if asked), soonest due first.",
    { list: str("Optional: only this list"), include_done: bool("Also show done tasks") },
    []
  ),
  update_task: fn(
    "update_task",
    "Change a task, or mark it done or not done.",
    {
      task: str("The task's id, or words from its title"),
      done: bool("true when it's done"),
      title: str("New title"),
      due: str("New due date (YYYY-MM-DD or YYYY-MM-DDTHH:MM), or empty to remove it"),
      list: str("Move to this list"),
      priority: { type: "STRING", enum: life.PRIORITIES, description: "New priority" },
      notes: str("New details"),
    },
    ["task"]
  ),
  delete_task: fn("delete_task", "Delete a task (when it's no longer needed, not when it's done).", { task: str("The task's id, or words from its title") }),
  set_reminder: fn(
    "set_reminder",
    "Remind the user of something at a time: a notification pops up on this computer (and you say it out loud in voice mode). Give either at or in_minutes.",
    {
      text: str("What to remind them of, e.g. 'Take the pizza out'"),
      at: str("When, as local time YYYY-MM-DDTHH:MM"),
      in_minutes: num("Or: in how many minutes from now"),
      repeat: { type: "STRING", enum: life.REPEATS, description: "Optional: repeat it (default none)" },
    },
    ["text"]
  ),
  list_reminders: fn("list_reminders", "List the reminders that are still to come.", {}, []),
  cancel_reminder: fn("cancel_reminder", "Cancel a reminder.", { reminder: str("The reminder's id, or words from its text") }),
  add_habit: fn("add_habit", "Start tracking a habit the user wants to build (e.g. Gym, Read 20 minutes, No sugar).", { name: str("The habit"), emoji: str("Optional: one emoji for it") }, ["name"]),
  log_habit: fn(
    "log_habit",
    "Mark a habit as done today (or on another day), or undo that. Use it when the user says they did it.",
    { habit: str("The habit's id or name"), done: bool("false to undo (default true)"), date: str("Optional: YYYY-MM-DD, default today") },
    ["habit"]
  ),
  list_habits: fn("list_habits", "The user's habits, whether each is done today, and their streaks.", {}, []),
  write_journal: fn(
    "write_journal",
    "Save a journal entry for the user: their day, thoughts or feelings, in their words or summarized with them. Only when they want it journaled.",
    { text: str("The entry"), mood: { type: "STRING", enum: life.MOODS, description: "Optional: how they feel" } },
    ["text"]
  ),
    read_journal: fn("read_journal", "Read the user's recent journal entries (only when they ask about them).", { days: num("How many days back (default 7)") }, []),
  daily_briefing: fn(
    "daily_briefing",
    "Everything for a daily briefing in one go: today's tasks and reminders, habits, follow-ups, and (when connected) calendar, weather and headlines. Use it when they ask what's on today or for a briefing.",
    {},
    []
  ),
  add_calendar_event: fn(
    "add_calendar_event",
    "Schedule an event on the user's calendar (works offline with the local calendar or syncs with Google).",
    {
      title: str("Title or summary of the event"),
      start: str("Start date/time (ISO 8601 e.g. 2026-10-06T15:00 or YYYY-MM-DD)"),
      end: str("Optional end date/time (ISO 8601)"),
      location: str("Optional location or link"),
      description: str("Optional agenda or details"),
    },
    ["title", "start"]
  ),
  list_calendar_events: fn(
    "list_calendar_events",
    "Check the user's upcoming calendar events (from local offline calendar or Google Calendar).",
    { from: str("Optional start date YYYY-MM-DD (default today)"), to: str("Optional end date YYYY-MM-DD") },
    []
  ),
  delete_calendar_event: fn(
    "delete_calendar_event",
    "Delete an event from the calendar.",
    { eventId: str("The event ID") },
    ["eventId"]
  ),
  start_focus: fn(
    "start_focus",
    "Start a focused work session or Pomodoro timer (gives audio/desktop alert when complete).",
    { minutes: num("Duration in minutes (e.g. 25, 45, 60)"), task: str("What you are working on") },
    ["minutes", "task"]
  ),
  check_focus: fn(
    "check_focus",
    "Check time remaining in the active focus session.",
    {},
    []
  ),
  stop_focus: fn(
    "stop_focus",
    "Stop or cancel the active focus session.",
    {},
    []
  ),
};

// Memory of earlier conversations (episodes.js); stored locally on this computer
const RECALL_TOOLS = {
  recall_conversations: fn(
    "recall_conversations",
    "Look back through your earlier conversations with the user: what you talked about, when, and how they were. Use it when they refer to something from before that isn't in this chat.",
    { query: str("What to look for, e.g. 'job interview', 'trip to Berlin', 'video ideas'") }
  ),
  resolve_follow_up: fn(
    "resolve_follow_up",
    "Mark one of your follow-ups as talked about, so you don't bring it up again.",
    { id: str("The follow-up's id") }
  ),
};

// The robot body on screen and its room (Settings → Robot). These only move the robot, so they answer at
// once, never ask, never show up as steps in the chat, and don't count toward the tool rounds of a reply (see
// gemini.streamChat). Every call is checked against the live room (src/js/room/ai.mjs): what doesn't exist or
// isn't allowed comes back as a sentence the AI can say ("I'm only allowed to look at the vase").
const ROBOT_TOOLS = {
  robot_mood: fn(
    "robot_mood",
    "Show a feeling on your robot body's face and posture, e.g. at the start of a turn. It stays until your mood changes.",
    { mood: { type: "STRING", enum: robot.MOODS, description: "The mood to show" } }
  ),
  robot_gesture: fn(
    "robot_gesture",
    "Make your robot body do one short move: nod, head_shake, tilt, wave, shrug, bounce, celebrate, look_around, lean_in, point_left, point_right, double_take, shy, wink, blow_kiss, facepalm, clap, thumbs_up, fist_pump, dance_groove, dance_spin, dance_robot, shiver, stretch, yawn, sneeze, hiccup, hug, high_five, bow, salute, big_shrug, chin_on_hand, scratch_head, big_wave, royal_wave, peek, hide, dizzy, whistle, drum_roll, flex.",
    { gesture: { type: "STRING", enum: robot.GESTURES, description: "The move to make" } }
  ),
  robot_go_to: fn(
    "robot_go_to",
    "Go somewhere in your room: a thing (by its name or id from the room description), a spot, 'home', 'you' (closer to the user), or a direction ('left', 'right', 'front', 'back', 'center').",
    { target: str("Where to go: a thing's name or id, a spot's name, 'home', 'you', or a direction"), gait: str("Optional: 'hover', 'walk', 'glide', 'hop' or 'zip'") },
    ["target"]
  ),
  robot_look_at: fn(
    "robot_look_at",
    "Look at something: 'you' (the user), 'camera', a thing (by name or id), a spot, or a direction ('left', 'right', 'up', 'down').",
    { target: str("What to look at") },
    ["target"]
  ),
  robot_use: fn(
    "robot_use",
    "Do something with a thing in your room: walk to it and use it as it allows (use/switch, touch, play, water, read, write, tidy, sit, rest…). Leave the action out to do what the thing is for.",
    { asset: str("The thing's name or id from the room description"), action: str("Optional: use, touch, play, water, read, write, tidy, sit, lean, rest, point, carry"), text: str("Optional words to put on it (a sign)") },
    ["asset"]
  ),
  robot_posture: fn(
    "robot_posture",
    "Change how you stand: 'stand', 'sit' (on a chair, sofa, pouf, bed or bench), 'lean' (on a desk or wall) or 'rest' (on your charging pad).",
    { posture: { type: "STRING", enum: ["stand", "sit", "lean", "rest"], description: "The posture" }, asset: str("Optional: what to sit or lean on (name or id)") },
    ["posture"]
  ),
  robot_route: fn(
    "robot_route",
    "Follow one of your room's routes.",
    { route: str("The route's name (leave out for the first one)"), mode: str("Optional: 'loop', 'ping_pong', 'random' or 'once'") }
  ),
};
// The 1.0 tools, still accepted for one release (src/js/room/ai.mjs maps them to the ones above)
const ALIAS_TOOLS = new Set(Object.keys(roomAI.ALIASES));

// Rearranging the room: a normal tool (it changes your room), gated by Settings → Robot → "AI may rearrange"
const ROOM_EDIT_TOOL = fn(
  "room_edit",
  "Rearrange your room: move, add, remove or recolor things. With 'Ask first' the user sees the changes and approves them.",
  {
    changes: {
      type: "ARRAY",
      description: "The changes, in order",
      items: {
        type: "OBJECT",
        properties: {
          op: { type: "STRING", enum: ["move", "add", "remove", "recolor"] },
          asset: str("The thing (name or id) to move, remove or recolor"),
          type: str("For add: a catalog id or name, e.g. 'pouf', 'lamp_floor'"),
          to: str("For move: a thing's name, a spot, or 'left', 'right', 'front', 'back', 'center'"),
          near: str("For add: next to which thing or spot"),
          c1: str("For recolor: the first color as #rrggbb"),
          c2: str("For recolor: the second color"),
          c3: str("For recolor: the third color"),
        },
        required: ["op"],
      },
    },
  },
  ["changes"]
);

const LIFE_NAMES = new Set(Object.keys(LIFE_TOOLS));

const isRobotTool = (name) => Object.hasOwn(ROBOT_TOOLS, name) || ALIAS_TOOLS.has(name);
const isChoreographyTool = () => false; // (1.0's choreography tools are aliases of the robot tools now)

// The robot tools are offered when the robot is on screen (the page says so)
// and Settings → Robot lets the AI move it, separately for voice and text.
function robotToolsOn(settings, { voice, robot: onScreen }) {
  const allowed = settings.robot?.aiGestures || {};
  return onScreen === true && (voice ? allowed.voice : allowed.chat) === true;
}

// Which of the AI switches (Settings → Robot → what the AI may do; robot.ai) each robot tool needs
const ROBOT_KIND = { robot_mood: "mood", robot_gesture: "gestures", robot_go_to: "move", robot_route: "move", robot_posture: "move", robot_look_at: "look", robot_use: "use" };
function robotAllowed(settings, name) {
  const [real] = roomAI.aliasCall(name, {});
  return settings.robot?.ai?.[ROBOT_KIND[real]] !== false;
}

// The room the robot is in now (settings.robot.room → the rooms store)
function liveRoom(settings) {
  try {
    const id = settings.robot?.room?.layoutId;
    return id ? rooms.get(id) : null;
  } catch {
    return null;
  }
}

// What a robot tool call shows: { mood }, { gesture }, { useProp }, { goTo }, or { lookAt }; throws when invalid
// A robot tool call → what the page does: { mood } | { gesture } | { room: a command for the behaviour engine }
// (and lookAt for the animator when it's a direction). settings: to find the live room and the AI switches.
function robotEvent(name, args = {}, settings = null) {
  const [real, a] = roomAI.aliasCall(name, args || {});
  if (real === "robot_mood") {
    if (robot.MOODS.includes(a.mood)) return { mood: a.mood };
    throw new Error(`Use one of these moods: ${robot.MOODS.join(", ")}.`);
  }
  if (real === "robot_gesture") {
    if (robot.GESTURES.includes(a.gesture)) return { gesture: a.gesture };
    throw new Error(`Use one of these gestures: ${robot.GESTURES.join(", ")}.`);
  }
  const s = settings || {};
  // Looking up or down needs no room
  if (real === "robot_look_at" && ["up", "down"].includes(String(a.target || "").toLowerCase())) return { lookAt: { target: String(a.target).toLowerCase() } };
  const res = roomAI.robotCommand(liveRoom(s), real, a, { ai: s.robot?.ai });
  if (!res.ok) throw new Error(res.error);
  const out = { room: res.command };
  // Directions and you/the camera: the animator's own look as well
  if (res.command.kind === "look" && ["you", "camera", "direction"].includes(res.command.target.kind)) out.lookAt = { target: res.command.target.kind === "you" ? "user" : res.command.target.kind === "camera" ? "audience" : res.command.target.dir };
  return out;
}

// options.voice: a spoken conversation, which also gets write_draft.
// options.robot: the robot body is on screen; options.nonBlocking: Gemini Live
// may keep talking while robot calls are answered ("behavior": "NON_BLOCKING").
// options.workspace: false leaves out the Google Drive, Calendar and Gmail tools
// (they only work once a Google account is connected; fewer tools also keep
// small local models focused and requests short).
// options.onAir: co-host mode; with "nothing private on camera" the tools that
// read your files, mail, calendar and memories are left out.
// options.live: Gemini Live (it searches the web by itself, so no web_search).
// withhold: it goes to a cloud AI and the person keeps their memories and notes from those (Settings → Privacy)
function declarations(settings, { voice = false, robot: onScreen = false, nonBlocking = false, workspace = true, onAir = false, live = false, withhold = false, source = "chat" } = {}) {
  const list = [];
  const hidden = onAir === true && settings.onAir?.hidePrivate !== false;
  if (hidden) workspace = false;

  if (workspace) {
    list.push(
      WORKSPACE_TOOLS.search_drive,
      WORKSPACE_TOOLS.read_drive_file,
      WORKSPACE_TOOLS.get_calendar_events,
      WORKSPACE_TOOLS.create_calendar_event,
      WORKSPACE_TOOLS.update_calendar_event,
      WORKSPACE_TOOLS.delete_calendar_event,
      WORKSPACE_TOOLS.search_gmail,
      WORKSPACE_TOOLS.read_gmail,
      WORKSPACE_TOOLS.draft_gmail,
      WORKSPACE_TOOLS.send_gmail,
      WORKSPACE_TOOLS.youtube_my_channel,
      WORKSPACE_TOOLS.youtube_video,
      WORKSPACE_TOOLS.youtube_comments,
      WORKSPACE_TOOLS.youtube_search,
      WORKSPACE_TOOLS.google_tasks,
      WORKSPACE_TOOLS.google_add_task,
      WORKSPACE_TOOLS.google_complete_task,
    );
  }
  list.push(WORKSPACE_TOOLS.get_news);
  // Connected apps (connectors/): weather, web, Wikipedia, Notion, Todoist, Home Assistant…
  list.push(...connectors.declarations(settings, { hidden, live }));

  if (settings.aiNotes?.enabled && !withhold) {
    list.push(NOTE_TOOLS.save_note, NOTE_TOOLS.delete_note);
  }
  if (settings.life?.enabled !== false && !hidden) list.push(...Object.values(LIFE_TOOLS));
  if (settings.companion?.recall !== false && !hidden && !withhold) {
    list.push(RECALL_TOOLS.recall_conversations);
    if (settings.companion?.followUps !== false) list.push(RECALL_TOOLS.resolve_follow_up);
  }
  if (voice) list.push(DRAFT_TOOL);
  if (!hidden) list.push(...whiteboardTools.declarations(settings, { source: voice ? "voice" : source, withhold }));
  if (robotToolsOn(settings, { voice, robot: onScreen })) {
    for (const tool of Object.values(ROBOT_TOOLS)) if (robotAllowed(settings, tool.name)) list.push(nonBlocking ? { ...tool, behavior: "NON_BLOCKING" } : tool);
    if ((settings.robot?.ai?.rearrange || "ask") !== "off" && !hidden) list.push(ROOM_EDIT_TOOL);
  }
  const seen = new Set();
  return list.filter((d) => d && !seen.has(d.name) && (seen.add(d.name), true));
}

// ---------- Your life (life.js) ----------
const timeOf = (ms) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dueText = (due) => (due ? ` (due ${due.replace("T", " ")})` : "");

// Everything for a briefing; the parts that need the internet only when connected
async function briefing(ctx) {
  const s = ctx.settings;
  const t = life.today();
  const out = {
    date: new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
    overdue: t.overdue.map((x) => ({ id: x.id, title: x.title, due: x.due })),
    dueToday: t.dueToday.map((x) => ({ id: x.id, title: x.title, due: x.due, priority: x.priority })),
    otherOpenTasks: t.open.length,
    remindersToday: t.reminders.map((r) => ({ text: r.text, at: timeOf(r.at) })),
    habits: t.habits.map((h) => ({ name: h.name, doneToday: h.today, streak: h.streak })),
    followUps: s.companion?.followUps === false ? [] : episodes.followUps().map((f) => f.text),
  };
  const extras = [];
  if (ctx.googleAccessToken) {
    extras.push(
      workspace
        .getCalendarEvents(ctx.googleAccessToken, 10)
        .then((events) => (out.calendar = events.filter((e) => String(e.start).slice(0, 10) <= life.dayOf()).map((e) => ({ summary: e.summary, start: e.start, end: e.end, location: e.location }))))
        .catch(() => (out.calendar = "couldn't be read"))
    );
  }
  if (s.life?.briefingNews !== false) {
    extras.push(news.getNews("").then((r) => (out.headlines = r.articles.slice(0, 5).map((a) => a.title))).catch(() => {}));
  }
  extras.push(connectors.briefing(ctx, out).catch(() => {}));
  await Promise.all(extras);
  return out;
}

async function runLife(name, args, ctx) {
  const report = (line) => ctx.onActivity?.(line);
  switch (name) {
    case "add_task": {
      const task = life.addTask(args);
      report(`Added a task: ${task.title}${dueText(task.due)}`);
      return { ok: true, task };
    }
    case "list_tasks":
      return { ok: true, tasks: life.listTasks({ list: args.list, includeDone: args.include_done === true }).slice(0, 50) };
    case "update_task": {
      const { task: ref, ...changes } = args;
      const task = life.updateTask(ref, changes);
      report(changes.done === true ? `Done: ${task.title}` : `Updated the task: ${task.title}`);
      return { ok: true, task };
    }
    case "delete_task": {
      const task = life.removeTask(args.task);
      report(`Deleted the task: ${task.title}`);
      return { ok: true };
    }
    case "set_reminder": {
      const r = life.addReminder({ text: args.text, at: args.at, inMinutes: args.in_minutes, repeat: args.repeat });
      report(`Reminder set for ${timeOf(r.at)}${r.repeat !== "none" ? ` (${r.repeat})` : ""}: ${r.text}`);
      return { ok: true, reminder: { ...r, when: timeOf(r.at) } };
    }
    case "list_reminders":
      return { ok: true, reminders: life.listReminders().slice(0, 30).map((r) => ({ ...r, when: timeOf(r.at) })) };
    case "cancel_reminder": {
      const r = life.removeReminder(args.reminder);
      report(`Cancelled the reminder: ${r.text}`);
      return { ok: true };
    }
    case "add_habit": {
      const h = life.addHabit(args);
      report(`Tracking a new habit: ${h.emoji} ${h.name}`);
      return { ok: true, habit: h };
    }
    case "log_habit": {
      const h = life.logHabit(args.habit, { date: args.date, done: args.done !== false });
      report(`${args.done === false ? "Undid" : "Logged"} ${h.emoji} ${h.name}${h.streak > 1 ? ` · ${h.streak}-day streak` : ""}`);
      return { ok: true, habit: { name: h.name, streak: h.streak } };
    }
    case "list_habits":
      return { ok: true, habits: life.listHabits().map((h) => ({ id: h.id, name: h.name, emoji: h.emoji, doneToday: h.today, streak: h.streak })) };
    case "write_journal": {
      const e = life.addEntry(args);
      report("Saved a journal entry");
      return { ok: true, id: e.id };
    }
    case "read_journal":
      return { ok: true, entries: life.listEntries({ days: args.days }).map((e) => ({ when: timeOf(e.at), mood: e.mood || undefined, text: e.text })) };
    case "daily_briefing":
      report("Put together your briefing");
      return { ok: true, briefing: await briefing(ctx) };
    case "add_calendar_event": {
      const ev = life.addCalendarEvent(args);
      report(`Scheduled calendar event: ${ev.title} on ${ev.start}`);
      return { ok: true, event: ev };
    }
    case "list_calendar_events": {
      const events = life.listCalendarEvents({ from: args.from, to: args.to });
      return { ok: true, events };
    }
    case "delete_calendar_event": {
      const res = life.deleteCalendarEvent(args.eventId);
      report("Deleted calendar event");
      return { ok: true, ...res };
    }
    case "start_focus": {
      const f = life.startFocus({ minutes: args.minutes, task: args.task });
      report(`Started ${f.minutes}-minute focus session on: ${f.task}`);
      return { ok: true, focus: f };
    }
    case "check_focus": {
      const f = life.checkFocus();
      return { ok: true, focus: f };
    }
    case "stop_focus": {
      const f = life.stopFocus();
      report("Stopped focus session");
      return { ok: true, focus: f };
    }
  }
  throw new Error(`Unknown tool ${name}.`);
}

// room_edit: "AI may rearrange" off → refused; "ask" → the user sees the changes and approves them; "allowed" →
// applied. The page is told the room changed (and can undo it).
async function roomEdit(args, ctx) {
  const mode = ctx.settings.robot?.ai?.rearrange || "ask";
  if (mode === "off") return { error: "The user doesn't let you rearrange the room." };
  const room = liveRoom(ctx.settings);
  if (!room) return { error: "Your room isn't loaded yet." };
  const changes = (Array.isArray(args?.changes) ? args.changes : []).map((c) => ({ ...c, colors: c?.colors || (c?.c1 || c?.c2 || c?.c3 ? { c1: c.c1, c2: c.c2, c3: c.c3 } : undefined) }));
  const result = roomAI.applyEdit(room, changes, { strict: true });
  if (result.errors.length) return { error: result.errors.join(" ") };
  if (mode === "ask") {
    // The proposed room is shown on screen while the user decides (nothing is saved until they apply it)
    ctx.onRobot?.({ roomPreview: { room: result.room } });
    let ok = false;
    try {
      ok = await ctx.confirm?.(`Rearrange the room: ${result.done.join(", ")}?`, result.done.join("\n"));
    } finally {
      ctx.onRobot?.({ roomPreview: { end: true } });
    }
    if (!ok) return { error: "The user said no to these changes." };
  }
  const saved = rooms.save(room.id, result.room);
  ctx.onRobot?.({ roomChanged: { id: saved.id, done: result.words } });
  ctx.onActivity?.(`Room: ${result.done.join(", ")}`);
  return { ok: true, done: result.done };
}

// Runs one tool call. ctx: { settings, googleAccessToken, confirm(summary, details) → Promise<boolean>,
// onActivity(text), onDraft(draft), onRobot({ mood } | { gesture }) }.
// Always returns an object for the model; errors are reported, not thrown.
async function run(name, args, ctx) {
  // The robot moves at once and quietly: no confirmation, no activity line
  if (isRobotTool(name)) {
    try {
      if (!robotAllowed(ctx.settings, name)) throw new Error("The user doesn't let you use that part of your body. Leave it be.");
      ctx.onRobot?.(robotEvent(name, args, ctx.settings));
      return { ok: true };
    } catch (err) {
      return { error: err.message };
    }
  }
  if (name === "room_edit") return roomEdit(args, ctx);
  // Gmail and Calendar changes follow "Confirm workspace actions"
  const confirmWorkspace = ctx.settings.aiControl?.confirmTools !== false;
  const hiddenOnAir = ctx.onAir === true && ctx.settings.onAir?.hidePrivate !== false;
  try {
    // 1. Memory notes
    if (name === "save_note" || name === "delete_note") {
      if (!ctx.settings.aiNotes?.enabled) throw new Error("Memory notes are turned off.");
      if (ctx.withhold) throw new Error("Memory notes aren't shared with cloud AIs right now.");
      if (name === "delete_note") {
        notes.remove(args.id);
        ctx.onActivity?.("Removed a memory note");
        return { ok: true };
      }
      const known = Boolean(args.id) && notes.list().some((n) => n.id === args.id);
      const note = notes.save(known ? args : { ...args, id: undefined });
      ctx.onActivity?.(`${known ? "Updated" : "Saved"} a memory note: ${note.title}`);
      return { ok: true, id: note.id };
    }

    // Tasks, reminders, habits, journal, calendar, focus
    if (LIFE_NAMES.has(name)) {
      if (hiddenOnAir) throw new Error("Personal life tools are hidden while on camera.");
      if (
        name === "delete_calendar_event" &&
        ctx.googleAccessToken &&
        !life.listCalendarEvents().some((e) => e.id === args.eventId)
      ) {
        // Not a local calendar event ID: route to Google Calendar deletion below (with confirmation)
      } else {
        return await runLife(name, args, ctx);
      }
    }

    // Whiteboard tools
    if (whiteboardTools.isWhiteboardTool(name)) {
      if (!whiteboardTools.permitted(ctx.settings, { source: ctx.source || "chat" })) throw new Error("The whiteboard is switched off for this in Settings → Robot → Whiteboard.");
      return await whiteboardTools.run(name, args, ctx);
    }

    // Connected apps
    if (connectors.find(name)) return await connectors.run(name, args, ctx);

    // Earlier conversations
    if (name === "recall_conversations") {
      if (ctx.settings.companion?.recall === false || hiddenOnAir || ctx.withhold) throw new Error("Remembering conversations is turned off.");
      const found = episodes.search(args.query);
      ctx.onActivity?.(`Remembered ${found.length ? `${found.length} earlier conversation${found.length === 1 ? "" : "s"}` : "nothing about that"}`);
      return { ok: true, conversations: found };
    }
    if (name === "resolve_follow_up") {
      if (hiddenOnAir || ctx.withhold) throw new Error("Follow-ups aren't available in this session.");
      return episodes.resolve(args.id);
    }

    // Drafts (voice conversations)
    if (name === "write_draft") {
      const content = String(args.content || "").trim();
      if (!content) throw new Error("The draft is empty.");
      const draft = {
        id: crypto.randomUUID(),
        title: String(args.title || "Draft").replace(/\s+/g, " ").trim().slice(0, 120) || "Draft",
        kind: DRAFT_KINDS.includes(args.kind) ? args.kind : "other",
        content: content.slice(0, 50000),
        at: Date.now(),
      };
      ctx.onDraft?.(draft);
      return { ok: true, note: "It's in the drafts panel now, where they can read and copy it." };
    }

    // Live News
    if (name === "get_news") {
      const q = args.query || "";
      ctx.onActivity?.(`Fetching news headlines${q ? ` for "${q}"` : ""}`);
      const result = await news.getNews(q);
      ctx.onActivity?.(`Found ${result.articles.length} news stories`);
      return { ok: true, ...result };
    }

    // 5. Google Workspace tools (require user's Google token)
    const token = ctx.googleAccessToken;

    if (name === "search_drive") {
      ctx.onActivity?.(`Searching Google Drive for "${args.query}"`);
      const files = await workspace.searchDrive(token, args.query);
      ctx.onActivity?.(`Found ${files.length} Drive files`);
      return { ok: true, files };
    }

    if (name === "read_drive_file") {
      ctx.onActivity?.(`Reading Google Drive file`);
      const fileData = await workspace.readDriveFile(token, args.fileId);
      ctx.onActivity?.(`Read file: ${fileData.name}`);
      return { ok: true, file: fileData };
    }

    if (name === "get_calendar_events") {
      ctx.onActivity?.(args.from || args.to ? `Checking your calendar${args.from ? ` from ${args.from}` : ""}${args.to ? ` to ${args.to}` : ""}` : "Checking upcoming Google Calendar schedule");
      const events = await workspace.getCalendarEvents(token, args.maxResults || 10, { from: args.from, to: args.to });
      ctx.onActivity?.(`Found ${events.length} calendar events`);
      return { ok: true, events };
    }

    if (name === "search_gmail") {
      ctx.onActivity?.(`Searching Gmail for "${args.query}"`);
      const messages = await workspace.searchGmail(token, args.query);
      ctx.onActivity?.(`Found ${messages.length} email threads`);
      return { ok: true, messages };
    }

    if (name === "read_gmail") {
      const m = await workspace.readGmail(token, args.id);
      ctx.onActivity?.(`Read the email "${m.subject}"`);
      return { ok: true, message: m };
    }

    if (name === "draft_gmail") {
      const d = await workspace.draftGmail(token, args);
      ctx.onActivity?.(`Saved a draft in Gmail to ${args.to}`);
      return { ok: true, draft: d };
    }

    if (name === "youtube_my_channel") {
      ctx.onActivity?.("Checking your YouTube channel");
      return { ok: true, ...(await workspace.youtubeMyChannel(token)) };
    }
    if (name === "youtube_video") {
      ctx.onActivity?.("Looking at a YouTube video");
      return { ok: true, video: await workspace.youtubeVideo(token, args.video) };
    }
    if (name === "youtube_comments") {
      ctx.onActivity?.("Reading YouTube comments");
      return { ok: true, comments: await workspace.youtubeComments(token, args.video, args.max) };
    }
    if (name === "youtube_search") {
      ctx.onActivity?.(`Searching YouTube for "${args.query}"`);
      return { ok: true, results: await workspace.youtubeSearch(token, args.query, args.type) };
    }

    if (name === "google_tasks") {
      ctx.onActivity?.("Checking Google Tasks");
      return { ok: true, lists: await workspace.googleTasks(token, { showCompleted: args.show_completed === true }) };
    }
    if (name === "google_add_task") {
      const t = await workspace.googleAddTask(token, args);
      ctx.onActivity?.(`Added to Google Tasks: ${t.title}`);
      return { ok: true, task: t };
    }
    if (name === "google_complete_task") {
      const t = await workspace.googleCompleteTask(token, args);
      ctx.onActivity?.(`Done in Google Tasks: ${t.title}`);
      return { ok: true, task: t };
    }

    if (name === "update_calendar_event" || name === "delete_calendar_event") {
      const del = name === "delete_calendar_event";
      const summaryText = del ? "Delete an event from Google Calendar" : `Change the calendar event${args.summary ? ` to "${args.summary}"` : ""}${args.start ? ` (starts ${args.start})` : ""}`;
      if (confirmWorkspace && !(await ctx.confirm(summaryText, { type: "calendar", ...args }))) {
        ctx.onActivity?.(`You declined: ${summaryText}`);
        return { error: "The user declined this change." };
      }
      const result = del ? await workspace.deleteCalendarEvent(token, args.eventId) : await workspace.updateCalendarEvent(token, args);
      ctx.onActivity?.(del ? "Deleted a calendar event" : `Changed the calendar event ${result.summary || ""}`.trim());
      return { ok: true, event: result };
    }

    // 6. Gmail and Calendar changes (confirmed unless turned off)
    if (name === "create_calendar_event") {
      const summaryText = `Schedule "${args.summary}" on Google Calendar on ${args.start}`;
      if (confirmWorkspace) {
        const allowed = await ctx.confirm(summaryText, {
          type: "calendar",
          summary: args.summary,
          start: args.start,
          end: args.end,
          location: args.location,
        });
        if (!allowed) {
          ctx.onActivity?.("Declined scheduling calendar event");
          return { error: "The user declined adding this event to their calendar." };
        }
      }
      ctx.onActivity?.(`Scheduling "${args.summary}" on Google Calendar`);
      const event = await workspace.createCalendarEvent(token, args);
      ctx.onActivity?.(`Scheduled event on Google Calendar: ${event.summary}`);
      return { ok: true, event };
    }

    if (name === "send_gmail") {
      const summaryText = `Send email to ${args.to} with subject "${args.subject}"`;
      if (confirmWorkspace) {
        const allowed = await ctx.confirm(summaryText, {
          type: "gmail",
          to: args.to,
          subject: args.subject,
          body: args.body,
        });
        if (!allowed) {
          ctx.onActivity?.("Declined sending email");
          return { error: "The user declined sending this email." };
        }
      }
      ctx.onActivity?.(`Sending email to ${args.to}`);
      const res = await workspace.sendGmail(token, args);
      ctx.onActivity?.(`Sent email to ${args.to}`);
      return { ok: true, result: res };
    }

    throw new Error(`Unknown tool ${name}.`);
  } catch (err) {
    if (!err.declined) ctx.onActivity?.(`Couldn't complete ${name.replace(/_/g, " ")}: ${err.message}`);
    return { error: err.message };
  }
}

module.exports = { declarations, run, isRobotTool, isChoreographyTool, robotEvent, robotAllowed, briefing, liveRoom, ROBOT_TOOLS };
