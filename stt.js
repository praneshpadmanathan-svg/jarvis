// SEALED SEAM — the only file that knows about webkitSpeechRecognition.
// Phase 2 replaces this body with a Groq Whisper API call (this API is
// Google-key-backed and will not reliably survive into the Tauri webview).
// Nothing else in the codebase may reference speech-recognition internals.
//
// Exposed contract: async transcribe(signal, onInterim?) -> transcript string,
// rejects on error/empty result. Pass an AbortController's signal; abort()
// stops listening and resolves with whatever was captured so far.
// onInterim (optional) is called with the running transcript as it updates,
// so the caller can render a live "listening" preview without this file
// leaking recognition internals to app.js.
window.JARVIS = window.JARVIS || {};

(function () {
  async function transcribe(signal, onInterim) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      throw new Error('Speech recognition is not supported in this browser.');
    }
    if (signal && signal.aborted) {
      throw new Error('aborted before start');
    }

    return new Promise((resolve, reject) => {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      let finalTranscript = '';

      function cleanup() {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        if (signal) signal.removeEventListener('abort', onAbort);
      }

      function onAbort() {
        try {
          recognition.stop();
        } catch {
          // already stopped
        }
      }
      if (signal) signal.addEventListener('abort', onAbort);

      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += chunk;
          } else {
            interim += chunk;
          }
        }
        if (onInterim) onInterim((finalTranscript + interim).trim());
      };

      recognition.onerror = (event) => {
        cleanup();
        reject(new Error(event.error || 'speech recognition error'));
      };

      recognition.onend = () => {
        cleanup();
        const result = finalTranscript.trim();
        if (result) resolve(result);
        else reject(new Error('empty transcript'));
      };

      recognition.start();
    });
  }

  window.JARVIS.stt = { transcribe };
})();
