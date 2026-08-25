// The reactive core: an atom — glowing nucleus, three electron orbitals
// tumbling in 3D, drawn back-to-front so the rings genuinely pass behind and
// in front of the nucleus. Pure presentation; reads window.JARVIS.audioMeter,
// owns no app logic.
//
//   idle      calm. slow tumble, dim orbitals.
//   listening alive. nucleus waveform driven by real mic spectrum,
//             electrons accelerate, orbitals swell.
//   thinking  amber, fast tumble, tight nucleus pulse.
window.JARVIS = window.JARVIS || {};

(function () {
  const TEAL = [79, 209, 197];   // #4fd1c5  sampled from the wallpaper sky
  const AMBER = [246, 173, 85];  // #f6ad55  sampled from the sun
  const CORAL = [245, 101, 101]; // #f56565  sampled from the ridge line

  const ORBITALS = 3;
  const SEGMENTS = 84;           // per orbital
  const REPS = 3;                // spectrum wraps round the nucleus this often
  // POINTS must stay divisible by REPS*2, or the mirror index runs off the end
  // of the spectrum array and a single NaN smears round the whole ring.
  const POINTS = 168;

  function rgba(c, a) {
    return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.max(0, Math.min(1, a))})`;
  }

  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  function rotX(p, r) {
    const c = Math.cos(r), s = Math.sin(r);
    return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
  }
  function rotY(p, r) {
    const c = Math.cos(r), s = Math.sin(r);
    return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  }
  function rotZ(p, r) {
    const c = Math.cos(r), s = Math.sin(r);
    return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
  }

  function mount(canvas) {
    const ctx = canvas.getContext('2d');
    const meter = window.JARVIS.audioMeter;

    let state = 'idle';
    let energy = 0;
    let hueShift = 0;
    let bootProgress = 0;
    let booting = true;

    const wave = new Float32Array(POINTS);

    let w = 0, h = 0, R = 0, cx = 0, cy = 0;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      w = rect.width; h = rect.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      R = Math.min(w, h) * 0.5;
      cx = w / 2; cy = h / 2;
    }

    // Perspective projection. Returns [x, y, z, scale].
    function project(p) {
      const d = R * 2.6;
      const f = d / (d + p[2]);
      return [cx + p[0] * f, cy + p[1] * f, p[2], f];
    }

    // Orbital i's plane: tilt the XY circle, then fan the three planes apart
    // around Z, then tumble the whole atom over time.
    function place(p, i, t) {
      let q = rotX(p, 1.15);
      q = rotZ(q, (i * Math.PI * 2) / ORBITALS);
      q = rotY(q, t * 0.34 + Math.sin(t * 0.21) * 0.12);
      q = rotX(q, 0.22 + Math.sin(t * 0.17) * 0.06);
      return q;
    }

    function syntheticBin(i, t) {
      const a = (i / POINTS) * Math.PI * 2;
      return 0.5 + 0.5 * (Math.sin(a * 3 + t * 2.1) * 0.5 + Math.sin(a * 5 - t * 1.4) * 0.3 + Math.sin(a * 8 + t * 3.3) * 0.2);
    }

    function updateWave(t) {
      const spec = state === 'listening' ? meter.spectrum() : null;
      const useSynthetic = state === 'listening' && !spec;

      for (let i = 0; i < POINTS; i++) {
        let target = 0;

        if (state === 'listening') {
          if (spec) {
            const seg = POINTS / (REPS * 2);
            const k = i % (seg * 2);
            const idx = k < seg ? k : seg * 2 - 1 - k;
            const binF = (idx / (seg - 1)) * (spec.length - 1);
            const b0 = Math.max(0, Math.min(spec.length - 1, Math.floor(binF)));
            const b1 = Math.min(spec.length - 1, b0 + 1);
            const frac = binF - b0;
            target = (spec[b0] * (1 - frac) + spec[b1] * frac) * 0.95;
          } else if (useSynthetic) {
            target = syntheticBin(i, t) * 0.4;
          }
        } else if (state === 'thinking') {
          const a = (i / POINTS) * Math.PI * 2;
          const lobe = Math.max(0, Math.sin(a * 3 - t * 3.4));
          target = 0.035 + lobe * lobe * 0.16;
        } else {
          target = 0.035 + Math.sin(t * 0.9 + (i / POINTS) * Math.PI * 2) * 0.018;
        }

        // Guard: one non-finite value would smear through the smoothing pass
        // below and erase the entire ring, so never let one enter the array.
        if (!isFinite(target)) target = 0;
        wave[i] += (target - wave[i]) * 0.22;
        if (!isFinite(wave[i])) wave[i] = 0;
      }

      let prev = wave[POINTS - 1];
      for (let i = 0; i < POINTS; i++) {
        const next = wave[(i + 1) % POINTS];
        const cur = wave[i];
        wave[i] = prev * 0.25 + cur * 0.5 + next * 0.25;
        prev = cur;
      }
    }

    function drawTickRing(radius, count, len, rot, color, alpha, lw) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.strokeStyle = rgba(color, alpha);
      ctx.lineWidth = lw;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const l = i % 5 === 0 ? len * 2 : len;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
        ctx.lineTo(Math.cos(a) * (radius + l), Math.sin(a) * (radius + l));
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawArcSegments(radius, rot, color, alpha, lw, segs) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.strokeStyle = rgba(color, alpha);
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      const r = Math.max(0, radius);
      for (const [from, to] of segs) {
        ctx.beginPath();
        ctx.arc(0, 0, r, from, to);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawNucleus(t, accent, lvl, boot) {
      const baseR = R * 0.17 * boot * (1 + lvl * 0.20);

      // Reactive outline around the nucleus.
      ctx.save();
      ctx.shadowBlur = 16 + energy * 24;
      ctx.shadowColor = rgba(accent, 0.6);
      ctx.beginPath();
      for (let i = 0; i <= POINTS; i++) {
        const idx = i % POINTS;
        const a = (idx / POINTS) * Math.PI * 2 - Math.PI / 2;
        const r = baseR * (1 + wave[idx] * 1.25);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const fill = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseR * 2.4);
      fill.addColorStop(0, rgba(accent, 0.5 + energy * 0.2));
      fill.addColorStop(0.5, rgba(accent, 0.16 + energy * 0.10));
      fill.addColorStop(1, rgba(accent, 0));
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = rgba(accent, 0.8 + energy * 0.2);
      ctx.lineWidth = 1.5 + energy;
      ctx.stroke();
      ctx.restore();

      // Hot centre.
      // Clamped: canvas throws IndexSizeError on a negative arc radius, which
      // kills the whole render loop for one bad frame.
      const coreR = Math.max(0, baseR * (0.62 + lvl * 0.18 + (state === 'thinking' ? 0.06 * Math.sin(t * 8) : 0)));
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
      core.addColorStop(0, 'rgba(255,255,255,0.98)');
      core.addColorStop(0.4, rgba(accent, 0.9));
      core.addColorStop(1, rgba(accent, 0));
      ctx.save();
      ctx.shadowBlur = 34 + lvl * 46;
      ctx.shadowColor = rgba(accent, 0.85);
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    let last = performance.now();

    function frame(now) {
      const t = now / 1000;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      const targetEnergy = state === 'listening' ? 1 : state === 'thinking' ? 0.55 : 0;
      energy += (targetEnergy - energy) * Math.min(1, dt * 6);
      const targetHue = state === 'thinking' ? 1 : 0;
      hueShift += (targetHue - hueShift) * Math.min(1, dt * 5);
      if (booting) bootProgress += (1 - bootProgress) * Math.min(1, dt * 2.2);
      const boot = booting ? Math.min(1, bootProgress * 1.05) : 1;

      const accent = mix(TEAL, AMBER, hueShift);
      const live = meter.isLive();
      const lvl = state === 'listening' ? (live ? meter.level() : 0.34) : 0;

      updateWave(t);
      ctx.clearRect(0, 0, w, h);

      // --- flat HUD furniture, behind the atom --------------------------
      const spin = t * (0.12 + energy * 0.5 + hueShift * 0.8);
      drawTickRing(R * 0.97 * boot, 72, R * 0.022, -spin * 0.3, accent, 0.22 + energy * 0.2, 1);
      drawArcSegments(R * 0.90 * boot, spin * 0.6, accent, 0.30 + energy * 0.28, 1.2, [
        [-0.4, 0.7], [1.9, 2.8], [3.7, 4.7],
      ]);

      // --- atom: build every segment, then paint back-to-front ----------
      const orbitR = R * 0.72 * boot * (1 + lvl * 0.13);
      const drawables = [];

      for (let i = 0; i < ORBITALS; i++) {
        const dir = i % 2 === 0 ? 1 : -1;

        let prev = null;
        for (let s = 0; s <= SEGMENTS; s++) {
          const th = (s / SEGMENTS) * Math.PI * 2;
          const local = [Math.cos(th) * orbitR, Math.sin(th) * orbitR, 0];
          const cur = project(place(local, i, t));
          if (prev) {
            drawables.push({
              kind: 'seg',
              z: (prev[2] + cur[2]) / 2,
              x1: prev[0], y1: prev[1], x2: cur[0], y2: cur[1],
              f: (prev[3] + cur[3]) / 2,
            });
          }
          prev = cur;
        }

        // Electron riding this orbital.
        const eth = t * (0.55 + energy * 2.6) * dir + (i * Math.PI * 2) / ORBITALS;
        const ep = project(place([Math.cos(eth) * orbitR, Math.sin(eth) * orbitR, 0], i, t));
        drawables.push({ kind: 'electron', z: ep[2], x: ep[0], y: ep[1], f: ep[3] });
      }

      drawables.sort((a, b) => a.z - b.z);

      const drawOne = (d) => {
        // Depth cue: things behind the nucleus dim and thin out.
        const depth = (d.f - 0.72) / 0.56; // ~0 at back, ~1 at front
        const dd = Math.max(0, Math.min(1, depth));
        if (d.kind === 'seg') {
          ctx.strokeStyle = rgba(accent, (0.16 + dd * 0.56) * (0.66 + energy * 0.34));
          ctx.lineWidth = 0.8 + dd * 1.7;
          ctx.beginPath();
          ctx.moveTo(d.x1, d.y1);
          ctx.lineTo(d.x2, d.y2);
          ctx.stroke();
        } else {
          const r = (2.2 + dd * 3.2) * (1 + energy * 0.45);
          ctx.save();
          ctx.shadowBlur = 12 + dd * 16 + energy * 14;
          ctx.shadowColor = rgba(accent, 0.9);
          ctx.fillStyle = rgba(accent, 0.55 + dd * 0.45);
          ctx.beginPath();
          ctx.arc(d.x, d.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      };

      for (const d of drawables) if (d.z >= 0) drawOne(d); // far side (z+ is away)
      drawNucleus(t, accent, lvl, boot);
      for (const d of drawables) if (d.z < 0) drawOne(d);  // near side

      if (state === 'listening' && !live) {
        ctx.fillStyle = rgba(CORAL, 0.7);
        ctx.font = '9px Consolas, "SF Mono", ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('NO MIC SIGNAL', cx, cy + R * 1.06);
      }

      requestAnimationFrame(frame);
    }

    function setState(next) {
      state = next;
      if (next === 'listening') meter.start();
    }

    function endBoot() { booting = false; }

    resize();
    window.addEventListener('resize', resize);
    requestAnimationFrame(frame);

    return { setState, endBoot };
  }

  window.JARVIS.orb = { mount };
})();
