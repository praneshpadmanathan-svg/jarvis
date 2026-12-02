// SEALED SEAM — the only file that knows how transcripts become intents.
// Phase 0: regex. Phase 1: this body is replaced with a Claude Haiku
// tool-use call. Nothing else in the codebase may parse text; call
// window.JARVIS.parser.parse(transcript) and dispatch the result.
//
// Exposed contract: async parse(transcript) -> intent object, never throws.
//   { action: "add_task"|"list_tasks"|"complete_task"|"delete_task"|"unknown",
//     params: {...}, raw: "<original transcript>" }
window.JARVIS = window.JARVIS || {};

(function () {
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  function toISODate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function resolveWeekday(base, name) {
    const target = WEEKDAYS.indexOf(name.toLowerCase());
    if (target === -1) return null;
    const d = new Date(base);
    const diff = (target - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + diff);
    return d;
  }

  // Pulls a trailing due-date phrase ("by thursday", "tomorrow", "tonight")
  // out of `text`, returning the cleaned title plus an ISO date or null.
  function extractDue(text, now) {
    let working = text;

    let m = working.match(/\btonight\b/i);
    if (m) {
      const due = toISODate(now);
      working = (working.slice(0, m.index) + working.slice(m.index + m[0].length)).trim();
      return { text: working, due };
    }

    m = working.match(/\btomorrow\b/i);
    if (m) {
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      const due = toISODate(d);
      working = (working.slice(0, m.index) + working.slice(m.index + m[0].length)).trim();
      return { text: working, due };
    }

    m = working.match(/\bby\s+(.+)$/i);
    if (m) {
      const rest = m[1].trim();
      const weekdayMatch = rest.match(/^([a-z]+)/i);
      let resolved = null;
      if (weekdayMatch && WEEKDAYS.includes(weekdayMatch[1].toLowerCase())) {
        resolved = resolveWeekday(now, weekdayMatch[1]);
      } else {
        const parsed = new Date(rest);
        if (!isNaN(parsed.getTime())) resolved = parsed;
      }
      if (resolved) {
        const due = toISODate(resolved);
        working = working.slice(0, m.index).trim();
        return { text: working, due };
      }
    }

    return { text: working, due: null };
  }

  function parseSync(transcript) {
    const raw = transcript;
    const t = (transcript || '').trim();
    if (!t) return { action: 'unknown', params: {}, raw };

    let m = t.match(/^(?:add|remind me to|new task)\s+(.+)$/i);
    if (m) {
      const { text, due } = extractDue(m[1].trim(), new Date());
      if (!text) return { action: 'unknown', params: {}, raw };
      return { action: 'add_task', params: { title: text, due }, raw };
    }

    m = t.match(/^(?:done|complete|finish)\s+(.+)$/i);
    if (m) {
      return { action: 'complete_task', params: { title: m[1].trim() }, raw };
    }

    m = t.match(/^(?:delete|remove)\s+(.+)$/i);
    if (m) {
      return { action: 'delete_task', params: { title: m[1].trim() }, raw };
    }

    if (/^(what do i have|what'?s? on my list|list( my)? tasks|list|tasks|what)\b/i.test(t)) {
      return { action: 'list_tasks', params: {}, raw };
    }

    return { action: 'unknown', params: {}, raw };
  }

  // --- vision commands ---------------------------------------------------
  // "look at my screen", "what's on screen", "read my screen and add the
  // assignments" — routed to the vision handler rather than the task handler.
  const VISION_RE = /\b(?:look at|check|read|what'?s on|whats on|scan)\b[^.]*\b(?:screen|monitor|display|desktop)\b/i;

  function visionIntent(t, raw) {
    const wantsTasks = /\b(add|create|make|pull|extract|import)\b/i.test(t)
      && /\b(task|assignment|homework|due|todo|to-do|list)\b/i.test(t);
    return {
      action: wantsTasks ? 'screen_to_tasks' : 'look_at_screen',
      params: { question: t },
      raw,
    };
  }

  // --- Claude Code fallback ----------------------------------------------
  // Only reached when the regex above returns `unknown`, which is the
  // cost-control fast path: common phrasings never leave the machine.
  let bridgeUp = null; // null = unknown, true/false once probed

  async function bridgeAvailable() {
    if (bridgeUp !== null) return bridgeUp;
    try {
      const res = await fetch('/api/status');
      const data = await res.json();
      bridgeUp = !!data.available;
    } catch {
      bridgeUp = false;
    }
    return bridgeUp;
  }

  const VALID = ['add_task', 'list_tasks', 'complete_task', 'delete_task', 'answer'];

  async function parseViaClaude(transcript, raw) {
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript }),
      });
      const data = await res.json();
      if (!data.available || !data.text) return null;

      // The model is told to return bare JSON, but tolerate a code fence.
      const m = data.text.match(/\{[\s\S]*\}/);
      if (!m) return null;
      const parsed = JSON.parse(m[0]);
      if (!VALID.includes(parsed.action)) return null;
      return { action: parsed.action, params: parsed.params || {}, raw };
    } catch {
      return null;
    }
  }

  async function parse(transcript) {
    const raw = transcript;
    try {
      const t = (transcript || '').trim();

      if (VISION_RE.test(t)) return visionIntent(t, raw);

      const local = parseSync(transcript);
      if (local.action !== 'unknown') return local;

      if (await bridgeAvailable()) {
        const remote = await parseViaClaude(t, raw);
        if (remote) return remote;
      }
      return local;
    } catch (err) {
      console.error('Parser error', err);
      return { action: 'unknown', params: {}, raw };
    }
  }

  // parseLocal: regex only, never leaves the machine (the desk uses it for
  // instant commands and sends everything else straight to Moorthy).
  window.JARVIS.parser = { parse, parseLocal: parseSync };
})();
