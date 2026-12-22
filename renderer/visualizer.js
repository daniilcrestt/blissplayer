// Визуальные эффекты Bliss: радиальное «солнце» вокруг обложки и полноэкранный «Пульс».
const TAU = Math.PI * 2;

export const PULSE_MODES = ['Хребты', 'Кольца', 'Сфера', 'Туннель', 'Шёлк', 'Ландшафт'];

/* ------------------------------------------------------------- helpers */
function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return { w, h, dpr };
}

// Спектр в логарифмической шкале: низы не сжимаются в пару пикселей,
// верха не растягиваются на пол-экрана. Быстрая атака, медленный спад.
function makeSpectrum(n, lo = 1, hi = 150) {
  const out = new Float32Array(n);
  const edges = [];
  for (let i = 0; i <= n; i++) edges.push(lo * Math.pow(hi / lo, i / n));
  return {
    out,
    update(data, attack = 0.55, release = 0.1) {
      for (let i = 0; i < n; i++) {
        const a = edges[i], b = Math.max(a + 1, edges[i + 1]);
        let sum = 0, cnt = 0;
        for (let k = Math.floor(a); k < b && k < data.length; k++) { sum += data[k]; cnt++; }
        let v = cnt ? sum / cnt / 255 : 0;
        v = Math.min(1, v * (0.9 + 0.55 * i / (n - 1))); // верха в музыке тише — подтягиваем
        const s = out[i];
        out[i] = s + (v - s) * (v > s ? attack : release);
      }
      return out;
    }
  };
}

function makeBeat() {
  let avg = 0, last = 0, pulse = 0;
  return {
    update(bass, now) {
      avg += (bass - avg) * 0.04;
      if (bass > avg * 1.16 + 0.03 && bass > 0.28 && now - last > 260) { last = now; pulse = 1; }
      else pulse *= 0.9;
      return pulse;
    }
  };
}

