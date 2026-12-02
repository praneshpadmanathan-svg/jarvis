// Seam: async-shaped localStorage CRUD. Phase 1 swaps the body for Supabase
// calls; nothing outside this file may touch localStorage directly.
window.JARVIS = window.JARVIS || {};

(function () {
  const KEY = 'jarvis.tasks';

  function readAll() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function writeAll(tasks) {
    localStorage.setItem(KEY, JSON.stringify(tasks));
  }

  function uid() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  async function getTasks() {
    return readAll().sort((a, b) => {
      if (!!a.completed !== !!b.completed) return a.completed ? 1 : -1;
      if (a.due && b.due) return a.due.localeCompare(b.due);
      if (a.due) return -1;
      if (b.due) return 1;
      return a.createdAt - b.createdAt;
    });
  }

  async function addTask({ title, due = null }) {
    const tasks = readAll();
    const task = { id: uid(), title, due, completed: false, createdAt: Date.now() };
    tasks.push(task);
    writeAll(tasks);
    return task;
  }

  async function completeTask(id) {
    const tasks = readAll();
    const task = tasks.find((t) => t.id === id);
    if (task) task.completed = true;
    writeAll(tasks);
    return task;
  }

  async function setCompleted(id, completed) {
    const tasks = readAll();
    const task = tasks.find((t) => t.id === id);
    if (task) task.completed = !!completed;
    writeAll(tasks);
    return task;
  }

  async function deleteTask(id) {
    const tasks = readAll().filter((t) => t.id !== id);
    writeAll(tasks);
  }

  window.JARVIS.store = { getTasks, addTask, completeTask, setCompleted, deleteTask };
})();
