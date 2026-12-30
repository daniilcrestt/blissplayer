// Визуальные эффекты Bliss: радиальное «солнце» вокруг обложки и полноэкранный «Пульс».
const TAU = Math.PI * 2;

export const PULSE_MODES = ['Сфера', 'Шёлк', 'Галактика', 'Каскад'];

/* ------------------------------------------------------------- helpers */
function fitCanvas(canvas, cap) {
  const dpr = Math.min(window.devicePixelRatio || 1, cap ?? (document.body.classList.contains('lowperf') ? 1.25 : 2));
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

function smoothPath(ctx, p) {
  ctx.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length - 2; i += 2) ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
  ctx.lineTo(p[p.length - 2], p[p.length - 1]);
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
const glowCache = new Map();
function glow(ctx, x, y, r, a) {
  if (a <= 0.003) return;
  const key = Math.round(r);
  let g = glowCache.get(key);
  if (!g) {
    if (glowCache.size > 64) glowCache.clear();
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, key);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    glowCache.set(key, g);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = a;
  ctx.fillStyle = g;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  ctx.restore();
}

/* ---------------------------------------- кольцо вокруг обложки (np) */
export function createCoverRing(canvas, getFreq) {
  const ctx = canvas.getContext('2d');
  const spec = makeSpectrum(64, 1, 130);
  let raf = 0, rot = 0, last = performance.now();
  let emaMs = 0, cool = 0, idleFlip = false, rq = 1;
  const RQS = [1, .66, .45];
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!canvas.isConnected) return stop();
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t0 = performance.now();
    const { w, h, dpr } = fitCanvas(canvas);
    const f = getFreq();
    if (f.level < 0.02 && (idleFlip = !idleFlip)) return; // покой без музыки — 30 fps вместо 60
    ctx.clearRect(0, 0, w, h);
    resetCtx(ctx);
    const S = spec.update(f.data, 0.5, 0.09);
    const cx = w / 2, cy = h / 2, m = Math.min(w, h);
    const r0 = m * 0.348, maxLen = m * 0.07;
    rot += dt * (0.05 + f.level * 0.45);
    const N = 132, step = rq > .85 ? 1 : rq > .6 ? 2 : 3;
    for (let i = 0; i < N; i += step) {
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
    const dur = performance.now() - t0;
    emaMs = emaMs ? emaMs * .92 + dur * .08 : dur;
    const qi = RQS.indexOf(rq);
    if (emaMs > 60 && qi < RQS.length - 1) { rq = RQS[qi + 1]; emaMs = 0; cool = 45; }
    else if (--cool <= 0) {
      if (emaMs > 26 && qi < RQS.length - 1) { rq = RQS[qi + 1]; emaMs = 0; cool = 45; }
      else if (emaMs < 11 && qi > 0) { rq = RQS[qi - 1]; emaMs = 0; cool = 90; }
    }
  }
  function stop() { cancelAnimationFrame(raf); }
  raf = requestAnimationFrame(frame);
  return { stop };
}

