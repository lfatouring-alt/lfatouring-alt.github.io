/* 2026/12/16 l：地板一圈 RGB 燈條（加融 03:03 拍板，照 筆記報告/RGB燈條燈光計畫.md 含「從影片和實拍看到的」修正）。
 * 做法：跟扶手燈／掛鐘一樣的「解析式藏光」：沒有發光網格、沒有一堆點光。每個 MeshStandard 材質的著色器裡，
 *   算這個像素離每一段燈條（踢腳板頂面、離牆 0.026、y 0.072）最近的點，用實測的兩段式衰減
 *   P(r) = 0.60·exp(−r/0.14) + 0.40·exp(−r/0.32)（GOVEE 6:48、GTA1 0:33 量的：一半 ≈0.13～0.25、一成 ≈0.5、5% ≈0.75），
 *   乘發光瓣（往上偏、往房間內側 26°）和「面向燈條才吃光」，牆角兩段相加但最多 1.8 倍；燈條旁邊顏色偏白（核心白、顏色在光暈）。
 *   另外加一項很小的同色環境光（牆面彈回來，約貼燈亮度的 5%），只在房間裡面。
 * 地板不做假倒影（居家實拍乾地板沒有倒影）；空氣霧不做（居家實拍沒有）。陽台拉門玻璃、電腦螢幕各加一點燈條倒影。
 * 角色另外一盞小點光 stripFill（計畫值 ×0.4），從一開始就在（強度 0），不改燈數。 */

/* 色值是進色調映射之前的線性值，紅橙黃綠青藍紫跟陽台燈 RGB（v=20261221j）完全同一組（已照 ACES 預補償），另外加粉、暖白。 */
export const STRIP_COLORS = { red: [1, 0, 0], orange: [1, 0.15, 0], yellow: [1, 0.6, 0], green: [0, 1, 0.18], cyan: [0, 0.78, 1], blue: [0, 0.05, 1], purple: [0.2, 0, 1], pink: [1, 0.05, 0.38], warm: [1, 0.5, 0.18] };
export const STRIP_ZH = { red: '紅', orange: '橙', yellow: '黃', green: '綠', cyan: '青', blue: '藍', purple: '紫', pink: '粉', warm: '暖白' };
export const STRIP_MODES = { solid: '單色固定', breathe: '單色呼吸', cycle: '多色循環呼吸' };
const UI_HEX = { red: '#ff3b30', orange: '#ff8a1f', yellow: '#ffd21f', green: '#2fe36b', cyan: '#28d8ff', blue: '#2f6bff', purple: '#9b4dff', pink: '#ff4fa3', warm: '#ffc27a' };
const CYCLE = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
const PERC = [0.2, 0.4, 0.6, 0.8, 1.0];   // 5 段亮度（體感），實際亮度 = 體感^2.2
const I_MAX = 1.2;                        // 100%：貼著燈條（r 0.05）的米色牆約 0.65（線性、tone map 前）
const AMB = 0.05 * 0.65 / I_MAX;          // 同色環境光：貼燈牆面亮度的 5%（靜態圖校過：6.5% 時青色把整間洗太滿，取 5～8% 的下緣）
const BREATH = 9.6;                       // 呼吸一次 9.6 秒，谷底 22%（體感）。2026/12/16 m：加融「呼吸速度太快 要再慢一半」4.8 → 9.6，循環一樣在谷底換色
const Y_STRIP = 0.072;

