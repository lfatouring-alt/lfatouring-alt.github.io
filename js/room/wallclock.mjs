/* 牆上掛鐘：貝母面＋玫瑰金錶殼＋寶璣指針＋日月盤（2026/12/14，加融同意）
 * ============================================================
 * 樣子照錶面設計稿 v6（light1_dark / light2_dim / light3_day）和 v4 final_2k 的版面：
 *   · 白色貝母錶盤（畫布畫出來的層層紋理＋很淡的粉、香檳、一點點紫的暈彩）
 *   · 玫瑰金錶殼、細的拋光錶圈、往下斜的內圈（rehaut）
 *   · 12 點是立體的玫瑰金羅馬字 XII，其他時位是細長的立體條狀時標（5、6、7 點讓給日月窗），外圈細分鐘軌
 *   · 寶璣針：時針、分針都是「針身＋空心圓圈（蘋果圈）＋尖頭」，中心有蓋
 *   · 下半部日月窗：上緣是拱形、下緣是雲朵形的波浪，玫瑰金細框，往裡凹，看得到深度
 *   · 窗後面是一片真的會轉的 24 小時圓盤（獨立的網格，在錶盤後面 3.6 mm，自己的軸轉）：
 *     白天那半是淡藍到地平線的粉橘、金色雕刻感的太陽；晚上那半是深藍、星星、銀色滿月。
 *     台灣時間 12:00 太陽在窗正上方、00:00 月亮在正上方、6 點和 18 點左右日出日落（從左邊升、右邊落）。
 *
 * 燈光（加融想的、業界幾乎沒有的那個）：
 *   (A) 藏在錶殼和錶盤中間的一圈光：不是真的加一顆燈（平板吃不消，也會讓整個房間的著色器重編），
 *       而是在錶盤材質裡加一項「從邊緣往中心慢慢變弱」的自發光，乘上貝母本身的顏色，
 *       所以看起來是貝母被邊緣的光照亮；邊緣最亮、到半徑一半還看得到、中心很淡，沒有一條硬亮線。
 *       顏色是淡香檳暖白，帶一點點紫。時標和指針也跟著帶一點點反光。
 *   (B) 日月窗下緣縫隙往上打的小燈：只在圓盤自己的著色器裡加亮（離窗下緣越近越亮），
 *       錶盤完全不受影響，所以光不會漏到窗外面。
 *   兩種光都是房間越暗越明顯（看窗外日光 DAY.k 和三盞燈開多少），白天淡到幾乎看不出來。
 *
 * 平板相容：只用標準材質＋onBeforeCompile 和一個很簡單的著色器，沒有用任何擴充功能；
 * 兩張畫布都是 2048、開頁畫一次（錶盤用最大非等向過濾＋mipmap）；著色器萬一編譯失敗，useFallback() 換回不用自訂著色器的材質。
 * 尺寸單位是公尺、沒放大前的數字；world.mjs 會把整個群組放大 1.5 倍（外徑約 27.6 公分）。
 * 秒針（2026/12/15，加融指定的樣子）：熱處理藍鋼（深藍＋高金屬度，斜看偏紫）、劍形針身（中央一條凸起的折線，
 *   兩個斜面一亮一暗）、尾端是新月（藍鋼外框＋玫瑰金內裡）、藍鋼中心蓋，疊在其他針最上面。
 *   機械跳秒 28,800 vph ＝ 每秒 8 步：角度 = floor(秒 × 8) / 8 × 6°，每幀從台灣時間算，不累加所以不會漂；
 *   只有「步數變了」才寫一次 rotation，沒有配置新物件。時針、分針也跟著每秒更新一次（連續走）。
 * 時間：台灣時間（UTC+8，不管裝置時區）；world.mjs 每幀呼叫 tick()，切回前景時也會立刻校正。
 */

/* 台灣時間從 0 點起算的分鐘（含秒）；測試時可以用 setTestTime 指定 */
let testMinutes = null;
function taipeiSeconds(){   // 這一分鐘內的秒數（含小數），0 ≤ s < 60
  if(testMinutes !== null) return (testMinutes * 60) % 60;
  return ((Date.now() + 8 * 3600e3) % 60000) / 1000;
}
/* 28,800 vph ＝ 每秒 8 步；回傳秒針角度（度，從 12 點起順時針）。node 可以直接測。 */
export const STEPS_PER_SEC = 8;
export function secondAngleDeg(sec){ return Math.floor(sec * STEPS_PER_SEC) / STEPS_PER_SEC * 6; }
function taipeiMinutes(){
  if(testMinutes !== null) return testMinutes;
  return ((Date.now() + 8 * 3600e3) % 86400e3) / 60000;
}

