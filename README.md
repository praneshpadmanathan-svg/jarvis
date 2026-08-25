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
  `wallpaper.jpg` is the poster/fallback.

## Credits

- Backdrop loop: [Pexels](https://www.pexels.com) (free licence, no attribution required).
- `wallpaper.jpg` is the user's own desktop wallpaper, by Mikael Gustafsson. Local use only.
