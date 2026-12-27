/* 窗外風景（2026/12/15 r，加融同意）
 * ============================================================
 * 從落地窗往外看：屏東林邊那種山坡上老房子二樓的視野。風景本身是靜止的照片（日／黃昏／夜三張，同一個構圖對位好的），
 * 只有這幾樣會動：
 *   · 村子／小鎮的燈（夜裡和黃昏很輕地閃）
 *   · 雲（慢慢飄，程式畫的柔軟雲，日／黃昏／夜顏色不同）
 *   · 太陽、月亮（照台灣時間走；月亮永遠是滿月，不做月相）
 *   · 月亮下面海面上一道很淡的月光倒影（只有月亮在海上方的時候看得到）
 *
 * 做法：一塊很大的板子放在窗外很遠的地方（OUTSIDE.dist），著色器用「視線方向」算要看風景的哪一點（無限遠），
 * 所以位置、視角怎麼變都不會有邊、不會有視差；明天陽台放在窗和這塊板子中間完全沒問題。
 * 板子只畫在「視線穿過窗洞」的地方（其他地方 discard），不會蓋到牆外面別的東西。
 * 霧關掉（fog:false），不吃場景的霧。
 *
 * 日光對應：用現有的 DAY.k（1.000、0.613、0.327、0.135、0.030 = 等級 1..5，換段時有 1.5 秒淡化）換算成
 * 日／黃昏／夜三張圖的權重：等級 1–2 = 日、等級 3 = 黃昏、等級 4–5 = 夜；夜景不再乘 k（不會暗兩次）。
 * 網址 ?skyhour=22.5 可以強制「天上現在幾點」（測試用），沒設就用台灣時間。
 *
 * 想回到舊的白板天空：world.mjs 把 OUTSIDE_VIEW 改成 false。
 *
 * 2026/12/16 v=20261227h（加融：陽台出去 180 度都要有風景、高度要像二三樓的房子）：
 *   換成一整張 180 度的全景（pano-day／dusk／night.jpg 2560×1440、pano-mask.png 1280×720，三張對位好），
 *   從前面（+z）往後牆（−z）一路變化：山脈 → 稻田小河 → 隔壁村子屋頂和檳榔樹 → 山尾接海岸漁村 → 大海和防波堤。
 *   視點只有二樓高：海平線就在眼睛高度（el = 0），近處屋頂、樹就在陽台外面。
 *   對應方式：水平是方位角線性（中心 = 窗外法線 −x，左右各 95 度），垂直是仰角線性（地平線在 horizonV），
 *   照片頂端以上往天頂漸變到 uZ* 天頂色；兩邊超過 95 度（只有從房子外面往屋頂上方看得到）慢慢混成兩邊的平均，背後不會有接縫。
 *   板子換成包住整間房子的大球（半徑 40 公尺），任何方向都有天；不畫的規則改成「視線會進房子盒子的、又不是穿過窗洞的才不畫」。
 *   舊的 sky-*.jpg、mask.png 留著沒用（回復用）。
 */
import * as THREE from '../../vendor/three/three.module.js';

/* 這組數字都是「相對窗」的，明天房間加大、窗移位，只要改 world.mjs 傳進來的窗範圍就好。 */
export const OUTSIDE = {
  dist: 20.0,           // 板子在左牆外幾公尺（2026/12/15 w：陽台 1.9 公尺深，板子退到 20 公尺；畫面照視線方向取，距離不影響構圖）
  centerAzDeg: 57.3,    // 太陽月亮弧線、雲的參考方位（從窗的外法線往後牆方向量）；預設鏡頭看窗大約是 58～68 度
  halfTan: 1.0,         // 照片左右半寬的 tan（1.0 = 水平視角 90 度）
  horizonV: 0.5181,     // 全景裡地平線（海平面）離底邊的比例（2026/12/16）
  azSpanDeg: 190,       // 全景左右涵蓋的方位角（中心 = 窗外法線 −x，左右各 95 度）
  vSpanDeg: 103.5,      // 全景上下涵蓋的仰角（照片 −53.6 度 ～ +49.9 度）
  sphereR: 40,          // 包住房子的大球半徑（鏡頭 far = 60）
  sunPeakDeg: 3.6, moonPeakDeg: 3.6,    // 太陽／月亮弧線最高的仰角（為了讓窗看得到，壓得比真的低）
  arcSpanDeg: 36,       // 太陽／月亮 12 小時內左右走過的角度
  arcCenterDeg: 7.5,    // 弧線中點相對照片中心的方位差（正好落在預設鏡頭看窗的那一條）
};

