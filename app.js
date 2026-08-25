// Wiring + UI rendering only. No speech, parsing, or storage logic lives
// here — it all goes through window.JARVIS.{stt,parser,router,store}.
(function () {
  const { stt, tts, parser, router, store, orb: orbFactory } = window.JARVIS;

  const statusEl = document.getElementById('status');
  const statusDot = document.getElementById('status-dot');
  const logListEl = document.getElementById('log-list');
  const telSrc = document.getElementById('tel-src');
  const telBrain = document.getElementById('tel-brain');
  const telVision = document.getElementById('tel-vision');
  const fsBtn = document.getElementById('fs-btn');
  const interimEl = document.getElementById('interim');
  const replyEl = document.getElementById('reply');
  const taskListEl = document.getElementById('task-list');
  const tasksCountEl = document.getElementById('tasks-count');
  const textForm = document.getElementById('text-form');
  const textInput = document.getElementById('text-input');
  const telOpen = document.getElementById('tel-open');
  const telDone = document.getElementById('tel-done');
  const telMic = document.getElementById('tel-mic');
  const telTime = document.getElementById('tel-time');
  const telDate = document.getElementById('tel-date');

  const orb = orbFactory.mount(document.getElementById('orb'));

  let abortController = null;
  let holding = false;

  const STATE_LABEL = { idle: 'STANDBY', listening: 'LISTENING', thinking: 'PROCESSING' };

  function setState(state) {
    statusEl.dataset.state = state;
    statusDot.dataset.state = state;
    statusEl.textContent = STATE_LABEL[state] || STATE_LABEL.idle;
    telMic.textContent = state === 'idle' ? 'STANDBY' : STATE_LABEL[state];
    telMic.classList.toggle('alert', state !== 'idle');
    orb.setState(state);
  }

  const MAX_LOG = 40;

  function log(text, isCommand) {
    const li = document.createElement('li');
    li.className = 'log-item' + (isCommand ? ' is-cmd' : '');

    const time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = new Date().toLocaleTimeString('en-GB', { hour12: false }).slice(0, 5);

    const body = document.createElement('span');
    body.className = 'log-text';
    body.textContent = (isCommand ? '> ' : '') + text;

    li.append(time, body);
    logListEl.prepend(li);
    while (logListEl.children.length > MAX_LOG) logListEl.lastChild.remove();
  }

  function formatDue(due) {
    const [y, m, d] = due.split('-').map(Number);
    return new Date(y, m - 1, d)
      .toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      .toUpperCase();
  }

  async function renderTasks() {
    const tasks = await store.getTasks();
    taskListEl.innerHTML = '';

    const open = tasks.filter((t) => !t.completed).length;
    const done = tasks.length - open;
    tasksCountEl.textContent = String(open).padStart(2, '0');
    telOpen.textContent = String(open).padStart(2, '0');
    telDone.textContent = String(done).padStart(2, '0');

    if (tasks.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'NO ACTIVE DIRECTIVES';
      taskListEl.appendChild(empty);
      return;
    }

    for (const task of tasks) {
      const li = document.createElement('li');
      li.className = 'task-row' + (task.completed ? ' completed' : '');

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'task-check';
      check.checked = !!task.completed;
      check.addEventListener('change', async () => {
        if (check.checked) {
          await store.completeTask(task.id);
          await renderTasks();
        }
      });

      const title = document.createElement('span');
      title.className = 'task-title';
      title.textContent = task.title;

      li.append(check, title);

      if (task.due) {
        const due = document.createElement('span');
        due.className = 'task-due';
        due.textContent = formatDue(task.due);
        li.appendChild(due);
      }

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'task-del';
      del.textContent = '✕';
      del.setAttribute('aria-label', 'Delete task');
      del.addEventListener('click', async () => {
        await store.deleteTask(task.id);
        await renderTasks();
      });
      li.appendChild(del);

      taskListEl.appendChild(li);
    }
  }

  async function handleTranscript(transcript) {
    setState('thinking');
    interimEl.textContent = transcript;
    log(transcript, true);
    const intent = await parser.parse(transcript);
    const response = await router.route(intent);
    tts.speak(response);
    replyEl.textContent = response;
    log(response, false);
    await renderTasks();
    setState('idle');
    setTimeout(() => {
      if (statusEl.dataset.state === 'idle') interimEl.textContent = '';
    }, 1200);
  }

  function isTypingTarget(el) {
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    if (isTypingTarget(document.activeElement)) return;
    if (holding) return;
    e.preventDefault();

    holding = true;
    abortController = new AbortController();
    telSrc.textContent = 'VOICE';
    setState('listening');
    interimEl.textContent = '';
    replyEl.textContent = '';

    stt
      .transcribe(abortController.signal, (partial) => {
        interimEl.textContent = partial;
      })
      .then(handleTranscript)
      .catch((err) => {
        console.warn('Transcription ended without a usable result:', err.message);
        interimEl.textContent = '';
        replyEl.textContent = 'NO INPUT DETECTED';
        setState('idle');
      });
  });

  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space') return;
    if (!holding) return;
    holding = false;
    if (abortController) abortController.abort();
  });

  textForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = textInput.value.trim();
    if (!value) return;
    textInput.value = '';
    telSrc.textContent = 'KEYBOARD';
    await handleTranscript(value);
  });

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch((err) => log('Fullscreen refused: ' + err.message));
  }

  fsBtn.addEventListener('click', toggleFullscreen);
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'f' && e.key !== 'F') return;
    if (isTypingTarget(document.activeElement)) return;
    e.preventDefault();
    toggleFullscreen();
  });

  function tickClock() {
    const now = new Date();
    telTime.textContent = now.toLocaleTimeString('en-GB');
    telDate.textContent = now
      .toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
      .toUpperCase();
  }
  tickClock();
  setInterval(tickClock, 1000);

  // Boot sequence hands off to the live HUD.
  setTimeout(() => {
    document.body.classList.remove('booting');
    orb.endBoot();
  }, 1800);

  // Only fade the video in once it can actually play, so a slow decode shows
  // the wallpaper poster instead of a black rectangle.
  const bgVideo = document.getElementById('backdrop-video');
  if (bgVideo) {
    // The loop is a big file, so 'canplay' alone can be seconds away and the
    // still wallpaper sits there looking like the video is broken. Reveal on
    // whichever readiness event lands first, and nudge play() ourselves —
    // autoplay is muted so it is allowed, but a throttled tab can still
    // arrive paused with frames already decoded.
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      bgVideo.classList.add('is-ready');
    };
    const nudge = () => {
      if (bgVideo.readyState >= 2) reveal();
      if (bgVideo.paused) bgVideo.play().catch(() => { /* autoplay refused; the frame still shows */ });
    };
    for (const ev of ['loadeddata', 'canplay', 'canplaythrough', 'playing']) {
      bgVideo.addEventListener(ev, nudge);
    }
    nudge();
    bgVideo.addEventListener('error', () => log('Backdrop video failed; using still wallpaper.', false), { once: true });
  }

  // Report whether the Claude Code bridge is live, so it's obvious from the
  // HUD whether commands are local-only or can escalate.
  fetch('/api/status')
    .then((r) => r.json())
    .then((d) => {
      telBrain.textContent = d.available ? `CLAUDE·${String(d.model).toUpperCase()}` : 'LOCAL';
      telBrain.classList.toggle('alert', !!d.available);
      log(d.available ? `Claude Code online (${d.model}, read-only).` : 'Regex parser only — Claude Code not installed.', false);
    })
    .catch(() => { telBrain.textContent = 'LOCAL'; });

  setInterval(() => {
    const on = window.JARVIS.screen.isShared();
    telVision.textContent = on ? 'SHARED' : 'OFF';
    telVision.classList.toggle('alert', on);
  }, 1000);

  renderTasks();
  setState('idle');
  log('Systems online.', false);
})();
