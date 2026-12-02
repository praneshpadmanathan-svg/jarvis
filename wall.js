// Personal wall. Everything here degrades: if the feed proxy is unreachable
// (offline, or opened straight off disk with no server), each panel falls back
// to plain links instead of showing a broken tile.

(function () {
  'use strict';

  /* ---------- clock ---------- */

  const clockEl = document.getElementById('clock');
  const dateEl = document.getElementById('datestr');
  const greetEl = document.getElementById('greeting');

  function greetingFor(h) {
    if (h < 5) return 'Still up';
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    if (h < 22) return 'Good evening';
    return 'Late one';
  }

  function tick() {
    const d = new Date();
    clockEl.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    dateEl.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
    greetEl.textContent = greetingFor(d.getHours());
  }
  tick();
  setInterval(tick, 1000 * 20);

  /* ---------- drawn backdrop ---------- */

  const canvas = document.getElementById('bio-bg');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, cells = [];

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const target = Math.round(Math.min(70, (W * H) / 26000));
    cells = [];
    for (let i = 0; i < target; i++) {
      cells.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 1.2 + Math.random() * 4.4,
        vy: -(0.06 + Math.random() * 0.24),
        vx: (Math.random() - 0.5) * 0.12,
        a: 0.12 + Math.random() * 0.4,
        pulse: Math.random() * Math.PI * 2,
      });
    }
  }

  // One strand of an original double helix. Depth comes from cos(phase): the
  // far half of each turn is drawn dimmer and thinner than the near half.
  function helix(t) {
    const cx = W * 0.84;
    const amp = Math.min(W * 0.085, 140);
    const steps = 110;
    const turns = Math.PI * 5.5;

    for (let s = 0; s < 2; s++) {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const y = (i / steps) * (H + 80) - 40;
        const ph = (i / steps) * turns + t * 0.28 + s * Math.PI;
        const x = cx + Math.sin(ph) * amp;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.strokeStyle = 'rgba(125, 255, 176, 0.16)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    for (let i = 0; i <= steps; i += 3) {
      const y = (i / steps) * (H + 80) - 40;
      const ph = (i / steps) * turns + t * 0.28;
      const x1 = cx + Math.sin(ph) * amp;
      const x2 = cx + Math.sin(ph + Math.PI) * amp;
      const depth = (Math.cos(ph) + 1) / 2;

      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.strokeStyle = `rgba(125, 255, 176, ${0.03 + depth * 0.11})`;
      ctx.lineWidth = 0.7 + depth * 1.1;
      ctx.stroke();
    }
  }

  // The glow is baked once into an offscreen sprite. Building a radial gradient
  // per cell per frame was enough to peg the main thread on a full-size window,
  // and this page is meant to sit open all day.
  const sprite = (function () {
    const s = 64;
    const c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(210, 255, 228, 1)');
    grd.addColorStop(0.18, 'rgba(160, 255, 198, 0.62)');
    grd.addColorStop(0.55, 'rgba(61, 220, 138, 0.17)');
    grd.addColorStop(1, 'rgba(61, 220, 138, 0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
    return c;
  })();

  function drawCells(t) {
    for (const c of cells) {
      c.x += c.vx;
      c.y += c.vy;
      if (c.y < -20) { c.y = H + 20; c.x = Math.random() * W; }
      if (c.x < -20) c.x = W + 20;
      if (c.x > W + 20) c.x = -20;

      const glow = c.a * (0.62 + 0.38 * Math.sin(t * 1.1 + c.pulse));
      const R = c.r * 4.5;
      ctx.globalAlpha = Math.max(0, Math.min(1, glow));
      ctx.drawImage(sprite, c.x - R, c.y - R, R * 2, R * 2);
    }
    ctx.globalAlpha = 1;
  }

  let raf = 0;
  let last = 0;
  const MIN_MS = 1000 / 30; // 30fps is plenty for drifting cells

  function paint(t) {
    ctx.clearRect(0, 0, W, H);
    const bg = ctx.createLinearGradient(0, 0, W * 0.7, H);
    bg.addColorStop(0, '#06110c');
    bg.addColorStop(1, '#040a07');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    helix(t);
    drawCells(t);
  }

  function frame(ms) {
    raf = requestAnimationFrame(frame);
    if (ms - last < MIN_MS) return;
    last = ms;
    paint(ms / 1000);
  }

  // A backgrounded tab should not be animating at all.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else if (!raf) {
      raf = requestAnimationFrame(frame);
    }
  });

  window.addEventListener('resize', resize);
  resize();
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    raf = requestAnimationFrame(frame);
  } else {
    ctx.fillStyle = '#050d09';
    ctx.fillRect(0, 0, W, H);
    helix(0);
    drawCells(0);
  }

  /* ---------- feeds ---------- */

  // Shown when a panel's feed cannot be reached, so the wall is still useful
  // with no server at all.
  const FALLBACK = {
    biology: [
      ['Wacky Science', 'https://www.youtube.com/@wacky.science'],
      ['Amoeba Sisters', 'https://www.youtube.com/@AmoebaSisters'],
      ['Ninja Nerd', 'https://www.youtube.com/@NinjaNerdOfficial'],
      ['Osmosis', 'https://www.youtube.com/@osmosis'],
    ],
    premed: [
      ['Med School Insiders', 'https://www.youtube.com/@MedSchoolInsiders'],
      ['Ninja Nerd', 'https://www.youtube.com/@NinjaNerdOfficial'],
    ],
    tennis: [
      ['Tennis Brothers', 'https://www.youtube.com/@TennisBrothers'],
      ['Tennis TV', 'https://www.youtube.com/@TennisTV'],
      ['ATP Tour', 'https://www.youtube.com/@atptour'],
    ],
    tennis_news: [['ESPN Tennis', 'https://www.espn.com/tennis/']],
    fun: [
      ['Avatar', 'https://www.youtube.com/@avatarthelastairbender'],
      ['Ninjago on LEGO', 'https://www.youtube.com/@LEGO'],
      ['Kurzgesagt', 'https://www.youtube.com/@kurzgesagt'],
    ],
  };

  const LABEL = {
    wacky_science: 'Wacky Science', amoeba_sisters: 'Amoeba Sisters',
    ninja_nerd: 'Ninja Nerd', professor_dave: 'Professor Dave',
    crash_course: 'Crash Course', osmosis: 'Osmosis', kurzgesagt: 'Kurzgesagt',
    orgo_tutor: 'Organic Chem Tutor', med_school_insiders: 'Med School Insiders',
    tennis_brothers: 'Tennis Brothers', tennis_tv: 'Tennis TV', atp_tour: 'ATP Tour',
    avatar: 'Avatar', lego: 'LEGO', tennis_news: 'ESPN',
  };

  function ago(iso) {
    const then = new Date(iso).getTime();
    if (!then) return '';
    const mins = Math.round((Date.now() - then) / 60000);
    if (mins < 60) return mins + 'm ago';
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return hrs + 'h ago';
    const days = Math.round(hrs / 24);
    if (days < 30) return days + 'd ago';
    return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function anchor(href, cls) {
    const a = el('a', cls);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function renderCard(item) {
    const a = anchor(item.link, 'card');
    if (item.thumb) {
      const wrap = el('div', 'card-thumb');
      const img = el('img');
      img.src = item.thumb;
      img.loading = 'lazy';
      img.alt = '';
      // A dead thumbnail should leave a clean block, not a broken-image icon.
      img.addEventListener('error', () => img.remove(), { once: true });
      wrap.appendChild(img);
      a.appendChild(wrap);
    }
    const body = el('div', 'card-body');
    body.appendChild(el('div', 'card-title', item.title));
    body.appendChild(el('div', 'card-meta',
      [LABEL[item.source] || item.source, ago(item.date)].filter(Boolean).join(' · ')));
    a.appendChild(body);
    return a;
  }

  function renderRow(item) {
    const a = anchor(item.link, 'row');
    if (item.thumb) {
      const img = el('img', 'row-thumb');
      img.src = item.thumb;
      img.loading = 'lazy';
      img.alt = '';
      img.addEventListener('error', () => img.remove(), { once: true });
      a.appendChild(img);
    }
    const body = el('div');
    body.appendChild(el('div', 'row-title', item.title));
    body.appendChild(el('div', 'row-meta',
      [LABEL[item.source] || item.source, ago(item.date)].filter(Boolean).join(' · ')));
    a.appendChild(body);
    return a;
  }

  function renderTextRow(item) {
    const a = anchor(item.link, 'trow');
    a.appendChild(el('span', 'trow-dot'));
    a.appendChild(el('span', 'trow-title', item.title));
    return a;
  }

  function renderFallback(slot, key) {
    slot.innerHTML = '';
    const note = el('div', 'state state-err', 'Live feed unavailable — open the sources directly:');
    slot.appendChild(note);
    const wrap = el('div', 'links');
    for (const [name, href] of FALLBACK[key] || []) {
      const a = anchor(href);
      a.textContent = name;
      wrap.appendChild(a);
    }
    slot.appendChild(wrap);
  }

  function skeleton(slot) {
    slot.innerHTML = '';
    const s = el('div', 'skel');
    for (let i = 0; i < 4; i++) s.appendChild(el('div', 'skel-line'));
    slot.appendChild(s);
  }

  async function loadPanel(panel) {
    const key = panel.dataset.feed;
    const slot = panel.querySelector('[data-slot]');
    const countEl = panel.querySelector('[data-count]');
    if (!slot) return;

    skeleton(slot);

    try {
      const res = await fetch(`/api/feed?src=${encodeURIComponent(key)}`);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data.ok || !data.items || !data.items.length) throw new Error('empty');

      const make = slot.classList.contains('feed-lg') ? renderCard
        : slot.classList.contains('feed-text') ? renderTextRow
        : renderRow;

      const frag = document.createDocumentFragment();
      for (const item of data.items) frag.appendChild(make(item));
      slot.innerHTML = '';
      slot.appendChild(frag);
      if (countEl) countEl.textContent = String(data.items.length).padStart(2, '0');
    } catch {
      renderFallback(slot, key);
      if (countEl) countEl.textContent = '--';
    }
  }

  const panels = Array.from(document.querySelectorAll('[data-feed]'));

  function loadAll() {
    return Promise.all(panels.map(loadPanel));
  }

  const refreshBtn = document.getElementById('refresh');
  const refreshLabel = document.getElementById('refresh-label');

  refreshBtn.addEventListener('click', async () => {
    refreshBtn.classList.add('is-busy');
    refreshLabel.textContent = 'LOADING';
    await loadAll();
    refreshBtn.classList.remove('is-busy');
    refreshLabel.textContent = 'REFRESH';
  });

  loadAll();

  /* ---------- task screenshot ---------- */

  const KEY = 'wall.shot.v1';
  const shot = document.getElementById('shot');
  const input = document.getElementById('shot-input');
  const empty = document.getElementById('shot-empty');
  const img = document.getElementById('shot-img');
  const btnReplace = document.getElementById('shot-replace');
  const btnClear = document.getElementById('shot-clear');

  function show(dataUrl) {
    img.src = dataUrl;
    img.hidden = false;
    empty.hidden = true;
    shot.classList.add('has-img');
    btnReplace.hidden = false;
    btnClear.hidden = false;
  }

  function clear() {
    img.removeAttribute('src');
    img.hidden = true;
    empty.hidden = false;
    shot.classList.remove('has-img');
    btnReplace.hidden = true;
    btnClear.hidden = true;
    try { localStorage.removeItem(KEY); } catch { /* storage blocked */ }
  }

  // Phone screenshots are several megabytes; localStorage caps out around five
  // for the whole origin. Downscale before storing or the write throws.
  function downscale(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('could not read file'));
      reader.onload = () => {
        const probe = new Image();
        probe.onerror = () => reject(new Error('not an image'));
        probe.onload = () => {
          const max = 1100;
          const scale = Math.min(1, max / Math.max(probe.width, probe.height));
          const c = document.createElement('canvas');
          c.width = Math.round(probe.width * scale);
          c.height = Math.round(probe.height * scale);
          c.getContext('2d').drawImage(probe, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.82));
        };
        probe.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function accept(file) {
    if (!file || !/^image\//.test(file.type)) return;
    try {
      const dataUrl = await downscale(file);
      show(dataUrl);
      try {
        localStorage.setItem(KEY, dataUrl);
      } catch {
        // Still displayed for this session, just not remembered.
        empty.hidden = true;
      }
    } catch (err) {
      console.error('screenshot failed', err);
    }
  }

  shot.addEventListener('click', () => {
    if (!shot.classList.contains('has-img')) { input.click(); return; }
    // Open the stored shot full size in its own tab.
    fetch(img.src)
      .then((r) => r.blob())
      .then((b) => window.open(URL.createObjectURL(b), '_blank', 'noopener'))
      .catch(() => input.click());
  });

  input.addEventListener('change', () => accept(input.files && input.files[0]));

  btnReplace.addEventListener('click', (e) => { e.stopPropagation(); input.click(); });
  btnClear.addEventListener('click', (e) => { e.stopPropagation(); clear(); });

  ['dragenter', 'dragover'].forEach((ev) =>
    shot.addEventListener(ev, (e) => { e.preventDefault(); shot.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((ev) =>
    shot.addEventListener(ev, (e) => { e.preventDefault(); shot.classList.remove('is-over'); }));

  shot.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    accept(f);
  });

  // Paste a screenshot straight from the clipboard.
  window.addEventListener('paste', (e) => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) {
      if (it.type && it.type.indexOf('image') === 0) { accept(it.getAsFile()); break; }
    }
  });

  try {
    const saved = localStorage.getItem(KEY);
    if (saved) show(saved);
  } catch { /* storage blocked; the slot just starts empty */ }
})();
