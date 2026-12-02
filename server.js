// Local bridge. Serves the app and, when the Claude Code CLI is installed,
// answers the two things the regex parser can't do: open-ended commands and
// looking at the screen.
//
//   node server.js      →  http://localhost:4173
//
// Uses the Claude Code CLI in headless mode, which runs on your existing
// Claude subscription — no API key and no per-token billing. Tools are
// restricted to read-only; this process never lets a spoken sentence write
// files or run shell commands.
//
// If the CLI isn't installed the endpoints return {available:false} and the
// app falls back to the regex parser. Nothing breaks.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const desk = require('./lib/desk.js');

const ROOT = __dirname;
const PORT = process.env.PORT || 4173;
const MODEL = process.env.JARVIS_MODEL || 'haiku';
const CLAUDE_TIMEOUT = 60000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

// Read-only tool surface. No Write/Edit/Bash — a misheard sentence must never
// be able to modify anything.
const ALLOWED_TOOLS = 'Read,Glob,Grep';
// Denied on every call, whatever the user's own settings allow.
const ALWAYS_DENY = ['Bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task'];

let cliPath = null;
let cliChecked = false;

function findCli() {
  if (cliChecked) return cliPath;
  cliChecked = true;
  const names = process.platform === 'win32' ? ['claude.cmd', 'claude.exe', 'claude'] : ['claude'];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  dirs.push(path.join(os.homedir(), 'AppData', 'Roaming', 'npm'));
  dirs.push(path.join(os.homedir(), '.local', 'bin'));
  for (const dir of dirs) {
    for (const name of names) {
      const p = path.join(dir, name);
      try {
        if (fs.existsSync(p)) { cliPath = p; return cliPath; }
      } catch { /* unreadable dir, keep looking */ }
    }
  }
  return null;
}

// The prompt goes in on stdin, never as an argument: Windows caps a command
// line at ~8k characters through cmd.exe (which a claude.cmd shim needs), and a
// briefing prompt carrying the task list blows straight past that.
function runClaude(prompt, opts = {}) {
  const {
    tools = ALLOWED_TOOLS,
    disallow = [],
    timeout = CLAUDE_TIMEOUT,
    model = MODEL,
    strictMcp = false,
    systemFile = null, // replaces Claude Code's default (coding) system prompt
    onDelta = null,    // stream text as it is written
  } = opts;
  return new Promise((resolve) => {
    const bin = findCli();
    if (!bin) {
      resolve({ available: false, error: 'Claude Code CLI not found on PATH.' });
      return;
    }
    // --permission-mode default overrides any permissive mode in the user's own
    // settings: headless, anything that would prompt is simply denied.
    const args = ['-p', '--model', model, '--permission-mode', 'default'];
    if (tools) args.push('--allowed-tools', tools);
    const deny = [...ALWAYS_DENY, ...disallow];
    if (deny.length) args.push('--disallowed-tools', deny.join(','));
    if (strictMcp) args.push('--strict-mcp-config');
    if (systemFile) args.push('--system-prompt-file', `"${systemFile}"`);
    if (onDelta) args.push('--output-format', 'stream-json', '--verbose', '--include-partial-messages');

    const isShim = /\.(cmd|bat)$/i.test(bin);
    let child;
    try {
      child = spawn(isShim ? `"${bin}"` : bin, args, { shell: isShim, windowsHide: true });
    } catch (err) {
      resolve({ available: true, error: err.message });
      return;
    }
    let out = '';
    let errText = '';
    let streamed = '';
    let line = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', (d) => {
      if (!onDelta) { out += d; return; }
      // stream-json: one event per line. Text arrives as content_block_delta.
      line += d;
      let i;
      while ((i = line.indexOf('\n')) >= 0) {
        const l = line.slice(0, i); line = line.slice(i + 1);
        let ev; try { ev = JSON.parse(l); } catch { continue; }
        const delta = ev.type === 'stream_event' && ev.event && ev.event.delta;
        if (delta && delta.type === 'text_delta') { streamed += delta.text; onDelta(delta.text); }
        else if (ev.type === 'result' && typeof ev.result === 'string') out = ev.result;
      }
    });
    child.stderr.on('data', (d) => { errText += d; });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ available: true, error: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) {
        resolve({ available: true, error: (errText || `exit ${code}`).trim().slice(0, 400) });
        return;
      }
      resolve({ available: true, text: (out || streamed).trim() });
    });
    child.stdin.end(prompt);
  });
}

