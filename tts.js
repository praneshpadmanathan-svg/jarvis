// Speaks a response string via the Web Speech Synthesis API.
window.JARVIS = window.JARVIS || {};

(function () {
  function speak(text) {
    if (!text || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    window.speechSynthesis.speak(utterance);
  }

  window.JARVIS.tts = { speak };
})();
