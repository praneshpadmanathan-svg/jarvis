// Moorthy — the Apple-style desk dashboard. Shares tasks with the HUD through
// store.js, reuses parser.js for instant offline commands, and goes to Claude
// (via server.js → lib/desk.js) for the briefing and anything open-ended.
//
// Rendering rule: anything that came from email or from the model is set with
// textContent. Nothing here builds HTML out of data.
(function () {
  const store = window.JARVIS.store;
  const parser = window.JARVIS.parser;
  const $ = (id) => document.getElementById(id);

  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } },
  };

  let config = { name: '', brain: false, classroom: false };
  let dueItems = []; // Classroom events, next 14 days
  // Bump BRIEF_V when the briefing rules change so old cached briefings are dropped.
  const BRIEF_V = 4;
  let briefData = ((b) => (b && b.v === BRIEF_V ? b : null))(LS.get('desk.brief', null));

  // ---------------------------------------------------------------- helpers
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function svg(markup) {
    // Static, author-written icons only — never data.
    const t = document.createElement('template');
    t.innerHTML = markup.trim();
    return t.content.firstChild;
  }
  const ICON = {
    x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m4 7.5 8 6 8-6"/></svg>',
    cap: '<svg viewBox="0 0 24 24"><path d="M2.5 9 12 4.5 21.5 9 12 13.5Z"/><path d="M6.5 11v4.5c1.6 1.6 3.4 2.4 5.5 2.4s3.9-.8 5.5-2.4V11"/></svg>',
    bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  };

  function isoDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseISODate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function dayDiff(dateStr) {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.round((parseISODate(dateStr) - t) / 86400000);
  }
  function friendlyDue(dateStr) {
    const n = dayDiff(dateStr);
    if (n < -1) return { text: `${parseISODate(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · Overdue`, cls: 'overdue' };
    if (n === -1) return { text: 'Yesterday', cls: 'overdue' };
    if (n === 0) return { text: 'Today', cls: 'today' };
    if (n === 1) return { text: 'Tomorrow', cls: '' };
    if (n < 7) return { text: parseISODate(dateStr).toLocaleDateString(undefined, { weekday: 'long' }), cls: '' };
    return { text: parseISODate(dateStr).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }), cls: '' };
  }
  function relTime(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return 'Just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function mailTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const y = new Date(today); y.setDate(y.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    if (today - d < 6 * 86400000) return d.toLocaleDateString(undefined, { weekday: 'long' });
    return d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', year: '2-digit' });
  }

  let toastTimer = null;
  function toast(text, { icon = 'bell', action, onAction, ms = 4200 } = {}) {
    const t = $('toast');
    t.replaceChildren();
    const ico = el('span', 't-ico');
    ico.appendChild(svg(ICON[icon] || ICON.bell));
    t.append(ico, el('span', '', text));
    if (action) {
      const b = el('button', '', action);
      b.onclick = () => { onAction && onAction(); t.hidden = true; };
      t.appendChild(b);
    }
    t.hidden = false;
    t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------------------------------------------------------------- header
  function renderHeader() {
    const now = new Date();
    $('today').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const h = now.getHours();
    const part = h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    $('greeting').textContent = config.name ? `${part}, ${config.name}` : part;
  }

  function renderStatus() {
    const s = $('brainStatus');
    s.classList.toggle('on', !!config.brain);
    s.classList.toggle('off', !config.brain);
    s.querySelector('.label').textContent = config.brain ? 'Claude' : 'Offline';
    s.title = config.brain
      ? 'Moorthy is running on your Claude subscription through Claude Code: briefings, inbox and chat are on.'
      : 'Claude Code is not installed, so the to-do list, timers and simple commands work but the briefing and inbox are off.';
  }

  // ---------------------------------------------------------------- calendar
  function renderCalendar() {
    const now = new Date();
    $('calMonth').textContent = now.toLocaleDateString(undefined, { month: 'long' });
    const g = $('calGrid');
    g.replaceChildren();
    ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach((d) => g.appendChild(el('div', 'dow', d)));
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const start = new Date(first); start.setDate(1 - first.getDay());
    const dueDays = new Set(dueItems.map((d) => d.date));
    const cells = Math.ceil((first.getDay() + new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()) / 7) * 7;
    for (let i = 0; i < cells; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const c = el('div', 'd');
      if (d.getMonth() !== now.getMonth()) c.classList.add('muted');
      else if (d.getDay() === 0 || d.getDay() === 6) c.classList.add('weekend');
      if (d.toDateString() === now.toDateString()) c.classList.add('today');
      if (dueDays.has(isoDate(d))) c.classList.add('has');
      c.appendChild(el('span', '', String(d.getDate())));
      g.appendChild(c);
    }
  }

  // ---------------------------------------------------------------- weather
  const WX = {
    0: ['Clear', 'sun'], 1: ['Mostly Clear', 'sun'], 2: ['Partly Cloudy', 'partly'], 3: ['Cloudy', 'cloud'],
    45: ['Fog', 'cloud'], 48: ['Fog', 'cloud'], 51: ['Drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Drizzle', 'rain'],
    61: ['Light Rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy Rain', 'rain'], 66: ['Freezing Rain', 'rain'], 67: ['Freezing Rain', 'rain'],
    71: ['Light Snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy Snow', 'snow'], 77: ['Snow', 'snow'],
    80: ['Showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy Showers', 'rain'], 85: ['Snow Showers', 'snow'], 86: ['Snow Showers', 'snow'],
    95: ['Thunderstorms', 'storm'], 96: ['Thunderstorms', 'storm'], 99: ['Thunderstorms', 'storm'],
  };
  const WX_ICON = {
    sun: '<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="6.5" fill="#ffd60a"/><g stroke="#ffd60a" stroke-width="2.4" stroke-linecap="round"><path d="M16 3v3M16 26v3M3 16h3M26 16h3M6.8 6.8l2.1 2.1M23.1 23.1l2.1 2.1M6.8 25.2l2.1-2.1M23.1 8.9l2.1-2.1"/></g></svg>',
    moon: '<svg viewBox="0 0 32 32"><path d="M21 5a11 11 0 1 0 6 19.5A12 12 0 0 1 21 5Z" fill="#fff"/></svg>',
    partly: '<svg viewBox="0 0 32 32"><circle cx="12" cy="11" r="5.5" fill="#ffd60a"/><path d="M10 26a6 6 0 0 1 1-11.9A7.5 7.5 0 0 1 25.5 17 4.5 4.5 0 0 1 24.5 26Z" fill="#fff"/></svg>',
    cloud: '<svg viewBox="0 0 32 32"><path d="M9 25a6.5 6.5 0 0 1 .6-13A8 8 0 0 1 25 14.5 5.3 5.3 0 0 1 24 25Z" fill="#fff"/></svg>',
    rain: '<svg viewBox="0 0 32 32"><path d="M9 20a6 6 0 0 1 .6-12A7.5 7.5 0 0 1 24 10a5 5 0 0 1-1 10Z" fill="#fff"/><g stroke="#7fd0ff" stroke-width="2.2" stroke-linecap="round"><path d="M11 23l-1.5 4M16.5 23 15 27M22 23l-1.5 4"/></g></svg>',
    snow: '<svg viewBox="0 0 32 32"><path d="M9 20a6 6 0 0 1 .6-12A7.5 7.5 0 0 1 24 10a5 5 0 0 1-1 10Z" fill="#fff"/><g fill="#fff"><circle cx="11" cy="25" r="1.4"/><circle cx="16" cy="27" r="1.4"/><circle cx="21" cy="25" r="1.4"/></g></svg>',
    storm: '<svg viewBox="0 0 32 32"><path d="M9 19a6 6 0 0 1 .6-12A7.5 7.5 0 0 1 24 9a5 5 0 0 1-1 10Z" fill="#fff"/><path d="M17 18l-4 6h4l-2 5 6-8h-4l2-3Z" fill="#ffd60a"/></svg>',
  };

  async function loadWeather() {
    let lat = config.latitude, lon = config.longitude;
    if (lat == null || lon == null) {
      const cached = LS.get('desk.loc', null);
      if (cached) ({ lat, lon } = cached);
    }
    if (lat == null || lon == null) {
      try {
        const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { timeout: 8000, maximumAge: 3600e3 }));
        lat = +pos.coords.latitude.toFixed(2); lon = +pos.coords.longitude.toFixed(2);
        LS.set('desk.loc', { lat, lon });
      } catch {
        $('wxCond').textContent = 'Set your location';
        $('wxHL').textContent = 'Add latitude/longitude to desk.config.json';
        return;
      }
    }
    if (config.city) $('wxCity').firstChild.textContent = `${config.city} `;
    const units = config.units === 'c' ? 'celsius' : 'fahrenheit';
    const key = `${lat},${lon},${units}`;
    // Draw the last good reading straight away, so a slow or offline start
    // never leaves the card blank.
    const last = LS.get('desk.wx', null);
    if (last && last.key === key && !wxShown) drawWeather(last.d);
    clearTimeout(wxRetry);
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1&temperature_unit=${units}`;
      const ctl = new AbortController();
      const kill = setTimeout(() => ctl.abort(), 10000);
      let d;
      try {
        const r = await fetch(u, { signal: ctl.signal, cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        d = await r.json();
      } finally { clearTimeout(kill); }
      if (!d || !d.current || !d.daily) throw new Error('bad weather payload');
      drawWeather(d);
      wxFails = 0;
      LS.set('desk.wx', { key, d, at: Date.now() });
    } catch {
      // At login the page often opens before Wi-Fi is up: retry soon, then back off.
      wxFails++;
      wxRetry = setTimeout(loadWeather, Math.min(30e3 * 2 ** (wxFails - 1), 10 * 60e3));
      if (!wxShown) { $('wxCond').textContent = 'Connecting…'; $('wxHL').textContent = ''; }
    }
  }
  let wxShown = false, wxFails = 0, wxRetry = 0;
  function drawWeather(d) {
    const [cond, kind] = WX[d.current.weather_code] || ['—', 'cloud'];
    const day = d.current.is_day === 1;
    $('wxTemp').textContent = `${Math.round(d.current.temperature_2m)}°`;
    $('wxCond').textContent = cond;
    $('wxHL').textContent = `H:${Math.round(d.daily.temperature_2m_max[0])}°  L:${Math.round(d.daily.temperature_2m_min[0])}°`;
    const w = $('weather');
    w.classList.remove('night', 'cloudy', 'rain');
    if (!day) w.classList.add('night');
    else if (kind === 'cloud' || kind === 'snow') w.classList.add('cloudy');
    else if (kind === 'rain' || kind === 'storm') w.classList.add('rain');
    const icon = !day && (kind === 'sun' || kind === 'partly') ? 'moon' : kind;
    $('wxIcon').replaceChildren(svg(WX_ICON[icon]));
    wxShown = true;
  }

  // ---------------------------------------------------------------- reminders
  let showDone = false;

  async function renderReminders() {
    const all = await store.getTasks();
    const open = all.filter((t) => !t.completed);
    const done = all.filter((t) => t.completed);
    $('remCount').textContent = String(open.length);
    const list = $('remList');
    list.replaceChildren();

    if (!open.length && !(showDone && done.length)) {
      const e = el('li', 'rem-empty');
      e.style.display = 'block';
      e.appendChild(el('strong', '', 'All Done'));
      e.appendChild(document.createTextNode('Type below, or just tell Moorthy.'));
      list.appendChild(e);
    }
    for (const t of [...open, ...(showDone ? done : [])]) list.appendChild(reminderRow(t));

    const tog = $('remDoneToggle');
    tog.hidden = done.length === 0;
    tog.textContent = showDone ? 'Hide Completed' : `Show Completed (${done.length})`;
    refreshChips();
  }

  function reminderRow(t) {
    const li = el('li', `${t.completed ? 'done' : ''}${tidying.has(t.id) ? ' tidying' : ''}`);
    const c = el('button', 'check');
    c.setAttribute('aria-label', t.completed ? `Mark "${t.title}" not done` : `Complete "${t.title}"`);
    c.onclick = async () => {
      if (t.completed) {
        await store.setCompleted(t.id, false);
        renderReminders();
        return;
      }
      li.classList.add('done');
      await store.setCompleted(t.id, true);
      setTimeout(() => { li.classList.add('leaving'); setTimeout(renderReminders, 340); }, 700);
    };
    const body = el('div', '');
    body.appendChild(el('span', 'r-title', t.title));
    if (t.due) {
      const f = friendlyDue(t.due);
      body.appendChild(el('span', `r-sub ${t.completed ? '' : f.cls}`, f.text));
    }
    const del = el('button', 'r-del');
    del.setAttribute('aria-label', `Delete "${t.title}"`);
    del.appendChild(svg(ICON.x));
    del.onclick = async () => {
      li.classList.add('leaving');
      await store.deleteTask(t.id);
      setTimeout(renderReminders, 300);
    };
    li.append(c, body, del);
    return li;
  }

  $('remDoneToggle').onclick = () => { showDone = !showDone; renderReminders(); };
  $('remNew').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('remInput').value.trim();
    if (!v) return;
    $('remInput').value = '';
    // Show it at once (the parser catches "essay by friday"), then let Moorthy
    // clean it up and swap the tidy version in.
    const intent = parser.parseLocal(`add ${v}`);
    const p = intent.action === 'add_task' ? intent.params : { title: v, due: null };
    const raw = await store.addTask({ title: capitalise(p.title), due: p.due || null });
    if (config.brain) tidying.add(raw.id);
    renderReminders();
    if (config.brain) tidyTask(raw, v);
  });

  // Ask Moorthy for the cleaned-up to-do(s) and replace the raw one, unless
  // it was finished or deleted in the meantime.
  const tidying = new Set();
  async function tidyTask(raw, typed) {
    try {
      const r = await (await fetch('/api/desk/tidy', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: typed }),
      })).json();
      const still = (await store.getTasks()).find((t) => t.id === raw.id && !t.completed);
      if (!still || !r.items || !r.items.length) return;
      const same = r.items.length === 1 && r.items[0].title === raw.title && (r.items[0].due || null) === (raw.due || null);
      if (same) return;
      await store.deleteTask(raw.id);
      for (const it of r.items) await store.addTask({ title: it.title, due: it.due || null });
    } catch (err) {
      console.warn('tidy:', err);
    } finally {
      tidying.delete(raw.id);
      renderReminders();
    }
  }

  function capitalise(s) { s = String(s || '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); }

  // ---------------------------------------------------------------- timer
  const CIRC = 2 * Math.PI * 52;
  let timer = LS.get('desk.timer', { total: 300, endAt: null, pausedLeft: null, label: 'Timer' });
  let tick = null;

  function timeLeft() {
    if (timer.endAt) return Math.max(0, (timer.endAt - Date.now()) / 1000);
    if (timer.pausedLeft != null) return timer.pausedLeft;
    return timer.total;
  }
  function fmt(sec) {
    sec = Math.ceil(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function renderTimer() {
    const left = timeLeft();
    const running = !!timer.endAt;
    const paused = !running && timer.pausedLeft != null;
    $('tTime').textContent = fmt(left);
    $('tLabel').textContent = running || paused ? timer.label : 'Timer';
    $('ringBar').style.strokeDasharray = String(CIRC);
    $('ringBar').style.strokeDashoffset = String(CIRC * (1 - left / timer.total));
    const w = $('timer');
    w.classList.toggle('running', running || paused);
    const st = $('tStart');
    st.textContent = running ? 'Pause' : paused ? 'Resume' : 'Start';
    st.className = `round ${running ? 'pause' : 'start'}`;
    $('tCancel').disabled = !(running || paused);
    document.querySelectorAll('#presets button').forEach((b) => b.classList.toggle('on', +b.dataset.m * 60 === timer.total));
    renderFocusTimer(left, running, paused);
    if (running && left <= 0) finishTimer();
  }
  function saveTimer() { LS.set('desk.timer', timer); }
  function startTimer(seconds, label) {
    if (seconds) timer = { total: seconds, endAt: null, pausedLeft: null, label: label || 'Timer' };
    const left = timer.pausedLeft != null ? timer.pausedLeft : timer.total;
    timer.endAt = Date.now() + left * 1000;
    timer.pausedLeft = null;
    saveTimer();
    clearInterval(tick);
    tick = setInterval(renderTimer, 250);
    renderTimer();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }
  function pauseTimer() {
    timer.pausedLeft = timeLeft();
    timer.endAt = null;
    saveTimer(); clearInterval(tick); renderTimer();
  }
  function cancelTimer() {
    timer.endAt = null; timer.pausedLeft = null; timer.label = 'Timer';
    saveTimer(); clearInterval(tick);
    $('timer').classList.remove('ringing');
    $('fRingWrap').classList.remove('ringing');
    renderTimer();
  }
  function finishTimer() {
    const label = timer.label;
    cancelTimer();
    $('timer').classList.add('ringing');
    $('fRingWrap').classList.add('ringing');
    setBare(false); // in focus mode, bring the timer back into view
    chime();
    toast(`${label === 'Timer' ? 'Timer' : label} is done`, {
      icon: 'bell', action: 'Stop', onAction: () => $('timer').classList.remove('ringing'), ms: 0,
    });
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Timer done', { body: label === 'Timer' ? 'Time is up.' : label, silent: true }); } catch { /* ignore */ }
    }
    setTimeout(() => { $('timer').classList.remove('ringing'); $('fRingWrap').classList.remove('ringing'); }, 12000);
  }
  function chime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const notes = [880, 1108.73, 1318.51];
      for (let r = 0; r < 3; r++) {
        notes.forEach((f, i) => {
          const t0 = ctx.currentTime + r * 0.9 + i * 0.14;
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = f;
          g.gain.setValueAtTime(0, t0);
          g.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.7);
          o.connect(g).connect(ctx.destination);
          o.start(t0); o.stop(t0 + 0.75);
        });
      }
    } catch { /* no audio */ }
  }
  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    timer = { total: +b.dataset.m * 60, endAt: null, pausedLeft: null, label: 'Timer' };
    saveTimer(); renderTimer();
  });
  $('tStart').onclick = () => (timer.endAt ? pauseTimer() : startTimer());
  $('tCancel').onclick = cancelTimer;

  // ---------------------------------------------------------------- music
  // Spotify on this PC, through server.js → lib/media.js (Windows media keys).
  // No account link: play/pause/next/previous and the song in Spotify's title bar.
  let music = null;
  let musicBusy = false;
  let lastSong = '';
  const MUSIC_LABEL = { play: 'Playing', pause: 'Paused', playpause: 'Play / pause', next: 'Next song', prev: 'Previous song', open: 'Opened Spotify' };

  function renderMusic() {
    const s = music;
    const show = !!(s && s.available && !s.error);
    $('np').hidden = !show;
    $('fMusic').hidden = !show;
    if (!show) return;
    const t = s.track;
    const title = s.running && t ? t.title : 'Spotify';
    const artist = !s.running ? 'Not open' : t ? t.artist : s.known ? 'Paused' : 'Playing in the background';
    for (const [box, ti, ar] of [['np', 'npTitle', 'npArtist'], ['fMusic', 'fTitle', 'fArtist']]) {
      const b = $(box);
      b.classList.toggle('playing', !!s.playing);
      b.classList.toggle('off', !s.running);
      b.classList.toggle('paused', !!s.running && s.known && !s.playing);
      $(ti).textContent = title;
      $(ar).textContent = artist;
      b.title = s.running && t ? `${t.title} — ${t.artist}` : '';
    }
    const song = `${title}|${artist}`;
    if (lastSong && song !== lastSong) {
      for (const id of ['npTitle', 'fTitle']) { const n = $(id); n.classList.remove('fresh'); void n.offsetWidth; n.classList.add('fresh'); }
    }
    lastSong = song;
  }
  async function loadMusic() {
    if (musicBusy) return;
    try { music = await (await fetch('/api/desk/media', { cache: 'no-store' })).json(); } catch { music = null; }
    renderMusic();
  }
  async function mediaControl(action) {
    const r = await fetch('/api/desk/media', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
    });
    const s = await r.json();
    if (s && s.available && !s.error) { music = s; renderMusic(); }
    return s;
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-media]');
    if (!b || musicBusy) return;
    let action = b.dataset.media;
    // Ask for the state we want, not a blind toggle, whenever we know where it is.
    if (action === 'playpause' && music) {
      if (!music.running) action = 'play';
      else if (music.known) action = music.playing ? 'pause' : 'play';
    }
    if ((action === 'play' || action === 'pause') && music && music.running) {
      music = { ...music, playing: action === 'play', known: true }; // instant feedback
      renderMusic();
    }
    musicBusy = true;
    document.querySelectorAll('.np, .f-music').forEach((n) => n.classList.add('busy'));
    try { await mediaControl(action); } catch { /* server away: the next poll tidies up */ } finally {
      musicBusy = false;
      document.querySelectorAll('.np, .f-music').forEach((n) => n.classList.remove('busy'));
      b.blur();
    }
  });

  // "pause the music", "next song", "what's playing": instant, no Claude call.
  function mediaFrom(text) {
    const t = text.toLowerCase().replace(/[’]/g, "'").replace(/[.!?\s]+$/, '')
      .replace(/^(?:hey\s+)?(?:moorthy[,\s]+)?(?:please\s+|can you\s+|could you\s+)*/, '').replace(/\s+please$/, '').trim();
    const what = '(?:\\s+(?:the\\s+|my\\s+|this\\s+)?(?:music|song|track|spotify|playback|tunes?|it))';
    if (new RegExp(`^(?:pause|stop|mute)${what}?$|^turn\\s+off${what}$|^turn${what}\\s+off$`).test(t)) return 'pause';
    if (new RegExp(`^(?:play|resume|unpause)${what}?$|^(?:continue|start|turn\\s+on)${what}$|^turn${what}\\s+on$`).test(t)) return 'play';
    if (/^(?:next|skip)(?:\s+(?:the\s+|this\s+)?(?:song|track|one|it))?$|^(?:play|go\s+to)\s+(?:the\s+)?next\s+(?:song|track|one)$/.test(t)) return 'next';
    if (/^(?:previous|prev)(?:\s+(?:song|track|one))?$|^(?:last|go\s+back\s+(?:a|one))\s+(?:song|track)$|^(?:play|go\s+(?:back\s+)?to)\s+(?:the\s+)?(?:previous|last)\s+(?:song|track|one)$/.test(t)) return 'prev';
    if (/^(?:what(?:'s|\s+is)\s+(?:playing|this\s+song|the\s+song|on)|what\s+song\s+is\s+(?:this|playing|on)|now\s+playing)$/.test(t)) return 'now';
    return null;
  }
  async function musicReply(action) {
    let s;
    try { s = action === 'now' ? (await loadMusic(), music) : await mediaControl(action); } catch { s = null; }
    if (!s || !s.available) return { reply: 'Music control works on the desk computer, while the desk server is running.', acts: [] };
    const t = s.track;
    const song = t ? `“${t.title}”${t.artist ? ` by ${t.artist}` : ''}` : '';
    if (!s.running) return { reply: action !== 'play' ? 'Spotify isn’t open.' : 'I couldn’t start Spotify.', acts: [] };
    let reply;
    if (action === 'now') reply = s.playing && song ? `${song}.` : song ? `Paused on ${song}.` : 'Nothing is playing right now.';
    else if (action === 'pause') reply = 'Paused.';
    else if (action === 'play') reply = song ? `Playing ${song}.` : 'Playing.';
    else reply = song ? `Now playing ${song}.` : action === 'next' ? 'Skipped.' : 'Went back a song.';
    return { reply, acts: action === 'now' ? [] : [{ kind: 'music', text: MUSIC_LABEL[action] }] };
  }

  // ---------------------------------------------------------------- focus mode
  // Just the living wallpaper, a big timer and the music. H hides even those.
  let focusOn = false;
  let stillTimer = null;
  const fFocus = $('focus');

  function renderFocusTimer(left, running, paused) {
    $('fTime').textContent = fmt(left);
    $('fLabel').textContent = running ? (timer.label === 'Timer' ? 'Focus' : timer.label) : paused ? 'Paused' : 'Focus';
    $('fBar').style.strokeDasharray = String(CIRC);
    $('fBar').style.strokeDashoffset = String(CIRC * (1 - left / timer.total));
    fFocus.classList.toggle('running', running);
    fFocus.classList.toggle('paused', paused);
    $('fStart').textContent = running ? 'Pause' : paused ? 'Resume' : 'Start';
    $('fCancel').disabled = !(running || paused);
    document.querySelectorAll('#fPresets button').forEach((b) => b.classList.toggle('on', +b.dataset.m * 60 === timer.total));
  }
  function setBare(on) {
    if (!focusOn) on = false;
    document.body.classList.toggle('bare', on);
    document.body.classList.remove('still');
    clearTimeout(stillTimer);
    if (on) stillTimer = setTimeout(() => document.body.classList.add('still'), 2500);
  }
  function enterFocus() {
    if (focusOn) return;
    focusOn = true;
    $('convo').hidden = true;
    if (document.activeElement) document.activeElement.blur();
    fFocus.hidden = false;
    document.body.classList.add('focus');
    renderTimer();
    loadMusic();
    // Full screen hides the browser too; Esc (which leaves full screen) leaves focus.
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
  }
  function exitFocus() {
    if (!focusOn) return;
    focusOn = false;
    setBare(false);
    document.body.classList.remove('focus');
    fFocus.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  $('focusBtn').onclick = enterFocus;
  $('fExit').onclick = exitFocus;
  $('fHide').onclick = () => {
    setBare(true);
    toast('Just the background. Click anywhere or press H to bring the controls back.', { icon: 'check', ms: 2800 });
  };
  $('fStart').onclick = () => (timer.endAt ? pauseTimer() : startTimer());
  $('fCancel').onclick = cancelTimer;
  $('fPresets').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    timer = { total: +b.dataset.m * 60, endAt: null, pausedLeft: null, label: 'Focus' };
    saveTimer(); renderTimer();
  });
  // In "just the background", any click brings the controls back.
  fFocus.addEventListener('click', (e) => {
    if (document.body.classList.contains('bare')) { e.stopPropagation(); setBare(false); return; }
    if (e.target.closest('button')) e.target.closest('button').blur();
  }, true);
  fFocus.addEventListener('mousemove', () => {
    if (!document.body.classList.contains('bare')) return;
    document.body.classList.remove('still');
    clearTimeout(stillTimer);
    stillTimer = setTimeout(() => document.body.classList.add('still'), 2500);
  });
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement || !focusOn) return;
    // Esc left full screen: step back one level, like Esc does when windowed.
    if (document.body.classList.contains('bare')) setBare(false); else exitFocus();
  });
  document.addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA/.test(document.activeElement.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (!focusOn) { if (k === 'f') { e.preventDefault(); enterFocus(); } return; }
    e.stopImmediatePropagation();
    if (k === 'escape') { if (document.body.classList.contains('bare')) setBare(false); else exitFocus(); }
    else if (k === 'h') setBare(!document.body.classList.contains('bare'));
    else if (k === ' ' || k === 'spacebar') { e.preventDefault(); timer.endAt ? pauseTimer() : startTimer(); }
    else if (k === 'f') exitFocus();
  }, true);

  // ---------------------------------------------------------------- classroom
  async function loadClassroom() {
    const list = $('dueList');
    try {
      const r = await (await fetch('/api/desk/classroom')).json();
      if (!r.configured) {
        config.classroom = false;
        list.replaceChildren(emptyState(ICON.cap, 'Connecting Classroom', 'The Desk extension reads your Classroom To-do in Chrome. Open Classroom once, or restart Chrome to load ', 'school-mail-extension'));
        return;
      }
      config.classroom = true;
      const now = new Date(); now.setHours(0, 0, 0, 0);
      const horizon = new Date(now); horizon.setDate(horizon.getDate() + 14);
      if (r.source === 'chrome') {
        // Read from the Classroom To-do page by the extension: dated work in
        // the next two weeks, plus anything recently missing.
        dueItems = (r.items || []).filter((d) => d.date).map((d) => {
          const start = new Date(`${d.date}T00:00`);
          if (d.time) {
            const m = d.time.match(/(\d{1,2}):(\d{2})\s?([AP]M)/i);
            if (m) start.setHours((+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0), +m[2]);
          }
          return { title: d.title, course: d.course, start, allDay: !d.time, date: d.date, missing: !!d.missing, link: d.link };
        }).filter((x) => x.missing || (x.start >= now && x.start < horizon))
          .sort((a, b) => (b.missing - a.missing) || (a.start - b.start));
        renderCalendar(); renderDue(); refreshChips();
        return;
      }
      if (!r.ics) throw new Error(r.error || 'no feed');
      // One calendar per class; its name (X-WR-CALNAME) is the course.
      dueItems = (r.all || [r.ics]).flatMap((text) => {
        const comp = new ICAL.Component(ICAL.parse(text));
        const calName = String(comp.getFirstPropertyValue('x-wr-calname') || '').slice(0, 60);
        return comp.getAllSubcomponents('vevent').map((v) => {
          const ev = new ICAL.Event(v);
          const start = ev.startDate ? ev.startDate.toJSDate() : null;
          return start && {
            title: ev.summary || 'Untitled',
            course: calName || (ev.description || '').split('\n')[0].slice(0, 60),
            start,
            allDay: ev.startDate.isDate,
            date: isoDate(start),
          };
        });
      }).filter((x) => x && x.start >= now && x.start < horizon).sort((a, b) => a.start - b.start);
      renderCalendar();
      renderDue();
      refreshChips();
    } catch (err) {
      list.replaceChildren(emptyState(ICON.cap, 'Classroom unavailable', String(err.message || err)));
    }
  }
  const COURSE_COLORS = ['var(--green)', 'var(--blue)', 'var(--orange)', 'var(--purple)', 'var(--pink)', 'var(--teal)', 'var(--indigo)'];
  function courseColor(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COURSE_COLORS[h % COURSE_COLORS.length]; }
  function renderDue() {
    const list = $('dueList');
    list.replaceChildren();
    if (!dueItems.length) {
      list.appendChild(emptyState(ICON.cap, 'Nothing due', 'No Classroom work in the next two weeks.'));
      return;
    }
    for (const d of dueItems.slice(0, 8)) {
      const li = el('li');
      const bar = el('span', 'due-bar');
      bar.style.background = d.missing ? 'var(--red)' : courseColor(d.course || d.title);
      const b = el('div');
      b.appendChild(el('div', 'due-title', d.title));
      const f = friendlyDue(d.date);
      const time = d.allDay ? '' : ` · ${d.start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
      const when = d.missing
        ? `Missing · due ${parseISODate(d.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
        : `${f.text}${time}`;
      b.appendChild(el('div', `due-sub ${d.missing || dayDiff(d.date) <= 1 ? 'soon' : ''}`, `${when}${d.course ? ` · ${d.course}` : ''}`));
      if (d.link && /^https:\/\/classroom\.google\.com\//.test(d.link)) {
        const a = el('a', 'due-link');
        a.href = d.link; a.target = '_blank'; a.rel = 'noopener';
        a.append(bar, b);
        li.appendChild(a);
      } else {
        li.append(bar, b);
      }
      list.appendChild(li);
    }
  }

  function emptyState(icon, title, text, code) {
    const w = el('li', 'empty');
    const i = el('span', 'e-icon'); i.appendChild(svg(icon));
    w.append(i, el('strong', '', title));
    const p = el('span', '', text);
    if (code) p.appendChild(el('code', '', code));
    w.appendChild(p);
    return w;
  }

  // ---------------------------------------------------------------- mail
  let mailFilter = LS.get('desk.mailFilter', 'all');
  $('mailSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    mailFilter = b.dataset.f;
    LS.set('desk.mailFilter', mailFilter);
    renderMail();
  });
  const AVATAR = [
    'linear-gradient(180deg,#a5abb9,#858a97)', 'linear-gradient(180deg,#6cb6ff,#2f7cf6)', 'linear-gradient(180deg,#ffb86b,#ff8a3d)',
    'linear-gradient(180deg,#c58bf2,#9a5ae0)', 'linear-gradient(180deg,#6fdc8c,#30b25a)', 'linear-gradient(180deg,#ff8aa1,#f24f6c)',
  ];
  function initials(name) {
    const parts = String(name || '?').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/);
    return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  // School mail arrives from school-mail-extension/ via the server, separately
  // from Claude, so the School tab works even when Claude is off.
  let school = { connected: false, items: [], unread: 0 };
  async function loadSchool() {
    try {
      school = await (await fetch('/api/desk/school')).json();
    } catch {
      school = { connected: false, items: [], unread: 0 };
    }
    renderMail();
    refreshChips();
  }

  function renderMail(loading) {
    document.querySelectorAll('#mailSeg button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.f === mailFilter)));
    const list = $('mailList');
    list.replaceChildren();

    const schoolItems = school.connected ? school.items : [];
    if (mailFilter === 'school' && !school.connected) {
      list.appendChild(emptyState(ICON.cap, 'Connect school mail',
        config.schoolDomain
          ? 'Load the Desk · School Mail extension in Chrome and stay signed in to your school account. Folder: '
          : 'Set schoolDomain in desk.config.json, then load the extension from ',
        'school-mail-extension'));
      return;
    }
    if (mailFilter !== 'school' && !config.brain && !(mailFilter === 'all' && schoolItems.length)) {
      list.appendChild(emptyState(ICON.mail, 'Inbox needs Claude', 'Install Claude Code and connect Gmail, then restart ', 'node server.js'));
      return;
    }
    if (mailFilter !== 'school' && config.brain && loading && !(briefData && briefData.mail) && !schoolItems.length) {
      for (let i = 0; i < 5; i++) list.appendChild(el('li', 'skel'));
      return;
    }
    if (mailFilter === 'home' && briefData && briefData.mailChecked === false) {
      list.appendChild(emptyState(ICON.mail, 'Gmail isn’t connected', 'Connect the Gmail connector in Claude, then refresh.'));
      return;
    }
    // The briefing only reads the home inbox; school mail comes from the extension.
    const home = (config.brain && briefData && briefData.mail ? briefData.mail : []).map((m) => ({ ...m, account: 'home' }));
    const items = [...home, ...schoolItems]
      .filter((m) => mailFilter === 'all' || m.account === mailFilter)
      .sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0));
    if (!items.length) {
      list.appendChild(emptyState(ICON.check, mailFilter === 'school' ? 'No unread school mail' : 'Inbox Zero', mailFilter === 'school' ? 'Your school inbox is all caught up.' : 'Nothing new in the last few days.'));
      return;
    }
    for (const m of items) {
      const li = el('li');
      const a = el('a');
      a.href = m.link
        || (m.id && m.account !== 'school' ? `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.id)}` : 'https://mail.google.com/');
      a.target = '_blank'; a.rel = 'noopener';
      const dot = el('span', `unread-dot ${m.unread ? '' : 'read'}`);
      const av = el('span', 'avatar', initials(m.from));
      let h = 0; for (const c of String(m.from || '')) h = (h + c.charCodeAt(0)) % AVATAR.length;
      av.style.background = AVATAR[h];
      const body = el('div', 'm-body');
      const top = el('div', 'm-top');
      top.appendChild(el('span', 'm-from', m.from || 'Unknown'));
      if (m.account === 'school' && mailFilter === 'all') top.appendChild(el('span', 'm-tag', 'School'));
      if (m.important) top.appendChild(el('span', 'm-flag', '★'));
      top.appendChild(el('span', 'm-time', mailTime(m.time)));
      body.append(top, el('div', 'm-subj', m.subject || '(no subject)'), el('div', 'm-snip', m.snippet || ''));
      a.append(dot, av, body);
      li.appendChild(a);
      list.appendChild(li);
    }
  }

  // ---------------------------------------------------------------- briefing
  let briefLoading = false;

  async function refreshChips() {
    const chips = $('briefChips');
    chips.replaceChildren();
    // The to-do list has its own widget; the summary never counts or lists it.
    const homeUnread = config.brain ? ((briefData && briefData.mail) || []).filter((m) => m.unread).length : 0;
    const unread = homeUnread + (school.connected ? school.unread : 0);
    const add = (color, strong, rest) => {
      const c = el('span', 'chip');
      const d = el('span', 'c-dot'); d.style.background = color;
      c.append(d, el('b', '', strong), document.createTextNode(` ${rest}`));
      chips.appendChild(c);
    };
    if ((config.brain && briefData && briefData.mailChecked !== false) || school.connected) add('var(--blue)', String(unread), unread === 1 ? 'unread email' : 'unread emails');
    if (school.connected && school.unread) add('var(--green)', String(school.unread), 'from school');
    if (config.classroom) add('var(--green)', String(dueItems.length), 'due in 2 weeks');
    if (timer.endAt) add('var(--orange)', fmt(timeLeft()), 'on the timer');
  }

  // Offline summary: Classroom only. To-dos stay in their own widget.
  function localSummary() {
    const next = dueItems[0];
    return next ? [`${next.title} · ${friendlyDue(next.date).text}`] : ['All clear, nothing urgent'];
  }

  // The briefing is a few short bullets. Older replies (and anything odd) may
  // still be one paragraph, so split that into sentences.
  function summaryBullets(s) {
    const list = Array.isArray(s) ? s : String(s || '').split(/(?<=[.!?])\s+(?=[A-Z0-9“"])/);
    return list.map((x) => String(x || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '')).filter(Boolean).slice(0, 5);
  }
  function setSummary(s) {
    const box = $('briefText');
    box.classList.remove('msg');
    box.replaceChildren(...summaryBullets(s).map((b) => el('li', '', b)));
  }
  function setSummaryMessage(text) {
    const box = $('briefText');
    box.classList.add('msg');
    box.replaceChildren(el('li', '', text));
  }

  function renderBrief() {
    const t = $('briefText');
    t.classList.toggle('loading', briefLoading && !(briefData && briefData.summary));
    if (briefData && briefData.summary) setSummary(briefData.summary);
    $('briefWhen').textContent = briefLoading ? 'Checking…' : briefData && briefData.at ? `Updated ${relTime(briefData.at)}` : '';
    const sug = (briefData && briefData.suggestions) || [];
    $('suggest').hidden = !sug.length;
    const sl = $('suggestList');
    sl.replaceChildren();
    for (const s of sug) {
      const b = el('button', 'sugg');
      const p = el('span', 'p'); p.appendChild(svg(ICON.plus));
      b.append(p, el('span', '', s.title));
      if (s.why) b.title = s.why; // reason on hover keeps the chips slim
      b.onclick = async () => {
        await store.addTask({ title: capitalise(s.title), due: s.due || null });
        b.classList.add('added');
        p.replaceChildren(svg(ICON.check));
        renderReminders();
      };
      sl.appendChild(b);
    }
    refreshChips();
  }

  async function loadBrief(force) {
    const tasks = await store.getTasks();
    if (!config.brain) {
      briefData = { summary: localSummary(tasks), at: Date.now(), local: true };
      renderBrief(); renderMail();
      return;
    }
    if (briefLoading) return;
    briefLoading = true;
    $('refreshAll').classList.add('spin');
    if (!briefData || !briefData.summary) setSummaryMessage('Reading your inbox');
    renderBrief(); renderMail(true);
    try {
      const r = await (await fetch('/api/desk/brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          force: !!force,
          tasks,
          due: dueItems.map((d) => ({ title: d.title, course: d.course, date: d.date })),
        }),
      })).json();
      if (r.available === false) {
        config.brain = false; renderStatus();
        briefData = { summary: localSummary(tasks), at: Date.now(), local: true };
      } else if (r.error) {
        briefData = { ...(briefData || {}), summary: (briefData && briefData.summary) || localSummary(tasks), error: r.error };
        toast('Couldn’t refresh the briefing', { icon: 'bell' });
        console.warn('brief error:', r.error);
      } else {
        briefData = { ...r, v: BRIEF_V };
        LS.set('desk.brief', briefData);
      }
    } catch (err) {
      console.warn(err);
      briefData = { summary: localSummary(tasks), at: Date.now(), local: true };
    } finally {
      briefLoading = false;
      $('refreshAll').classList.remove('spin');
      renderBrief(); renderMail();
    }
  }

  // ---------------------------------------------------------------- quick links
  const DEFAULT_LINKS = [
    { name: 'Google Classroom', url: 'https://classroom.google.com/u/1/' },
    { name: 'Google Docs', url: 'https://docs.google.com/document/u/1/' },
    { name: 'Google Drive', url: 'https://drive.google.com/drive/u/1/' },
    { name: 'School Gmail', url: 'https://mail.google.com/mail/u/1/' },
  ];
  let links = LS.get('desk.links', null) || DEFAULT_LINKS;
  const saveLinks = () => LS.set('desk.links', links);
  const TILE_TINTS = [
    ['#2b6dd8', '#5ab8ff'], ['#14866d', '#3ddc84'], ['#c25a12', '#ffad42'], ['#6b4fd8', '#a78bfa'],
    ['#b8324f', '#ff6f91'], ['#0f7f9c', '#5ae4ff'], ['#8a5a00', '#ffd36b'],
  ];
  // Google services whose /favicon.ico is missing or generic.
  const KNOWN_ICONS = {
    'classroom.google.com': 'https://ssl.gstatic.com/classroom/favicon.png',
    'mail.google.com': 'https://ssl.gstatic.com/ui/v1/icons/mail/rfr/gmail.ico',
    'calendar.google.com': 'https://calendar.google.com/googlecalendar/images/favicons_2020q4/calendar_31.ico',
  };
  function safeUrl(u) {
    try { const x = new URL(String(u).trim()); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; }
  }
  function findLink(name) {
    const n = String(name || '').toLowerCase().trim();
    return links.find((l) => l.name.toLowerCase() === n) || links.find((l) => l.name.toLowerCase().includes(n) || n.includes(l.name.toLowerCase()));
  }
  function addLink(name, url) {
    const href = safeUrl(url);
    name = String(name || '').trim().slice(0, 40);
    if (!href || !name) return null;
    const existing = links.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (existing) existing.url = href; else links.push({ name, url: href });
    links = links.slice(0, 30);
    saveLinks(); renderLinks();
    return name;
  }
  function removeLink(name) {
    const l = findLink(name);
    if (!l) return null;
    links = links.filter((x) => x !== l);
    saveLinks(); renderLinks();
    return l.name;
  }
  function renderLinks() {
    const row = $('linkRow');
    row.replaceChildren();
    links.forEach((l, i) => {
      const a = el('a', 'tile');
      a.href = l.url; a.target = '_blank'; a.rel = 'noopener';
      a.title = l.url;
      const icon = el('span', 'tile-icon');
      let h = 0; for (const c of l.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
      const [c1, c2] = TILE_TINTS[h % TILE_TINTS.length];
      icon.style.background = `linear-gradient(160deg, ${c2}, ${c1})`;
      icon.appendChild(el('span', 'tile-letter', l.name.charAt(0).toUpperCase()));
      // The site's own favicon, when it has one; the letter tile otherwise.
      try {
        const img = new Image();
        img.alt = ''; img.className = 'tile-fav'; img.referrerPolicy = 'no-referrer';
        img.onload = () => { if (img.naturalWidth >= 16) { icon.classList.add('has-fav'); icon.appendChild(img); } };
        const host = new URL(l.url).hostname;
        img.src = KNOWN_ICONS[host] || new URL('/favicon.ico', l.url).href;
      } catch { /* bad URL: keep the letter */ }
      const x = el('button', 'tile-x');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${l.name}`);
      x.appendChild(svg(ICON.x));
      x.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const n = removeLink(l.name); if (n) toast(`Removed ${n}`, { icon: 'check' }); };
      a.append(icon, el('span', 'tile-name', l.name), x);
      a.style.animationDelay = `${i * 0.03}s`;
      row.appendChild(a);
    });
    const add = el('button', 'tile add');
    add.type = 'button';
    const ai = el('span', 'tile-icon');
    ai.appendChild(svg(ICON.plus));
    add.append(ai, el('span', 'tile-name', 'Add'));
    add.onclick = () => openLinkSheet();
    row.appendChild(add);
  }
  function openLinkSheet() {
    const s = $('linkSheet');
    s.hidden = false;
    $('linkName').value = ''; $('linkUrl').value = '';
    $('linkName').focus();
  }
  $('linkSheet').addEventListener('submit', (e) => {
    e.preventDefault();
    let u = $('linkUrl').value.trim();
    if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
    const n = addLink($('linkName').value || (safeUrl(u) ? new URL(u).hostname.replace(/^www\./, '') : ''), u);
    if (!n) { $('linkUrl').focus(); $('linkUrl').classList.add('bad'); return; }
    $('linkUrl').classList.remove('bad');
    $('linkSheet').hidden = true;
    toast(`Added ${n}`, { icon: 'check' });
  });
  $('linkCancel').onclick = () => { $('linkSheet').hidden = true; };
  $('linksEdit').onclick = () => $('links').classList.toggle('editing');

  // ---------------------------------------------------------------- chat: Moorthy
  const history = LS.get('desk.chat', []).slice(-40);
  const saveHistory = () => LS.set('desk.chat', history.slice(-40));
  const TIMER_RE = /\b(?:set|start)?\s*(?:a|an)?\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b(?:\s*timer)?|\btimer\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b/i;

  // A tiny, safe Markdown renderer for Moorthy's answers: paragraphs, "- " and
  // "1. " lists, "### " headings, **bold**, *italic* and `code`. Builds DOM
  // nodes; never touches innerHTML.
  function inline(parent, text) {
    const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      if (tok.startsWith('**')) parent.appendChild(el('strong', '', tok.slice(2, -2)));
      else if (tok.startsWith('`')) parent.appendChild(el('code', '', tok.slice(1, -1)));
      else parent.appendChild(el('em', '', tok.slice(1, -1)));
      last = m.index + tok.length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }
  function renderMd(node, text) {
    node.replaceChildren();
    let list = null, para = null;
    for (const raw of String(text).split('\n')) {
      const line = raw.trimEnd();
      const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
      const num = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
      const head = line.match(/^#{1,4}\s+(.*)$/);
      if (!line.trim()) { list = null; para = null; continue; }
      // A line that is nothing but bold ("**b) Current**") is a sub-heading.
      const sub = !head && line.match(/^\s*\*\*([^*]+?)\*\*\s*:?\s*$/);
      if (sub) { list = null; para = null; node.appendChild(el('h5', '', sub[1].replace(/:$/, ''))); continue; }
      if (bullet || num) {
        const kind = bullet ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== kind) { list = el(kind); node.appendChild(list); }
        const li = el('li'); inline(li, bullet ? bullet[1] : num[2]); list.appendChild(li);
        para = null; continue;
      }
      list = null;
      if (head) { const h = el('h4'); inline(h, head[1]); node.appendChild(h); para = null; continue; }
      if (para) { para.appendChild(document.createElement('br')); inline(para, line); }
      else { para = el('p'); inline(para, line); node.appendChild(para); }
    }
  }
  const scrollChat = () => { $('bubbles').scrollTop = $('bubbles').scrollHeight; };
  function addBubble(text, who) {
    $('convo').hidden = false;
    const b = el('div', `bubble ${who}`);
    if (who === 'ai') renderMd(b, text); else b.textContent = text;
    $('bubbles').appendChild(b);
    scrollChat();
    return b;
  }
  function addActs(acts) {
    if (!acts.length) return;
    const w = el('div', 'acts');
    for (const a of acts) {
      const c = el('span', `act ${a.kind}`);
      c.append(el('i', '', { add: '+', done: '✓', del: '−', tmr: '▸', link: '↗', unlink: '−', music: '♪' }[a.kind] || '•'), document.createTextNode(a.text));
      w.appendChild(c);
    }
    $('bubbles').appendChild(w);
    $('bubbles').scrollTop = $('bubbles').scrollHeight;
  }
  function typing() {
    const b = el('div', 'bubble ai typing');
    b.append(el('span'), el('span'), el('span'));
    $('bubbles').appendChild(b);
    $('bubbles').scrollTop = $('bubbles').scrollHeight;
    return b;
  }

  function timerFrom(text) {
    if (!/\btimer\b|\bset\b.*\b(min|sec|hour)/i.test(text)) return null;
    const m = text.match(TIMER_RE);
    if (!m) return null;
    const n = parseFloat(m[1] || m[3]);
    const u = (m[2] || m[4]).toLowerCase();
    const secs = Math.round(u.startsWith('h') ? n * 3600 : u.startsWith('s') ? n : n * 60);
    const lab = text.match(/\b(?:for|called|named)\s+(?!\d)([a-z][\w\s]{1,30})$/i);
    return { secs, label: lab ? capitalise(lab[1]) : 'Timer' };
  }

  // Instant, offline path for plain commands ("10 minute timer", "add essay by
  // Friday", "add link Quizlet quizlet.com"). Returns null for anything that
  // needs real understanding, which goes to Moorthy. Regex only: no Claude call.
  const LINK_RE = /^(?:add|save|new)\s+(?:a\s+)?(?:quick\s*)?link\s+(?:to\s+|for\s+)?(.+?)\s*[:\-–]?\s+((?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+\S*)$/i;
  const COMMAND_START = /^(add|remind me to|new task|complete|finish(ed)?|done with|mark|check off|tick|delete|remove|cancel task|show|list)\b/i;
  async function local(text, { offline = false } = {}) {
    const mc = mediaFrom(text);
    if (mc) return musicReply(mc);
    const tmr = timerFrom(text);
    if (tmr) {
      startTimer(tmr.secs, tmr.label);
      return { reply: `Timer set for ${fmt(tmr.secs)}.`, acts: [{ kind: 'tmr', text: fmt(tmr.secs) }] };
    }
    const lk = text.match(LINK_RE);
    if (lk) {
      const url = /^https?:\/\//i.test(lk[2]) ? lk[2] : `https://${lk[2]}`;
      const n = addLink(capitalise(lk[1]), url);
      if (n) return { reply: `Added ${n} to your quick links.`, acts: [{ kind: 'link', text: n }] };
    }
    // Questions, multi-part requests and anything chatty go to Claude.
    if (!offline && (!COMMAND_START.test(text) || /\?|\b(and then|also|plus|explain|why|how)\b/i.test(text) || text.split(/\s+/).length > 14)) return null;
    // "add to reminders AP physics 2" / "add essay to my to-do list": the list
    // is where it goes, not part of the title.
    if (/^(?:add|remind me to|new task)\b/i.test(text)) {
      text = text.replace(/\s*\b(?:to|on|onto|in)\s+(?:my\s+|the\s+)?(?:reminders?|to-?do\s+list|to-?dos?|list)\b\s*/i, ' ').replace(/\s+/g, ' ').trim();
    }
    const intent = parser.parseLocal(text);
    // New to-dos go to Moorthy whenever Claude is reachable, so it can fix the
    // spelling, capitals and course names and pick the due date. The regex
    // path below is only the offline fallback.
    if (intent.action === 'add_task' && !offline && config.brain) return null;
    if (intent.action === 'add_task') {
      // "add a, b and c" → three reminders. Only split when there are commas, so
      // "call mom and dad" stays one item.
      const raw = text.replace(/^(?:add|remind me to|new task)\s+/i, '');
      const pieces = raw.includes(',') ? raw.split(/\s*,\s*(?:and\s+)?|\s+and\s+(?=[^,]*$)/i).filter(Boolean) : [raw];
      const acts = [];
      for (const p of pieces) {
        const sub = parser.parseLocal(`add ${p}`);
        const params = sub.action === 'add_task' ? sub.params : { title: p, due: null };
        await store.addTask({ title: capitalise(params.title), due: params.due || null });
        acts.push({ kind: 'add', text: capitalise(params.title) + (params.due ? ` · ${friendlyDue(params.due).text}` : '') });
      }
      return { reply: acts.length > 1 ? `Added ${acts.length} to-dos.` : 'Added to your to-do list.', acts };
    }
    if (intent.action === 'complete_task' || intent.action === 'delete_task' || intent.action === 'list_tasks') {
      const h = window.JARVIS.handlers.tasks;
      const fn = { complete_task: h.completeTask, delete_task: h.deleteTask, list_tasks: h.listTasks }[intent.action];
      const reply = await fn(intent.params || {});
      const ok = !/couldn't/i.test(reply);
      const acts = ok && intent.action !== 'list_tasks'
        ? [{ kind: intent.action === 'complete_task' ? 'done' : 'del', text: (reply.match(/"(.+)"/) || [])[1] || intent.params.title }]
        : [];
      return { reply, acts };
    }
    return null;
  }

  async function applyActions(actions) {
    const acts = [];
    const h = window.JARVIS.handlers.tasks;
    for (const a of actions || []) {
      if (a.type === 'add_task' && a.title) {
        const due = /^\d{4}-\d{2}-\d{2}$/.test(a.due || '') ? a.due : null;
        await store.addTask({ title: capitalise(a.title).slice(0, 200), due });
        acts.push({ kind: 'add', text: capitalise(a.title) + (due ? ` · ${friendlyDue(due).text}` : '') });
      } else if (a.type === 'complete_task' && a.title) {
        const r = await h.completeTask({ title: a.title });
        if (!/couldn't/i.test(r)) acts.push({ kind: 'done', text: (r.match(/"(.+)"/) || [])[1] || a.title });
      } else if (a.type === 'delete_task' && a.title) {
        const r = await h.deleteTask({ title: a.title });
        if (!/couldn't/i.test(r)) acts.push({ kind: 'del', text: (r.match(/"(.+)"/) || [])[1] || a.title });
      } else if (a.type === 'timer' && +a.seconds > 0) {
        const secs = Math.min(24 * 3600, Math.round(+a.seconds));
        startTimer(secs, capitalise(a.label || 'Timer').slice(0, 40));
        acts.push({ kind: 'tmr', text: fmt(secs) });
      } else if (a.type === 'add_link' && a.name && a.url) {
        const n = addLink(a.name, a.url);
        if (n) acts.push({ kind: 'link', text: n });
      } else if (a.type === 'media' && MUSIC_LABEL[a.action] && a.action !== 'open') {
        try { const r = await mediaControl(a.action); if (r && r.available && r.running) acts.push({ kind: 'music', text: MUSIC_LABEL[a.action] }); } catch { /* server away */ }
      } else if (a.type === 'remove_link' && a.name) {
        const n = removeLink(a.name);
        if (n) acts.push({ kind: 'unlink', text: n });
      }
    }
    return acts;
  }

  // Stream Moorthy's answer from /api/desk/chat (Server-Sent Events over a POST).
  async function askMoorthy(text, bubble) {
    const res = await fetch('/api/desk/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        tasks: await store.getTasks(),
        due: dueItems.slice(0, 20).map((d) => ({ title: d.title, date: d.date, course: d.course })),
        links: links.map((l) => ({ name: l.name })),
        history: history.slice(-11, -1),
      }),
    });
    if ((res.headers.get('content-type') || '').includes('application/json')) {
      const r = await res.json();
      if (r.available === false) { config.brain = false; renderStatus(); return null; }
      throw new Error(r.error || 'chat failed');
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', shown = '', done = null;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!ev.startsWith('data: ')) continue;
        const msg = JSON.parse(ev.slice(6));
        if (msg.t === 'delta') {
          shown += msg.text;
          bubble.classList.remove('typing'); bubble.classList.add('streaming');
          renderMd(bubble, shown);
          scrollChat();
        } else if (msg.t === 'done') done = msg;
        else if (msg.t === 'error') throw new Error(msg.error);
      }
    }
    bubble.classList.remove('streaming');
    return done || { reply: shown, actions: [] };
  }

  async function send(text) {
    addBubble(text, 'me');
    history.push({ role: 'user', text });
    const ask = $('ask');
    let result = await local(text);

    if (!result && config.brain) {
      ask.classList.add('thinking');
      const tb = typing();
      try {
        const r = await askMoorthy(text, tb);
        if (r) {
          const acts = await applyActions(r.actions);
          const reply = r.reply || (acts.length ? 'Done.' : '…');
          tb.className = 'bubble ai';
          renderMd(tb, reply);
          result = { reply, acts, shown: true };
        }
      } catch (err) {
        console.warn('Moorthy:', err);
        tb.remove();
        result = { reply: 'I couldn’t reach Claude just now. Check that the desk server is running, then try again.', acts: [] };
      } finally {
        ask.classList.remove('thinking');
      }
    }
    if (!result) result = await local(text, { offline: true });
    if (!result) {
      result = {
        reply: 'Offline, I can add, finish and delete to-dos, set timers and add links. Try “add essay by Friday” or “10 minute timer”.',
        acts: [],
      };
    }
    if (!result.shown) addBubble(result.reply, 'ai');
    addActs(result.acts);
    history.push({ role: 'moorthy', text: result.reply, acts: result.acts });
    saveHistory();
    if (result.acts.some((a) => a.kind === 'add' || a.kind === 'done' || a.kind === 'del')) renderReminders();
  }

  // Bring back the last conversation, so an explanation survives a reload.
  function restoreChat() {
    if (!history.length) return;
    for (const m of history.slice(-20)) {
      addBubble(m.text, m.role === 'user' ? 'me' : 'ai');
      if (m.acts) addActs(m.acts);
    }
    $('convo').hidden = true;
  }
  $('convoNew').onclick = () => {
    history.length = 0; saveHistory();
    $('bubbles').replaceChildren();
    $('convo').hidden = true;
    input.focus();
  };

  const input = $('askInput');
  const sendBtn = $('send');
  const syncSend = () => { sendBtn.disabled = !input.value.trim(); };
  input.addEventListener('input', syncSend);
  syncSend();
  $('ask').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    input.value = ''; syncSend();
    send(v);
  });
  $('convoClose').onclick = () => { $('convo').hidden = true; };
  input.addEventListener('focus', () => { if ($('bubbles').childElementCount) { $('convo').hidden = false; scrollChat(); } });
  document.addEventListener('keydown', (e) => {
    const typingInField = /INPUT|TEXTAREA/.test(document.activeElement.tagName);
    if ((e.key === '/' && !typingInField) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault(); input.focus();
    } else if (e.key === 'Escape') {
      if (document.activeElement === input && input.value) { input.value = ''; syncSend(); }
      else { $('convo').hidden = true; input.blur(); }
    }
  });

  // ---------------------------------------------------------------- "back at my desk"
  // Treat five quiet minutes as "away". The first keypress, click or mouse move
  // after that — or the tab coming back into view — counts as sitting down again.
  const AWAY_MS = 5 * 60 * 1000;
  let lastActive = Date.now();
  let hiddenAt = null;

  function welcomeBack(awayMs) {
    renderHeader();
    renderCalendar();
    renderReminders();
    loadClassroom();
    loadWeather();
    loadSchool();
    const stale = !briefData || !briefData.at || Date.now() - briefData.at > 4 * 60 * 1000;
    if (stale) loadBrief(true);
    const mins = Math.round(awayMs / 60000);
    toast(`Welcome back${config.name ? `, ${config.name}` : ''} · away ${mins < 60 ? `${mins} min` : `${Math.round(mins / 60)} h`}`, { icon: 'check' });
  }
  function activity() {
    const now = Date.now();
    if (now - lastActive > AWAY_MS && !document.hidden) welcomeBack(now - lastActive);
    lastActive = now;
  }
  ['mousemove', 'keydown', 'pointerdown', 'wheel'].forEach((ev) => window.addEventListener(ev, activity, { passive: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) welcomeBack(Date.now() - hiddenAt);
    hiddenAt = null; lastActive = Date.now();
  });

  $('refreshAll').onclick = () => { loadBrief(true); loadClassroom(); loadWeather(); };

  // Keep the page honest when other tabs (the HUD) change the list.
  window.addEventListener('storage', (e) => { if (e.key === 'jarvis.tasks') renderReminders(); });

  // ---------------------------------------------------------------- boot
  async function boot() {
    try {
      config = { ...config, ...(await (await fetch('/api/desk/config')).json()) };
    } catch {
      config.brain = false; // opened without server.js
    }
    renderHeader();
    renderStatus();
    renderCalendar();
    renderTimer();
    if (timer.endAt) tick = setInterval(renderTimer, 250);
    loadMusic().then(() => {
      if (music && music.available) setInterval(() => { if (!document.hidden) loadMusic(); }, 4000);
    });
    await renderReminders();
    renderLinks();
    restoreChat();
    renderBrief();
    renderMail(true);
    loadWeather();
    // Weather used to load once and never again; keep it current all day.
    setInterval(() => { if (!document.hidden) loadWeather(); }, 15 * 60 * 1000);
    window.addEventListener('online', () => loadWeather());
    document.addEventListener('visibilitychange', () => {
      const last = LS.get('desk.wx', null);
      if (!document.hidden && (!last || Date.now() - last.at > 15 * 60 * 1000)) loadWeather();
    });
    await loadClassroom();
    await loadSchool();
    setInterval(() => { if (!document.hidden) loadSchool(); }, 60 * 1000);
    const fresh = briefData && briefData.at && Date.now() - briefData.at < 10 * 60 * 1000 && !briefData.local;
    if (!fresh) loadBrief(false); else renderMail();
    setInterval(renderHeader, 60 * 1000);
    setInterval(() => { if (!document.hidden) loadBrief(false); }, 30 * 60 * 1000);
    setInterval(() => { if (!briefLoading) $('briefWhen').textContent = briefData && briefData.at ? `Updated ${relTime(briefData.at)}` : ''; }, 30 * 1000);
  }
  boot();
})();
