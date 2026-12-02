// Desk — the Apple-style dashboard. Shares tasks with the JARVIS HUD through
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
  let briefData = LS.get('desk.brief', null);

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
    s.querySelector('.label').textContent = config.brain ? 'Jarvis · Claude' : 'Jarvis · Offline';
    s.title = config.brain
      ? 'Claude Code is connected: briefings, inbox and smart chat are on.'
      : 'Claude Code is not installed, so reminders, timers and simple commands work but the briefing and inbox are off.';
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
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1&temperature_unit=${config.units === 'c' ? 'celsius' : 'fahrenheit'}`;
      const d = await (await fetch(u)).json();
      const code = d.current.weather_code;
      const [cond, kind] = WX[code] || ['—', 'cloud'];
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
    } catch {
      $('wxCond').textContent = 'Weather unavailable';
    }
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
      e.appendChild(document.createTextNode('Type below, or just tell Jarvis.'));
      list.appendChild(e);
    }
    for (const t of [...open, ...(showDone ? done : [])]) list.appendChild(reminderRow(t));

    const tog = $('remDoneToggle');
    tog.hidden = done.length === 0;
    tog.textContent = showDone ? 'Hide Completed' : `Show Completed (${done.length})`;
    refreshChips();
  }

  function reminderRow(t) {
    const li = el('li', t.completed ? 'done' : '');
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
    // Run it through the same parser so "essay by friday" gets a due date.
    const intent = await parser.parse(`add ${v}`);
    const p = intent.action === 'add_task' ? intent.params : { title: v, due: null };
    await store.addTask({ title: capitalise(p.title), due: p.due || null });
    renderReminders();
  });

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
    renderTimer();
  }
  function finishTimer() {
    const label = timer.label;
    cancelTimer();
    $('timer').classList.add('ringing');
    chime();
    toast(`${label === 'Timer' ? 'Timer' : label} is done`, {
      icon: 'bell', action: 'Stop', onAction: () => $('timer').classList.remove('ringing'), ms: 0,
    });
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Timer done', { body: label === 'Timer' ? 'Time is up.' : label, silent: true }); } catch { /* ignore */ }
    }
    setTimeout(() => $('timer').classList.remove('ringing'), 12000);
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

  // ---------------------------------------------------------------- classroom
  async function loadClassroom() {
    const list = $('dueList');
    if (!config.classroom) {
      list.replaceChildren(emptyState(ICON.cap, 'Connect Classroom', 'Paste your Google Calendar secret iCal link into ', 'desk.config.json'));
      return;
    }
    try {
      const r = await (await fetch('/api/desk/classroom')).json();
      if (!r.ics) throw new Error(r.error || 'no feed');
      const comp = new ICAL.Component(ICAL.parse(r.ics));
      const now = new Date(); now.setHours(0, 0, 0, 0);
      const horizon = new Date(now); horizon.setDate(horizon.getDate() + 14);
      dueItems = comp.getAllSubcomponents('vevent').map((v) => {
        const ev = new ICAL.Event(v);
        const start = ev.startDate ? ev.startDate.toJSDate() : null;
        return start && {
          title: ev.summary || 'Untitled',
          course: (ev.description || '').split('\n')[0].slice(0, 60),
          start,
          allDay: ev.startDate.isDate,
          date: isoDate(start),
        };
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
      bar.style.background = courseColor(d.course || d.title);
      const b = el('div');
      b.appendChild(el('div', 'due-title', d.title));
      const f = friendlyDue(d.date);
      const time = d.allDay ? '' : ` · ${d.start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
      b.appendChild(el('div', `due-sub ${dayDiff(d.date) <= 1 ? 'soon' : ''}`, `${f.text}${time}${d.course ? ` · ${d.course}` : ''}`));
      li.append(bar, b);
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
  function renderMail(loading) {
    document.querySelectorAll('#mailSeg button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.f === mailFilter)));
    const list = $('mailList');
    list.replaceChildren();
    if (!config.brain) {
      list.appendChild(emptyState(ICON.mail, 'Inbox needs Claude', 'Install Claude Code and connect Gmail, then restart ', 'node server.js'));
      return;
    }
    if (loading && !(briefData && briefData.mail)) {
      for (let i = 0; i < 5; i++) list.appendChild(el('li', 'skel'));
      return;
    }
    if (briefData && briefData.mailChecked === false) {
      list.appendChild(emptyState(ICON.mail, 'Gmail isn’t connected', 'Connect the Gmail connector in Claude, then refresh.'));
      return;
    }
    const items = ((briefData && briefData.mail) || []).filter((m) => mailFilter === 'all' || m.account === mailFilter);
    if (!items.length) {
      list.appendChild(emptyState(ICON.check, mailFilter === 'school' ? 'No school mail' : 'Inbox Zero', 'Nothing new in the last few days.'));
      return;
    }
    for (const m of items) {
      const li = el('li');
      const a = el('a');
      a.href = m.id ? `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.id)}` : 'https://mail.google.com/';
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
    const tasks = (await store.getTasks()).filter((t) => !t.completed);
    const todays = tasks.filter((t) => t.due && dayDiff(t.due) <= 0).length;
    const unread = ((briefData && briefData.mail) || []).filter((m) => m.unread).length;
    const add = (color, strong, rest) => {
      const c = el('span', 'chip');
      const d = el('span', 'c-dot'); d.style.background = color;
      c.append(d, el('b', '', strong), document.createTextNode(` ${rest}`));
      chips.appendChild(c);
    };
    if (config.brain && briefData && briefData.mailChecked !== false) add('var(--blue)', String(unread), unread === 1 ? 'unread email' : 'unread emails');
    add('var(--orange)', String(tasks.length), tasks.length === 1 ? 'reminder' : 'reminders');
    if (todays) add('var(--red)', String(todays), 'due today or late');
    if (config.classroom) add('var(--green)', String(dueItems.length), 'due in 2 weeks');
    if (timer.endAt) add('var(--orange)', fmt(timeLeft()), 'on the timer');
  }

  function localSummary(tasks) {
    const open = tasks.filter((t) => !t.completed);
    const late = open.filter((t) => t.due && dayDiff(t.due) < 0);
    const today = open.filter((t) => t.due && dayDiff(t.due) === 0);
    const next = dueItems[0];
    const bits = [];
    if (late.length) bits.push(`${late.length} reminder${late.length > 1 ? 's are' : ' is'} overdue, starting with “${late[0].title}”.`);
    if (today.length) bits.push(`Today: ${today.slice(0, 3).map((t) => t.title).join(', ')}.`);
    if (next) bits.push(`Next in Classroom: ${next.title}, ${friendlyDue(next.date).text.toLowerCase()}.`);
    if (!bits.length) bits.push(open.length ? `You have ${open.length} open reminder${open.length > 1 ? 's' : ''} and nothing urgent.` : 'Your list is clear. Tell me what’s next and I’ll set it up.');
    return bits.join(' ');
  }

  function renderBrief() {
    const t = $('briefText');
    t.classList.toggle('loading', briefLoading && !(briefData && briefData.summary));
    if (briefData && briefData.summary) t.textContent = briefData.summary;
    $('briefWhen').textContent = briefLoading ? 'Checking…' : briefData && briefData.at ? `Updated ${relTime(briefData.at)}` : '';
    const sug = (briefData && briefData.suggestions) || [];
    $('suggest').hidden = !sug.length;
    const sl = $('suggestList');
    sl.replaceChildren();
    for (const s of sug) {
      const b = el('button', 'sugg');
      const p = el('span', 'p'); p.appendChild(svg(ICON.plus));
      b.append(p, el('span', '', s.title));
      if (s.why) b.appendChild(el('small', '', s.why));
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
    if (!briefData || !briefData.summary) $('briefText').textContent = 'Reading your inbox';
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
        briefData = r;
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

  // ---------------------------------------------------------------- chat
  const history = [];
  const TIMER_RE = /\b(?:set|start)?\s*(?:a|an)?\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b(?:\s*timer)?|\btimer\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b/i;

  function addBubble(text, who) {
    $('convo').hidden = false;
    const b = el('div', `bubble ${who}`, text);
    $('bubbles').appendChild(b);
    $('bubbles').scrollTop = $('bubbles').scrollHeight;
    return b;
  }
  function addActs(acts) {
    if (!acts.length) return;
    const w = el('div', 'acts');
    for (const a of acts) {
      const c = el('span', `act ${a.kind}`);
      c.append(el('i', '', { add: '+', done: '✓', del: '−', tmr: '▸' }[a.kind] || '•'), document.createTextNode(a.text));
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

  // Instant, offline path for the obvious stuff. Returns null when the message
  // needs real understanding.
  async function local(text) {
    const tmr = timerFrom(text);
    if (tmr) {
      startTimer(tmr.secs, tmr.label);
      return { reply: `Timer set for ${fmt(tmr.secs)}.`, acts: [{ kind: 'tmr', text: fmt(tmr.secs) }] };
    }
    const intent = await parser.parse(text);
    if (intent.action === 'add_task') {
      // "add a, b and c" → three reminders. Only split when there are commas, so
      // "call mom and dad" stays one item.
      const raw = text.replace(/^(?:add|remind me to|new task)\s+/i, '');
      const pieces = raw.includes(',') ? raw.split(/\s*,\s*(?:and\s+)?|\s+and\s+(?=[^,]*$)/i).filter(Boolean) : [raw];
      const acts = [];
      for (const p of pieces) {
        const sub = await parser.parse(`add ${p}`);
        const params = sub.action === 'add_task' ? sub.params : { title: p, due: null };
        await store.addTask({ title: capitalise(params.title), due: params.due || null });
        acts.push({ kind: 'add', text: capitalise(params.title) + (params.due ? ` · ${friendlyDue(params.due).text}` : '') });
      }
      return { reply: acts.length > 1 ? `Added ${acts.length} reminders.` : 'Added to Reminders.', acts };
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
      }
    }
    return acts;
  }

  // A message that needs understanding: several items without commas, a
  // question, or anything the regex parser can't place.
  function needsBrain(text) {
    return /\b(and then|also|plus|i need to|i have to|i've got|gotta|help|what|why|how|should|plan|organi[sz]e)\b/i.test(text) || text.split(/\s+/).length > 14;
  }

  async function send(text) {
    addBubble(text, 'me');
    history.push({ role: 'user', text });
    const ask = $('ask');
    let result = null;

    if (!(config.brain && needsBrain(text))) result = await local(text);

    if (!result && config.brain) {
      ask.classList.add('thinking');
      const tb = typing();
      try {
        const r = await (await fetch('/api/desk/assist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, tasks: await store.getTasks(), history: history.slice(-8) }),
        })).json();
        if (r.available === false) { config.brain = false; renderStatus(); }
        else if (r.error) result = { reply: 'I hit a snag reaching Claude. Try again in a moment.', acts: [] };
        else result = { reply: r.reply || 'Done.', acts: await applyActions(r.actions) };
      } catch {
        result = { reply: 'I couldn’t reach the local server.', acts: [] };
      } finally {
        tb.remove();
        ask.classList.remove('thinking');
      }
    }
    if (!result) result = await local(text);
    if (!result) {
      result = {
        reply: config.brain
          ? 'I’m not sure what to do with that.'
          : 'Offline, I can add, finish and delete reminders and set timers. Try “add essay by Friday” or “10 minute timer”.',
        acts: [],
      };
    }
    addBubble(result.reply, 'ai');
    addActs(result.acts);
    history.push({ role: 'jarvis', text: result.reply });
    if (result.acts.some((a) => a.kind !== 'tmr')) renderReminders();
  }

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
    await renderReminders();
    renderBrief();
    renderMail(true);
    loadWeather();
    await loadClassroom();
    const fresh = briefData && briefData.at && Date.now() - briefData.at < 10 * 60 * 1000 && !briefData.local;
    if (!fresh) loadBrief(false); else renderMail();
    setInterval(renderHeader, 60 * 1000);
    setInterval(() => { if (!document.hidden) loadBrief(false); }, 30 * 60 * 1000);
    setInterval(() => { if (!briefLoading) $('briefWhen').textContent = briefData && briefData.at ? `Updated ${relTime(briefData.at)}` : ''; }, 30 * 1000);
  }
  boot();
})();