/* 固定種子的亂數：每次開頁貝母紋路、星星位置都一樣 */
function rng(seed){
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ---------------- 尺寸 ---------------- */
const R = 0.0746;                 // 錶盤半徑（稍微塞到內圈底下，不留縫）
const WIN = {                     // 日月窗（錶盤座標，中心在鐘心）
  cy: -0.56 * R,                  // 拱形的中心高度＝圓盤的軸心
  rx: 0.45 * R, ry: 0.38 * R,     // 拱形是半個橢圓
  yb: -0.645 * R,                 // 雲朵波浪的最低點
  hump: 0.068 * R, n: 4,          // 四朵雲，每朵往上鼓多少
};
const DISC_R = 0.50 * R;          // 24 小時圓盤半徑（蓋住整個窗）
const DISC_Z = -0.0036;           // 圓盤在錶盤後面多深
const SUN_MOON_D = 0.54;          // 太陽、月亮離圓盤中心多遠（圓盤半徑的比例）

/* 日月窗的輪廓：拱形（右→上→左）→ 左邊往下 → 四朵雲（左→右）→ 右邊往上，回到起點 */
function windowOutline(THREE){
  const p = [];
  const { cy, rx, ry, yb, hump, n } = WIN;
  for(let i = 0; i <= 56; i++){ const a = Math.PI * i / 56; p.push(new THREE.Vector2(rx * Math.cos(a), cy + ry * Math.sin(a))); }
  p.push(new THREE.Vector2(-rx, (cy + yb) / 2));
  const w = 2 * rx / n;
  for(let k = 0; k < n; k++){
    const xa = -rx + k * w;
    for(let j = 0; j <= 18; j++){
      if(k > 0 && j === 0) continue;
      const t = j / 18;
      p.push(new THREE.Vector2(xa + t * w, yb + hump * Math.sin(Math.PI * t)));
    }
  }
  p.push(new THREE.Vector2(rx, (cy + yb) / 2));
  return p;
}

/* 把好幾個幾何合成一個（每種材質只畫一次，平板比較輕）；合完把零件幾何釋放掉 */
function merge(THREE, parts){
  const pos = [], nor = [], used = new Set();
  for(const [g0, m] of parts){
    used.add(g0);
    const g = g0.index ? g0.toNonIndexed() : g0.clone();
    if(m) g.applyMatrix4(m);
    if(!g.attributes.normal) g.computeVertexNormals();
    const pa = g.attributes.position.array, na = g.attributes.normal.array;
    for(let i = 0; i < pa.length; i++){ pos.push(pa[i]); nor.push(na[i]); }
    g.dispose();
  }
  used.forEach(g => g.dispose());
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}
const mtx = (THREE, x, y, z, rz = 0) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rz), new THREE.Vector3(1, 1, 1));

