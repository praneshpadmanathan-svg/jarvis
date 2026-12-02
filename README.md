# J.A.R.V.I.S.

Voice-first desktop assistant. Full-screen HUD, hold-to-talk, task management.

## Run

```bash
node server.js
```

Then open <http://localhost:4173>.

**Use `localhost`, not `file://`.** Both the microphone and screen capture need a
secure context, which `file://` is not. Opening `index.html` straight off disk
gives you the HUD and typed commands, but no voice and no vision.

## Commands

| Say / type | Does |
|---|---|
| `add finish the chem lab by Thursday` | New task with a due date |
| `remind me to call mom tomorrow` | New task |
| `what do I have` | Speaks the open list |
| `done chem lab` | Completes by fuzzy match |
| `delete chem lab` | Removes it |
| `look at my screen` | Describes what's on screen |
| `read my screen and add the assignments` | Pulls tasks off the screen |

Hold **Space** to talk (ignored while typing). **F** toggles fullscreen.

## Intelligence

The regex parser handles everything in the table above — instantly, offline,
free. Anything it can't parse, plus every vision request, escalates to the
Claude Code CLI in headless mode, which runs on your existing Claude
subscription: no API key, no per-token billing.

That escalation is optional. Without the CLI the app runs regex-only and says
so in the HUD (`BRAIN: LOCAL`). To enable it:

```bash
npm install -g @anthropic-ai/claude-code
```

Claude Code is invoked with `--allowed-tools Read,Glob,Grep` — read-only. A
misheard sentence cannot write files or run shell commands.

## The wall

`wall.html` is a personal start page — live feeds, a task screenshot slot, and a
drawn backdrop. Set it as your browser homepage.

Feeds come from `/api/feed?src=<group>` (`biology`, `premed`, `tennis`,
`tennis_news`, `fun`). The browser cannot fetch YouTube or ESPN directly —
neither sends `Access-Control-Allow-Origin` — so `api/feed.js` fetches them
server-side, where CORS does not apply. It runs as a Vercel function in
production and inside `server.js` locally, from the same file.

Two things worth knowing before editing it:

- **Sources are a keyed allowlist**, never a caller-supplied URL. An endpoint
  that fetches whatever it is handed is an open proxy anyone can point at
  internal addresses.
- **Mixed-topic channels are filtered.** Crash Course and Professor Dave cover
  history and engineering too, so pulling their feeds wholesale put "Medieval
  Poland" in the biology panel. `ON_TOPIC` lists the channels trusted wholesale;
  everything else has to match `TOPIC_RE`.

If a feed cannot be reached the panel renders plain source links instead, so the
page still works with no server at all.

The backdrop is drawn on a canvas — an original helix and drifting cells, no
downloaded artwork. The task slot accepts drag, paste, or click, downscales the
image, and keeps it in `localStorage` on that device only.

## The desk

`desk.html` is an Apple-style dashboard for the computer you sit at: a
briefing, inbox, reminders, timer, weather, calendar and Classroom due dates,
with a chat bar at the bottom. Run `node server.js` and open
<http://localhost:4173/desk.html>.

- **Chat** (press `/` or `Ctrl+K`): "add essay by Friday, call grandma and buy
  grips" becomes three reminders; "10 minute timer for reading" starts the timer.
  Simple commands run instantly offline; anything open-ended goes to Claude,
  which can break a messy request into clean to-dos.
- **Back at your desk:** after five quiet minutes, the next keypress or mouse
  move counts as sitting down again. The page refreshes and Claude re-reads your inbox.
- **Reminders** are the same list the HUD uses (`store.js`), so either page sees
  the other's changes.

Settings live in `desk.config.json` (gitignored; copy `desk.config.example.json`):
your name, location for weather, the Classroom calendar's secret iCal link, and
your school's email domain so school mail gets tagged.

The inbox and briefing need the Claude Code CLI signed in with the Gmail
connector. The briefing call may use only Gmail's read tools; every write
tool is denied, because the model is reading email from strangers. Without the
CLI, everything else still works and the summary is written locally.

## Deploying

The HUD is static, so it hosts anywhere — this repo deploys to Vercel as-is with
no build step (see `vercel.json`).

**What works on the hosted version:** the full HUD, the atom, hold-to-talk voice,
the regex parser, and tasks in `localStorage`.

**What does not:** `/api/parse` and `/api/vision`. Both shell out to the Claude
Code CLI running on *your* machine under *your* subscription — there is no CLI
and no subscription on a serverless host, so the hosted build reports
`BRAIN: LOCAL` and screen vision is unavailable. It degrades quietly rather than
erroring: `/api/status` 404s and the parser stays on regex.

Run `node server.js` locally for the full thing.

## Architecture

```
input (voice | typed)
  → stt.js      audio → transcript          [sealed seam]
  → parser.js   transcript → intent object  [sealed seam]
  → router.js   intent → handler
  → handlers/*  do the thing, return a spoken string
  → tts.js      speak it
```

Three files are sealed seams — the only places that know their implementation,
each replaceable without touching anything else:

- **`stt.js`** — `webkitSpeechRecognition` today, Groq Whisper in Phase 2.
- **`parser.js`** — regex + Claude Code today; swap the body wholesale later.
- **`screen.js`** — `getDisplayMedia` today, native Tauri capture in Phase 2.

Adding a capability means adding one handler and one router line. `handlers/vision.js`
was added exactly that way.

`store.js` is async-shaped over `localStorage` so Supabase can replace it in
Phase 1 without touching call sites.

## Known limits

- Chrome forces its own picker for the first screen capture and gives no way to
  preselect a monitor. Once picked, the stream is held open and later grabs are
  silent. Phase 2's native capture removes this.
- `webkitSpeechRecognition` is Google-key-backed and will not survive into the
  Tauri webview — hence the seam.
- The backdrop video is ~16 MB. Swap `bg.mp4` for any loop you prefer;
  `poster.jpg` is the poster/fallback.

## Credits

- Backdrop loop and `poster.jpg` (a frame from it): [Pexels](https://www.pexels.com) (free licence, no attribution required).