const FRAG_DECL = '\nvarying vec3 vSW;\nuniform float uStrip;\nuniform float uStripAmb;\nuniform vec3 uStripCol;\nuniform vec4 uSeg[6];\nuniform vec2 uSegN[6];\nuniform vec4 uSRoom;';
const FRAG_CODE = [
  'if (uStrip > 0.0 || uStripAmb > 0.0) {',
  '  vec3 sp = vSW;',
  '  if (abs(sp.x) < uSRoom.x && sp.z > uSRoom.y && sp.z < uSRoom.z && sp.y < uSRoom.w) {',
  '    vec3 sEm = uStripCol * uStripAmb;',
  '    if (uStrip > 0.0 && sp.y < 1.9) {',
  '      vec3 sN = normalize(inverseTransformDirection(normal, viewMatrix));',
  '      float acc = 0.0, mx = 0.0, rmin = 9.0;',
  '      for (int i = 0; i < 6; i++) {',
  '        vec2 a = uSeg[i].xy, ab = uSeg[i].zw - a, n2 = uSegN[i];',
  '        float t = clamp(dot(sp.xz - a, ab) / dot(ab, ab), 0.0, 1.0);',
  '        vec2 q = a + ab * t;',
  '        if (dot(sp.xz - q, n2) < -0.045) continue;',                     // 牆後面（陽台、牆外）不吃
  '        vec3 lv = vec3(q.x, ' + Y_STRIP.toFixed(3) + ', q.y) - sp; float r = max(length(lv), 1e-3); vec3 L = lv / r;',
  '        vec3 A = normalize(vec3(n2.x * 0.44, 0.9, n2.y * 0.44));',         // 發光瓣：往上、往房間內側 26°
  '        float e = mix(0.5, 1.0, smoothstep(-0.6, 0.8, dot(-L, A)));',
  '        float f = clamp((dot(sN, L) + 0.15) * 4.0, 0.0, 1.0);',              // 面向燈條才吃光（掠射的牆面也照吃）
  '        float P = (0.6 * exp(-r * 7.142857) + 0.4 * exp(-r * 3.125)) * e * f;',
  '        acc += P; mx = max(mx, P); rmin = min(rmin, r);',
  '      }',
  '      float tot = min(acc, mx * 1.8);',                                    // 牆角兩段相加，最多 1.8 倍
  '      float cm = max(uStripCol.r, max(uStripCol.g, uStripCol.b));',
  '      vec3 sc = mix(uStripCol, vec3(cm), 0.45 * exp(-rmin * 60.0));',       // 燈體旁邊偏白
  '      sEm += sc * (uStrip * tot);',
  '    }',
  '    totalEmissiveRadiance += diffuseColor.rgb * sEm;',
  '  }',
  '}',
].join('\n');