const avgRange = (d, a, b) => { let s = 0; for (let i = a; i <= b; i++) s += d[i] || 0; return s / (b - a + 1) / 255; };
const nz = x => Math.sin(x) * 0.5 + Math.sin(x * 2.13 + 1.7) * 0.3 + Math.sin(x * 4.37 + 0.3) * 0.2;
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function smoothPath(ctx, p) {
  ctx.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length - 2; i += 2) ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
  ctx.lineTo(p[p.length - 2], p[p.length - 1]);
}
function smoothClosed(ctx, p) {
  const n = p.length;
  ctx.moveTo((p[n - 2] + p[0]) / 2, (p[n - 1] + p[1]) / 2);
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[j]) / 2, (p[i + 1] + p[j + 1]) / 2);
  }
  ctx.closePath();
}
function resetCtx(ctx) {
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}
function clear(ctx, w, h, alpha = 1) {
  ctx.fillStyle = alpha >= 1 ? '#000' : `rgba(0,0,0,${alpha})`;
  ctx.fillRect(0, 0, w, h);
}
function glow(ctx, x, y, r, a) {
  if (a <= 0.003) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(255,255,255,${a})`);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/* ---------------------------------------- кольцо вокруг обложки (np) */
export function createCoverRing(canvas, getFreq) {
  const ctx = canvas.getContext('2d');
  const spec = makeSpectrum(64, 1, 130);
  let raf = 0, rot = 0, last = performance.now();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!canvas.isConnected) return stop();
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const { w, h, dpr } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    resetCtx(ctx);
    const f = getFreq();
    const S = spec.update(f.data, 0.5, 0.09);
    const cx = w / 2, cy = h / 2, m = Math.min(w, h);
    const r0 = m * 0.348, maxLen = m * 0.07;
    rot += dt * (0.05 + f.level * 0.45);
    const N = 132;
    for (let i = 0; i < N; i++) {
      const u = i / N;
      const k = u < 0.5 ? u * 2 : (1 - u) * 2; // зеркально: низы сверху, верха снизу
      const v = S[Math.min(63, Math.floor(k * 63))];
      const a = u * TAU + rot - Math.PI / 2;
      const len = 1.5 * dpr + v * v * maxLen;
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.strokeStyle = `rgba(255,255,255,${0.16 + v * 0.8})`;
      ctx.lineWidth = (i % 4 === 0 ? 2 : 1.25) * dpr;
      ctx.beginPath();
      ctx.moveTo(cx + ca * r0, cy + sa * r0);
      ctx.lineTo(cx + ca * (r0 + len), cy + sa * (r0 + len));
      ctx.stroke();
    }
    // тонкая орбита с бегущей точкой
    const r1 = m * 0.432;
    ctx.strokeStyle = 'rgba(255,255,255,.09)';
    ctx.lineWidth = dpr;
    ctx.beginPath(); ctx.arc(cx, cy, r1, 0, TAU); ctx.stroke();
    const pa = rot * 2.2 - Math.PI / 2;
    const px = cx + Math.cos(pa) * r1, py = cy + Math.sin(pa) * r1;
    glow(ctx, px, py, 14 * dpr, 0.25 + f.level * 0.4);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(px, py, 2.6 * dpr, 0, TAU); ctx.fill();
  }
  function stop() { cancelAnimationFrame(raf); }
  raf = requestAnimationFrame(frame);
  return { stop };
}

/* ------------------------------------------------------ режимы «Пульса» */

// 0 · Хребты — «Unknown Pleasures»: бегущая история спектра с перекрытием
function modeRidges() {
  const LINES = 46, PTS = 120;
  let hist = [], acc = 0;
  return {
    reset() { hist = []; acc = 0; },
    draw(ctx, w, h, dpr, A) {
      clear(ctx, w, h);
      acc += A.dt * 60;
      if (acc >= 1.6 || !hist.length) {
        acc = 0;
        const snap = new Float32Array(PTS);
        for (let i = 0; i < PTS; i++) {
          const u = Math.abs(i / (PTS - 1) - 0.5) * 2; // 0 — центр (бас), 1 — края
          snap[i] = A.S[Math.min(A.S.length - 1, Math.floor(u * 0.8 * A.S.length))];
        }
        hist.unshift(snap);
        if (hist.length > LINES) hist.pop();
      }
      const span = Math.min(w * 0.62, h * 0.95);
      const left = (w - span) / 2, right = left + span;
      const top = h * 0.2, bottom = h * 0.74;
      const step = (bottom - top) / LINES;
      ctx.lineWidth = 1.35 * dpr;
      const pts = new Array(PTS * 2);
      for (let r = hist.length - 1; r >= 0; r--) {
        const row = hist[r];
        const y0 = bottom - r * step;
        for (let i = 0; i < PTS; i++) {
          const x = i / (PTS - 1);
          const env = Math.exp(-Math.pow((x - 0.5) / 0.15, 2)) * 0.9 + 0.1 * Math.exp(-Math.pow((x - 0.5) / 0.36, 2));
          const n = nz(i * 0.55 + r * 1.9 + A.t * 1.2) * 0.5 + 0.5;
          const amp = (row[i] * row[i] * 1.1 + n * 0.16 * (0.35 + row[i])) * env;
          pts[i * 2] = left + span * x;
          pts[i * 2 + 1] = y0 - amp * step * 8.5;
        }
        ctx.beginPath();
        smoothPath(ctx, pts);
        ctx.lineTo(right, h); ctx.lineTo(left, h); ctx.closePath();
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.beginPath();
        smoothPath(ctx, pts);
        const depth = 1 - r / LINES;
        ctx.strokeStyle = `rgba(255,255,255,${0.22 + 0.78 * depth})`;
        ctx.stroke();
      }
    }
  };
}

// 1 · Кольца — концентрические контуры спектра, гало и искры на бит
function modeRings() {
  let sparks = [];
  return {
    reset() { sparks = []; },
    draw(ctx, w, h, dpr, A) {
      clear(ctx, w, h);
      const cx = w / 2, cy = h * 0.44, m = Math.min(w, h);
      const base = m * 0.15 * (1 + A.bass * 0.14 + A.beat * 0.06);
      const S = A.S, N = S.length;
      glow(ctx, cx, cy, base * 2.4, 0.05 + A.bass * 0.12 + A.beat * 0.06);
      ctx.globalCompositeOperation = 'lighter';
      const RINGS = 8, M = 150, pts = new Array(M * 2);
      for (let k = 0; k < RINGS; k++) {
        const p = k / (RINGS - 1);
        const R = base * (1.05 + p * 1.25);
        const amp = base * (0.75 - p * 0.35);
        const rot = A.t * (0.1 + p * 0.06) * (k % 2 ? -1 : 1) + k * 0.6;
        for (let j = 0; j < M; j++) {
          const a = j / M * TAU;
          const mm = 0.5 - 0.5 * Math.cos(a);
          const v = S[Math.min(N - 1, Math.floor((mm * 0.72 + p * 0.28) * (N - 1)))];
          const r = R * (1 + nz(a * 3 + A.t * 1.4 + k * 2.1) * 0.035) + v * v * amp * 1.5;
          pts[j * 2] = cx + Math.cos(a + rot) * r;
          pts[j * 2 + 1] = cy + Math.sin(a + rot) * r;
        }
        ctx.beginPath();
        smoothClosed(ctx, pts);
        ctx.strokeStyle = `rgba(255,255,255,${0.62 - p * 0.44})`;
        ctx.lineWidth = (1.7 - p * 0.8) * dpr;
        ctx.stroke();
      }
      // ореол из точек — реагирует на верха
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.beginPath();
      const D = 140;
      for (let j = 0; j < D; j++) {
        const a = j / D * TAU - A.t * 0.07;
        const v = S[Math.floor(N * 0.45 + (0.5 - 0.5 * Math.cos(a)) * N * 0.5) % N];
        const r = base * 3.05 + v * base * 0.55;
        const s = (0.7 + v * 2.2) * dpr;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        ctx.moveTo(x + s, y); ctx.arc(x, y, s, 0, TAU);
      }
      ctx.fill();
      // искры на сильную долю
      if (A.beat > 0.97) {
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * TAU, sp = (0.35 + Math.random() * 0.8) * m;
          sparks.push({ x: cx + Math.cos(a) * base * 1.3, y: cy + Math.sin(a) * base * 1.3, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1 });
        }
        if (sparks.length > 300) sparks.splice(0, sparks.length - 300);
      }
      ctx.lineWidth = 1.2 * dpr;
      for (const s of sparks) {
        const nx = s.x + s.vx * A.dt, ny = s.y + s.vy * A.dt;
        ctx.strokeStyle = `rgba(255,255,255,${s.life * 0.8})`;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(nx, ny); ctx.stroke();
        s.x = nx; s.y = ny; s.vx *= 0.97; s.vy *= 0.97; s.life -= A.dt * 1.3;
      }
      sparks = sparks.filter(s => s.life > 0);
      // ядро
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.arc(cx, cy, base * 0.86, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.25)';
      ctx.lineWidth = dpr;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx, cy, (3 + A.bass * 6 + A.beat * 4) * dpr, 0, TAU); ctx.fill();
    }
  };
}

// 2 · Сфера — 3D-облако точек с перспективой и орбитами
function modeSphere() {
  const N = 1700;
  const P = new Float32Array(N * 3), band = new Uint8Array(N);
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, r = Math.sqrt(1 - y * y), th = g * i;
    P[i * 3] = Math.cos(th) * r; P[i * 3 + 1] = y; P[i * 3 + 2] = Math.sin(th) * r;
    band[i] = Math.floor(Math.abs(y) * 60 + (i % 7));
  }
  let ay = 0;
  return {
    draw(ctx, w, h, dpr, A) {
      clear(ctx, w, h);
      ay += A.dt * (0.22 + A.level * 0.8);
      const ax = 0.4 + Math.sin(A.now * 0.23) * 0.14;
      const cx = w / 2, cy = h * 0.44, R = Math.min(w, h) * 0.25 * (1 + A.beat * 0.05);
      const ca = Math.cos(ay), sa = Math.sin(ay), cb = Math.cos(ax), sb = Math.sin(ax);
      glow(ctx, cx, cy, R * 1.6, 0.04 + A.bass * 0.1);
      // орбиты позади
      ctx.lineWidth = dpr;
      for (let k = 0; k < 2; k++) {
        ctx.strokeStyle = `rgba(255,255,255,${0.1 + A.mid * 0.1})`;
        ctx.beginPath();
        ctx.ellipse(cx, cy, R * (1.5 + k * 0.22), R * (1.5 + k * 0.22) * 0.26, -0.35 + k * 0.7 + Math.sin(A.now * 0.2) * 0.1, 0, TAU);
        ctx.stroke();
      }
      const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      const S = A.S, SN = S.length;
      for (let i = 0; i < N; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        const x1 = x * ca - z * sa, z1 = x * sa + z * ca;
        const y1 = y * cb - z1 * sb, z2 = y * sb + z1 * cb;
        const v = S[band[i] % SN];
        const disp = 1 + v * v * 0.5 + nz(i * 0.37 + A.t * 2) * 0.012;
        const persp = 2.8 / (2.8 + z2 * disp);
        const px = cx + x1 * R * disp * persp, py = cy + y1 * R * disp * persp;
        const depth = (1 - z2) / 2;
        const s = (0.5 + depth * 1.4 + v * 1.4) * dpr * persp;
        const b = Math.min(4, Math.floor(depth * 5));
        paths[b].moveTo(px + s, py);
        paths[b].arc(px, py, s, 0, TAU);
      }
      for (let b = 0; b < 5; b++) {
        ctx.fillStyle = `rgba(255,255,255,${0.1 + b * 0.21})`;
        ctx.fill(paths[b]);
      }
      // спутник
      const sa2 = A.now * 0.9;
      const ex = cx + Math.cos(sa2) * R * 1.5, ey = cy + Math.sin(sa2) * R * 1.5 * 0.26;
      glow(ctx, ex, ey, 12 * dpr, 0.4);
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(ex, ey, 2.4 * dpr, 0, TAU); ctx.fill();
    }
  };
}

// 3 · Туннель — полёт сквозь кольца спектра и звёздный ветер
function modeTunnel() {
  const STARS = 560;
  const st = new Float32Array(STARS * 3);
  const seed = i => { st[i * 3] = Math.random() * 2 - 1; st[i * 3 + 1] = Math.random() * 2 - 1; st[i * 3 + 2] = Math.random(); };
  for (let i = 0; i < STARS; i++) seed(i);
  let phase = 0;
  return {
    reset() { phase = 0; },
    draw(ctx, w, h, dpr, A) {
      clear(ctx, w, h, 0.34);
      const cx = w / 2, cy = h * 0.45, F = Math.min(w, h) * 0.5;
      const speed = (0.1 + A.level * 0.75 + A.beat * 0.5) * A.dt;
      const RINGS = 18, S = A.S, SN = S.length;
      phase = (phase + speed * RINGS * 0.9) % 1;
      const M = 90, pts = new Array(M * 2);
      ctx.lineWidth = 1.2 * dpr;
      for (let k = RINGS - 1; k >= 0; k--) {
        const z = (k + 1 - phase) / RINGS;
        if (z < 0.03) continue;
        const rad = F * 0.22 / z;
        const sway = (1 - z) * F * 0.08;
        const ox = Math.sin(A.t * 0.6 + z * 5) * sway, oy = Math.cos(A.t * 0.45 + z * 4) * sway * 0.6;
        for (let j = 0; j < M; j++) {
          const a = j / M * TAU;
          const v = S[Math.floor((0.5 - 0.5 * Math.cos(a)) * (SN - 1) * 0.8)];
          const r = rad * (1 + v * v * 0.35 * Math.min(1, 1.3 - z));
          pts[j * 2] = cx + ox + Math.cos(a + z * 2) * r;
          pts[j * 2 + 1] = cy + oy + Math.sin(a + z * 2) * r;
        }
        ctx.beginPath();
        smoothClosed(ctx, pts);
        ctx.strokeStyle = `rgba(255,255,255,${Math.pow(1 - z, 1.6) * 0.75})`;
        ctx.stroke();
      }
      // звёзды-штрихи
      const paths = [new Path2D(), new Path2D(), new Path2D()];
      for (let i = 0; i < STARS; i++) {
        let z = st[i * 3 + 2] - speed * 1.4;
        if (z <= 0.02) { seed(i); st[i * 3 + 2] = 1; continue; }
        st[i * 3 + 2] = z;
        const x = st[i * 3], y = st[i * 3 + 1];
        const sx = cx + x / z * F * 0.6, sy = cy + y / z * F * 0.6;
        if (sx < -50 || sx > w + 50 || sy < -50 || sy > h + 50) { seed(i); st[i * 3 + 2] = 1; continue; }
        const pz = z + speed * 5 + 0.004;
        const b = z > 0.66 ? 0 : z > 0.33 ? 1 : 2;
        paths[b].moveTo(cx + x / pz * F * 0.6, cy + y / pz * F * 0.6);
        paths[b].lineTo(sx, sy);
      }
      for (let b = 0; b < 3; b++) {
        ctx.strokeStyle = `rgba(255,255,255,${0.2 + b * 0.35})`;
        ctx.lineWidth = (0.8 + b * 0.5) * dpr;
        ctx.stroke(paths[b]);
      }
      glow(ctx, cx, cy, F * 0.35, 0.05 + A.bass * 0.14 + A.beat * 0.08);
    }
  };
}

// 4 · Шёлк — переплетённые ленты, амплитуда от середины и баса
function modeSilk() {
  const wsm = new Float32Array(180);
  return {
    draw(ctx, w, h, dpr, A, getWave) {
      clear(ctx, w, h, 0.5);
      const wave = getWave ? getWave() : null;
      if (wave && wave.length) {
        for (let j = 0; j < wsm.length; j++) {
          const v = (wave[Math.floor(j / wsm.length * wave.length)] - 128) / 128;
          wsm[j] += (v - wsm[j]) * 0.3;
        }
      }
      const cy = h * 0.45;
      const amp = h * (0.07 + A.mid * 0.15 + A.bass * 0.1 + A.beat * 0.035);
      const LINES = 38, M = 170;
      const S = A.S, SN = S.length;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = dpr;
      const pts = new Array((M + 1) * 2);
      for (let i = 0; i < LINES; i++) {
        const p = i / (LINES - 1);
        for (let j = 0; j <= M; j++) {
          const x = j / M;
          const env = Math.pow(Math.sin(Math.PI * x), 1.5);
          const spec = S[Math.floor(Math.abs(x - 0.5) * 2 * (SN - 1) * 0.7)];
          const a = Math.sin(x * 5.3 + A.t * 0.85) * 0.62 + Math.sin(x * 11.7 - A.t * 1.25) * 0.22 + spec * 0.5 * Math.sin(x * 23 + A.t * 2);
          const b = Math.sin(x * 4.2 - A.t * 0.65 + 2.1) * 0.62 + Math.sin(x * 9.4 + A.t * 1.05 + 1) * 0.22 - spec * 0.45 * Math.sin(x * 19 - A.t * 1.6);
          const wv = wsm[Math.min(wsm.length - 1, Math.floor(x * wsm.length))] * (1 - Math.abs(p - 0.5) * 2) * 0.6;
          pts[j * 2] = x * w;
          pts[j * 2 + 1] = cy + env * amp * (a * (1 - p) + b * p + wv);
        }
        ctx.beginPath();
        smoothPath(ctx, pts);
        const edge = 1 - Math.abs(p - 0.5) * 2;
        ctx.strokeStyle = `rgba(255,255,255,${0.07 + edge * 0.24})`;
        ctx.stroke();
      }
      // отражение — тусклое и сжатое
      ctx.globalAlpha = 0.12;
      ctx.save();
      ctx.translate(0, cy * 2 + h * 0.36);
      ctx.scale(1, -0.35);
      for (let i = 0; i < LINES; i += 3) {
        const p = i / (LINES - 1);
        for (let j = 0; j <= M; j++) {
          const x = j / M;
          const env = Math.pow(Math.sin(Math.PI * x), 1.5);
          const a = Math.sin(x * 5.3 + A.t * 0.85) * 0.62 + Math.sin(x * 11.7 - A.t * 1.25) * 0.22;
          const b = Math.sin(x * 4.2 - A.t * 0.65 + 2.1) * 0.62 + Math.sin(x * 9.4 + A.t * 1.05 + 1) * 0.22;
          pts[j * 2] = x * w;
          pts[j * 2 + 1] = cy + env * amp * (a * (1 - p) + b * p);
        }
        ctx.beginPath();
        smoothPath(ctx, pts);
        ctx.strokeStyle = '#fff';
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  };
}

// 5 · Ландшафт — перспективная сетка гор, солнце с прорезями
function modeLandscape() {
  const COLS = 70, ROWS = 36, zNear = 0.55, dz = 0.34;
  let hist = [], phase = 0, rowId = 0;
  const stars = Array.from({ length: 140 }, () => [Math.random(), Math.random() * 0.5, Math.random() * TAU]);
  function snapshot(S) {
    const row = new Float32Array(COLS), SN = S.length;
    rowId++;
    for (let c = 0; c < COLS; c++) {
      const X = c / (COLS - 1) * 2 - 1, u = Math.abs(X);
      const env = smoothstep(0.14, 0.6, u);
      const ter = (nz(c * 0.31 + rowId * 0.21) * 0.5 + 0.5) * 0.45 + (nz(c * 0.9 - rowId * 0.47) * 0.5 + 0.5) * 0.15;
      const v = S[Math.min(SN - 1, Math.floor((u - 0.14) / 0.86 * SN * 0.85))] || 0;
      row[c] = env * (ter + v * v * 1.25);
    }
    return row;
  }
  return {
    reset() { hist = []; phase = 0; },
    draw(ctx, w, h, dpr, A) {
      clear(ctx, w, h);
      const horizon = h * 0.5, cx = w / 2, k = h * 0.33;
      // звёзды
      for (const s of stars) {
        const tw = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(A.now * 1.5 + s[2])) * (0.5 + A.high);
        ctx.fillStyle = `rgba(255,255,255,${tw * 0.6})`;
        ctx.fillRect(s[0] * w, s[1] * horizon * 1.6, 1.2 * dpr, 1.2 * dpr);
      }
      // солнце
      const sunR = Math.min(w, h) * 0.17 * (1 + A.bass * 0.07 + A.beat * 0.03);
      const sunY = horizon - sunR * 0.28;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, w, horizon); ctx.clip();
      glow(ctx, cx, sunY, sunR * 2.2, 0.08 + A.bass * 0.1);
      const sg = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
      sg.addColorStop(0, 'rgba(255,255,255,.95)');
      sg.addColorStop(1, 'rgba(255,255,255,.12)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(cx, sunY, sunR, 0, TAU); ctx.fill();
      ctx.fillStyle = '#000';
      const shift = (A.t * 0.25) % 1;
      for (let i = 0; i < 9; i++) {
        const p = (i + shift) / 9;
        const y = sunY - sunR * 0.05 + p * sunR * 1.1;
        ctx.fillRect(cx - sunR - 2, y, sunR * 2 + 4, Math.max(1, p * p * sunR * 0.14));
      }
      ctx.restore();
      // рельеф
      phase += A.dt * (2.2 + A.level * 4);
      while (phase >= 1 || hist.length < ROWS) {
        if (hist.length >= ROWS) { hist.shift(); phase -= 1; }
        hist.push(snapshot(A.S));
      }
      const W = 3.4, HS = 0.9;
      let prev = null;
      const pts = new Array(COLS * 2);
      for (let r = hist.length - 1; r >= 0; r--) {
        const z = zNear + (r - phase) * dz;
        if (z <= 0.08) continue;
        const row = hist[r];
        const fade = Math.max(0, 1 - z / (zNear + ROWS * dz));
        for (let c = 0; c < COLS; c++) {
          const X = (c / (COLS - 1) * 2 - 1) * W;
          pts[c * 2] = cx + X / z * k;
          pts[c * 2 + 1] = horizon + (1 - row[c] * HS) / z * k;
        }
        if (prev) {
          ctx.strokeStyle = `rgba(255,255,255,${fade * 0.35})`;
          ctx.lineWidth = dpr;
          ctx.beginPath();
          for (let c = 0; c < COLS; c += 3) { ctx.moveTo(prev[c * 2], prev[c * 2 + 1]); ctx.lineTo(pts[c * 2], pts[c * 2 + 1]); }
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(pts[0], pts[1]);
        for (let c = 1; c < COLS; c++) ctx.lineTo(pts[c * 2], pts[c * 2 + 1]);
        ctx.lineTo(pts[(COLS - 1) * 2], h + 10); ctx.lineTo(pts[0], h + 10); ctx.closePath();
        ctx.fillStyle = '#000';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(pts[0], pts[1]);
        for (let c = 1; c < COLS; c++) ctx.lineTo(pts[c * 2], pts[c * 2 + 1]);
        ctx.strokeStyle = `rgba(255,255,255,${0.1 + fade * 0.85})`;
        ctx.lineWidth = (0.7 + fade * 0.9) * dpr;
        ctx.stroke();
        prev = pts.slice();
      }
      // дымка у горизонта
      const hz = ctx.createLinearGradient(0, horizon - 4, 0, horizon + h * 0.08);
      hz.addColorStop(0, 'rgba(0,0,0,.9)');
      hz.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hz;
      ctx.fillRect(0, horizon - 4, w, h * 0.08 + 4);
    }
  };
}

/* ------------------------------------------------------------ «Пульс» */
export function createPulse(canvas, getFreq, getWave) {
  const ctx = canvas.getContext('2d');
  const spec = makeSpectrum(96);
  const beat = makeBeat();
  const modes = [modeRidges(), modeRings(), modeSphere(), modeTunnel(), modeSilk(), modeLandscape()];
  const A = { bass: 0, mid: 0, high: 0, level: 0, beat: 0, S: spec.out, t: 0, dt: 0, now: 0 };
  let raf = 0, mode = 0, last = performance.now();

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const { w, h, dpr } = fitCanvas(canvas);
    const f = getFreq();
    const d = f.data;
    spec.update(d);
    A.bass = avgRange(d, 1, 5);
    A.mid = avgRange(d, 6, 40);
    A.high = avgRange(d, 41, 120);
    A.level = f.level;
    A.beat = beat.update(A.bass, now);
    A.dt = dt;
    A.now = now / 1000;
    A.t += dt * (0.55 + A.level * 1.6);
    resetCtx(ctx);
    modes[mode].draw(ctx, w, h, dpr, A, getWave);
    resetCtx(ctx);
  }

  function setMode(i) {
    const n = modes.length;
    mode = ((Number(i) || 0) % n + n) % n;
    modes[mode].reset?.();
    return mode;
  }

  return {
    start() { cancelAnimationFrame(raf); last = performance.now(); modes[mode].reset?.(); raf = requestAnimationFrame(frame); },
    stop() { cancelAnimationFrame(raf); },
    setMode,
    next() { return setMode(mode + 1); },
    get mode() { return mode; }
  };
}