/* ------------------------------------------------------ режимы «Пульса» */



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
      const step = A.q > .85 ? 1 : A.q > .6 ? 2 : 3;
      for (let i = 0; i < N; i += step) {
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


// Компактный «Шёлк»: один SVG-контур для всех нитей, без отдельного аудиографа.
export function createHomeSilk(path, getLevel) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0, last = 0, t = 0, level = 0;
  let visible = false, stopped = false;

  function draw() {
    const swing = 1 + level * .4;
    const x = 210 + 38 * Math.sin(t * .85);
    const y = 52 + 10 * Math.sin(t * 1.4) * swing;
    const left = 53 - 38 * Math.sin(t * 1.6);
    const middle = 56 + 23 * Math.cos(t * 1.45);
    const right = 45 + 25 * Math.sin(t * 1.25 - .5);
    const end = 45.5 - 14 * Math.sin(t * 1.55);
    const twist = (42 + 25.5 * Math.cos(t * 1.2)) * swing;
    const spread = (22.5 + 16 * Math.sin(t * 1.2)) * swing;
    let d = '';
    for (let i = 0; i < 16; i++) {
      const p = i / 7.5 - 1;
      d += `M0 54 C95 ${left + p * 45} ${x - 100} ${middle - p * 60 * swing} ${x} ${y} S330 ${right + p * twist} 420 ${end - p * spread}`;
    }
    path.setAttribute('d', d);
  }

  function animate(now) {
    frame = requestAnimationFrame(animate);
    if (document.body.classList.contains('lowperf') && now - last < 32) return;
    const dt = Math.min(.05, (now - last) / 1000);
    last = now;
    const target = getLevel();
    level += (target - level) * (1 - Math.exp(-dt * (target > level ? 14 : 5)));
    t += dt * (1 + level * .9);
    draw();
  }

  function sync() {
    const active = visible && !stopped && !document.hidden && !reduced.matches;
    if (active && !frame) {
      last = performance.now();
      frame = requestAnimationFrame(animate);
    } else if (!active && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }
  draw();
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(path.ownerSVGElement);
  reduced.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  return { stop() {
    stopped = true;
    sync();
    observer.disconnect();
    reduced.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
  }};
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
      const LINES = Math.max(14, Math.round(38 * A.q)), M = Math.max(60, Math.round(170 * A.q));
      const S = A.S, SN = S.length;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = dpr;
      const pts = new Array((M + 1) * 2);
      for (let i = 0; i < LINES; i++) {
        const p = i / (LINES - 1);
        for (let j = 0; j <= M; j++) {
          const x = j / M;
          const sv = Math.sin(Math.PI * x); const env = sv * Math.sqrt(sv);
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
          const sv = Math.sin(Math.PI * x); const env = sv * Math.sqrt(sv);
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


// 6 · Галактика — наклонная спираль из точек, рукава светятся от спектра
function modeGalaxy() {
  const N = 1400, ARMS = 2;
  const rad = new Float32Array(N), ang0 = new Float32Array(N), szr = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = Math.pow(Math.random(), 1.35); // гуще к центру
    const spread = (1 - r) * 0.6 + 0.04;
    const jitter = ((Math.random() + Math.random() + Math.random()) / 1.5 - 1) * spread;
    rad[i] = r;
    ang0[i] = (i % ARMS) * (TAU / ARMS) + r * 4.4 + jitter;
    szr[i] = 0.6 + Math.random() * 1.15;
  }
  const stars = Array.from({ length: 130 }, () => [Math.random(), Math.random(), Math.random() * TAU]);
  let rot = 0;
  return {
    reset() { rot = 0; },
    draw(ctx, w, h, dpr, A) {
      clear(ctx, w, h);
      rot += A.dt * (0.06 + A.level * 0.4);
      const cx = w / 2, cy = h * 0.44, m = Math.min(w, h);
      const R = m * 0.36 * (1 + A.bass * 0.05 + A.beat * 0.03);
      const tilt = -0.32, ct = Math.cos(tilt), st = Math.sin(tilt), SQUASH = 0.45;
      ctx.fillStyle = '#fff';
      const starStep = A.q > .85 ? 1 : 2;
      for (let si = 0; si < stars.length; si += starStep) {
        const s = stars[si];
        const tw = 0.15 + 0.5 * (0.5 + 0.5 * Math.sin(A.now * 1.3 + s[2])) * (0.4 + A.high);
        ctx.globalAlpha = tw * 0.5;
        ctx.fillRect(s[0] * w, s[1] * h * 0.85, 1.1 * dpr, 1.1 * dpr);
      }
      ctx.globalAlpha = 1;
      glow(ctx, cx, cy, R * 0.9, 0.05 + A.bass * 0.13 + A.beat * 0.05);
      const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      const S = A.S, SN = S.length;
      const step = A.q > .85 ? 1 : A.q > .6 ? 2 : 3;
      for (let i = 0; i < N; i += step) {
        const r = rad[i];
        const a = ang0[i] + rot * (1.7 - r * 1.15); // дифференциальное вращение
        const v = S[Math.min(SN - 1, Math.floor(r * SN * 0.85))];
        const rr = r * R * (1 + v * v * 0.2 + nz(i * 0.41 + A.t * 1.6) * 0.012);
        const x0 = Math.cos(a) * rr, y0 = Math.sin(a) * rr;
        const px = cx + (x0 * ct - y0 * st), py = cy + (x0 * st + y0 * ct) * SQUASH;
        const s = szr[i] * (0.65 + v * 1.5) * dpr * (0.7 + r * 0.5);
        const b = Math.min(3, Math.floor(r * 4));
        paths[b].moveTo(px + s, py);
        paths[b].arc(px, py, s, 0, TAU);
      }
      const alphas = [0.9, 0.62, 0.42, 0.24];
      for (let b = 0; b < 4; b++) {
        ctx.fillStyle = `rgba(255,255,255,${alphas[b]})`;
        ctx.fill(paths[b]);
      }
      glow(ctx, cx, cy, R * 0.16, 0.25 + A.bass * 0.3);
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx, cy, (2.5 + A.bass * 5 + A.beat * 3) * dpr, 0, TAU); ctx.fill();
    }
  };
}


// Полотно в логических пикселях, детализация не зависит от масштаба Windows.
function modeCascade() {
  // Адаптивное качество: если кадр стабильно длиннее бюджета, сетка грубеет (и восстанавливается, когда полегчает).
  const QS = [1, .72, .52, .38];
  let q = 1, emaMs = 0, cool = 0;
  let ptsBuf = new Float32Array(0);
  const waves = new Float64Array(112*6);
  return { draw(g, width, height, dpr, A) {
    clear(g,width,height);
    g.save();
    g.translate(width/2,height/2);
    g.scale(dpr,dpr);
    const {sin,cos,PI}=Math;
    const w=width/dpr,h=height/dpr,r=Math.min(w,h)*.45;
    const t=A.t,p=Math.min(1,.32+A.level*.8+A.mid*.3),beat=A.beat*.6+A.bass*.4;

      const ROWS=Math.max(28,Math.round(82*q)), COLS=Math.max(70,Math.round(220*q));
      const count=Math.ceil(COLS/2)+1;
      if (ptsBuf.length!==count*2) ptsBuf=new Float32Array(count*2);
      // Separate column phases from row phases using angle addition.
      for(let j=0;j<count;j++){
        const x=Math.min(1,4*j/COLS-1), k=j*6;
        const a=x*5+t+sin(2*x+t*.38), b=2*x-t*.4, c=15*x+4*t;
        ptsBuf[2*j]=x*w*.51;
        waves[k]=sin(a); waves[k+1]=cos(a);
        waves[k+2]=cos(b); waves[k+3]=sin(b);
        waves[k+4]=sin(c); waves[k+5]=cos(c);
      }
      for(let i=0;i<ROWS;i++){
        const z=i/(ROWS-1), amp=.22+p*.32+beat*.09+A.S[i]*.12;
        const u=cos(4*z),v=sin(4*z),m=cos(3*z),n=sin(3*z),s=cos(12*z),l=sin(12*z);
        for(let j=0;j<count;j++){
          const k=j*6;
          ptsBuf[2*j+1]=r*((z-.5)*1.11+amp*(waves[k]*u-waves[k+1]*v)*
            (waves[k+2]*m-waves[k+3]*n)+.08*(waves[k+4]*s-waves[k+5]*l));
        }
        g.beginPath();
        smoothPath(g,ptsBuf);
        g.strokeStyle='rgba(237,232,255,'+(.18+.8*Math.pow(cos(7*z-t),4))+')';g.lineWidth=.8+z;g.stroke();
      }
    g.restore();
    // Метрика адаптива — реальный интервал кадров (A.frameMs), а не время JS-вызовов:
    // канвас записывается асинхронно, растеризация может отставать от JS на десятки мс.
    const frameMs = A.frameMs || 16.7;
    emaMs = emaMs ? emaMs * .92 + frameMs * .08 : frameMs;
    const qi = QS.indexOf(q);
    if (emaMs > 60 && qi < QS.length - 1) { q = QS[qi + 1]; emaMs = 0; cool = 45; }
    else if (--cool <= 0) {
      if (emaMs > 26 && qi < QS.length - 1) { q = QS[qi + 1]; emaMs = 0; cool = 45; }
      else if (emaMs < 11 && qi > 0) { q = QS[qi - 1]; emaMs = 0; cool = 90; }
    }
  }};
}


/* ------------------------------------------------------------ «Пульс» */
export function createPulse(canvas, getFreq, getWave) {
  const ctx = canvas.getContext('2d');
  const spec = makeSpectrum(96);
  const beat = makeBeat();
  const modes = [modeSphere(), modeSilk(), modeGalaxy(), modeCascade()];
  const A = { bass: 0, mid: 0, high: 0, level: 0, beat: 0, S: spec.out, t: 0, dt: 0, now: 0, q: 1 };
  let raf = 0, mode = 0, last = performance.now();
  let deltaEma = 0, lastRaw = 0, cool = 0, idleFlip = false;
  const QS = [1, .72, .52, .38];
  const CAPS = [2, 1.5, 1.25, 1];
  let capDpr = Math.min(window.devicePixelRatio || 1, 2);

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const rawDelta = lastRaw ? Math.min(now - lastRaw, 500) : 16.7;
    lastRaw = now;
    deltaEma = deltaEma ? deltaEma * .92 + rawDelta * .08 : rawDelta;
    A.frameMs = deltaEma;
    const { w, h, dpr } = fitCanvas(canvas, capDpr);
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
    if (A.level < 0.02 && A.bass < 0.02 && (idleFlip = !idleFlip)) return; // покой без музыки — 30 fps вместо 60
    resetCtx(ctx);
    modes[mode].draw(ctx, w, h, dpr, A, getWave);
    resetCtx(ctx);
    const qi = QS.indexOf(A.q);
    if (deltaEma > 60 && qi < QS.length - 1) {
      A.q = QS[qi + 1]; cool = 45;
      capDpr = Math.min(window.devicePixelRatio || 1, CAPS[QS.indexOf(A.q)]);
    } else if (--cool <= 0) {
      if (deltaEma > 26 && qi < QS.length - 1) { A.q = QS[qi + 1]; cool = 45; }
      else if (deltaEma < 11 && qi > 0) { A.q = QS[qi - 1]; cool = 90; }
      capDpr = Math.min(window.devicePixelRatio || 1, CAPS[QS.indexOf(A.q)]);
    }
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