export function createStrip({ THREE, scene, getState, DAY, segs, room }) {
  const U = {
    uStrip: { value: 0 }, uStripAmb: { value: 0 },
    uStripCol: { value: new THREE.Color().setRGB(...STRIP_COLORS.purple) },
    uSeg: { value: segs.map(s => new THREE.Vector4(s[0], s[1], s[2], s[3])) },
    uSegN: { value: segs.map(s => new THREE.Vector2(s[4], s[5])) },
    uSRoom: { value: new THREE.Vector4(room.hx, room.z0, room.z1, room.h) },
    uSRefl: { value: 0 },
  };
  const st = { on: false, color: 'purple', mode: 'solid', bright: 5 };
  let cur = 0, t = 0, ver = 0;
  const tc = new THREE.Color().setRGB(...STRIP_COLORS.purple);

  /* ---- 材質補丁 ---- */
  const done = new WeakSet();
  function patch(mat){
    if (!mat || done.has(mat) || !(mat.isMeshStandardMaterial) || (mat.userData && mat.userData.noStrip)) return false;
    done.add(mat);
    const prevC = mat.onBeforeCompile, prevK = mat.customProgramCacheKey;
    mat.onBeforeCompile = function (sh, r) {
      if (prevC && prevC !== THREE.Material.prototype.onBeforeCompile) prevC.call(this, sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + FRAG_DECL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + FRAG_CODE);
    };
    const pk = prevK && prevK !== THREE.Material.prototype.customProgramCacheKey ? prevK.bind(mat) : null;
    const pc = prevC && prevC !== THREE.Material.prototype.onBeforeCompile ? prevC.toString() : '';   // 原本有自己的補丁但沒自訂快取鍵：用它的原始碼當鍵，免得不同補丁共用同一個程式
    mat.customProgramCacheKey = () => (pk ? pk() : pc) + '|strip6';
    mat.needsUpdate = true;
    return true;
  }
  function patchAll(){
    let n = 0;
    scene.traverse(o => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) if (patch(m)) n++;
    });
    return n;
  }
  /* 陽台拉門玻璃、電腦螢幕（MeshBasic）：燈條的倒影。玻璃越靠地越亮（映的是對面牆腳那一圈），螢幕是很淡一層。 */
  function patchReflect(mat, kind){
    if (!mat || done.has(mat)) return;
    done.add(mat);
    const k = kind === 'glass' ? 0.030 : 0.020;
    const prevC = mat.onBeforeCompile;
    mat.onBeforeCompile = function (sh, r) {
      if (prevC && prevC !== THREE.Material.prototype.onBeforeCompile) prevC.call(this, sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      const sh0 = kind === 'glass' ? 'exp(-max(vSW.y, 0.0) / 0.32)' : 'exp(-max(vSW.y - 0.55, 0.0) / 0.30) * 0.7 + 0.3';
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vSW;\nuniform float uStrip;\nuniform vec3 uStripCol;')
        .replace('#include <opaque_fragment>', [
          'if (uStrip > 0.0) {',
          '  vec3 rf = uStripCol * (uStrip * ' + k.toFixed(3) + ' * (' + sh0 + '));',
          '  float ra = clamp(max(rf.r, max(rf.g, rf.b)), 0.0, 1.0);',
          '  float na = clamp(diffuseColor.a + ra * (1.0 - diffuseColor.a), 0.0, 1.0);',
          '  outgoingLight = (outgoingLight * diffuseColor.a + rf) / max(na, 1e-3);',
          '  diffuseColor.a = na;',
          '}',
          '#include <opaque_fragment>'].join('\n'));
    };
    const prevK = mat.customProgramCacheKey;
    const pk = prevK && prevK !== THREE.Material.prototype.customProgramCacheKey ? prevK.bind(mat) : null;
    const pc = prevC && prevC !== THREE.Material.prototype.onBeforeCompile ? prevC.toString() : '';
    mat.customProgramCacheKey = () => (pk ? pk() : pc) + '|striprefl-' + kind;
    mat.needsUpdate = true;
  }

  /* ---- 角色小補光（×0.4） ---- */
  const fill = new THREE.PointLight(0xffffff, 0, 2.2, 2);
  fill.name = 'stripFill'; fill.castShadow = false;
  scene.add(fill);
  const Pjs = r => 0.6 * Math.exp(-r / 0.14) + 0.4 * Math.exp(-r / 0.32);
  function nearest(x, z){
    let best = 1e9, bx = x, bz = z;
    for (const s of segs) {
      const ax = s[0], az = s[1], dx = s[2] - ax, dz = s[3] - az;
      const tt = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      const qx = ax + dx * tt, qz = az + dz * tt, d = Math.hypot(x - qx, z - qz);
      if ((x - qx) * s[4] + (z - qz) * s[5] < -0.05) continue;
      if (d < best) { best = d; bx = qx; bz = qz; }
    }
    return { d: best, x: bx, z: bz };
  }

  /* ---- 狀態與時間 ---- */
  const level = () => {
    let p = PERC[st.bright - 1] || 1;
    if (st.mode !== 'solid') p *= 0.22 + 0.78 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (t % BREATH) / BREATH));
    return Math.pow(p, 2.2);
  };
  const colorNow = () => st.mode === 'cycle' ? CYCLE[Math.floor(t / BREATH) % CYCLE.length] : st.color;
  function tick(dt){
    t += dt;
    const state = getState ? getState() : null;
    const master = 0.30 + 0.70 * (1 - (DAY ? DAY.k : 0));   // 白天自己退到三成
    const want = st.on ? I_MAX * level() * master : 0;
    cur += (want - cur) * Math.min(1, dt * 7);
    if (!st.on && cur < 1e-4) cur = 0;
    const c = STRIP_COLORS[colorNow()] || STRIP_COLORS.purple, kc = Math.min(1, dt * 6);
    tc.r += (c[0] - tc.r) * kc; tc.g += (c[1] - tc.g) * kc; tc.b += (c[2] - tc.b) * kc;
    U.uStripCol.value.copy(tc);
    U.uStrip.value = cur; U.uStripAmb.value = cur * AMB;
    /* 補光：她腳邊往最近一段燈條偏、高 0.35；強度 = 計畫值 × 0.4 */
    if (cur > 0 && state && state.pos) {
      const n = nearest(state.pos.x, state.pos.z);
      const Lt = cur * 0.5 * Pjs(n.d) * 0.35;
      fill.intensity = 0.4 * Lt * Math.PI * 0.81 / 0.8;
      const ux = n.x - state.pos.x, uz = n.z - state.pos.z, L = Math.hypot(ux, uz) || 1, off = Math.min(0.9, n.d * 0.7);
      fill.position.set(state.pos.x + ux / L * off, 0.35, state.pos.z + uz / L * off);
      const cm = Math.max(tc.r, tc.g, tc.b) || 1; fill.color.setRGB(tc.r / cm, tc.g / cm, tc.b / cm);
    } else fill.intensity = 0;
  }
  const poke = () => { ver++; drawApp(); if (window.__poke) window.__poke(); };

  /* ---- 手機 App 畫面（畫在 canvas，顯示在她手機螢幕上） ---- */
  let extraFn = null;   // 2026/12/16 m：App 底下多一個「窗簾盒夜燈」區塊（lamp:5）；world.mjs 用 ctl.setExtra 掛進來，回傳 { on, tone }
  const cv = document.createElement('canvas'); cv.width = 360; cv.height = 772;
  const appTex = new THREE.CanvasTexture(cv); appTex.colorSpace = THREE.SRGBColorSpace; appTex.anisotropy = 4;
  function rr(g, x, y, w, h, r){ g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function drawApp(){
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, F = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
    const hex = UI_HEX[st.mode === 'cycle' ? 'purple' : st.color] || '#9b4dff';
    g.fillStyle = '#0d1015'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#c9ced6'; g.font = '600 20px ' + F; g.textBaseline = 'middle';
    const hm = new Date().toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false });
    g.fillText(hm, 26, 30);
    g.fillStyle = '#ffffff'; g.font = '700 34px ' + F; g.fillText('燈條', 26, 92);
    g.fillStyle = '#7d8592'; g.font = '400 18px ' + F; g.fillText('房間・地板一圈', 26, 128);
    rr(g, W - 104, 72, 78, 42, 21); g.fillStyle = st.on ? '#34c759' : '#3a3f48'; g.fill();
    g.beginPath(); g.arc(st.on ? W - 47 : W - 83, 93, 17, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
    // 預覽：一圈發光的方框
    rr(g, 26, 158, W - 52, 110, 22); g.fillStyle = '#151a22'; g.fill();
    if (st.on) {
      if (st.mode === 'cycle') { const gr = g.createLinearGradient(50, 0, W - 50, 0); CYCLE.forEach((c, i) => gr.addColorStop(i / (CYCLE.length - 1), UI_HEX[c])); g.strokeStyle = gr; }
      else g.strokeStyle = hex;
      g.shadowColor = st.mode === 'cycle' ? '#b06bff' : hex; g.shadowBlur = 26; g.lineWidth = 7;
      rr(g, 58, 182, W - 116, 62, 14); g.stroke(); g.shadowBlur = 0;
    } else { g.strokeStyle = '#3a3f48'; g.lineWidth = 7; rr(g, 58, 182, W - 116, 62, 14); g.stroke(); }
    g.fillStyle = st.on ? '#ffffff' : '#7d8592'; g.font = '600 22px ' + F; g.textAlign = 'center';
    g.fillText(st.on ? (st.mode === 'cycle' ? '循環' : STRIP_ZH[st.color]) : '已關閉', W / 2, 213); g.textAlign = 'left';
    g.save(); g.translate(0, -40);   // 2026/12/16 m：預覽縮小 40，下面整段上移，騰出底下給窗簾盒夜燈
    // 顏色
    g.fillStyle = '#9aa1ac'; g.font = '600 18px ' + F; g.fillText('顏色', 26, 345);
    Object.keys(STRIP_COLORS).forEach((c, i) => {
      const col = i % 5, row = Math.floor(i / 5), x = 52 + col * 64, y = 390 + row * 66;
      g.beginPath(); g.arc(x, y, 22, 0, Math.PI * 2); g.fillStyle = UI_HEX[c]; g.globalAlpha = st.on ? 1 : 0.45; g.fill(); g.globalAlpha = 1;
      if (c === st.color && st.mode !== 'cycle') { g.beginPath(); g.arc(x, y, 28, 0, Math.PI * 2); g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.stroke(); }
    });
    // 模式
    g.fillStyle = '#9aa1ac'; g.fillText('模式', 26, 510);
    rr(g, 26, 532, W - 52, 52, 14); g.fillStyle = '#1b2029'; g.fill();
    const md = [['solid', '固定'], ['breathe', '呼吸'], ['cycle', '循環']], mw = (W - 60) / 3;
    md.forEach(([k, z], i) => {
      if (st.mode === k) { rr(g, 30 + i * mw, 536, mw - 4, 44, 11); g.fillStyle = '#3b4250'; g.fill(); }
      g.fillStyle = st.mode === k ? '#ffffff' : '#8a919c'; g.font = '600 20px ' + F; g.textAlign = 'center'; g.fillText(z, 30 + i * mw + (mw - 4) / 2, 559); g.textAlign = 'left';
    });
    // 亮度
    g.fillStyle = '#9aa1ac'; g.font = '600 18px ' + F; g.fillText('亮度', 26, 622);
    g.textAlign = 'right'; g.fillText(st.bright + ' / 5', W - 26, 622); g.textAlign = 'left';
    const bw = (W - 52 - 4 * 10) / 5;
    for (let i = 0; i < 5; i++) { rr(g, 26 + i * (bw + 10), 646, bw, 30, 8); g.fillStyle = i < st.bright ? (st.on ? hex : '#5a606b') : '#232833'; g.fill(); }
    g.restore();
    // 窗簾盒夜燈（lamp:5）：開關＋三種燈色（白光／現在／暖黃，跟吸頂燈同一組）
    const X = extraFn ? extraFn() : null;
    if (X) {
      g.strokeStyle = '#232833'; g.lineWidth = 2; g.beginPath(); g.moveTo(26, 656); g.lineTo(W - 26, 656); g.stroke();
      g.fillStyle = '#ffffff'; g.font = '700 22px ' + F; g.fillText('窗簾盒夜燈', 26, 678);
      g.fillStyle = '#7d8592'; g.font = '400 14px ' + F; g.fillText('房間・左牆窗簾上方', 26, 700);
      rr(g, W - 104, 668, 78, 36, 18); g.fillStyle = X.on ? '#34c759' : '#3a3f48'; g.fill();
      g.beginPath(); g.arc(X.on ? W - 47 : W - 83, 686, 14, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
      const tn = [['white', '白光', '#eef3ff'], ['now', '現在', '#ffd6a8'], ['warm', '暖黃', '#ffb765']], tw = (W - 52 - 20) / 3;
      tn.forEach(([k, z, hx], i) => {
        const x0 = 26 + i * (tw + 10);
        rr(g, x0, 716, tw, 40, 12); g.fillStyle = X.tone === k ? '#3b4250' : '#1b2029'; g.fill();
        if (X.tone === k) { g.strokeStyle = '#ffffff'; g.lineWidth = 2; rr(g, x0, 716, tw, 40, 12); g.stroke(); }
        g.beginPath(); g.arc(x0 + 22, 736, 8, 0, Math.PI * 2); g.fillStyle = hx; g.globalAlpha = X.on ? 1 : 0.5; g.fill(); g.globalAlpha = 1;
        g.fillStyle = X.tone === k ? '#ffffff' : '#8a919c'; g.font = '600 18px ' + F; g.textAlign = 'center'; g.fillText(z, x0 + tw / 2 + 12, 737); g.textAlign = 'left';
      });
    }
    appTex.needsUpdate = true;
  }
  drawApp();

  const ctl = {
    state: () => ({ on: st.on, color: st.color, mode: st.mode, bright: st.bright }),
    colors: () => Object.keys(STRIP_COLORS), zh: c => STRIP_ZH[c] || c, modeZh: m => STRIP_MODES[m] || m,
    set: a => {   // { on?, color?, mode?, bright? }；只改有給的
      if (a.color !== undefined && !STRIP_COLORS[a.color]) return false;
      if (a.mode !== undefined && !STRIP_MODES[a.mode]) return false;
      if (a.on !== undefined) st.on = !!a.on;
      if (a.color !== undefined) st.color = a.color;
      if (a.mode !== undefined && a.mode !== st.mode) { st.mode = a.mode; t = 0; }
      if (a.bright !== undefined) st.bright = Math.max(1, Math.min(5, Math.round(a.bright)));
      poke(); return true;
    },
    restore: s => {   // 快照恢復：直接到位，不淡入
      if (!s || typeof s !== 'object') return;
      if (STRIP_COLORS[s.color]) st.color = s.color;
      if (STRIP_MODES[s.mode]) st.mode = s.mode;
      if (Number.isInteger(s.bright)) st.bright = Math.max(1, Math.min(5, s.bright));
      st.on = !!s.on;
      const c = STRIP_COLORS[colorNow()]; tc.setRGB(c[0], c[1], c[2]);
      cur = st.on ? I_MAX * level() * (0.30 + 0.70 * (1 - (DAY ? DAY.k : 0))) : 0;
      poke();
    },
    text: () => '燈條' + (st.on ? '開' : '關') + '（' + STRIP_ZH[st.color] + '、' + STRIP_MODES[st.mode] + '、亮度 ' + st.bright + '/5）',
    appTexture: () => { drawApp(); return appTex; },
    setExtra: f => { extraFn = f; drawApp(); },   // 2026/12/16 m
    redraw: () => { drawApp(); },
    sig: () => (st.on ? 1 : 0) + st.color + st.mode + st.bright + (st.on && st.mode !== 'solid' ? '|' + (t * 10 | 0) : '') + '|' + cur.toFixed(3),
  };
  return { ctl, tick, patch, patchAll, patchReflect, uniforms: U, fill };
}