function readBody(req, limit = 24 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

// Intent extraction. The model must answer with one JSON object; the caller
// tolerates it failing and falls back to the regex parser.
function intentPrompt(transcript) {
  const today = new Date().toISOString().slice(0, 10);
  return [
    'You convert a spoken command for a task assistant into one JSON object.',
    `Today is ${today}.`,
    'Reply with ONLY the JSON object, no prose and no code fence.',
    'Shape: {"action":"add_task"|"list_tasks"|"complete_task"|"delete_task"|"answer"|"unknown","params":{}}',
    'add_task params: {"title":string,"due":"YYYY-MM-DD"|null}',
    'complete_task / delete_task params: {"title":string}',
    'list_tasks params: {}',
    'answer params: {"text":string} — use this for general questions, keep text under 40 words.',
    '',
    `Command: ${JSON.stringify(transcript)}`,
  ].join('\n');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // Same handler Vercel runs in production, so the wall behaves identically
  // here and on the deployed site.
  if (req.method === 'GET' && url.pathname === '/api/feed') {
    try {
      await require('./api/feed.js')({ query: { src: url.searchParams.get('src') } }, res);
    } catch (err) {
      json(res, 500, { ok: false, error: err.message });
    }
    return;
  }

  // The desk dashboard (desk.html). Logic lives in lib/desk.js; it borrows runClaude.
  if (url.pathname.startsWith('/api/desk/')) {
    try {
      await desk.handle(req, res, url, { runClaude, readBody, json, cliAvailable: () => !!findCli() });
    } catch (err) {
      json(res, 500, { error: err.message });
    }
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/status') {
    json(res, 200, { available: !!findCli(), model: MODEL, tools: ALLOWED_TOOLS });
    return;
  }

  // Open-ended command → intent object.
  if (req.method === 'POST' && url.pathname === '/api/parse') {
    try {
      const { transcript } = JSON.parse(await readBody(req));
      if (!transcript) { json(res, 400, { error: 'no transcript' }); return; }
      const out = await runClaude(intentPrompt(transcript));
      json(res, 200, out);
    } catch (err) {
      json(res, 500, { error: err.message });
    }
    return;
  }

  // Screen frame → answer. The PNG is written to a temp file because the CLI
  // reads images from disk; it is deleted immediately afterwards.
  if (req.method === 'POST' && url.pathname === '/api/vision') {
    let file = null;
    try {
      const { image, question } = JSON.parse(await readBody(req));
      if (!image) { json(res, 400, { error: 'no image' }); return; }
      const b64 = image.replace(/^data:image\/\w+;base64,/, '');
      file = path.join(os.tmpdir(), `jarvis-screen-${Date.now()}.png`);
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));

      const q = (question || 'Describe what is on this screen.').slice(0, 500);
      const prompt = [
        `Read the image at ${file}.`,
        `Answer this about it: ${q}`,
        'Reply in at most 40 words, plain prose, no markdown. It will be read aloud.',
      ].join('\n');

      const out = await runClaude(prompt);
      json(res, 200, out);
    } catch (err) {
      json(res, 500, { error: err.message });
    } finally {
      if (file) { try { fs.unlinkSync(file); } catch { /* already gone */ } }
    }
    return;
  }

  // ---- static files ----
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404).end('not found'); return; }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';

    // Range support so the backdrop video can seek/stream properly.
    const range = req.headers.range;
    if (range && type === 'video/mp4') {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      const start = m && m[1] ? parseInt(m[1], 10) : 0;
      const end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(PORT, () => {
  const cli = findCli();
  console.log(`J.A.R.V.I.S. serving ${ROOT}`);
  console.log(`  http://localhost:${PORT}`);
  console.log(`  http://localhost:${PORT}/desk.html   ← the desk dashboard`);
  console.log(cli ? `  Claude Code: ${cli} (model: ${MODEL}, tools: ${ALLOWED_TOOLS})`
                  : '  Claude Code: not installed — regex parser only.');
});
