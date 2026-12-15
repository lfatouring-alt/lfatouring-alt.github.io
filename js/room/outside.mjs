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
 */
import * as THREE from '../../vendor/three/three.module.js';

/* 這組數字都是「相對窗」的，明天房間加大、窗移位，只要改 world.mjs 傳進來的窗範圍就好。 */
export const OUTSIDE = {
  dist: 20.0,           // 板子在左牆外幾公尺（2026/12/15 w：陽台 1.9 公尺深，板子退到 20 公尺；畫面照視線方向取，距離不影響構圖）
  centerAzDeg: 57.3,    // 照片中心對著的方位（從窗的外法線往後牆方向量）；預設鏡頭看窗大約是 58～68 度
  halfTan: 1.0,         // 照片左右半寬的 tan（1.0 = 水平視角 90 度）
  horizonV: 0.543,      // 照片裡地平線（海平面）離底邊的比例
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

// 視線方向 -> 照片座標（直線透視，照片中心朝向方位 uA0）
vec2 proj(vec3 d, out float fwd){
  float dn = -d.x, dz = -d.z;
  float h = length(vec2(dn, dz));
  float az = atan(dz, dn) - uA0;
  float c = cos(az);
  fwd = c;
  float cc = max(c, 0.04);
  float tx = tan(clamp(az, -1.5, 1.5));
  float ty = d.y / max(h * cc, 1e-4);
  return vec2(0.5 + 0.5 * tx / uHalfTan, uHorizonV + ty / (2.0 * uHalfTan * 9.0 / 16.0));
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
  if(d.x >= -0.0001 && !throughWin) discard;

  float fwd;
  vec2 uv = proj(d, fwd);
  vec2 uvc = clamp(uv, vec2(0.002), vec2(0.998));
  vec3 cDay = texture2D(tDay, uvc).rgb * uDayBright;
  vec3 cDusk = texture2D(tDusk, uvc).rgb;
  vec3 cNight = texture2D(tNight, uvc).rgb;
  vec3 col = cDay * uW.x + cDusk * uW.y + cNight * uW.z;
  vec3 mk = texture2D(tMask, uvc).rgb;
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
    float fade = smoothstep(0.003, 0.05, tanE) * (1.0 - smoothstep(0.9, 1.6, tanE));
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
    float fw2;
    vec2 mUV = proj(uMoonDir, fw2);
    float dx = (uv.x - mUV.x);
    float belowH = max(uHorizonV - uv.y, 0.0);
    float wdt = 0.008 + belowH * 0.12;
    float streak = exp(-(dx * dx) / (wdt * wdt));
    float rip = 0.55 + 0.45 * vnoise(vec2(uv.x * 260.0, uv.y * 420.0 + uTime * 0.35));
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
export function createOutsideView({ win, roomH, basePath = 'assets/room/outside/', ver = '' }){
  const L = new THREE.TextureLoader();
  const load = name => {
    const t = L.load(basePath + name + (ver ? '?v=' + ver : ''));
    t.colorSpace = THREE.NoColorSpace;          // 全程用編碼過的 sRGB 值混合，直接輸出，不經過場景的色調映射
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  const rad = Math.PI / 180;
  const U = {
    tDay: { value: load('sky-day.jpg') }, tDusk: { value: load('sky-dusk.jpg') }, tNight: { value: load('sky-night.jpg') },
    tMask: { value: load('mask.png') },
    uTime: { value: 0 }, uW: { value: new THREE.Vector3(1, 0, 0) }, uDayBright: { value: 1 },
    uSunDir: { value: new THREE.Vector3(0, -1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSunVis: { value: 0 }, uMoonVis: { value: 0 },
    uWin: { value: new THREE.Vector4(win.z0 - 0.03, win.z1 + 0.03, win.y0 - 0.03, win.y1 + 0.02) },
    uWinX: { value: win.x },
    uA0: { value: OUTSIDE.centerAzDeg * rad }, uHalfTan: { value: OUTSIDE.halfTan }, uHorizonV: { value: OUTSIDE.horizonV },
    uCloud: { value: 0.82 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms: U, vertexShader: VERT, fragmentShader: FRAG, fog: false, toneMapped: false, depthWrite: true });
  const zc = (win.z0 + win.z1) / 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(260, 150), mat);   // 2026/12/15 w：板子退遠，跟著放大，邊緣永遠在視野外
  mesh.rotation.y = Math.PI / 2;
  mesh.position.set(win.x - OUTSIDE.dist, roomH / 2 + 12, zc);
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
    mesh, uniforms: U, hourOverride: null, cloud: 0.82,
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
