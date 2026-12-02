// Music control for the desk, Windows only: no Spotify login, no Premium.
//
// Play/pause, next and previous are the Windows media keys, exactly as if the
// keyboard's own keys were pressed, so they reach Spotify's desktop app (or
// whichever app Windows last gave media control). "Now playing" comes from the
// Spotify window's title, which reads "Artist - Song" while a song plays and
// just "Spotify Premium" / "Spotify Free" while paused.
//
// One hidden PowerShell stays open and takes one command per line, so a
// status check costs milliseconds instead of a new PowerShell each time.

const { spawn } = require('child_process');

const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -Name Keys -Namespace DeskMedia -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);'
function Press([byte]$vk) { [DeskMedia.Keys]::keybd_event($vk, 0, 0, [UIntPtr]::Zero); [DeskMedia.Keys]::keybd_event($vk, 0, 2, [UIntPtr]::Zero) }
while ($true) {
  $cmd = [Console]::In.ReadLine()
  if ($cmd -eq $null) { break }
  $out = 'ok'
  switch ($cmd) {
    'playpause' { Press 0xB3 }
    'next'      { Press 0xB0 }
    'prev'      { Press 0xB1 }
    'open'      { Start-Process 'spotify:' }
    'status' {
      $procs = @(Get-Process Spotify)
      $title = ($procs | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle
      $out = (@{ running = ($procs.Count -gt 0); title = [string]$title } | ConvertTo-Json -Compress)
    }
    default { $out = 'unknown' }
  }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
`;

let ps = null;
let buf = '';
const waiting = [];

function start() {
  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
  buf = '';
  ps.stdout.setEncoding('utf8');
  ps.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      const w = waiting.shift();
      if (w) { clearTimeout(w.timer); w.resolve(line); }
    }
  });
  const reset = () => {
    ps = null;
    while (waiting.length) { const w = waiting.shift(); clearTimeout(w.timer); w.resolve(null); }
  };
  ps.on('exit', reset);
  ps.on('error', reset);
}

// Commands run one at a time, in order; null means PowerShell didn't answer.
function run(cmd) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  if (!ps) start();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const i = waiting.findIndex((w) => w.timer === timer);
      if (i >= 0) waiting.splice(i, 1);
      resolve(null);
      if (ps) { ps.kill(); ps = null; } // stuck: start fresh next time
    }, 6000);
    waiting.push({ resolve, timer });
    try { ps.stdin.write(`${cmd}\n`); } catch { clearTimeout(timer); resolve(null); }
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastTrack = null;

async function status() {
  if (process.platform !== 'win32') return { available: false };
  const line = await run('status');
  let s;
  try { s = JSON.parse(line); } catch { return { available: true, error: 'no answer' }; }
  const title = String(s.title || '').trim();
  const idle = !title || /^spotify(\s+(premium|free))?$/i.test(title);
  let track = null;
  if (!idle) {
    const cut = title.indexOf(' - ');
    track = cut > 0 ? { artist: title.slice(0, cut), title: title.slice(cut + 3) } : { artist: '', title };
    lastTrack = track;
  }
  return {
    available: true,
    running: !!s.running,
    // A minimised-to-tray Spotify has no window title, so its state is unknown.
    playing: !!s.running && !!title && !idle,
    known: !!s.running && !!title,
    track: track || (s.running ? lastTrack : null),
  };
}

async function control(action) {
  if (!['play', 'pause', 'playpause', 'next', 'prev', 'open'].includes(action)) return { error: 'unknown action' };
  let s = await status();
  if (!s.available) return s;
  if (action === 'open') {
    if (!s.running) await run('open');
    await sleep(1500);
    return status();
  }
  if (!s.running && (action === 'play' || action === 'playpause')) {
    // Start Spotify, give it a moment, then resume where it left off.
    await run('open');
    for (let i = 0; i < 10 && !(s = await status()).known; i++) await sleep(800);
    await run('playpause');
  } else if (action === 'play') {
    if (!s.playing) await run('playpause');
  } else if (action === 'pause') {
    if (s.playing || !s.known) await run('playpause');
  } else {
    await run(action);
  }
  await sleep(action === 'next' || action === 'prev' ? 900 : 450); // let the window title catch up
  return status();
}

module.exports = { status, control };
