// Mic amplitude/spectrum for VISUALISATION ONLY. Deliberately separate from
// stt.js: that seam owns speech recognition, this owns "how loud is it right
// now". Keeping them apart means the Phase 2 Groq Whisper swap doesn't touch
// the orb, and the orb doesn't reach into recognition internals.
//
// Degrades silently: if getUserMedia is unavailable (file:// is not a secure
// context) or the user denies the mic, isLive() returns false and the orb
// falls back to a synthetic waveform.
window.JARVIS = window.JARVIS || {};

(function () {
  const BINS = 64;

  let ctx = null;
  let analyser = null;
  let stream = null;
  let freqData = null;
  let live = false;
  let starting = null;

  async function start() {
    if (live) return true;
    if (starting) return starting;

    starting = (async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        ctx = new AudioCtx();
        if (ctx.state === 'suspended') await ctx.resume();
        analyser = ctx.createAnalyser();
        analyser.fftSize = BINS * 4;
        analyser.smoothingTimeConstant = 0.75;
        ctx.createMediaStreamSource(stream).connect(analyser);
        freqData = new Uint8Array(analyser.frequencyBinCount);
        live = true;
        return true;
      } catch (err) {
        console.info('Audio meter unavailable, using synthetic waveform:', err.message);
        live = false;
        return false;
      } finally {
        starting = null;
      }
    })();

    return starting;
  }

  function stop() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    stream = null;
    ctx = null;
    analyser = null;
    live = false;
  }

  function isLive() {
    return live;
  }

  // Returns BINS values in 0..1, low frequencies first.
  function spectrum() {
    if (!live || !analyser) return null;
    analyser.getByteFrequencyData(freqData);
    const out = new Float32Array(BINS);
    for (let i = 0; i < BINS; i++) out[i] = freqData[i] / 255;
    return out;
  }

  function level() {
    const s = spectrum();
    if (!s) return 0;
    let sum = 0;
    for (let i = 0; i < s.length; i++) sum += s[i] * s[i];
    return Math.min(1, Math.sqrt(sum / s.length) * 2.2);
  }

  window.JARVIS.audioMeter = { start, stop, isLive, spectrum, level, BINS };
})();