/* ---------------- 貝母錶盤的畫布（1024，只畫一次） ---------------- */
function drawPearl(THREE, aniso){
  // 實際畫布 2048×2048（加融要高畫質），用 1024 的座標畫、整體放大 2 倍
  const S = 1024, SS = 2048, c = document.createElement('canvas'); c.width = c.height = SS;
  const g = c.getContext('2d'), r = rng(20261214), h = S / 2;
  g.scale(SS / S, SS / S);
  // 底色：中間偏暖白、邊緣稍微灰一點點
  let gr = g.createRadialGradient(h * 0.9, h * 0.85, 0, h, h, h);
  gr.addColorStop(0, '#fcfaf6'); gr.addColorStop(0.7, '#f7f3ee'); gr.addColorStop(1, '#efe9e3');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  // 第一層：大片柔和的雲狀色塊（粉、香檳、一點點紫、極淡的水綠、白），漸層本身就是柔邊
  const pal = [[242,196,212],[240,218,182],[220,206,244],[204,230,226],[255,255,255],[248,214,200],[206,210,222]];   // 粉、香檳、淡紫、水綠、白、杏、帶灰的珠光
  for(let i = 0; i < 70; i++){
    const [cr, cg, cb] = pal[Math.floor(r() * pal.length)];
    const x = r() * S, y = r() * S, rr = 40 + r() * 190;
    g.save(); g.translate(x, y); g.rotate(r() * Math.PI); g.scale(1, 0.35 + r() * 0.6);
    const q = g.createRadialGradient(0, 0, 0, 0, 0, rr);
    q.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (0.26 + r() * 0.30).toFixed(3) + ')');
    q.addColorStop(1, 'rgba(' + cr + ',' + cg + ',' + cb + ',0)');
    g.fillStyle = q; g.beginPath(); g.arc(0, 0, rr, 0, Math.PI * 2); g.fill(); g.restore();
  }
  // 第二層：一片一片的貝殼片（不規則多邊形、半透明漸層），讓它有拼貼、層次的感覺
  for(let i = 0; i < 90; i++){
    const x = r() * S, y = r() * S, rr = 30 + r() * 120, n = 5 + Math.floor(r() * 4);
    g.beginPath();
    for(let k = 0; k < n; k++){ const a = k / n * Math.PI * 2 + r() * 0.5, d = rr * (0.55 + r() * 0.45); k ? g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d) : g.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d); }
    g.closePath();
    const [cr, cg, cb] = pal[Math.floor(r() * pal.length)];
    const q = g.createLinearGradient(x - rr, y - rr, x + rr, y + rr);
    q.addColorStop(0, 'rgba(255,255,255,' + (0.10 + r() * 0.16).toFixed(3) + ')');
    q.addColorStop(1, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (0.10 + r() * 0.16).toFixed(3) + ')');
    g.fillStyle = q; g.fill();
  }
  // 第三層：貝母的生長紋（順著一個流場的細波浪線），很淡
  const flow = (x, y) => Math.sin(x * 0.0042 + 1.3) * 1.2 + Math.cos(y * 0.0051 - 0.4) * 0.9 + Math.sin((x + y) * 0.0017) * 0.7;
  for(let i = 0; i < 2600; i++){
    let x = r() * S, y = r() * S;
    const len = 6 + Math.floor(r() * 18), white = r() < 0.6;
    g.strokeStyle = white ? 'rgba(255,255,255,' + (0.22 + r() * 0.22).toFixed(3) + ')' : 'rgba(140,120,140,' + (0.05 + r() * 0.05).toFixed(3) + ')';
    g.lineWidth = 0.6 + r() * 1.6;
    g.beginPath(); g.moveTo(x, y);
    for(let k = 0; k < len; k++){ const a = flow(x, y); x += Math.cos(a) * 4; y += Math.sin(a) * 4; g.lineTo(x, y); }
    g.stroke();
  }
  // 第四層：細顆粒
  const id = g.getImageData(0, 0, SS, SS), d = id.data;
  for(let i = 0; i < d.length; i += 4){ const n = (r() - 0.5) * 7; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  // 分鐘軌：兩條細圓＋每分鐘一刻（5 分鐘稍長），玫瑰灰色。這種軌道真錶也是印的
  const px = h / R;   // 1 公尺幾個像素
  g.strokeStyle = 'rgba(128,98,90,0.55)'; g.lineWidth = 1.4;
  [0.945, 0.982].forEach(f => { g.beginPath(); g.arc(h, h, f * R * px, 0, Math.PI * 2); g.stroke(); });
  for(let m = 0; m < 60; m++){
    const a = m / 60 * Math.PI * 2, big = m % 5 === 0;
    const r0 = (big ? 0.938 : 0.945) * R * px, r1 = 0.982 * R * px;
    g.lineWidth = big ? 2.2 : 1.3;
    g.beginPath(); g.moveTo(h + Math.sin(a) * r0, h - Math.cos(a) * r0); g.lineTo(h + Math.sin(a) * r1, h - Math.cos(a) * r1); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/* ---------------- 24 小時圓盤的畫布（1024，只畫一次） ----------------
 * 畫布中心＝圓盤中心，畫布半徑＝圓盤半徑。上半是夜（月亮在上），下半是日（太陽在下）；
 * 轉盤 rotation.z = -(小時/24)·2π：0 點月亮在上，12 點太陽轉到上面。 */
function drawDisc(THREE, aniso){
  // 實際畫布 2048×2048，用 1024 的座標畫
  const S = 1024, h = S / 2, c = document.createElement('canvas'); c.width = c.height = 2048;
  const g = c.getContext('2d'), r = rng(1109);
  g.scale(2, 2);
  // 天空：從上（深夜藍）經過黃昏紫、地平線的粉橘，到下面的淡藍（白天的高空）
  const sky = g.createLinearGradient(0, 0, 0, S);
  [[0,'#0a1033'],[0.28,'#121c4a'],[0.42,'#232a62'],[0.475,'#47397a'],[0.5,'#b98199'],
   [0.525,'#f2bcae'],[0.6,'#f3cbc4'],[0.72,'#e3cde0'],[0.86,'#b9cdec'],[1,'#94bbe8']].forEach(([o, col]) => sky.addColorStop(o, col));
  g.fillStyle = sky; g.fillRect(0, 0, S, S);
  const sunY = h + SUN_MOON_D * h, moonY = h - SUN_MOON_D * h;
  // 白天那半：從太陽放射出去的細雕刻線（像真錶的放射紋），亮暗交錯、很淡
  g.save(); g.beginPath(); g.rect(0, h, S, h); g.clip();
  for(let i = 0; i < 120; i++){
    const a = i / 120 * Math.PI * 2;
    g.strokeStyle = i % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(120,110,150,0.05)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(h, sunY); g.lineTo(h + Math.cos(a) * S, sunY + Math.sin(a) * S); g.stroke();
  }
  g.restore();
  // 夜那半：星星（避開月亮），少數幾顆是四芒星
  for(let i = 0; i < 95; i++){
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * h * 0.96;
    const x = h + Math.cos(a) * d, y = h + Math.sin(a) * d;
    const big = r() < 0.12, s = big ? 9 + r() * 6 : 1 + r() * 1.8;
    if(y > h - 24 || Math.hypot(x - h, y - moonY) < 100) continue;
    if(big){
      g.fillStyle = 'rgba(255,246,226,0.95)'; g.beginPath();
      for(let k = 0; k < 8; k++){ const aa = k / 8 * Math.PI * 2, rr = k % 2 ? s * 0.22 : s; k ? g.lineTo(x + Math.sin(aa) * rr, y - Math.cos(aa) * rr) : g.moveTo(x, y - rr); }
      g.closePath(); g.fill();
    } else {
      const q = g.createRadialGradient(x, y, 0, x, y, s * 2.4);
      q.addColorStop(0, 'rgba(255,255,255,0.95)'); q.addColorStop(0.4, 'rgba(230,232,255,0.5)'); q.addColorStop(1, 'rgba(230,232,255,0)');
      g.fillStyle = q; g.beginPath(); g.arc(x, y, s * 2.4, 0, Math.PI * 2); g.fill();
    }
  }
  // 銀色滿月：球形漸層＋幾個淡淡的坑＋細亮邊
  const mr = 0.14 * h;
  const q = g.createRadialGradient(h - mr * 0.35, moonY - mr * 0.35, mr * 0.1, h, moonY, mr);
  q.addColorStop(0, '#fbfbfd'); q.addColorStop(0.6, '#d9dbe2'); q.addColorStop(1, '#a6aab6');
  g.fillStyle = q; g.beginPath(); g.arc(h, moonY, mr, 0, Math.PI * 2); g.fill();
  [[-0.3,-0.2,0.28],[0.25,0.15,0.22],[0.05,0.45,0.16],[-0.4,0.35,0.12],[0.42,-0.3,0.13],[0.0,-0.05,0.1]].forEach(([dx, dy, s]) => {
    const cx = h + dx * mr, cy = moonY + dy * mr, cr = s * mr;
    const k = g.createRadialGradient(cx + cr * 0.2, cy + cr * 0.2, 0, cx, cy, cr);
    k.addColorStop(0, 'rgba(120,124,140,0.30)'); k.addColorStop(0.8, 'rgba(120,124,140,0.12)'); k.addColorStop(1, 'rgba(255,255,255,0.18)');
    g.fillStyle = k; g.beginPath(); g.arc(cx, cy, cr, 0, Math.PI * 2); g.fill();
  });
  g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 2; g.beginPath(); g.arc(h, moonY, mr - 1, 0, Math.PI * 2); g.stroke();
  // 金色太陽：直的光芒和波浪光芒交錯、核心有雕刻的同心圈
  const core = 0.085 * h, ray = 0.155 * h;
  const gold = g.createRadialGradient(h - core * 0.4, sunY - core * 0.4, 0, h, sunY, ray);
  gold.addColorStop(0, '#fff1b8'); gold.addColorStop(0.45, '#f2c35c'); gold.addColorStop(1, '#c4862c');
  for(let i = 0; i < 16; i++){
    const a = i / 16 * Math.PI * 2, wavy = i % 2 === 1, w = wavy ? 0.075 : 0.12;
    g.fillStyle = gold;
    g.beginPath(); g.moveTo(h + Math.cos(a - w) * core, sunY + Math.sin(a - w) * core);
    if(wavy){
      const rr = ray * 0.85, mid = (core + rr) / 2;
      g.quadraticCurveTo(h + Math.cos(a + 0.12) * mid, sunY + Math.sin(a + 0.12) * mid, h + Math.cos(a) * rr, sunY + Math.sin(a) * rr);
      g.quadraticCurveTo(h + Math.cos(a - 0.05) * mid, sunY + Math.sin(a - 0.05) * mid, h + Math.cos(a + w) * core, sunY + Math.sin(a + w) * core);
    } else {
      g.lineTo(h + Math.cos(a) * ray, sunY + Math.sin(a) * ray);
      g.lineTo(h + Math.cos(a + w) * core, sunY + Math.sin(a + w) * core);
    }
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(150,95,30,0.45)'; g.lineWidth = 1; g.stroke();
  }
  g.fillStyle = gold; g.beginPath(); g.arc(h, sunY, core, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(140,88,26,0.5)';
  for(let k = 1; k <= 4; k++){ g.lineWidth = 1.1; g.beginPath(); g.arc(h, sunY, core * (0.25 + k * 0.17), 0, Math.PI * 2); g.stroke(); }
  g.strokeStyle = 'rgba(255,248,215,0.8)'; g.lineWidth = 1.5; g.beginPath(); g.arc(h, sunY, core - 1, Math.PI * 1.05, Math.PI * 1.7); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/* 掛鐘專用的小環境貼圖：一張暖色房間感的漸層（上亮、中間米色、下暗咖啡，加窗和燈兩塊柔亮），
 * 只給鐘的金屬和錶盤用，讓高金屬度的玫瑰金有東西可以反射；亮度跟著房間（全黑時幾乎沒有反射）。 */
function makeEnv(THREE, renderer){
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const v = g.createLinearGradient(0, 0, 0, 256);
  v.addColorStop(0, '#fff6ea'); v.addColorStop(0.42, '#e9d6c2'); v.addColorStop(0.55, '#8c6f5c'); v.addColorStop(1, '#2a1f1a');
  g.fillStyle = v; g.fillRect(0, 0, 512, 256);
  [[120, 80, 70, 'rgba(235,243,255,0.9)'], [360, 70, 50, 'rgba(255,226,180,0.9)'], [250, 30, 90, 'rgba(255,250,240,0.6)']].forEach(([x, y, rr, col]) => {
    const q = g.createRadialGradient(x, y, 0, x, y, rr); q.addColorStop(0, col); q.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = q; g.fillRect(0, 0, 512, 256);
  });
  const tex = new THREE.CanvasTexture(c); tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromEquirectangular(tex);
  pm.dispose(); tex.dispose();
  return rt.texture;
}

/* ---------------- 寶璣指針 ----------------
 * 針沿 +y：中心的圓座 → 收窄的針身 → 空心圓圈 → 細長尖頭。用擠出（有一點倒角）做出拋光的斜面。 */
function breguetHand(THREE, L, ringY, ro, ri, w0, w1){
  const ext = { depth: 0.0004, bevelEnabled: true, bevelThickness: 0.0002, bevelSize: 0.00016, bevelSegments: 2, curveSegments: 36 };
  const parts = [];
  const collet = new THREE.Shape(); collet.absarc(0, 0, 0.0026, 0, Math.PI * 2, false);
  parts.push([new THREE.ExtrudeGeometry(collet, ext)]);
  const shaft = new THREE.Shape();
  shaft.moveTo(-w0 / 2, 0); shaft.lineTo(w0 / 2, 0); shaft.lineTo(w1 / 2, ringY - ro * 0.92); shaft.lineTo(-w1 / 2, ringY - ro * 0.92); shaft.closePath();
  parts.push([new THREE.ExtrudeGeometry(shaft, ext)]);
  const ring = new THREE.Shape(); ring.absarc(0, ringY, ro, 0, Math.PI * 2, false);
  const hole = new THREE.Path(); hole.absarc(0, ringY, ri, 0, Math.PI * 2, true); ring.holes.push(hole);
  parts.push([new THREE.ExtrudeGeometry(ring, ext)]);
  const tip = new THREE.Shape(), y0 = ringY + ro * 0.9, wt = w1 * 1.15;
  tip.moveTo(-wt / 2, y0); tip.lineTo(wt / 2, y0);
  tip.quadraticCurveTo(wt * 0.42, y0 + (L - y0) * 0.55, 0, L);
  tip.quadraticCurveTo(-wt * 0.42, y0 + (L - y0) * 0.55, -wt / 2, y0);
  parts.push([new THREE.ExtrudeGeometry(tip, ext)]);
  return merge(THREE, parts);
}


/* ---------------- 秒針：劍形針身 ----------------
 * 沿 +y，底在 z=0。每一段兩側各一個斜面（邊緣 z=0、中央折線 z=h），用不共用頂點的三角形，
 * 法線算出來就是平的，所以兩個斜面一亮一暗、折線看得清楚。 */
function swordBlade(THREE, L){
  // [y, 半寬, 折線高度]：刀身底部稍窄 → 很快到最寬 → 直到 62% → 收成尖頭
  const prof = [[0.0030, 0.00055, 0.00060], [0.0075, 0.00078, 0.00085], [0.62 * L, 0.00078, 0.00085], [0.82 * L, 0.00060, 0.00062], [L, 0, 0]];
  const pos = [];
  const tri = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for(let i = 0; i < prof.length - 1; i++){
    const [y0, w0, h0] = prof[i], [y1, w1, h1] = prof[i + 1];
    const Al = [-w0, y0, 0], B = [0, y0, h0], C = [0, y1, h1], Dl = [-w1, y1, 0];
    const Ar = [w0, y0, 0], Dr = [w1, y1, 0];
    if(w1 === 0){ tri(Al, B, C); tri(Ar, C, B); }
    else { tri(Al, B, C); tri(Al, C, Dl); tri(Ar, Dr, C); tri(Ar, C, B); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/* 新月形狀：外圓圓心 (0,cy)、半徑 ro，挖掉圓心 (0,cy+d)、半徑 ri 的內圓；開口朝 +y（朝鐘心） */
function crescentShape(THREE, ro, ri, d, cy){
  const y0 = (ro * ro - ri * ri + d * d) / (2 * d), x0 = Math.sqrt(ro * ro - y0 * y0);
  const ao = Math.atan2(y0, x0), ai = Math.atan2(y0 - d, x0);
  const sh = new THREE.Shape();
  sh.absarc(0, cy, ro, ao, -Math.PI - ao, true);                 // 外緣：右角往下繞到左角
  sh.absarc(0, cy + d, ri, Math.PI - ai, 2 * Math.PI + ai, false); // 內緣：左角往下繞回右角
  return sh;
}

/* ---------------- 立體時標（全部合成一個幾何） ---------------- */
function appliedMarkers(THREE){
  const parts = [];
  const ext = { depth: 0.0005, bevelEnabled: true, bevelThickness: 0.00025, bevelSize: 0.0002, bevelSegments: 2, curveSegments: 12 };
  // 條狀時標：內端是尖的，外端平；5、6、7 點讓給日月窗，12 點是 XII
  const bw = 0.0017, bl = 0.15 * R, r0 = 0.715 * R;
  const bar = new THREE.Shape();
  bar.moveTo(0, 0); bar.lineTo(bw / 2, bw * 0.9); bar.lineTo(bw / 2, bl); bar.lineTo(-bw / 2, bl); bar.lineTo(-bw / 2, bw * 0.9); bar.closePath();
  const barG = new THREE.ExtrudeGeometry(bar, ext);
  [1, 2, 3, 4, 8, 9, 10, 11].forEach(hh => {
    const a = hh / 12 * Math.PI * 2;
    parts.push([barG, mtx(THREE, Math.sin(a) * r0, Math.cos(a) * r0, 0.0002, -a)]);
  });
  // 每個時位外圈一顆小圓點（在分鐘軌內側）
  const dot = new THREE.CylinderGeometry(0.00105, 0.00115, 0.0007, 16); dot.rotateX(Math.PI / 2);
  for(let hh = 0; hh < 12; hh++){
    const a = hh / 12 * Math.PI * 2, rd = 0.905 * R;
    parts.push([dot, mtx(THREE, Math.sin(a) * rd, Math.cos(a) * rd, 0.00045)]);
  }
  // 羅馬字 XII：粗細筆畫（X 一粗一細）＋上下一條連在一起的襯線
  const H = 0.0088, D = 0.0007, thick = 0.00150, thin = 0.00072, xw = 0.0064, gap = 0.00085;
  const total = xw + 2 * thick + 2 * gap, cy = 0.775 * R, z = 0.00045;
  const box = (w, hgt, x, y, rz = 0) => parts.push([new THREE.BoxGeometry(w, hgt, D), mtx(THREE, x, y, z, rz)]);
  const xc = -total / 2 + xw / 2, dx = xw - thick, len = Math.hypot(dx, H), ang = Math.atan2(dx, H);
  box(thick, len, xc, cy, ang);       // X 的粗筆（左上到右下）
  box(thin, len, xc, cy, -ang);       // X 的細筆
  const i1 = -total / 2 + xw + gap + thick / 2, i2 = i1 + thick + gap;
  box(thick, H, i1, cy); box(thick, H, i2, cy);
  const serif = 0.00062;
  box(total + 0.0012, serif, 0, cy + H / 2 - serif / 2); box(total + 0.0012, serif, 0, cy - H / 2 + serif / 2);
  return merge(THREE, parts);
}

export function createWallClock(THREE, renderer){
  const grp = new THREE.Group();
  const aniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  let env = null;
  try { env = renderer ? makeEnv(THREE, renderer) : null; } catch(e) { console.warn('[wallclock] 環境貼圖失敗，金屬改用無反射', e); }

  /* ---- 材質：玫瑰金。房間沒有環境貼圖，金屬度不設太高、粗糙度中等，
   * 這樣有燈時看得出玫瑰金，全黑時大部分暗下去、只剩邊緣一點點反光 ---- */
  // 玫瑰金：金屬度約 0.9（加融要真的金屬感），粗糙度分拋光／緞面；反射來自上面那張小環境貼圖
  const gm = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial(Object.assign({ color, metalness, roughness, envMap: env, envMapIntensity: 1 }, extra));
  const goldCase   = gm(0xc98a6e, 0.9,  0.36, { side: THREE.DoubleSide });   // 錶殼側邊：細緞面
  const goldBezel  = gm(0xe0a487, 0.92, 0.17, { side: THREE.DoubleSide });   // 錶圈、窗框、中心蓋：拋光
  const goldSatin  = gm(0xd09a80, 0.85, 0.42, { side: THREE.DoubleSide });   // 內圈、窗內牆：緞面
  const goldApplied= gm(0xe2a688, 0.92, 0.2);                                 // 立體時標、XII
  const goldHands  = gm(0xe0a487, 0.92, 0.18);                                // 寶璣針
  // 秒針的熱處理藍鋼：深藍底、金屬度 0.9、粗糙度 0.25；斜看時色相往紫、亮藍偏（onBeforeCompile 的菲涅耳色）
  const steelBlue = new THREE.MeshPhysicalMaterial({ color: 0x1f3d94, metalness: 0.9, roughness: 0.25,
    clearcoat: 0.3, clearcoatRoughness: 0.2, envMap: env, envMapIntensity: 1 });
  steelBlue.customProgramCacheKey = () => 'wallclock-steel-v1';
  const steelU = { uSteel: { value: 0 } };   // 夜裡藏光讓針身的亮面微微發亮（越暗越亮）
  steelBlue.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, steelU);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSteel;').replace('#include <emissivemap_fragment>', [
      '#include <emissivemap_fragment>',
      '{',
      '  float sNdv = clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0);',
      '  float sF = pow(1.0 - sNdv, 1.2);',
      '  vec3 sShift = mix(vec3(0.46, 0.30, 0.92), vec3(0.22, 0.46, 1.0), smoothstep(0.1, 0.5, sF));   // 偏紫 → 偏亮藍',
      '  diffuseColor.rgb = mix(diffuseColor.rgb, sShift, clamp(sF * 0.9, 0.0, 0.55));',
      '  // 夜間的亮面：朝（右上、前）的斜面比另一面亮，針轉動時兩個斜面輪流亮，折線就看得出來',
      '  float sFace = pow(max(dot(normal, normalize(vec3(0.55, 0.45, 0.70))), 0.0), 3.0);',
      '  totalEmissiveRadiance += sShift * sFace * uSteel * 0.55;',
      '}',
    ].join('\n'));
  };
  const STEEL_GLOW = new THREE.Color(0x3a60d0);
  // 新月內裡的玫瑰金：跟時針分針同一個金（顏色、金屬度一樣），只是粗糙度稍高，免得大平面把亮處的環境反射整片映成白的
  const moonGold = goldHands.clone(); moonGold.roughness = 0.30; moonGold.metalness = 0.9; moonGold.envMap = env;
  const metals = [goldCase, goldBezel, goldSatin, goldApplied, goldHands, steelBlue, moonGold];
  const GLOW = new THREE.Color(0xfff0e0).lerp(new THREE.Color(0xe6dcff), 0.14);   // 淡香檳暖白＋一點點紫
  const GOLD_GLOW = new THREE.Color(0xe0a588);

  /* ---- 錶殼（車床旋轉體）：側邊緞面、拋光細錶圈、往錶盤斜下去的內圈 ---- */
  const lathe = (pts, mat) => {
    const g = new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), 128);
    g.rotateX(Math.PI / 2);   // 旋轉軸從 y 換成 z（錶面朝 +z、朝鏡頭）
    const m = new THREE.Mesh(g, mat); grp.add(m); return m;
  };
  lathe([[0.0855,-0.0140],[0.0890,-0.0128],[0.0911,-0.0100],[0.0920,-0.0060],[0.0918,-0.0020],[0.0910,0.0015],[0.0899,0.0045]], goldCase);
  lathe([[0.0899,0.0045],[0.0897,0.0070],[0.0887,0.0091],[0.0868,0.0105],[0.0842,0.0112],[0.0814,0.0110],[0.0792,0.0102],[0.0779,0.0089],[0.0773,0.0071]], goldBezel);
  lathe([[0.0773,0.0071],[0.0768,0.0060],[0.0749,0.0013],[0.0744,0.0004]], goldSatin);
  const back = new THREE.Mesh(new THREE.CircleGeometry(0.0857, 48), new THREE.MeshStandardMaterial({ color: 0x2a201c, roughness: 0.9 }));
  back.position.z = -0.0139; grp.add(back);

  /* ---- 錶盤：圓形挖掉日月窗；材質是標準材質＋貝母畫布，再用 onBeforeCompile 加兩件事：
   *   1. 很淡的暈彩（看的角度和貝母亮度一起決定色相，只混 14%）
   *   2. 藏光（A）：自發光 = 光色 × 貝母顏色 × 強度 × 從邊緣往中心的指數衰減 ---- */
  const outline = windowOutline(THREE);
  const dialShape = new THREE.Shape(); dialShape.absarc(0, 0, R, 0, Math.PI * 2, false);
  dialShape.holes.push(new THREE.Path(outline.slice().reverse()));
  const dialGeo = new THREE.ShapeGeometry(dialShape, 96);
  { // UV 改成以鐘心為中心、半徑 R 對到畫布邊
    const p = dialGeo.attributes.position, uv = dialGeo.attributes.uv;
    for(let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / R * 0.5 + 0.5, p.getY(i) / R * 0.5 + 0.5);
    uv.needsUpdate = true;
  }
  const ringU = { uRing: { value: 0 }, uRingCol: { value: GLOW.clone() }, uR: { value: R } };
  const pearlTex = drawPearl(THREE, aniso);
  // 錶盤：物理材質＋一層透明亮漆（clearcoat），像真錶面上那層晶亮；反射一樣跟著房間亮暗
  const dialMat = new THREE.MeshPhysicalMaterial({ map: pearlTex, roughness: 0.34, metalness: 0,
    clearcoat: 0.35, clearcoatRoughness: 0.16, envMap: env, envMapIntensity: 1 });
  dialMat.customProgramCacheKey = () => 'wallclock-dial-v1';
  dialMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, ringU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position.xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDP;\nuniform float uRing;\nuniform vec3 uRingCol;\nuniform float uR;')
      .replace('#include <emissivemap_fragment>', [
        '#include <emissivemap_fragment>',
        '{',
        '  // 暈彩：很淡，跟著看的角度和貝母本身的明暗變色相',
        '  float ndv = abs(dot(normal, normalize(vViewPosition)));',
        '  float ph = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)) * 5.0 + ndv * 1.6 + vDP.x * 18.0 + vDP.y * 11.0;',
        '  vec3 tint = 0.5 + 0.5 * cos(6.2831 * (ph + vec3(0.0, 0.33, 0.67)));',
        '  diffuseColor.rgb *= mix(vec3(1.0), 0.84 + 0.32 * tint, 0.14);',
        '  // 藏光：邊緣 1、半徑一半約 0.27、中心約 0.07，平滑沒有硬邊',
        '  float rr = clamp(length(vDP) / uR, 0.0, 1.0);',
        '  float fall = exp(-(1.0 - rr) * 2.6) * mix(0.82, 1.0, smoothstep(0.6, 0.98, rr));',
        '  totalEmissiveRadiance += uRingCol * diffuseColor.rgb * uRing * fall;',
        '}',
      ].join('\n'));
  };
  const dial = new THREE.Mesh(dialGeo, dialMat); grp.add(dial);

  /* ---- 日月窗：玫瑰金細框（沿輪廓的圓管）＋往裡凹的內牆 ---- */
  const frameCurve = new THREE.CatmullRomCurve3(outline.map(v => new THREE.Vector3(v.x, v.y, 0.0004)), true, 'centripetal');
  grp.add(new THREE.Mesh(new THREE.TubeGeometry(frameCurve, 260, 0.00095, 8, true), goldBezel));
  {
    const pos = [];
    for(let i = 0; i < outline.length; i++){
      const a = outline[i], b = outline[(i + 1) % outline.length];
      pos.push(a.x, a.y, 0.0002, b.x, b.y, 0.0002, b.x, b.y, DISC_Z + 0.0002,
               a.x, a.y, 0.0002, b.x, b.y, DISC_Z + 0.0002, a.x, a.y, DISC_Z + 0.0002);
    }
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wg.computeVertexNormals();
    grp.add(new THREE.Mesh(wg, goldSatin));
  }

  /* ---- 24 小時圓盤：獨立網格在錶盤後面，自己繞軸轉。自訂著色器（很簡單，沒有擴充功能）：
   *   顏色 = 畫布 ×（房間的光）＋ 窗下緣往上打的小燈（B），只照到圓盤 ---- */
  const discTex = drawDisc(THREE, aniso);
  const discU = {
    map: { value: discTex }, uRot: { value: 0 }, uAmb: { value: 1 }, uUp: { value: 0 },
    uUpCol: { value: new THREE.Color(0xffe6c8) }, uHz: { value: WIN.yb + 0.018 * R - WIN.cy }, uRd: { value: DISC_R },
  };
  const discMat = new THREE.ShaderMaterial({
    uniforms: discU,
    vertexShader: [
      'uniform float uRot;',
      'varying vec2 vUv; varying vec2 vWin;',
      'void main(){',
      '  vUv = uv;',
      '  float c = cos(uRot), s = sin(uRot);',
      '  vWin = vec2(c * position.x - s * position.y, s * position.x + c * position.y);',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '}'].join('\n'),
    fragmentShader: [
      'uniform sampler2D map; uniform float uAmb; uniform float uUp; uniform vec3 uUpCol; uniform float uHz; uniform float uRd;',
      'varying vec2 vUv; varying vec2 vWin;',
      'void main(){',
      '  vec3 t = texture2D(map, vUv).rgb;',
      '  float hgt = (vWin.y - uHz) / uRd;',
      '  float up = exp(-max(hgt, 0.0) * 3.0) * smoothstep(-0.06, 0.03, hgt);',
      '  vec3 col = t * (uAmb + uUp * up * uUpCol) + uUpCol * (uUp * up * 0.035);',
      '  gl_FragColor = vec4(col, 1.0);',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '}'].join('\n'),
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(DISC_R, 96), discMat);
  disc.position.set(0, WIN.cy, DISC_Z); grp.add(disc);

  /* ---- 時標、指針、中心蓋 ---- */
  grp.add(new THREE.Mesh(appliedMarkers(THREE), goldApplied));
  const hourP = new THREE.Group(), minP = new THREE.Group();
  const hourH = new THREE.Mesh(breguetHand(THREE, 0.50 * R, 0.355 * R, 0.0040, 0.0025, 0.0019, 0.0013), goldHands);
  hourH.position.z = 0.0016; hourP.add(hourH); grp.add(hourP);
  const minH = new THREE.Mesh(breguetHand(THREE, 0.86 * R, 0.66 * R, 0.0032, 0.0020, 0.0015, 0.0009), goldHands);
  minH.position.z = 0.0026; minP.add(minH); grp.add(minP);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0021, 0.0023, 0.0010, 28).rotateX(Math.PI / 2), goldBezel);
  cap.position.z = 0.0038; grp.add(cap);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), goldBezel);
  dome.position.z = 0.0043; grp.add(dome);

  /* ---- 秒針（疊在最上面）：群組繞鐘心轉；針身在 y>0，新月尾巴在 y<0 ---- */
  const secP = new THREE.Group();
  const SZ = 0.0056;   // 秒針底面的高度（比分針 0.0026、中心蓋 0.0038～0.0058 都高）
  const blade = new THREE.Mesh(swordBlade(THREE, 0.925 * R), steelBlue);   // 尖端到 0.925R，剛好在分鐘軌（0.945R）內側
  blade.position.z = SZ; secP.add(blade);
  { // 護手（劍格）：針身根部一小條橫的
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.0036, 0.00060, 0.0007), steelBlue);
    guard.position.set(0, 0.0046, SZ + 0.0003); secP.add(guard);
    // 連到新月的細桿
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.00065, 0.0126, 0.0005), steelBlue);
    stem.position.set(0, -0.0061, SZ + 0.00025); secP.add(stem);
    // 新月：外框藍鋼、裡面玫瑰金（跟時針分針同一個材質），金的比藍的高一點點
    const cyM = -0.0098, ro = 0.0042, ri = 0.0036, dd = 0.0021, inset = 0.0006;
    const eo = { depth: 0.0003, bevelEnabled: true, bevelThickness: 0.00015, bevelSize: 0.00012, bevelSegments: 2, curveSegments: 40 };
    const moonB = new THREE.Mesh(new THREE.ExtrudeGeometry(crescentShape(THREE, ro, ri, dd, cyM), eo), steelBlue);
    moonB.position.z = SZ; secP.add(moonB);
    const moonG = new THREE.Mesh(new THREE.ExtrudeGeometry(crescentShape(THREE, ro - inset, ri + inset, dd, cyM), Object.assign({}, eo, { depth: 0.0002 })), moonGold);
    moonG.position.z = SZ + 0.0003; secP.add(moonG);
  }
  const secHub = new THREE.Mesh(new THREE.CylinderGeometry(0.0017, 0.0019, 0.0005, 28).rotateX(Math.PI / 2), steelBlue);
  secHub.position.z = 0.0060; secP.add(secHub);
  const secDome = new THREE.Mesh(new THREE.SphereGeometry(0.0012, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), steelBlue);
  secDome.position.z = 0.0062; secP.add(secDome);
  grp.add(secP);

  /* ---- 時間：指針和圓盤（只在每 20 秒和切回前景時算，不是每幀） ---- */
  const setTime = () => {
    const mins = taipeiMinutes();
    const h = Math.floor(mins / 60) % 12, m = mins % 60;
    // 從鏡頭（+z）看要順時針；three.js 正的 rotation.z 是逆時針，所以取負
    minP.rotation.z = -(m / 60) * Math.PI * 2;
    hourP.rotation.z = -((h + m / 60) / 12) * Math.PI * 2;
    // 圓盤一天轉一圈：0 點月亮在上、12 點太陽在上，太陽從左邊（6 點）升起、右邊（18 點）落下
    disc.rotation.z = -(mins / 1440) * Math.PI * 2;
    discU.uRot.value = disc.rotation.z;
  };
  /* 秒針每幀檢查：步數（每秒 8 步）沒變就直接返回；變了才寫一次 rotation，整數秒變了才順便更新時針分針和圓盤。
   * 角度每次都從台灣時間重算（不累加），所以不會漂。 */
  const STEP_RAD = 6 / STEPS_PER_SEC * Math.PI / 180;
  let lastStep = -1, lastWhole = -1;
  function tick(){
    const sec = taipeiSeconds();
    const step = Math.floor(sec * STEPS_PER_SEC);
    if(step === lastStep) return;
    lastStep = step;
    secP.rotation.z = -step * STEP_RAD;   // 從鏡頭看順時針，所以取負
    const whole = Math.floor(sec);
    if(whole !== lastWhole){ lastWhole = whole; setTime(); }
  }
  setTime(); tick();
  // 分頁切回前景：馬上校正一次（背景時瀏覽器會暫停每幀的動畫）
  document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible'){ lastStep = lastWhole = -1; tick(); } });

  /* ---- 依房間亮暗調兩種光（world.mjs 每幀呼叫，但數值沒變就直接返回，不配置新物件） ----
   * dayK：窗外日光強度（1 最亮 → 約 0.03 最暗），lamps：三盞燈加起來（0..1）。
   * 越暗光越明顯；白天只剩一點點；開燈時減一半，像真的燈被環境光蓋過去。 */
  let lastDay = -1, lastLamps = -1;
  function update(dayK = 1, lamps = 0){
    if(Math.abs(dayK - lastDay) < 2e-3 && Math.abs(lamps - lastLamps) < 2e-3) return;
    lastDay = dayK; lastLamps = lamps;
    const dark = Math.min(1, Math.max(0, (1 - dayK) / 0.97));
    const glow = 0.10 + 0.90 * dark * (1 - 0.5 * Math.min(1, lamps));
    ringU.uRing.value = 0.85 * glow;
    discU.uUp.value = 1.35 * glow;
    discU.uAmb.value = Math.min(1, 0.06 + 0.9 * dayK + 0.45 * lamps);
    goldApplied.emissive.copy(GOLD_GLOW).multiplyScalar(0.22 * glow);   // 時標被藏光微微照亮
    goldHands.emissive.copy(GOLD_GLOW).multiplyScalar(0.10 * glow);
    steelU.uSteel.value = glow;
    moonGold.emissive.copy(GOLD_GLOW).multiplyScalar(0.30 * glow);          // 夜裡新月的玫瑰金被藏光照亮一點
    steelBlue.emissive.copy(STEEL_GLOW).multiplyScalar(0.05 * glow);       // 藏光也微微照亮秒針的藍鋼（金色新月靠 goldHands 的 emissive）
    goldSatin.emissive.copy(GLOW).multiplyScalar(0.035 * glow);          // 內圈底部一點點反光，不做成亮圈
    // 環境反射跟著房間：白天／開燈有金屬光澤，全黑時幾乎沒有（錶殼才會暗下去）
    const envK = Math.min(1, 0.04 + 0.85 * dayK + 0.5 * lamps);
    for(const m of metals) m.envMapIntensity = envK;
    dialMat.envMapIntensity = envK * 0.35;
    steelBlue.envMapIntensity = envK * 0.7;   // 藍鋼反射收一點，白天才不會洗成淡紫灰
    moonGold.envMapIntensity = envK * 0.55;
  }

  /* ---- 著色器萬一在平板上編譯失敗：圓盤換成普通貼圖材質、錶盤拿掉自訂那段（只是沒有藏光） ---- */
  let fellBack = false;
  function useFallback(){
    if(fellBack) return; fellBack = true;
    disc.material = new THREE.MeshBasicMaterial({ map: discTex, color: 0xb0b0b0 });
    discMat.dispose();
    steelBlue.onBeforeCompile = () => {};
    steelBlue.customProgramCacheKey = () => 'wallclock-steel-fallback';
    steelBlue.needsUpdate = true;
    dialMat.onBeforeCompile = () => {};
    dialMat.customProgramCacheKey = () => 'wallclock-dial-fallback';
    dialMat.needsUpdate = true;
  }

  return {
    group: grp, update, setTime, tick, useFallback,
    // 測試用：指定台灣時間（分鐘，例如 18*60），傳 null 回到真的時間
    setTestTime: m => { testMinutes = (m === null || m === undefined) ? null : m; lastStep = lastWhole = -1; tick(); },
  };
}
