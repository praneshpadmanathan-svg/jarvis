// Living wallpaper for the desk. The night-garden picture is a still, so this
// reads the picture itself to find what should move — the cyan waterfall and
// pool, the stars, the lanterns, the moon — and animates light on top of it:
// water falls and shimmers, stars twinkle, lanterns flicker, fireflies drift, leaves fall,
// and now and then a star shoots across the sky.
//
// Your own wallpaper: set "wallpaper" in desk.config.json to a file in this
// folder (a .jpg/.png, an animated .gif/.webp, or an .mp4/.webm loop). Your own
// file plays as it is; the effects only run on the built-in garden.
(function () {
  const DEFAULT = 'assets/night-garden.jpg';
  const wrap = document.getElementById('wallpaper');
  const img = document.getElementById('wallImg');
  const canvas = document.getElementById('wallFx');
  if (!wrap || !img || !canvas) return;
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------------------------------------------------------- source
  async function chooseSource() {
    let src = DEFAULT;
    try {
      const c = await (await fetch('/api/desk/config')).json();
      if (c.wallpaper && /^[\w./-]+$/.test(c.wallpaper) && !c.wallpaper.includes('..')) src = c.wallpaper;
    } catch { /* no server: keep the garden */ }
    if (src === DEFAULT) return true;
    if (/\.(mp4|webm)$/i.test(src)) {
      const v = document.createElement('video');
      Object.assign(v, { src, autoplay: true, loop: true, muted: true, playsInline: true });
      v.id = 'wallImg'; v.setAttribute('aria-hidden', 'true');
      img.replaceWith(v);
    } else {
      img.src = src;
    }
    canvas.remove();
    return false;
  }

  // ---------------------------------------------------------------- analysis
  // Work on a 1000px-wide copy of the picture; everything found is stored in
  // those coordinates and mapped to the screen every frame.
  const AW = 1000;
  let A = null; // analysis results

  function analyse() {
    const AH = Math.round(AW * img.naturalHeight / img.naturalWidth);
    const c = document.createElement('canvas');
    c.width = AW; c.height = AH;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, AW, AH);
    const px = g.getImageData(0, 0, AW, AH).data;
    const at = (x, y) => (y * AW + x) * 4;
    const lum = (i) => 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];

    // Glowing water: bright cyan. Waterfall = the column on the left above the
    // pool; pool = the lower band.
    const fall = new Uint8ClampedArray(AW * AH);
    const pool = new Uint8ClampedArray(AW * AH);
    let fb = [AW, AH, 0, 0], pb = [AW, AH, 0, 0];
    // Warm lantern light.
    const warm = new Uint8Array(AW * AH);
    for (let y = 0; y < AH; y++) {
      for (let x = 0; x < AW; x++) {
        const i = at(x, y), r = px[i], gg = px[i + 1], b = px[i + 2];
        const cyan = b > 150 && gg > 120 && (gg + b) / 2 - r > 70;
        if (cyan) {
          const strength = Math.min(255, (gg + b) / 2);
          if (x < AW * 0.27 && y < AH * 0.84 && y > AH * 0.05) {
            fall[y * AW + x] = strength;
            fb = [Math.min(fb[0], x), Math.min(fb[1], y), Math.max(fb[2], x), Math.max(fb[3], y)];
          } else if (y > AH * 0.72) {
            pool[y * AW + x] = strength;
            pb = [Math.min(pb[0], x), Math.min(pb[1], y), Math.max(pb[2], x), Math.max(pb[3], y)];
          }
        }
        if (r > 235 && gg > 175 && b < 150 && r - b > 110) warm[y * AW + x] = 1;
      }
    }

    // Lanterns: clusters of warm pixels.
    const lanterns = [];
    const seen = new Uint8Array(AW * AH);
    for (let p = 0; p < warm.length; p++) {
      if (!warm[p] || seen[p]) continue;
      const stack = [p]; seen[p] = 1;
      let n = 0, sx = 0, sy = 0;
      while (stack.length) {
        const q = stack.pop(); const qx = q % AW, qy = (q / AW) | 0;
        n++; sx += qx; sy += qy;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= AW || ny >= AH) continue;
          const nq = ny * AW + nx;
          if (warm[nq] && !seen[nq]) { seen[nq] = 1; stack.push(nq); }
        }
      }
      if (n >= 12) lanterns.push({ x: sx / n, y: sy / n, r: Math.sqrt(n / Math.PI), ph: Math.random() * 100 });
    }

    // Stars: small bright points in the open sky (the upper band), brighter
    // than everything a few pixels away.
    const stars = [];
    const skyBottom = AH * 0.3;
    for (let y = 3; y < skyBottom; y++) {
      for (let x = 3; x < AW - 3; x++) {
        const i = at(x, y), L = lum(i);
        if (L < 150) continue;
        let isMax = true, ring = 0;
        for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, -2], [2, -2], [-2, 2]]) {
          const L2 = lum(at(x + dx, y + dy));
          ring += L2;
          if (L2 > L - 40) isMax = false;
        }
        if (!isMax) continue;
        for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) if (lum(at(x + dx, y + dy)) > L) isMax = false;
        if (!isMax || ring / 8 > 120) continue;
        stars.push({ x, y, b: Math.min(1, (L - 120) / 135), ph: Math.random() * Math.PI * 2, w: 0.6 + Math.random() * 1.8 });
      }
    }

    // Moon: the big bright disc in the top right.
    let mn = 0, mx = 0, my = 0;
    for (let y = 0; y < AH * 0.2; y++) for (let x = Math.round(AW * 0.6); x < AW; x++) {
      if (lum(at(x, y)) > 225) { mn++; mx += x; my += y; }
    }
    const moon = mn > 40 ? { x: mx / mn, y: my / mn, r: Math.sqrt(mn / Math.PI) } : null;

    const crop = (mask, b) => {
      const w = Math.max(1, b[2] - b[0] + 1), h = Math.max(1, b[3] - b[1] + 1);
      const m = document.createElement('canvas'); m.width = w; m.height = h;
      const mg = m.getContext('2d'); const id = mg.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = mask[(y + b[1]) * AW + (x + b[0])];
        const k = (y * w + x) * 4;
        id.data[k] = id.data[k + 1] = id.data[k + 2] = 255; id.data[k + 3] = v;
      }
      mg.putImageData(id, 0, 0);
      return { canvas: m, x: b[0], y: b[1], w, h };
    };

    A = {
      AH, stars, lanterns, moon,
      fall: fb[2] > fb[0] ? crop(fall, fb) : null,
      pool: pb[2] > pb[0] ? crop(pool, pb) : null,
    };
    A.fallTex = A.fall && streakTexture(A.fall.w, A.fall.h, 'v');
    A.poolTex = A.pool && streakTexture(A.pool.w, A.pool.h, 'h');
    A.fallWork = A.fall && Object.assign(document.createElement('canvas'), { width: A.fall.w, height: A.fall.h });
    A.poolWork = A.pool && Object.assign(document.createElement('canvas'), { width: A.pool.w, height: A.pool.h });
    A.flies = Array.from({ length: 38 }, () => newFly(true));
    A.leaves = Array.from({ length: 24 }, () => newLeaf(true));
  }

  // A tileable texture of soft light streaks: vertical for falling water,
  // horizontal glints for the pool. Twice as long so it can scroll.
  function streakTexture(w, h, dir) {
    const c = document.createElement('canvas');
    if (dir === 'v') { c.width = w; c.height = h * 2; } else { c.width = w * 2; c.height = h; }
    const g = c.getContext('2d');
    const count = dir === 'v' ? Math.max(18, w * 0.9) : Math.max(30, h * 1.2);
    for (let k = 0; k < count; k++) {
      g.globalAlpha = 0.25 + Math.random() * 0.6;
      if (dir === 'v') {
        const x = Math.random() * w, len = h * (0.08 + Math.random() * 0.3), y = Math.random() * h;
        const grd = g.createLinearGradient(0, y, 0, y + len);
        grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.5, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        const bw = 0.6 + Math.random() * 1.6;
        g.fillRect(x, y, bw, len); g.fillRect(x, y + h, bw, len);
        if (y + len > h) { g.fillRect(x, y - h, bw, len); }
      } else {
        const y = Math.random() * h, len = w * (0.02 + Math.random() * 0.06), x = Math.random() * w;
        const grd = g.createLinearGradient(x, 0, x + len, 0);
        grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(0.5, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        const bh = 0.6 + Math.random() * 1.2;
        g.fillRect(x, y, len, bh); g.fillRect(x + w, y, len, bh);
        if (x + len > w) g.fillRect(x - w, y, len, bh);
      }
    }
    return c;
  }

  // Fireflies live in picture space so they hover over the garden, not the sky.
  // z is depth: near ones are bigger, brighter and drift faster.
  function newFly(anywhere) {
    const z = Math.random();
    return {
      x: AW * (0.03 + Math.random() * 0.94),
      y: (A ? A.AH : 571) * (anywhere ? 0.38 + Math.random() * 0.56 : 0.72 + Math.random() * 0.24),
      vx: (Math.random() - 0.5) * 6, vy: -0.5 - Math.random() * 2.5,
      ph: Math.random() * 10, rate: 1.4 + Math.random() * 2.2, z,
      life: anywhere ? Math.random() * 8 : 0, max: 14 + Math.random() * 16,
      hue: Math.random() < 0.8 ? 'rgba(255,214,110,A)' : 'rgba(190,255,150,A)',
    };
  }

  // Leaves fall in screen space, from the canopies at the top and sides.
  const LEAF_COLORS = ['#2f8a58', '#3fa86a', '#256f49', '#d9722e', '#e8913a', '#b8452f'];
  function newLeaf(anywhere) {
    const side = Math.random();
    const w = innerWidth || 1200, h = innerHeight || 800;
    // Most leaves start above the trees at the left and right edges.
    const x = side < 0.42 ? Math.random() * w * 0.3 : side < 0.84 ? w * (0.7 + Math.random() * 0.3) : Math.random() * w;
    const z = 0.45 + Math.random() * 0.55;
    return {
      x, y: anywhere ? Math.random() * h : -20 - Math.random() * 80,
      z, size: (11 + Math.random() * 8) * z,
      vy: (22 + Math.random() * 26) * z, sway: 25 + Math.random() * 45, swayRate: 0.6 + Math.random() * 0.9,
      drift: (Math.random() - 0.35) * 14, ph: Math.random() * 6.3,
      rot: Math.random() * 6.3, spin: (Math.random() - 0.5) * 2.4, flip: 1.2 + Math.random() * 2,
      color: LEAF_COLORS[Math.floor(Math.random() * LEAF_COLORS.length)],
    };
  }
  function drawLeaf(l, t) {
    const sway = Math.sin(t * l.swayRate + l.ph);
    ctx.save();
    ctx.translate(l.x + sway * l.sway, l.y);
    ctx.rotate(l.rot + sway * 0.6);
    ctx.scale(Math.cos(t * l.flip + l.ph) * 0.85 + 0.15 * Math.sign(Math.cos(t * l.flip + l.ph) || 1), 1); // tumbling
    const s = l.size;
    ctx.globalAlpha = 0.55 + 0.35 * l.z;
    ctx.fillStyle = l.color;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.bezierCurveTo(s * 0.75, -s * 0.55, s * 0.7, s * 0.45, 0, s);
    ctx.bezierCurveTo(-s * 0.7, s * 0.45, -s * 0.75, -s * 0.55, 0, -s);
    ctx.fill();
    // midrib and a short stem
    ctx.globalAlpha *= 0.55;
    ctx.strokeStyle = 'rgba(10,20,15,0.8)'; ctx.lineWidth = Math.max(0.6, s * 0.08);
    ctx.beginPath(); ctx.moveTo(0, -s * 0.85); ctx.lineTo(0, s * 1.25); ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- drawing
  let W = 0, H = 0, S = 1, OX = 0, OY = 0, DPR = 1;
  function layout() {
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    if (!A) return;
    // Same maths as object-fit: cover; object-position: center.
    S = Math.max(W / AW, H / A.AH);
    OX = (W - AW * S) / 2; OY = (H - A.AH * S) / 2;
  }
  const sx = (x) => OX + x * S;
  const sy = (y) => OY + y * S;

  function glow(x, y, r, color, alpha) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color.replace('A', alpha));
    g.addColorStop(1, color.replace('A', 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  let shooting = null, nextShoot = 6;
  function frame(t) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    // Waterfall: streaks fall through the waterfall's own shape.
    if (A.fall) {
      const f = A.fall, wg = A.fallWork.getContext('2d');
      wg.globalCompositeOperation = 'source-over';
      wg.clearRect(0, 0, f.w, f.h);
      const off = (t * f.h * 0.42) % f.h;
      wg.drawImage(A.fallTex, 0, off - f.h);
      wg.globalCompositeOperation = 'destination-in';
      wg.drawImage(f.canvas, 0, 0);
      ctx.globalAlpha = 0.55;
      ctx.drawImage(A.fallWork, sx(f.x), sy(f.y), f.w * S, f.h * S);
      // Mist where it lands.
      const bx = sx(f.x + f.w * 0.55), by = sy(f.y + f.h * 0.97);
      ctx.globalAlpha = 1;
      glow(bx, by, 90 * S, 'rgba(120,230,255,A)', 0.10 + 0.04 * Math.sin(t * 1.7));
    }
    // Pool: glints slide slowly and breathe.
    if (A.pool) {
      const p = A.pool, wg = A.poolWork.getContext('2d');
      wg.globalCompositeOperation = 'source-over';
      wg.clearRect(0, 0, p.w, p.h);
      const off = (t * p.w * 0.018) % p.w;
      wg.drawImage(A.poolTex, off - p.w, Math.sin(t * 0.8) * 1.5);
      wg.globalCompositeOperation = 'destination-in';
      wg.drawImage(p.canvas, 0, 0);
      ctx.globalAlpha = 0.45 + 0.2 * Math.sin(t * 0.9);
      ctx.drawImage(A.poolWork, sx(p.x), sy(p.y), p.w * S, p.h * S);
      ctx.globalAlpha = 1;
    }

    // Moon halo.
    if (A.moon) glow(sx(A.moon.x), sy(A.moon.y), A.moon.r * S * 3.2, 'rgba(200,230,255,A)', 0.16 + 0.05 * Math.sin(t * 0.5));

    // Stars twinkle.
    for (const s of A.stars) {
      const a = s.b * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.w + s.ph)));
      const x = sx(s.x), y = sy(s.y);
      glow(x, y, 2.6 * S + 2, 'rgba(220,240,255,A)', a * 0.9);
      if (s.b > 0.8) {
        ctx.globalAlpha = a * 0.5;
        ctx.fillStyle = '#e6f4ff';
        const L = 3.5 * S + 3;
        ctx.fillRect(x - L, y - 0.4, L * 2, 0.8); ctx.fillRect(x - 0.4, y - L, 0.8, L * 2);
        ctx.globalAlpha = 1;
      }
    }

    // A shooting star every so often.
    if (!shooting && t > nextShoot) {
      shooting = { x: AW * (0.45 + Math.random() * 0.35), y: A.AH * (0.03 + Math.random() * 0.12), t0: t, d: 0.9 };
      nextShoot = t + 18 + Math.random() * 25;
    }
    if (shooting) {
      const k = (t - shooting.t0) / shooting.d;
      if (k >= 1) shooting = null;
      else {
        const hx = sx(shooting.x - k * 140), hy = sy(shooting.y + k * 55);
        const tx = hx + 70 * S, ty = hy - 27 * S;
        const grd = ctx.createLinearGradient(hx, hy, tx, ty);
        const a = Math.sin(k * Math.PI);
        grd.addColorStop(0, `rgba(235,248,255,${a})`); grd.addColorStop(1, 'rgba(235,248,255,0)');
        ctx.strokeStyle = grd; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(tx, ty); ctx.stroke();
      }
    }

    // Lanterns flicker like candles.
    for (const l of A.lanterns) {
      const f = 0.75 + 0.12 * Math.sin(t * 7.3 + l.ph) + 0.08 * Math.sin(t * 13.1 + l.ph * 2) + 0.05 * Math.sin(t * 2.1 + l.ph);
      glow(sx(l.x), sy(l.y), (l.r * 4.5 + 10) * S, 'rgba(255,170,70,A)', 0.32 * f);
      glow(sx(l.x), sy(l.y), (l.r * 1.6 + 3) * S, 'rgba(255,230,160,A)', 0.22 * f);
    }

    const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;

    // Fireflies: wander, blink slowly, glow brighter the nearer they are.
    for (let i = 0; i < A.flies.length; i++) {
      const fl = A.flies[i];
      fl.life += dt;
      fl.vx += (Math.random() - 0.5) * 2.4; fl.vy += (Math.random() - 0.5) * 2.4 - 0.04;
      fl.vx *= 0.96; fl.vy *= 0.96;
      const sp = 2 + fl.z * 2.5;
      fl.x += fl.vx * dt * sp; fl.y += fl.vy * dt * sp;
      if (fl.life > fl.max || fl.y < A.AH * 0.25 || fl.x < 0 || fl.x > AW) { A.flies[i] = newFly(false); continue; }
      const fade = Math.min(1, fl.life / 2, (fl.max - fl.life) / 2);
      const blink = Math.pow(Math.max(0, Math.sin(t * fl.rate + fl.ph)), 1.6);
      const x = sx(fl.x), y = sy(fl.y), a = fade * blink;
      if (a < 0.01) continue;
      glow(x, y, (7 + fl.z * 9) * S + 4, fl.hue, (0.35 + 0.35 * fl.z) * a);
      glow(x, y, (1.4 + fl.z * 1.4) * S + 1, 'rgba(255,252,220,A)', 0.95 * a);
    }

    // Falling leaves: normal paint, not light.
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < A.leaves.length; i++) {
      const l = A.leaves[i];
      l.y += l.vy * dt;
      l.x += l.drift * dt;
      l.rot += l.spin * dt;
      if (l.y > H + 30 || l.x < -80 || l.x > W + 80) { A.leaves[i] = newLeaf(false); continue; }
      drawLeaf(l, t);
    }
    ctx.globalAlpha = 1;
  }
  let lastT = 0;

  // ~30 fps is plenty for light effects; stop entirely while the tab is hidden.
  let raf = 0, last = 0;
  const t0 = performance.now();
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (now - last < 33) return;
    last = now;
    frame((now - t0) / 1000);
  }
  function start() { if (!raf && !reduced) raf = requestAnimationFrame(loop); }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  window.addEventListener('resize', () => { layout(); if (reduced) frame(0); });

  async function init() {
    const garden = await chooseSource();
    if (!garden) return;
    if (!img.complete) await new Promise((r) => { img.onload = r; img.onerror = r; });
    if (!img.naturalWidth) return;
    analyse();
    layout();
    // Expose a little for debugging in the console.
    window.MOORTHY_WALL = { stars: A.stars.length, lanterns: A.lanterns.length, moon: !!A.moon, fall: !!A.fall, pool: !!A.pool };
    if (reduced) frame(0); else start();
  }
  init();
})();
