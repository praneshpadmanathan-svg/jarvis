// SEALED SEAM — the only file that knows how a screen frame is captured.
// Phase 2 replaces this body with Tauri's native capture (no picker, and
// "monitor 1" becomes selectable by name). Nothing else may touch
// getDisplayMedia.
//
// Exposed contract:
//   async grab() -> PNG data URL, or throws.
//   isShared()   -> whether a display is currently shared.
//   stop()       -> release the display stream.
//
// Chrome requires a user gesture and its own picker for the FIRST capture and
// gives no way to preselect a monitor. Once picked, the stream is held open so
// later grabs are silent.
window.JARVIS = window.JARVIS || {};

(function () {
  let stream = null;
  let video = null;

  function isShared() {
    return !!(stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));
  }

  function stop() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) { video.srcObject = null; video.remove(); video = null; }
  }

  async function ensureStream() {
    if (isShared()) return;
    stop();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw new Error('Screen capture needs a secure context — open this over http://localhost, not from a file.');
    }

    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1 },
      audio: false,
    });

    // If the user hits Chrome's "Stop sharing" bar, drop our handle too.
    stream.getVideoTracks()[0].addEventListener('ended', stop);

    video = document.createElement('video');
    video.style.cssText = 'position:absolute;left:-99999px;top:0;width:2px;height:2px';
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    document.body.appendChild(video);
    await video.play();

    // One frame must land before the first grab, or we capture a blank buffer.
    if (!video.videoWidth) {
      await new Promise((resolve, reject) => {
        const done = () => resolve();
        video.addEventListener('loadeddata', done, { once: true });
        setTimeout(() => (video.videoWidth ? resolve() : reject(new Error('no frame from display'))), 4000);
      });
    }
  }

  async function grab() {
    await ensureStream();

    // Downscale: a 4K frame is far more pixels than the model needs, and the
    // smaller payload keeps the round trip quick.
    const maxW = 1400;
    const scale = Math.min(1, maxW / video.videoWidth);
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(video, 0, 0, w, h);
    return canvas.toDataURL('image/png');
  }

  window.JARVIS.screen = { grab, isShared, stop };
})();
