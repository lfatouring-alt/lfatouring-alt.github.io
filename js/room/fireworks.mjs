/*
 * MIT License
 *
 * Copyright (c) 2026 xiaowuzicode (小岛AI)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Ported to plain JS from xiaowuzicode/xiaodao-island src/island/ny2027/fireworks.ts
 * (https://github.com/xiaowuzicode/xiaodao-island). Changes: removed point lights /
 * flashes, sea reflections, bloom-oriented HDR halo + spike in the fragment shader,
 * the per-spark spawned trail particles (haze), willow / ring / doubleRing / text2027
 * shells, sound and click/salvo hooks. Each star keeps a short position history and is
 * drawn as a thin ribbon along its own recent path (the star's light trail), instead of
 * point sprites. Coordinates are preview pixels (y down). Added a seeded RNG, a fixed
 * show schedule, and a step(dt) / render() API.
 *
 * Room copy (2026/12/30): same code, only the three import path changed to the room's
 * vendor/three/three.module.js, plus dispose().
 */
import * as THREE from '../../vendor/three/three.module.js';

/** mulberry32 seeded RNG: returns floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEFAULTS = {
  width: 1280,
  height: 720,
  maxParticles: 12000,
  gravity: 150,          // px/s^2 (reference 6.8 m/s^2, scaled to preview pixels)
  footY: 580,            // mountain foot line
  launchXMin: 70,
  launchXMax: 1090,
  particlesPerBurst: 520,
  coreParticles: 40,
  burstRadius: [215, 270], // px
  burstDrag: 1.35,       // 1/s
  burstLife: [2.0, 2.6], // s
  trailFrames: 38,       // star trail = its path over the last N frames (~0.53 s)
  trailWidth: 3.0,       // px
  riseTime: [0.9, 1.15],
  colors: {
    red: '#ff2438',
    green: '#22ff46',
    blue: '#3a78ff',
    gold: '#ffc01a',
    purple: '#b04aff',
    pink: '#ff48bd',
    whiteGold: '#ffe9a6',
  },
};

const HIST = 40; // max stored history samples per particle

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aAlpha;
attribute vec2 aUV;      // x: across (-1..1), y: along (0 tail .. 1 head)
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUV;
void main() {
  vColor = aColor; vAlpha = aAlpha; vUV = aUV;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying vec2 vUV;
void main() {
  if (vAlpha <= 0.004) discard;
  float across = 1.0 - abs(vUV.x);
  float edge = smoothstep(0.0, 0.6, across);   // narrow soft edge only, no halo
  float a = vAlpha * edge;
  vec3 col = mix(vColor, vec3(1.0), 0.25 * vUV.y * across * across);
  gl_FragColor = vec4(col * a, a);
}
`;

export function createFireworks(options = {}) {
  const o = { ...DEFAULTS, ...options, colors: { ...DEFAULTS.colors, ...(options.colors || {}) } };
  const rng = options.rng || mulberry32(options.seed ?? 20261230);
  const rand = (a, b) => a + (b - a) * rng();
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, o.width, 0, o.height, -10, 10); // y down
  const group = new THREE.Group();
  scene.add(group);

  const MAXQ = o.maxParticles * 12;
  const qPos = new Float32Array(MAXQ * 4 * 3);
  const qCol = new Float32Array(MAXQ * 4 * 3);
  const qAlpha = new Float32Array(MAXQ * 4);
  const qUV = new Float32Array(MAXQ * 4 * 2);
  const idx = new Uint32Array(MAXQ * 6);
  for (let i = 0; i < MAXQ; i++) {
    const b = i * 4;
    idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
    qUV.set([-1, 0, 1, 0, 1, 1, -1, 1], i * 8);
  }
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(qPos, 3).setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(qCol, 3).setUsage(THREE.DynamicDrawUsage);
  const alphaAttr = new THREE.BufferAttribute(qAlpha, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aColor', colAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aUV', new THREE.BufferAttribute(qUV, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  group.add(mesh);

  // particle pool (SoA, as in the reference)
  const N = o.maxParticles;
  const px = new Float32Array(N), py = new Float32Array(N);
  const vx = new Float32Array(N), vy = new Float32Array(N);
  const cr = new Float32Array(N), cg = new Float32Array(N), cb = new Float32Array(N);
  const wid = new Float32Array(N);
  const alpha = new Float32Array(N);
  const twk = new Float32Array(N);
  const age = new Float32Array(N), life = new Float32Array(N);
  const drag = new Float32Array(N), grav = new Float32Array(N);
  const tlen = new Float32Array(N);  // trail length in frames
  const alive = new Uint8Array(N);
  const hx = new Float32Array(N * HIST), hy = new Float32Array(N * HIST);
  const hCount = new Uint16Array(N); // samples stored
  const hHead = new Uint16Array(N);  // index of newest sample
  let cursor = 0;
  let time = 0;

  function pushHist(i, x, y) {
    const h = (hHead[i] + 1) % HIST;
    hHead[i] = h;
    hx[i * HIST + h] = x; hy[i * HIST + h] = y;
    if (hCount[i] < HIST) hCount[i]++;
  }

  function spawn(x, y, vxi, vyi, c, w, lf, dg, gv, tw, tl) {
    let i = cursor, tries = 0;
    while (alive[i] && tries < N) { i = (i + 1) % N; tries++; }
    cursor = (i + 1) % N;
    px[i] = x; py[i] = y; vx[i] = vxi; vy[i] = vyi;
    cr[i] = c.r; cg[i] = c.g; cb[i] = c.b;
    wid[i] = w; alpha[i] = 1; twk[i] = tw;
    age[i] = 0; life[i] = lf; drag[i] = dg; grav[i] = gv; tlen[i] = tl;
    alive[i] = 1;
    hHead[i] = 0; hCount[i] = 0;
    pushHist(i, x, y);
  }

  const tmp = new THREE.Color();
  const shells = [];
  let schedIdx = 0;
  let bursts = 0;

  /** Round peony / chrysanthemum: stars spread evenly over a sphere (Fibonacci), projected = round. */
  function burst(s) {
    bursts++;
    const R = s.radius;
    const k = o.burstDrag;
    const tFull = 1.3;
    const vMax = R * k / (1 - Math.exp(-k * tFull));
    const n = o.particlesPerBurst;
    const golden = Math.PI * (3 - Math.sqrt(5));
    const rot = rng() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const u = 1 - 2 * (i + 0.5) / n;
      const rr = Math.sqrt(Math.max(0, 1 - u * u));
      const th = i * golden + rot;
      const dx = rr * Math.cos(th) + (rng() - 0.5) * 0.1;
      const dy = u + (rng() - 0.5) * 0.1;
      const spd = vMax * (0.9 + 0.1 * rng());
      tmp.set(s.color);
      spawn(s.x, s.y, dx * spd, dy * spd - 20, tmp, o.trailWidth * (0.85 + 0.3 * rng()), rand(o.burstLife[0], o.burstLife[1]), k, 0.5, rng() < 0.5 ? rng() + 0.1 : 0, o.trailFrames);
    }
    // gold-white core (pistil)
    const core = new THREE.Color(o.colors.whiteGold);
    for (let i = 0; i < o.coreParticles; i++) {
      const u = 1 - 2 * (i + 0.5) / o.coreParticles;
      const rr = Math.sqrt(Math.max(0, 1 - u * u));
      const th = i * golden + rot * 1.7;
      const spd = vMax * (0.18 + 0.14 * rng());
      spawn(s.x, s.y, rr * Math.cos(th) * spd, u * spd, core, o.trailWidth * 0.8, rand(1.0, 1.4), k * 1.2, 0.4, rng(), o.trailFrames * 0.6);
    }
  }

  function launch(ev) {
    const dur = rand(o.riseTime[0], o.riseTime[1]);
    const g = o.gravity * 0.45;
    const dyUp = o.footY - ev.y;
    shells.push({
      x: ev.x0, y: o.footY, sx: ev.x0, sy: o.footY,
      vx: (ev.x - ev.x0) / dur,
      vy: -(dyUp + 0.5 * g * dur * dur) / dur,
      age: 0, maxAge: dur, trailTimer: 0,
      color: ev.color, radius: ev.radius, targetY: ev.y,
    });
  }

  /** Deterministic show: steady build, dense finale near the end of 10 s. */
  function buildShow() {
    const palette = ['red', 'green', 'blue', 'gold', 'purple', 'pink', 'whiteGold'];
    const evs = [];
    const times = [];
    let t = 0.0;
    while (t < 5.9) { times.push(t); t += rand(0.36, 0.5); }
    t = 6.05;
    while (t < 8.8) { times.push(t); t += rand(0.15, 0.22); }
    const slots = 8;
    let bag = [];
    let lastColor = '';
    for (const lt of times) {
      if (bag.length === 0) {
        bag = Array.from({ length: slots }, (_, k) => k);
        for (let k = bag.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [bag[k], bag[j]] = [bag[j], bag[k]]; }
      }
      const slot = bag.pop();
      const span = o.launchXMax - o.launchXMin - 60;
      const x = o.launchXMin + 30 + (slot + rand(0.15, 0.85)) * (span / slots);
      const y = rng() < 0.5 ? rand(125, 215) : rand(220, 335);
      let cn = pick(palette);
      if (cn === lastColor) cn = pick(palette);
      lastColor = cn;
      const x0 = Math.min(o.launchXMax, Math.max(o.launchXMin, x + rand(-30, 30)));
      evs.push({ t: lt, x, x0, y, color: new THREE.Color(o.colors[cn]), colorName: cn, radius: rand(o.burstRadius[0], o.burstRadius[1]) });
    }
    return evs;
  }

  const show = options.schedule || buildShow();
  /* 2026/12/30 手機 App 開關用的無限模式：不照固定 10 秒的排程，一直照同樣的節奏隨機發射
   * （平常每 0.36～0.5 秒一發，偶爾來一段 2～3 秒的密集壓軸，每 0.15～0.22 秒一發），直到 setLaunching(false)。
   * 關掉之後不再發射，已經在飛的照樣炸開、淡掉。固定排程（試看 v5）完全不受影響。 */
  const infinite = !!options.infinite;
  let launching = true;
  let nextLaunch = 0, finaleUntil = -1, nextFinale = 0, infBag = [], infLast = '';
  const infPalette = ['red', 'green', 'blue', 'gold', 'purple', 'pink', 'whiteGold'];
  function infEvent(){
    const slots = 8;
    if (infBag.length === 0) {
      infBag = Array.from({ length: slots }, (_, k) => k);
      for (let k = infBag.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); [infBag[k], infBag[j]] = [infBag[j], infBag[k]]; }
    }
    const slot = infBag.pop();
    const span = o.launchXMax - o.launchXMin - 60;
    const x = o.launchXMin + 30 + (slot + rand(0.15, 0.85)) * (span / slots);
    const y = rng() < 0.5 ? rand(125, 215) : rand(220, 335);
    let cn = pick(infPalette);
    if (cn === infLast) cn = pick(infPalette);
    infLast = cn;
    const x0 = Math.min(o.launchXMax, Math.max(o.launchXMin, x + rand(-30, 30)));
    return { t: time, x, x0, y, color: new THREE.Color(o.colors[cn]), colorName: cn, radius: rand(o.burstRadius[0], o.burstRadius[1]) };
  }
  let inFinale = false;
  function infNext(){
    // 壓軸段落：到了 nextFinale 開始，過了 finaleUntil 結束，之後排下一段
    if (!inFinale && time >= nextFinale) { inFinale = true; finaleUntil = time + rand(2.0, 3.0); }
    else if (inFinale && time >= finaleUntil) { inFinale = false; nextFinale = time + rand(14, 24); }
    nextLaunch = time + (inFinale ? rand(0.15, 0.22) : rand(0.36, 0.5));
  }
  nextFinale = 1.0 + rand(8, 14);
  const preroll = options.preroll ?? 1.0;

  function step(dt) {
    time += dt;
    if (infinite) {
      let guard = 0;
      while (launching && nextLaunch <= time && guard++ < 8) { launch(infEvent()); infNext(); }
    } else while (schedIdx < show.length && show[schedIdx].t <= time) { launch(show[schedIdx]); schedIdx++; }

    const trailC = new THREE.Color('#ffd27a');
    for (let i = shells.length - 1; i >= 0; i--) {
      const s = shells[i];
      s.age += dt;
      s.vy += o.gravity * 0.45 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.trailTimer -= dt;
      if (s.trailTimer <= 0) {
        s.trailTimer = 0.016;
        spawn(s.x, s.y, (rng() - 0.5) * 10, 30 + rng() * 20, trailC, 2.2, 0.6, 2.0, 0.35, 0, 10);
      }
      if (s.age >= s.maxAge || s.y <= s.targetY) {
        shells.splice(i, 1);
        burst(s);
      }
    }
    rocketHeads = shells.map(s => ({ x: s.x, y: s.y, vx: s.vx, vy: s.vy, x0: s.x0 ?? s.sx, y0: s.sy, age: s.age, maxAge: s.maxAge }));

    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      age[i] += dt;
      if (age[i] >= life[i]) { alive[i] = 0; alpha[i] = 0; continue; }
      const damp = Math.exp(-drag[i] * dt);
      vx[i] *= damp;
      vy[i] = vy[i] * damp + o.gravity * grav[i] * dt; // y down
      px[i] += vx[i] * dt;
      py[i] += vy[i] * dt;
      pushHist(i, px[i], py[i]);
      if (py[i] > o.footY + 40) { alive[i] = 0; alpha[i] = 0; continue; }
      const u = age[i] / life[i];
      let a = u < 0.55 ? 1 : Math.pow(1 - (u - 0.55) / 0.45, 1.3);
      if (twk[i] > 0 && u > 0.5) {
        const tw = 0.7 + 0.3 * Math.sin(time * 22 + twk[i] * 43);
        a *= 1 - ((u - 0.5) / 0.5) * (1 - tw);
      }
      alpha[i] = a;
    }
  }
  let rocketHeads = [];

  let quads = 0;
  function put(ax, ay, bx, by, wa, wb, r, g, b, a0, a1, u0, u1) {
    if (quads >= MAXQ) return;
    let dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 0.0001) return;
    dx /= len; dy /= len;
    const nx = -dy, ny = dx;
    const base = quads * 12;
    qPos[base] = ax - nx * wa; qPos[base + 1] = ay - ny * wa; qPos[base + 2] = 0;
    qPos[base + 3] = ax + nx * wa; qPos[base + 4] = ay + ny * wa; qPos[base + 5] = 0;
    qPos[base + 6] = bx + nx * wb; qPos[base + 7] = by + ny * wb; qPos[base + 8] = 0;
    qPos[base + 9] = bx - nx * wb; qPos[base + 10] = by - ny * wb; qPos[base + 11] = 0;
    const al = [a0, a0, a1, a1];
    for (let v = 0; v < 4; v++) {
      qCol[base + v * 3] = r; qCol[base + v * 3 + 1] = g; qCol[base + v * 3 + 2] = b;
      qAlpha[quads * 4 + v] = al[v];
    }
    // uv along
    const ub = quads * 8;
    qUV[ub + 1] = u0; qUV[ub + 3] = u0; qUV[ub + 5] = u1; qUV[ub + 7] = u1;
    quads++;
  }

  function render(renderer) {
    quads = 0;
    for (let i = 0; i < N; i++) {
      if (!alive[i] || alpha[i] <= 0.004) continue;
      const cnt = hCount[i];
      const segs = Math.min(cnt - 1, Math.round(tlen[i]));
      const w = wid[i] * 0.5;
      if (segs <= 0) {
        // just born: tiny dot
        put(px[i], py[i] + 1.2, px[i], py[i] - 1.2, w, w, cr[i], cg[i], cb[i], alpha[i], alpha[i], 1, 1);
        continue;
      }
      // walk back from newest sample
      let prevX = hx[i * HIST + hHead[i]], prevY = hy[i * HIST + hHead[i]];
      for (let s = 1; s <= segs; s++) {
        const h = (hHead[i] - s + HIST * 2) % HIST;
        const x = hx[i * HIST + h], y = hy[i * HIST + h];
        const f1 = 1 - (s - 1) / segs; // near head
        const f0 = 1 - s / segs;       // toward tail
        const a1 = alpha[i] * Math.pow(f1, 0.45);
        const a0 = alpha[i] * Math.pow(f0, 0.45);
        put(x, y, prevX, prevY, w * (0.55 + 0.45 * f0), w * (0.55 + 0.45 * f1), cr[i], cg[i], cb[i], a0, a1, f0, f1);
        prevX = x; prevY = y;
      }
    }
    for (const h of rocketHeads) {
      const sp = Math.hypot(h.vx, h.vy) || 1;
      // thin rising trail from the launch point, fading toward the foot
      const dist = Math.hypot(h.x - h.x0, h.y - h.y0);
      const tl = Math.min(dist, 150);
      const bx = h.x - (h.x - h.x0) / (dist || 1) * tl, by = h.y - (h.y - h.y0) / (dist || 1) * tl;
      put(bx, by, h.x, h.y, 0.5, 1.3, 1.0, 0.84, 0.5, 0.0, 0.85, 0, 1);
      put(h.x - h.vx / sp * 8, h.y - h.vy / sp * 8, h.x, h.y, 1.0, 2.0, 1.0, 0.95, 0.75, 0.6, 1, 0.5, 1);
    }
    geo.setDrawRange(0, quads * 6);
    posAttr.needsUpdate = true; colAttr.needsUpdate = true; alphaAttr.needsUpdate = true;
    geo.attributes.aUV.needsUpdate = true;
    renderer.render(scene, camera);
    return quads;
  }

  for (let t = 0; t < preroll - 1e-9; t += 1 / 30) step(1 / 30);

  return {
    scene, camera, group, step, render,
    get time() { return time; },
    get bursts() { return bursts; },
    get aliveCount() { let c = 0; for (let i = 0; i < N; i++) if (alive[i]) c++; return c; },
    schedule: show,
    dispose() { geo.dispose(); mat.dispose(); },
    setLaunching(v) { launching = !!v; },
    get launching() { return launching; },
    get shellCount() { return shells.length; },
  };
}
