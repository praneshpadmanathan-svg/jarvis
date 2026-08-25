// Screen-vision capability. Grabs a frame via the screen seam, sends it to the
// local bridge, speaks the answer. Adding this meant adding this handler and a
// router line — nothing else changed.
window.JARVIS = window.JARVIS || {};
window.JARVIS.handlers = window.JARVIS.handlers || {};

(function () {
  const store = window.JARVIS.store;

  async function ask(question) {
    const image = await window.JARVIS.screen.grab();
    const res = await fetch('/api/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image, question }),
    });
    return res.json();
  }

  // getDisplayMedia rejects with terse DOM errors; say something a person can
  // act on instead of reading "Permission denied" aloud.
  function describeError(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || /permission denied/i.test(err.message || '')) {
      return 'You did not pick a screen to share, so I cannot see anything.';
    }
    if (name === 'NotFoundError') return 'No screen was available to capture.';
    if (name === 'NotSupportedError') return 'This browser will not let me capture the screen here.';
    return err && err.message ? err.message : 'Something went wrong looking at your screen.';
  }

  function unavailable(data) {
    if (data.available === false) {
      return 'I can see your screen, but Claude Code is not installed, so I cannot read it yet.';
    }
    if (data.error) return 'I could not read the screen just now.';
    return null;
  }

  async function lookAtScreen({ question }) {
    try {
      const data = await ask(question || 'Describe what is on this screen.');
      return unavailable(data) || data.text || 'I saw the screen but got nothing back.';
    } catch (err) {
      return describeError(err);
    }
  }

  async function screenToTasks({ question }) {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const data = await ask(
        `Today is ${today}. List every task, assignment or deadline visible. ` +
        'Reply with ONLY a JSON array, no prose: [{"title":string,"due":"YYYY-MM-DD"|null}]. ' +
        'Empty array if there are none.'
      );

      const bad = unavailable(data);
      if (bad) return bad;

      const m = (data.text || '').match(/\[[\s\S]*\]/);
      if (!m) return 'I could not find any tasks on that screen.';

      const items = JSON.parse(m[0]);
      if (!Array.isArray(items) || items.length === 0) return 'I could not find any tasks on that screen.';

      let added = 0;
      for (const it of items) {
        if (!it || typeof it.title !== 'string' || !it.title.trim()) continue;
        const due = /^\d{4}-\d{2}-\d{2}$/.test(it.due || '') ? it.due : null;
        await store.addTask({ title: it.title.trim(), due });
        added++;
      }

      if (added === 0) return 'I could not find any tasks on that screen.';
      return `Added ${added} task${added === 1 ? '' : 's'} from your screen.`;
    } catch (err) {
      return describeError(err);
    }
  }

  async function answer({ text }) {
    return text || "I didn't catch that.";
  }

  window.JARVIS.handlers.vision = { lookAtScreen, screenToTasks, answer };
})();
