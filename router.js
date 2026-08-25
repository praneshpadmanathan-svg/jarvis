// Dispatches an intent object to its handler. Adding a capability means
// adding one handler here and nothing else changes.
window.JARVIS = window.JARVIS || {};

(function () {
  const tasks = window.JARVIS.handlers.tasks;
  const vision = window.JARVIS.handlers.vision;

  const handlers = {
    add_task: tasks.addTask,
    list_tasks: tasks.listTasks,
    complete_task: tasks.completeTask,
    delete_task: tasks.deleteTask,
    look_at_screen: vision.lookAtScreen,
    screen_to_tasks: vision.screenToTasks,
    answer: vision.answer,
    unknown: async () => "I didn't catch that.",
  };

  async function route(intent) {
    const handler = handlers[intent.action] || handlers.unknown;
    try {
      return await handler(intent.params || {});
    } catch (err) {
      console.error('Handler error', err);
      return 'Something went wrong.';
    }
  }

  window.JARVIS.router = { route };
})();