const VERT = /* glsl */ `
varying vec3 vW;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAG = /* glsl */ `
precision highp float;
varying vec3 vW;
uniform sampler2D tDay, tDusk, tNight, tMask;
uniform float uTime;
uniform vec3  uW;            // 日、黃昏、夜 權重
uniform float uDayBright;
uniform vec3  uSunDir, uMoonDir;
uniform float uSunVis, uMoonVis;
uniform vec4  uWin;          // zmin, zmax, ymin, ymax
uniform float uWinX;
uniform float uA0, uHalfTan, uHorizonV;
uniform float uCloud;
uniform float uAzSpan, uVSpan, uElTop;
uniform vec3  uZDay, uZDusk, uZNight;   // 天頂色（照片頂端以上漸變過去）
uniform vec3  uBoxMin, uBoxMax;         // 房子盒子（視線會進去的就不畫）

const float PI = 3.14159265;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){
  float a = 0.5, s = 0.0;
  for(int i = 0; i < 5; i++){ s += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return s;
}

// 視線方向 -> 全景座標（2026/12/16：方位角、仰角都線性；az 0 = 窗外法線 −x，正 = 往後牆 −z）
float azOf(vec3 d){ return atan(-d.z, -d.x); }
vec2 proj(vec3 d, out float fwd){
  float az = azOf(d);
  float el = asin(clamp(d.y, -1.0, 1.0));
  fwd = cos(az);
  return vec2(0.5 + az / uAzSpan, uHorizonV + el / uVSpan);
}
// 取一個方向的顏色＋遮罩；超過全景左右邊（|az| > 95 度）慢慢混成兩邊的平均，到正背後剛好一半一半（沒有接縫）
vec3 sampCol(vec2 uv){
  return texture2D(tDay, uv).rgb * uDayBright * uW.x + texture2D(tDusk, uv).rgb * uW.y + texture2D(tNight, uv).rgb * uW.z;
}
void main(){
  vec3 camToP = vW - cameraPosition;
  vec3 d = normalize(camToP);
  // 只畫「視線穿過窗洞」的地方
  /* 2026/12/15 x：陽台沒有牆以後，從窗洞看出去穿過陽台前後兩端會看到板子沒畫的地方（露縫）。
   * 視線往窗外（−x）就整片畫；視線往屋內（從陽台往屋裡看）才照舊只畫穿過窗洞的地方，免得風景蓋到房間。 */
  float t = (uWinX - cameraPosition.x) / camToP.x;
  vec3 hit = cameraPosition + camToP * t;
  bool throughWin = t > 0.0 && hit.z >= uWin.x && hit.z <= uWin.y && hit.y >= uWin.z && hit.y <= uWin.w;
  if(d.x >= -0.0001 && !throughWin){
    /* 2026/12/16：往屋內方向的視線，只有會進房子盒子的才不畫（風景永遠不蓋到房間）；
     * 從陽台、牆上鏡頭往陽台兩端外面、屋頂上方看，就照樣畫天和風景。鏡頭在房子裡面時跟以前一樣只畫穿過窗洞的。 */
    vec3 inv = 1.0 / (d + sign(d) * 1e-6 + vec3(1e-7));
    vec3 ta = (uBoxMin - cameraPosition) * inv, tb = (uBoxMax - cameraPosition) * inv;
    vec3 tn = min(ta, tb), tf = max(ta, tb);
    float tN = max(max(tn.x, tn.y), tn.z), tF = min(min(tf.x, tf.y), tf.z);
    if(tF >= max(tN, 0.0)) discard;
  }

  float fwd;
  vec2 uv = proj(d, fwd);
  vec2 uvc = clamp(uv, vec2(0.0005), vec2(0.9995));
  vec3 cDay = texture2D(tDay, uvc).rgb * uDayBright;
  vec3 cDusk = texture2D(tDusk, uvc).rgb;
  vec3 cNight = texture2D(tNight, uvc).rgb;
  vec3 col = cDay * uW.x + cDusk * uW.y + cNight * uW.z;
  vec3 mk = texture2D(tMask, uvc).rgb;
  // 超過左右邊：跟另一邊混（到正背後一半一半）
  float azE = abs(uv.x - 0.5) * uAzSpan - 0.5 * uAzSpan;
  if(azE > 0.0){
    float wo = 0.5 * clamp(azE / (PI - 0.5 * uAzSpan), 0.0, 1.0);
    vec2 uvo = vec2(1.0 - uvc.x, uvc.y);
    col = mix(col, sampCol(uvo), wo);
    mk = mix(mk, texture2D(tMask, uvo).rgb, wo);
  }
  // 照片頂端以上：往天頂色漸變
  float elv = asin(clamp(d.y, -1.0, 1.0));
  float zt = smoothstep(uElTop - 0.12, 1.45, elv);
  vec3 zen = uZDay * uDayBright * uW.x + uZDusk * uW.y + uZNight * uW.z;
  col = mix(col, zen, zt);
  cDay = mix(cDay, uZDay * uDayBright, zt); cDusk = mix(cDusk, uZDusk, zt); cNight = mix(cNight, uZNight, zt);
  float sky = mk.r, lightsM = mk.g, seaM = mk.b;
  float wNightish = uW.z + uW.y * 0.75;

  // ---- 天空：太陽、月亮、雲（只畫在天空遮罩裡） ----
  float h0 = length(vec2(d.x, d.z));
  float el = atan(d.y, h0);
  float tanE = max(tan(max(el, 0.0)), 0.0);
  if(sky > 0.003){
    vec3 sk = vec3(0.0);   // 要加在天空上的光
    // 太陽
    float aS = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
    float sunDisc = 1.0 - smoothstep(0.0110, 0.0140, aS);
    float sunGlow = exp(-aS / 0.045) * 0.55 + exp(-aS / 0.20) * 0.22;
    vec3 sunCol = mix(vec3(1.0, 0.82, 0.55), vec3(1.0, 0.97, 0.90), smoothstep(0.0, 0.12, uSunDir.y));
    sk += uSunVis * (sunCol * sunGlow + vec3(1.0, 0.99, 0.95) * sunDisc * 1.6) * (uW.x + uW.y * 0.9);
    // 月亮（永遠滿月）
    float aM = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
    float mR = 0.0078;
    float moonDisc = 1.0 - smoothstep(mR * 0.93, mR * 1.05, aM);
    vec2 mp = (d.xz - uMoonDir.xz) / mR * 6.0 + (d.y - uMoonDir.y) / mR * 6.0;
    float mott = 0.90 + 0.10 * fbm(vec2(mp.x + mp.y * 0.7, mp.y * 1.3) * 0.55) - 0.05 * smoothstep(0.7, 1.0, aM / mR);
    float moonGlow = exp(-aM / 0.022) * 0.16 + exp(-aM / 0.11) * 0.05;
    vec3 moonCol = vec3(0.95, 0.93, 0.84);
    float moonK = uMoonVis * (uW.z + uW.y * 0.55);
    sk += moonK * (moonCol * moonDisc * mott * 1.25 + vec3(0.62, 0.72, 0.95) * moonGlow);
    col += sk * sky;

    // 雲：用一層高空平面的透視（越靠近地平線越扁、越密、越淡）
    float azR = atan(-d.z, -d.x) - uA0;
    vec2 P = vec2(h0 * sin(azR), h0 * cos(azR)) / (d.y + 0.045);
    float fade = smoothstep(0.003, 0.05, tanE) * (1.0 - smoothstep(2.5, 7.0, tanE));   // 2026/12/16：抬頭也看得到雲
    vec2 wind = vec2(uTime * 0.0065, uTime * 0.0012);
    vec2 Q = P * 0.55 + wind;
    float warp = fbm(Q * 1.7 + 3.1);
    Q += (warp - 0.5) * 0.9;
    float cov = fbm(Q * 0.45 + 11.0);
    float dens = fbm(Q * 1.6) * 0.8 + cov * 0.5 + 0.18 * (fbm(Q * 5.2) - 0.5);
    float thr = mix(0.80, 0.52, uCloud);
    float alpha = smoothstep(thr, thr + 0.20, dens) * fade;
    // 受光：往太陽（白天）或月亮（夜裡）的方向偏一點取樣
    vec3 ld = (uW.z + uW.y * 0.5) > 0.5 ? uMoonDir : uSunDir;
    float laz = atan(-ld.z, -ld.x) - uA0;
    vec2 lo = normalize(vec2(sin(laz), cos(laz)) + 1e-4) * 0.10;
    float dens2 = fbm((Q + lo) * 1.6) * 0.8 + fbm((Q + lo) * 0.45 + 11.0) * 0.5;
    float lit = clamp(0.5 + (dens - dens2) * 3.2, 0.0, 1.0);
    // 日
    vec3 dLit = vec3(1.00, 0.985, 0.955), dSh = vec3(0.60, 0.68, 0.80);
    vec3 cD = mix(dSh, dLit, lit);
    cD = mix(cD, cDay * 1.05, (1.0 - smoothstep(0.0, 0.03, tanE)) * 0.6);   // 靠地平線融進天色
    // 黃昏
    vec3 uLit = vec3(1.0, 0.64, 0.46), uSh = vec3(0.30, 0.30, 0.46);
    vec3 cU = mix(uSh, uLit, lit * 0.8 + 0.1 * (1.0 - smoothstep(0.0, 0.25, tanE)));
    cU = mix(cU, cDusk * 1.1, (1.0 - smoothstep(0.0, 0.04, tanE)) * 0.6);
    // 夜：比天空暗一點的深藍，月亮附近的邊緣銀亮
    float nearMoon = exp(-aM / 0.35) * uMoonVis;
    vec3 cN = cNight * 0.62 + vec3(0.07, 0.085, 0.12) * lit * (0.35 + nearMoon * 1.6) + vec3(0.16, 0.18, 0.22) * nearMoon * lit * lit * 0.8;
    vec3 cc = cD * uW.x + cU * uW.y + cN * uW.z;
    float cAlpha = alpha * sky * (uW.x * 0.88 + uW.y * 0.85 + uW.z * 0.72);
    col = mix(col, cc, cAlpha);
  }

  // ---- 月亮在海面上的倒影（只有月亮在海上方才有；很淡） ----
  if(seaM > 0.02 && uMoonVis > 0.01){
    // 2026/12/16：改用角度算（跟舊照片同樣的寬度和波紋大小）
    float dx = (azOf(d) - azOf(uMoonDir)) * 0.5;
    float belowH = max(-elv, 0.0) * 0.889;
    float wdt = 0.008 + belowH * 0.12;
    float streak = exp(-(dx * dx) / (wdt * wdt));
    float rip = 0.55 + 0.45 * vnoise(vec2(azOf(d) * 130.0, elv * 373.0 + uTime * 0.35));
    float fall = 1.0 - smoothstep(0.0, 0.075, belowH);
    float refl = streak * rip * fall * seaM * uMoonVis * (uW.z + uW.y * 0.45);
    col += vec3(0.60, 0.68, 0.82) * refl * 0.55;
  }

  // ---- 燈火：每盞各自一個很慢、很輕的呼吸（不跳、不是迪斯可） ----
  if(lightsM > 0.01){
    vec2 cell = floor(uv * vec2(256.0, 144.0));
    float ph = hash(cell) * 6.2831, sp = 0.35 + hash(cell + 7.7) * 0.9;
    float f = sin(uTime * sp + ph) * 0.62 + sin(uTime * (sp * 2.6 + 0.4) + ph * 1.9) * 0.38;
    float rare = step(0.93, hash(cell + 3.3)) * (sin(uTime * 0.7 + ph) * 0.5 + 0.5);   // 少數幾盞會暗一下
    float tw = 1.0 + 0.15 * f - 0.28 * rare;
    col *= 1.0 + (tw - 1.0) * lightsM * clamp(wNightish, 0.0, 1.0);
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

/* 建出整個窗外風景。win = { x（窗所在的牆面 x）, z0, z1, y0, y1 }，room = { h }。 */
export const SNOW_VIEW = new URLSearchParams(location.search).get('snow') !== '0';   // 2026/12/27 雪後景色開關
export function createOutsideView({ win, roomH, box = null, basePath = 'assets/room/outside/', ver = '' }){
  const L = new THREE.TextureLoader();
  const load = name => {
    const t = L.load(basePath + name + (ver ? '?v=' + ver : ''));
    t.colorSpace = THREE.NoColorSpace;          // 全程用編碼過的 sRGB 值混合，直接輸出，不經過場景的色調映射
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const rad = Math.PI / 180;
  // 房子盒子（沒傳就用窗推一個保守的）
  const B = box || { x0: win.x - 0.1, x1: -win.x + 0.1, z0: win.z0 - 3, z1: win.z1 + 3, y1: roomH + 0.15 };
  const U = {
    /* 2026/12/27 雪後景色（加融同意，方案 A）：改讀雪後全景 pano-*-snow.jpg（原圖為底逐像素合成，對位不變）；
     * 原圖 pano-day／dusk／night.jpg 保留。SNOW_VIEW = false 就切回原本的景色。網址 ?snow=0 也可以暫時看原樣。 */
    tDay: { value: load(SNOW_VIEW ? 'pano-day-snow.jpg' : 'pano-day.jpg') }, tDusk: { value: load(SNOW_VIEW ? 'pano-dusk-snow.jpg' : 'pano-dusk.jpg') }, tNight: { value: load(SNOW_VIEW ? 'pano-night-snow.jpg' : 'pano-night.jpg') },
    /* 2026/12/27 天氣切換：兩套全景都先載好，之後換天氣只換 uniform 指到的貼圖，不用重新整理 */
    _snow: { day: load('pano-day-snow.jpg'), dusk: load('pano-dusk-snow.jpg'), night: load('pano-night-snow.jpg') },
    _clear: { day: load('pano-day.jpg'), dusk: load('pano-dusk.jpg'), night: load('pano-night.jpg') },
    tMask: { value: load('pano-mask.png') },
    uTime: { value: 0 }, uW: { value: new THREE.Vector3(1, 0, 0) }, uDayBright: { value: 1 },
    uSunDir: { value: new THREE.Vector3(0, -1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSunVis: { value: 0 }, uMoonVis: { value: 0 },
    uWin: { value: new THREE.Vector4(win.z0 - 0.03, win.z1 + 0.03, win.y0 - 0.03, win.y1 + 0.02) },
    uWinX: { value: win.x },
    uA0: { value: OUTSIDE.centerAzDeg * rad }, uHalfTan: { value: OUTSIDE.halfTan }, uHorizonV: { value: OUTSIDE.horizonV },
    uCloud: { value: 0.25 },   // 2026/12/27g 程式雲大幅減弱，讓全景裡的分層雲看得到
    uAzSpan: { value: OUTSIDE.azSpanDeg * rad }, uVSpan: { value: OUTSIDE.vSpanDeg * rad },
    uElTop: { value: (1 - OUTSIDE.horizonV) * OUTSIDE.vSpanDeg * rad },
    uZDay: { value: SNOW_VIEW ? new THREE.Vector3(0.66, 0.72, 0.79) : new THREE.Vector3(0.30, 0.53, 0.87) }, uZDusk: { value: SNOW_VIEW ? new THREE.Vector3(0.36, 0.37, 0.47) : new THREE.Vector3(0.0, 0.21, 0.37) }, uZNight: { value: SNOW_VIEW ? new THREE.Vector3(0.015, 0.045, 0.11) : new THREE.Vector3(0.0, 0.018, 0.095) },   // 2026/12/27 雪天：天頂改冷灰
    uBoxMin: { value: new THREE.Vector3(B.x0, -50, B.z0) }, uBoxMax: { value: new THREE.Vector3(B.x1, B.y1, B.z1) },
  };
  const mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG, fog: false, toneMapped: false, depthWrite: true });
  const zc = (win.z0 + win.z1) / 2;
  mat.side = THREE.BackSide;
  // 2026/12/16：包住整間房子的大球（著色器只看視線方向，球多大都一樣，只要比鏡頭軌道大、比 far 小）
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(OUTSIDE.sphereR, 32, 16), mat);
  mesh.position.set((B.x0 + B.x1) / 2, roomH / 2, (B.z0 + B.z1) / 2);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  // 天上的位置：弧線只用「照片座標」排，讓它正好從山後升起、掠過預設鏡頭看窗的那一條、落進海裡
  const dirAt = (azDeg, elDeg) => {
    const az = (OUTSIDE.centerAzDeg + azDeg) * rad, el = elDeg * rad;
    return new THREE.Vector3(-Math.cos(el) * Math.cos(az), Math.sin(el), -Math.cos(el) * Math.sin(az));
  };
  function arc(f, peak){   // f 0..1
    const az = OUTSIDE.arcCenterDeg + (f - 0.5) * OUTSIDE.arcSpanDeg;
    const el = peak * Math.pow(Math.max(Math.sin(Math.PI * f), 0), 0.6);
    return dirAt(az, el);
  }
  const api = {
    mesh, uniforms: U, hourOverride: null, cloud: 0.25,
    /* 2026/12/27 天氣切換：on=true 雪後全景＋冷灰天頂，false 原本全景＋原本天頂 */
    setSnow(on){
      on = !!on;
      const T = on ? U._snow : U._clear;
      U.tDay.value = T.day; U.tDusk.value = T.dusk; U.tNight.value = T.night;
      U.uZDay.value.set(...(on ? [0.66, 0.72, 0.79] : [0.30, 0.53, 0.87]));
      U.uZDusk.value.set(...(on ? [0.36, 0.37, 0.47] : [0.0, 0.21, 0.37]));
      U.uZNight.value.set(...(on ? [0.015, 0.045, 0.11] : [0.0, 0.018, 0.095]));
      api.snow = on;
    },
    snow: SNOW_VIEW,
    /* 台灣時間（小時，含小數） */
    taipeiHour(){ return ((Date.now() + 8 * 3600e3) % 86400e3) / 3600e3; },
    /* k = 現有的 DAY.k（日光係數 1..0.03） */
    update(dt, k){
      U.uTime.value += dt;
      // k -> 日／黃昏／夜 權重（等級 1,2 = 日；3 = 黃昏；4,5 = 夜；換段時跟著 DAY.k 一起淡）
      const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const wDay = ss(0.327, 0.613, k), wNight = 1 - ss(0.135, 0.327, k);
      U.uW.value.set(wDay, Math.max(0, 1 - wDay - wNight), wNight);
      U.uDayBright.value = 0.74 + 0.26 * ss(0.613, 1.0, k);
      const hr = api.hourOverride ?? api.taipeiHour();
      const fs = (hr - 6) / 12;
      const nh = (hr - 18 + 24) % 24, fm = nh / 12;
      U.uSunVis.value = (fs >= 0 && fs <= 1) ? Math.min(1, fs * 14, (1 - fs) * 14) : 0;
      U.uMoonVis.value = (fm >= 0 && fm <= 1) ? Math.min(1, fm * 14, (1 - fm) * 14) : 0;
      U.uSunDir.value.copy(arc(Math.min(1, Math.max(0, fs)), OUTSIDE.sunPeakDeg));
      U.uMoonDir.value.copy(arc(Math.min(1, Math.max(0, fm)), OUTSIDE.moonPeakDeg));
      U.uCloud.value = api.cloud;
    },
  };
  return api;
}
