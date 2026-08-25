// Business logic for the task capability: fuzzy matching + spoken responses.
// Talks to window.JARVIS.store only; router.js dispatches into here.
window.JARVIS = window.JARVIS || {};
window.JARVIS.handlers = window.JARVIS.handlers || {};

(function () {
  const store = window.JARVIS.store;

  function normalize(s) {
    return (s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  }

  function scoreMatch(query, title) {
    const q = normalize(query);
    const t = normalize(title);
    if (!q || !t) return 0;
    if (t === q) return 100;
    if (t.includes(q) || q.includes(t)) return 80;
    const qWords = new Set(q.split(/\s+/));
    const tWords = t.split(/\s+/).filter(Boolean);
    if (tWords.length === 0) return 0;
    const overlap = tWords.filter((w) => qWords.has(w)).length;
    return (overlap / Math.max(qWords.size, tWords.length)) * 60;
  }

  function findBestMatch(query, tasksList) {
    let best = null;
    let bestScore = 0;
    for (const task of tasksList) {
      const score = scoreMatch(query, task.title);
      if (score > bestScore) {
        bestScore = score;
        best = task;
      }
    }
    return bestScore >= 30 ? best : null;
  }

  function spokenDate(due) {
    const [y, m, d] = due.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  }

  async function addTask({ title, due }) {
    await store.addTask({ title, due: due || null });
    return due ? `Added "${title}", due ${spokenDate(due)}.` : `Added "${title}".`;
  }

  async function listTasks() {
    const all = await store.getTasks();
    const open = all.filter((t) => !t.completed);
    if (open.length === 0) return 'You have nothing on your list.';
    const spoken = open.map((t) => (t.due ? `${t.title}, due ${spokenDate(t.due)}` : t.title)).join('. ');
    return `You have ${open.length} task${open.length === 1 ? '' : 's'}: ${spoken}.`;
  }

  async function completeTask({ title }) {
    const all = await store.getTasks();
    const match = findBestMatch(title, all.filter((t) => !t.completed));
    if (!match) return `I couldn't find a task matching "${title}".`;
    await store.completeTask(match.id);
    return `Marked "${match.title}" done.`;
  }

  async function deleteTask({ title }) {
    const all = await store.getTasks();
    const match = findBestMatch(title, all);
    if (!match) return `I couldn't find a task matching "${title}".`;
    await store.deleteTask(match.id);
    return `Deleted "${match.title}".`;
  }

  window.JARVIS.handlers.tasks = { addTask, listTasks, completeTask, deleteTask };
})();
