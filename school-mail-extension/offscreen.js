// Loads a Classroom To-do URL into the hidden frame when the worker asks.
// The content script inside the frame does the reading and reports back.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'desk-offscreen-load' && /^https:\/\/classroom\.google\.com\/u\/\d+\/a\/(not-turned-in|missing)\/all$/.test(msg.url)) {
    document.getElementById('f').src = msg.url;
  }
});
