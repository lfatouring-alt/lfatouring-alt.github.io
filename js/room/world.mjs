/* 3D 那一整套：场景、房间、她、互动、表现、每帧。
 * ============================================================
 * 为什么从页面里搬出来：
 *   ① 66 这个文件原本 3100 多行，改一行 3D 和改一行大脑接线混在一起，
 *      diff 看不出动了哪一层；拆文件之后"改画风"只开这一个文件。
 *   ② 搬出来才能被 node 直接 import 着验（姿势、手势、几何都是纯函数）。
 *   ③ 页面剩下的是"接线和界面"，那才是真的需要人眼看的 900 行。
 *
 * 为什么整段包成一个函数，而不是切成七八个小模块：
 *   这 2000 行是**顺序执行**的顶层代码，`const scene` 建好之后下面几十处都用它。
 *   切成小模块要么把每一样都显式传一遍（改动面 2000 行），要么满世界 getter。
 *   包成函数就不动一个引用：函数体里原来的 `const` 照旧互相可见，
 *   对外只留 `window.__XXX`（本来就有）。**先搬家，再拆房间**——
 *   一次只动一件事，冒烟测试才追得动。
 *
 * 边界（拆完必须还是这样）：
 *   · 这里不碰大脑：不 import loop/executor/memory，只说形状（pose/position）
 *   · 这里不做决定：手的角度、什么时候眨眼，都是"怎么演"，不是"做什么"
 */
import * as THREE from '../../vendor/three/three.module.js';
import { GLTFLoader } from '../../vendor/three/GLTFLoader.js';
import { mergeGeometries } from '../../vendor/three/BufferGeometryUtils.js';   // 2026/12/15 w 陽台欄杆直條合成一個網格
import { ImprovedNoise } from '../../vendor/three/ImprovedNoise.js';   // 2026/12/27 陽台積雪地形（Three.js r160 內建）
import { VRMLoaderPlugin, VRMUtils } from '../../vendor/vrm/three-vrm.module.js';
/* 手势的词表和演法在 js/brain/gestures.mjs：那是数据，页面只是播放器。
 * 放页面里就只能靠眼睛验；放那边，node 能验它有没有碰到不该碰的骨头。 */
import { GESTURES as GEST, NEAREST, sample as gestSample } from '../brain/gestures.mjs';
/* 装没装完由页面自己报（js/brain/ready.mjs）。外面只认这一份，不猜全局。 */
import { READY } from '../brain/ready.mjs';

/* 尺寸和家具规格在 js/room/spec.mjs：建模、走位、门的宽度用的是同一份数。 */
import { B, SEAT, DESK_TOP, SIT_DROP, ROOM, ROOM_H0, WARD, ROOM_W0, SHIFT, ZC, ZC0, Z_FRONT, Z_FRONT0, FRONT_PUSH, STEP, ROOM_D0, CEIL, SWITCH, BALC, BED, DESK, CHAIR, DOOR, PHONE_STAND, BEDSIDE, BED_POINTS, BED_TOP as BED_TOP_SPEC } from './spec.mjs?v=20261230a';
/* 手機（拿起來看／收回手機架）在 js/room/phone.mjs */
import { createPhone, PHONE } from './phone.mjs?v=20261230a';
import { createRomGuard } from './anim/rom.mjs?v=20261230a';   // 2026/12/20 人體關節可動角度（ROM）統一保護
let SNOW_MESHES = [];   // 2026/12/27 天氣切換：陽台積雪網格（建世界時收集）
import { createOutsideView, SNOW_VIEW } from './outside.mjs?v=20261230a';   // 2026/12/15 r 落地窗外的風景
import { createWallClock } from './wallclock.mjs?v=20261230a';
import { createStrip } from './ledstrip.mjs?v=20261230a';   // 2026/12/16 l 地板一圈 RGB 燈條   // 2026/12/14 牆上掛鐘（貝母日月盤）

/* 表现层在 js/room/perf.mjs：她"怎么动"。这里只把骨头和状态递给它。 */
import { createPerf } from './perf.mjs?v=20261230a';
import { createUniform, fixBody, tuneColliders } from './uniform.mjs?v=20261230a';   // 2026/12/15 za 制服（第二套衣服）
import { BODY_SLIDERS, AUTHOR_FIT } from './body-sliders.mjs?v=20261230a';   // 2026/12/17l 身體滑桿：照買來 .blend 的範圍與預設值
/* 动作插槽在 js/room/anim/：走路/呼吸/待机那套"每帧叠在姿势上的偏移"。
 * 以前是散在这个文件里的一堆赋值，走路只有平移、腿一动不动。
 * 现在换一套动作 = 换一个注册进去的 animator，屋子这侧一行都不改。 */
import { createAnimatorSet } from './anim/index.mjs';
import { procedural } from './anim/procedural.mjs?v=20261230a';   // 版本參數：待機動作改過，避免平板用到舊檔
import { clip as clipAnimator } from './anim/clip.mjs';
/* 导入一个模型之前先弄清它能不能用（js/room/model-import.mjs）。
 * 判定逻辑是纯函数，所以"什么算能用"这件事在 node 里可测——
 * 这里只负责把真 VRM 摘成摘要，再照结论办。 */
import { slugify, inspect, summarize } from './model-import.mjs';

export function buildWorld() {
const hud = document.getElementById('hud');
const tip = document.getElementById('tip');
const hoverEl = document.getElementById('hover');


/* ============================================================
   二、场景
   美术方向：参照"疯狂米塔"（MiSide）那种日式小公寓的手作感：
   圆角家具、暖光斜阳、木地板、旧墙纸、器物都落影。
   全部程序化（canvas 贴图 + 圆角挤出），零外部模型 ——
   所以不涉及任何素材授权，也不占用她那 33MB 的贴图预算。
   ============================================================ */
/* 2026/12/15 zh 箱子專用模式（只有網址帶參數才開；加融那邊的預設畫質完全不變）：
 *   render=0   腦頁面：所有邏輯照跑（指令、走路、狀態、計時、日光），但完全不畫圖；主迴圈改 10 次／秒
 *   lite=1     快速檢查：低像素比（pr=，預設 0.6）、不抗鋸齒、不畫陰影
 *   ondemand=1 有變化才畫：走路、鏡頭、燈、衣服、日光、貼圖載入有變才畫，之後再補畫一小段讓頭髮站穩；__requestRender() 強制畫 */
const _QS = new URLSearchParams(location.search);
const NO_RENDER = _QS.get('render') === '0';
const LITE = _QS.get('lite') === '1';
const ON_DEMAND = _QS.get('ondemand') === '1';
window.__ROOM_MODE = { NO_RENDER, LITE, ON_DEMAND };
const renderer = new THREE.WebGLRenderer({ antialias: !LITE });
renderer.setPixelRatio(LITE ? Math.min(devicePixelRatio, Math.max(0.25, Number(_QS.get('pr')) || 0.6)) : Math.min(devicePixelRatio, 2));
window.__renderer = renderer;   // 2026/12/15 zh 除錯用：__renderer.info（draw calls、三角形、貼圖數）
window.__renderInfo = () => ({ ...renderer.info.render, ...renderer.info.memory, programs: renderer.info.programs ? renderer.info.programs.length : null, pixelRatio: renderer.getPixelRatio(), mode: window.__ROOM_MODE });
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;   // 有它画面才"像游戏"而不是"像预览"
renderer.toneMappingExposure = 1.02;
/* 2026/12/14 著色器編譯失敗時（例如平板的 GPU 不吃某段），掛鐘換成不用自訂著色器的版本，其他照舊 */
renderer.debug.onShaderError = (gl, program, vs, fs) => {
  console.error('[shader] 編譯失敗', gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs));
  if(REF && REF.wallClock) REF.wallClock.useFallback();
};
renderer.shadowMap.enabled = !LITE;   // 2026/12/15 zh lite=1（箱子快速檢查）才關陰影
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe8d9c6);
scene.fog = new THREE.Fog(0xe8d9c6, 8, 18);

const cam = new THREE.PerspectiveCamera(38, innerWidth/innerHeight, 0.05, 60);
cam.position.set(0, 1.34, 3.35 + FRONT_PUSH);   // 2026/12/16：前牆往前推 2 步，預設鏡頭跟著往前
cam.lookAt(0.05, 0.62, -0.35 + FRONT_PUSH);

/* 宣传机位。
   参考片里"好看"的从来不是全景，是 3/4 特写：相机退到 1.2 米、镜头收到 30°，
   背景被压到焦外，只剩她一张脸和一束光。房间玩法视角不动，这里只是换机位。
   出图用：v66_hero.png */
const CAM_HOME = { p:[0, 1.34, 3.35], t:[0.05, 0.62, -0.35], fov:38 };

/* 窄屏（手机竖屏）要退多远。
 * 原因不是构图，是**她会被裁掉**：fov 是垂直的，画面一窄，先裁两侧再顶上下边。
 * 只退距离、不动 fov——动 fov 会把透视拉长，脸会变。
 * 上限 1.34 是量过的：再往后相机退到墙外，会看见墙背面的单面材质。 */
let FIT = 1;
function fitFactor(){
  const a = innerWidth / innerHeight;
  const port = a < 0.9 ? Math.min(1.34, 0.9 / Math.max(a, 0.5)) : 1;
  /* 2026/12/15 s：房間加寬到 5.04。規則：床尾那一排（z = BED.z + BED.l/2 = 0.45，靠兩側牆的家具最前緣）
   * 左右牆內面再多留 0.1 公尺都要進得了畫面。需要的相機到那一排的距離 = (房寬/2 + 0.1) / (tan(fov/2)·畫面寬高比)，
   * FIT 乘的是相機 z，所以換算成 FIT。舊的 3.8 寬房間在 2:1 的畫面上算出來剛好 ≈ 1（跟以前一樣），房間越寬、畫面越方，退得越多，上限 1.6。 */
  const zRow = BED.z + BED.l / 2;
  const Dreq = (ROOM.w / 2 + 0.1) / (Math.tan(THREE.MathUtils.degToRad(38 / 2)) * a);
  const wide = (Dreq + zRow) / CAM_HOME.p[2];
  return Math.min(1.6, Math.max(port, wide, 1));
}
/* ---------------- 程序化贴图 ---------------- */
function cvsTex(w, h, draw, rx, ry){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx || 1, ry || 1);
  t.anisotropy = ANISO;
  return t;
}

const TEX = {};

/* 地板：横向木板 + 板缝 + 木纹。7 米外也看得出"这是木地板" */
TEX.floor = cvsTex(512, 512, (g, w, h) => {
  const rows = 8, ph = h / rows;
  for(let r = 0; r < rows; r++){
    const y = r * ph;
    const base = 178 + ((r * 53) % 30) - 15;
    g.fillStyle = `rgb(${base + 26},${base - 12},${base - 52})`;
    g.fillRect(0, y, w, ph);
    g.save(); g.beginPath(); g.rect(0, y, w, ph); g.clip();
    for(let i = 0; i < 30; i++){                       // 木纹
      g.strokeStyle = `rgba(112,74,46,${0.03 + Math.random() * 0.05})`;
      g.lineWidth = 0.5 + Math.random() * 1.2;
      const yy = y + Math.random() * ph;
      g.beginPath(); g.moveTo(0, yy);
      g.bezierCurveTo(w * .33, yy + (Math.random() - .5) * 7,
                      w * .66, yy + (Math.random() - .5) * 7,
                      w, yy + (Math.random() - .5) * 5);
      g.stroke();
    }
    g.restore();
    g.fillStyle = 'rgba(92,60,38,.42)'; g.fillRect(0, y + ph - 1.6, w, 1.6);  // 横缝
    g.fillRect((r * 181) % w, y, 1.6, ph);                                    // 竖缝
  }
}, 3.2 * ROOM.w / ROOM_W0, 3.2 * ROOM.d / ROOM_D0);   // 2026/12/15 t：深度也跟著，木板大小不變   // 2026/12/15 s：房間加寬，橫向重複數跟著放大，木板大小不變

/* 墙：米色壁纸，竖条暗纹 + 细颗粒 */
TEX.wall = cvsTex(256, 256, (g, w, h) => {
  g.fillStyle = '#f1e8dc'; g.fillRect(0, 0, w, h);
  for(let x = 0; x < w; x += 18){
    g.fillStyle = 'rgba(255,255,255,.22)'; g.fillRect(x, 0, 7, h);
    g.fillStyle = 'rgba(198,168,138,.10)'; g.fillRect(x + 11, 0, 1.5, h);
  }
  for(let i = 0; i < 2200; i++){
    g.fillStyle = `rgba(176,146,116,${Math.random() * 0.05})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1, 1);
  }
}, 2.6, 1.8);

/* 圆形编织毯：同心环 + 放射织纹。方毯太"办公"，米塔房间是圆毯 */
TEX.rug = cvsTex(512, 512, (g, w, h) => {
  const cx = w/2, cy = h/2;
  g.fillStyle = '#eadfce'; g.fillRect(0, 0, w, h);
  // 编织毯：几十圈细环，颜色在米白/灰粉/浅橄榄之间轻微起伏。
  // 之前用三道粗色带，出来是个靶心，完全不像布。
  const tone = ['#efe4d2', '#e6d8c6', '#dcb9bc', '#d3c7b5', '#c9d0be', '#e8d3d0'];
  for(let i = 40; i >= 1; i--){
    const r = (i / 40) * cx * 0.99;
    g.strokeStyle = tone[i % tone.length];
    g.lineWidth = cx * 0.028;
    g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
  }
  // 两道真正的包边
  g.strokeStyle = '#b99a80'; g.lineWidth = cx * 0.045;
  g.beginPath(); g.arc(cx, cy, cx * 0.965, 0, 7); g.stroke();
  g.strokeStyle = '#cf9fa6'; g.lineWidth = cx * 0.030;
  g.beginPath(); g.arc(cx, cy, cx * 0.80, 0, 7); g.stroke();
  for(let i = 0; i < 2600; i++){                 // 织纹颗粒
    const a = Math.random() * 7, rr = Math.sqrt(Math.random()) * cx;
    g.fillStyle = `rgba(150,120,96,${Math.random() * .06})`;
    g.fillRect(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 1.6, 1.6);
  }
});

/* 接触阴影：柔和的径向暗块，用来把家具"按"在地板上 */
TEX.shadow = cvsTex(128, 128, (g, w, h) => {
  const gr = g.createRadialGradient(w/2, h/2, 0, w/2, h/2, w/2);
  gr.addColorStop(0,   'rgba(58,38,22,.55)');
  gr.addColorStop(.55, 'rgba(58,38,22,.22)');
  gr.addColorStop(1,   'rgba(58,38,22,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
TEX.shadow.wrapS = TEX.shadow.wrapT = THREE.ClampToEdgeWrapping;
TEX.rug.wrapS = TEX.rug.wrapT = THREE.ClampToEdgeWrapping;

/* 後牆壁紙：共用同一張圖，只把橫向重複數放大（房間加寬 ROOM.w / 3.8），條紋粗細才不會被拉寬 */
TEX.wallBack = TEX.wall.clone();
TEX.wallBack.repeat.set(ROOM.w / ROOM_W0, 1);
TEX.wallBack.needsUpdate = true;
/* 側牆壁紙：側牆往後變長，沿牆方向的重複數跟著深度放大，條紋粗細不變 */
TEX.wallSide = TEX.wall.clone();
TEX.wallSide.repeat.set(ROOM.d / ROOM_D0, 1);
TEX.wallSide.needsUpdate = true;

/* ---------------- 材质 ---------------- */
const M = {
  floor:  new THREE.MeshStandardMaterial({ map: TEX.floor, roughness:.86 }),
  wall:   new THREE.MeshStandardMaterial({ map: TEX.wallBack, roughness:.96 }),   // 2026/12/15 s：後牆專用，橫向重複跟著加寬，壁紙條紋粗細不變
  wallB:  new THREE.MeshStandardMaterial({ map: TEX.wallSide,  roughness:.96, color:0xf3e9dc }),
  trim:   new THREE.MeshStandardMaterial({ color:0xfbf3e8, roughness:.5 }),
  wood:   new THREE.MeshStandardMaterial({ color:0x9c6f49, roughness:.62 }),
  woodD:  new THREE.MeshStandardMaterial({ color:0x6d4a30, roughness:.72 }),
  sheet:  new THREE.MeshStandardMaterial({ color:0xfbf5ec, roughness:.95 }),
  quilt:  new THREE.MeshStandardMaterial({ color:0xdfb0a3, roughness:.95 }),
  pillow: new THREE.MeshStandardMaterial({ color:0xfffcf5, roughness:.98 }),
  seat:   new THREE.MeshStandardMaterial({ color:0xd8b8a2, roughness:.9 }),
  fabric: new THREE.MeshStandardMaterial({ color:0xecd6c8, roughness:1, side:THREE.DoubleSide }),
  metal:  new THREE.MeshStandardMaterial({ color:0xd6bd9c, roughness:.34, metalness:.9 }),
  dark:   new THREE.MeshStandardMaterial({ color:0x6b5544, roughness:.9 }),
  leaf:   new THREE.MeshStandardMaterial({ color:0x7d9a68, roughness:.85 }),
  ceramic:new THREE.MeshStandardMaterial({ color:0xe7d2bf, roughness:.55 }),
  paper:  new THREE.MeshStandardMaterial({ color:0xfaf3e5, roughness:1 }),
  glow:   new THREE.MeshBasicMaterial({ color:0xffd9a2 }),

  /* —— 米塔那套家具的配色：不是"木色家具"，是"刷白漆的旧家具"。
     白漆 + 灰粉布 + 黄铜五金 + 黑铁细腿，这四样凑齐才有那种日式小公寓味 —— */
  paint:  new THREE.MeshStandardMaterial({ color:0xf6efe4, roughness:.52 }),
  paintS: new THREE.MeshStandardMaterial({ color:0xe8dccb, roughness:.6 }),
  rose:   new THREE.MeshStandardMaterial({ color:0xe4b9bb, roughness:.92 }),
  roseD:  new THREE.MeshStandardMaterial({ color:0xc8939a, roughness:.9 }),
  sage:   new THREE.MeshStandardMaterial({ color:0x9fb094, roughness:.9 }),
  brass:  new THREE.MeshStandardMaterial({ color:0xc9a463, roughness:.3, metalness:.86 }),
  iron:   new THREE.MeshStandardMaterial({ color:0x3b3531, roughness:.44, metalness:.55 }),
  plush:  new THREE.MeshStandardMaterial({ color:0xf4e6dc, roughness:1 }),
  screen: new THREE.MeshStandardMaterial({ color:0x2b3138, roughness:.22, metalness:.2 }),
};

/* ---------------- 光 ----------------
   主光是"从窗外斜进来的午后太阳"：左墙真的挖了窗洞，
   所以地上会有一块被窗棂切开的暖光，这是米塔那种照片感的来源。
   墙不投影（只接收），否则整间屋子会被自己挡住。            */
const hemi = new THREE.HemisphereLight(0xfff7ee, 0x6b6158, 0.70);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffc98f, 2.7);
sun.position.set(-4.6 - SHIFT, 2.9, 1.05 + (ZC - ZC0));          // 2026/12/15 s：左牆外推 SHIFT，太陽跟著外推，光束穿過窗的角度和位置跟以前一樣
sun.target.position.set(0.75 - SHIFT, 0.30, -0.65 + (ZC - ZC0));   // 2026/12/16：房間往前延伸，陰影鏡頭的範圍跟房間中心一起平移（光的方向不變，窗口進來的光束完全一樣）
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = .5;  sun.shadow.camera.far = 14;
sun.shadow.camera.left = -4;  sun.shadow.camera.right = 4;
sun.shadow.camera.top = 4;    sun.shadow.camera.bottom = -4;
sun.shadow.bias = -0.0008;    sun.shadow.normalBias = 0.018;
/* 2026/12/15 zh：原本這裡寫 sun.shadow.radius = 2.5，但 PCFSoftShadowMap 在 r160 根本不讀 radius（只有 PCFShadowMap／VSM 讀），
 * 那行一直是空轉。現在的柔邊就是 PCFSoft 自己的樣子，為了保住目前的畫面，留 PCFSoft、拿掉空轉那行。 */
sun.shadow.camera.layers.enable(1);   // 2026/12/15 zf：第 1 層是牆的「只投影替身」，淡出的牆也要擋光
scene.add(sun, sun.target);

const fill = new THREE.DirectionalLight(0xb9cde4, 0.62);   // 补冷色，不然暖光会糊成一片
fill.position.set(3.0, 2.0, 2.4);
scene.add(fill);

const bounce = new THREE.PointLight(0xffd9a6, 0.55, 5.5);  // 地面反弹
bounce.position.set(0.2, 0.35, 0.6);
scene.add(bounce);

/* 2026/12/14 窗外日光 5 段（加融要的）：1 = 原本的亮度（不會更亮），5 = 接近全黑但不是全黑，
 * 中間 3 段照「眼睛感覺到的亮度」平均分：感覺亮度 p 從 1 線性降到 0.204，
 * 實際乘上的強度 = p^2.2（螢幕和眼睛都不是線性的，直接平均分會前面幾段幾乎沒變）。
 * 會一起變暗的：窗外太陽(sun)、天光半球光(hemi)、冷色補光(fill)、地面反彈光(bounce)、
 * 窗玻璃和窗外那塊天、房間背景色和霧。三盞燈不受影響。
 * 設定方法：網址 ?sun=1..5；動作 set_daylight {level}；window.__setDaylight(n)。換段時慢慢淡過去。 */
const DAY_P5 = Math.pow(0.03, 1/2.2);
const DAY_K = [1,2,3,4,5].map(l => Math.pow(1 - (l - 1) / 4 * (1 - DAY_P5), 2.2));
const DAY = {
  level: 1, k: 1,
  base: { hemi: hemi.intensity, sun: sun.intensity, fill: fill.intensity, bounce: bounce.intensity },
  glass: null, sky: null, glassC: null, skyC: null, outside: null,
  bg: scene.background.clone(), fog: scene.fog.color.clone(),
};
/* 2026/12/14 窗外光自動跟著台灣時間（加融定的時間表）：
 * 6:00 前 5、6:00 起 4、7:00 起 3、8:30 起 2、10:00～17:00 是 1、17:00 起 2、19:00 起 3、21:00 起 4、23:00 以後 5。
 * 用 UTC+8 算，不管裝置時區。開頁直接就是當下該有的亮度；之後每 30 秒、以及分頁切回前景時看一次，
 * 只有跨過時間點（時間表的段數變了）才改，中間手動 set_daylight 或快照設的亮度會留到下一個時間點。
 * 網址有 ?sun=1..5 時不自動跟時間。 */
function taipeiScheduleLevel(){
  const m = Math.floor(((Date.now() + 8 * 3600e3) % 86400e3) / 60000);   // 台灣時間從 0 點起算的分鐘
  if(m < 360) return 5;
  if(m < 420) return 4;
  if(m < 510) return 3;
  if(m < 600) return 2;
  if(m < 1020) return 1;
  if(m < 1140) return 2;
  if(m < 1260) return 3;
  if(m < 1380) return 4;
  return 5;
}
let lastSched = 0;
let DAY_HOLD = false;   // 2026/12/27 光線時段：light 指令固定時段時為 true，不跟台灣時間；env real 解除
{
  const q = parseInt(new URLSearchParams(location.search).get('sun') || '', 10);
  if(q >= 1 && q <= 5){ DAY.level = q; DAY.k = DAY_K[q - 1]; }
  else {
    lastSched = taipeiScheduleLevel();
    DAY.level = lastSched; DAY.k = DAY_K[lastSched - 1];
    const followClock = () => {
      const s = taipeiScheduleLevel();
      if(s !== lastSched){ lastSched = s; if(!DAY_HOLD) DAY.level = s; }   // 2026/12/27 固定時段時只記時間表，不改亮度
    };
    setInterval(followClock, 30000);
    document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') followClock(); });
  }
}
function setDaylight(level){
  const l = Math.round(Number(level));
  if(!(l >= 1 && l <= 5)) return false;
  DAY.level = l; return true;
}
function tickDaylight(dt){
  const want = DAY_K[DAY.level - 1];
  DAY.k += (want - DAY.k) * Math.min(1, dt * 2.2);   // 大約 1.5 秒淡過去
  if(Math.abs(want - DAY.k) < 1e-4) DAY.k = want;
  const k = DAY.k;
  hemi.intensity = DAY.base.hemi * k;
  sun.intensity = DAY.base.sun * k;
  fill.intensity = DAY.base.fill * k;
  bounce.intensity = DAY.base.bounce * k;
  if(DAY.glass){ DAY.glassC ||= DAY.glass.material.color.clone(); DAY.glass.material.color.copy(DAY.glassC).multiplyScalar(k); }
  if(DAY.outside){ DAY.outside.update(dt, k); }   // 2026/12/15 r：窗外風景自己用 k 算日／黃昏／夜，夜景不再乘 k
  else if(DAY.sky){ DAY.skyC ||= DAY.sky.material.color.clone(); DAY.sky.material.color.copy(DAY.skyC).multiplyScalar(k); }
  scene.background.copy(DAY.bg).multiplyScalar(k);
  scene.fog.color.copy(DAY.fog).multiplyScalar(k);
}

/* 可互动物件的引用集中放这里（后面互动内核要用） */
const REF = {
  monitorOn: true, monGroup: null, monScreen: null, monLight: null,
  lampOn: true, lampGroup: null, lampLight: null, lampBulb: null,
  pendantOn: true, pendant: null, pendantLight: null, pendantBulb: null,
  curtainOpen: true, curtains: [], curtainGroup: null,
};

/* ---------------- 几何小工具 ---------------- */
function rrect(w, h, r){
  const s = new THREE.Shape();
  const x = -w/2, y = -h/2;
  r = Math.min(r, w/2 - 0.0004, h/2 - 0.0004);
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/* 圆角盒：所有家具都用它 —— 米塔那种"手捏出来"的边，
   靠的就是不用硬边 BoxGeometry，倒角一有，高光就活了 */
function rbox(w, h, d, r, mat, x, y, z, parent){
  const bev = Math.max(0.0015, Math.min(r, Math.min(w, d)/2 - 0.0006, h/2 - 0.0006));
  const g = new THREE.ExtrudeGeometry(rrect(w, d, r), {
    depth: Math.max(0.002, h - bev*2),
    bevelEnabled: true, bevelSize: bev, bevelThickness: bev,
    bevelSegments: 3, curveSegments: 7,
  });
  g.rotateX(-Math.PI/2);
  g.center();
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  (parent || scene).add(m);
  return m;
}


/* ========== 2026/12/15 zg：Panasonic 星光（WTDFP5152K＋WTDF6101W）造型的牆壁開關 ==========
 * 座標：做在局部座標，背面貼牆 z=0、正面朝 +z、中心在原點；放到牆上再轉方向。單位公尺。
 *  面板：70 × 120 × 9.5 mm，正面平、靠邊圓圓捲下去貼牆；底邊中間一個撬蓋小缺口。開口 43.2 × 92.2。
 *  按鍵：一整片 42.6 × 91 左右翹的蹺蹺板，翹高那側約高出面板 5 mm（離牆最高約 14.7 mm），另一側幾乎齊平；中線兩個小圓點。
 *  材質：面板＝淡紫電鍍的髮絲紋金屬；按鍵＝香檳金髮絲紋金屬。場景本身沒有環境貼圖，金屬要有東西可以反射，
 *        所以這兩種材質自己帶一張暖色室內的小環境圖（只給它們用，不動 scene.environment）。
 *  夜光：翹高那側的長邊一條橘色光帶，關燈時亮（開燈時那一側壓下去，光帶跟著沉下去）。 */
let STAR = null;
function starAssets(){
  if(STAR) return STAR;
  const mk = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
  // 髮絲紋：直向的細長亮暗線（貼圖 v 方向＝牆面上下）
  const hc = mk(512, 1024, (g, w, h) => {
    g.fillStyle = '#8c8c8c'; g.fillRect(0, 0, w, h);
    for(let i = 0; i < 3600; i++){
      const x = Math.random() * w, y0 = Math.random() * h, len = 120 + Math.random() * 760, v = 90 + Math.random() * 165 | 0;
      g.strokeStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.14 + Math.random() * 0.50) + ')'; g.lineWidth = 0.5 + Math.random() * 0.9;
      [0, -h].forEach(o => { g.beginPath(); g.moveTo(x, y0 + o); g.lineTo(x + (Math.random() - .5) * 0.6, y0 + o + len); g.stroke(); });
    }
  });
  const hair = new THREE.CanvasTexture(hc);
  hair.wrapS = hair.wrapT = THREE.RepeatWrapping; hair.anisotropy = ANISO; hair.repeat.set(1 / 0.07, 1 / 0.12);   // 貼圖一張＝70 × 120 mm
  // 暖色室內環境圖（等距長方）：上亮下暗、牆面一圈明暗相間、幾塊柔光面板（窗、燈）
  const ec = mk(512, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#fff6e6'); gr.addColorStop(.30, '#f4e8d2'); gr.addColorStop(.5, '#e6d7bf'); gr.addColorStop(.62, '#d2b88f'); gr.addColorStop(1, '#8f7656');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for(let i = 0; i < 8; i++){ const x = i * w / 8 + Math.random() * 20; g.fillStyle = i % 2 ? 'rgba(255,248,235,.20)' : 'rgba(60,45,30,.16)'; g.fillRect(x, h * .25, w / 16, h * .5); }
    g.fillStyle = 'rgba(255,252,244,.95)'; g.fillRect(w * .70, h * .30, w * .09, h * .22);   // 窗
    g.fillStyle = 'rgba(255,240,215,.9)'; g.fillRect(w * .20, h * .08, w * .10, h * .10);     // 燈
    g.fillStyle = 'rgba(255,236,205,.75)'; g.fillRect(w * .45, h * .34, w * .05, h * .18);
    g.fillStyle = 'rgba(255,246,224,.95)'; g.fillRect(w * .66, h * .56, w * .16, h * .14);   // 地上曬到的一塊光
    g.fillStyle = 'rgba(40,28,18,.55)'; g.fillRect(w * .52, h * .58, w * .06, h * .16);       // 家具的暗面
    g.filter = 'blur(6px)'; g.drawImage(g.canvas, 0, 0); g.filter = 'none';
  });
  const env = new THREE.CanvasTexture(ec); env.mapping = THREE.EquirectangularReflectionMapping; env.colorSpace = THREE.SRGBColorSpace;
  const hairData = hair.clone(); hairData.colorSpace = THREE.NoColorSpace; hairData.needsUpdate = true;
  const plateM = new THREE.MeshPhysicalMaterial({ color: 0xcbb6e2, metalness: 1, roughness: 0.38, roughnessMap: hairData, bumpMap: hairData, bumpScale: 0.6,
    anisotropy: 0.8, anisotropyRotation: Math.PI / 2, iridescence: 0.35, iridescenceIOR: 1.55, iridescenceThicknessRange: [180, 420], envMap: env, envMapIntensity: 1.0 });
  const keyM = new THREE.MeshPhysicalMaterial({ color: 0xe6cb92, metalness: 1, roughness: 0.28, roughnessMap: hairData, bumpMap: hairData, bumpScale: 0.5,
    anisotropy: 0.7, anisotropyRotation: Math.PI / 2, envMap: env, envMapIntensity: 1.0 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x14100c, roughness: 0.8, metalness: 0.1 });
  const dotM = new THREE.MeshPhysicalMaterial({ color: 0xcdb07a, metalness: 1, roughness: 0.2, envMap: env, envMapIntensity: 1.0 });
  const hg = mk(64, 64, (g, w, h) => {   // 光暈：左邊（靠按鍵那側）最亮，往右變淡；上下兩端也淡出
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, 'rgba(255,150,60,1)'); gr.addColorStop(.3, 'rgba(255,120,40,.45)'); gr.addColorStop(1, 'rgba(255,110,30,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-in';
    const vg = g.createLinearGradient(0, 0, 0, h); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(.15, 'rgba(0,0,0,1)'); vg.addColorStop(.85, 'rgba(0,0,0,1)'); vg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = vg; g.fillRect(0, 0, w, h);
  });
  const haloTex = new THREE.CanvasTexture(hg); haloTex.colorSpace = THREE.SRGBColorSpace;
  STAR = { plateM, keyM, darkM, dotM, haloTex, env };
  return STAR;
}
function starRRect(w, h, r){
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
}
function createStarlightSwitch(){
  const A = starAssets(), g = new THREE.Group();
  const PW = 0.070, PH = 0.120, PD = 0.0095, B = 0.0025, OW = 0.0432, OH = 0.0922;
  const add = (geo, mat, x, y, z, parent) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; (parent || g).add(m); return m; };
  // 面板：外形比成品小一圈（倒角會往外長 B）；底邊中間一個撬蓋缺口；開口在面板正面邊緣會往下捲，另外用下面的襯套把開口邊修成利落的直邊
  const sw = PW - 2 * B, sh = PH - 2 * B, r = 0.0004, x0 = -sw / 2, y0 = -sh / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x0 + r, y0); shape.lineTo(-0.0065, y0); shape.quadraticCurveTo(-0.0050, y0 + 0.0013, 0, y0 + 0.0013); shape.quadraticCurveTo(0.0050, y0 + 0.0013, 0.0065, y0);
  shape.lineTo(x0 + sw - r, y0); shape.quadraticCurveTo(x0 + sw, y0, x0 + sw, y0 + r); shape.lineTo(x0 + sw, y0 + sh - r);
  shape.quadraticCurveTo(x0 + sw, y0 + sh, x0 + sw - r, y0 + sh); shape.lineTo(x0 + r, y0 + sh); shape.quadraticCurveTo(x0, y0 + sh, x0, y0 + sh - r);
  shape.lineTo(x0, y0 + r); shape.quadraticCurveTo(x0, y0, x0 + r, y0);
  const hole = starRRect(OW + 2 * B, OH + 2 * B, 0.001); shape.holes.push(hole);
  const pg = new THREE.ExtrudeGeometry(shape, { depth: PD - 2 * B, bevelEnabled: true, bevelSize: B, bevelThickness: B, bevelSegments: 6, curveSegments: 4 });
  pg.translate(0, 0, B);
  add(pg, A.plateM, 0, 0, 0);
  // 開口襯套：內緣 43.2 × 92.2，頂面跟面板正面齊平，蓋住開口邊的圓角
  const ring = starRRect(OW + 2 * B, OH + 2 * B, 0.001); ring.holes.push(starRRect(OW, OH, 0.0008));
  add(new THREE.ExtrudeGeometry(ring, { depth: PD, bevelEnabled: false, curveSegments: 4 }), A.plateM, 0, 0, 0);
  // 開口底：暗色（縫裡的陰影）
  add(new THREE.PlaneGeometry(OW + 0.001, OH + 0.001), A.darkM, 0, 0, 0.0035);
  // 按鍵：圍著中線轉；翹高那側（+x）高出面板約 5 mm
  const KW = 0.0426, KH = 0.0910, KT = 0.0030, KB = 0.0008;
  const key = new THREE.Group(); key.position.set(0, 0, 0.0110); g.add(key);
  const kg = new THREE.ExtrudeGeometry(starRRect(KW - 2 * KB, KH - 2 * KB, 0.0006), { depth: KT - 2 * KB, bevelEnabled: true, bevelSize: KB, bevelThickness: KB, bevelSegments: 4, curveSegments: 3 });
  kg.translate(0, 0, -(KT - 2 * KB) / 2);
  add(kg, A.keyM, 0, 0, 0, key);
  // 兩個小圓點（中線上，微微凸起）
  const dg = new THREE.CylinderGeometry(0.00075, 0.00075, 0.0004, 14); dg.rotateX(Math.PI / 2);
  [0.030, -0.030].forEach(y => add(dg, A.dotM, 0, y, KT / 2 + 0.0001, key));
  // 夜光：翹高那側（+x）長邊的橘色光帶，頂面一條＋側面一條
  const indM = new THREE.MeshBasicMaterial({ color: 0xff8a2e, toneMapped: false });
  const stripTop = add(new THREE.PlaneGeometry(0.0022, 0.082), indM, KW / 2 - 0.0019, 0, KT / 2 + 0.00025, key);   // 2026/12/16：光帶 1.1 → 2.2 mm，遠看也看得出是一條光
  const sideG = new THREE.PlaneGeometry(KT * 0.8, 0.084); sideG.rotateY(Math.PI / 2);
  const stripSide = add(sideG, indM, KW / 2 + KB + 0.00012, 0, 0, key);
  [stripTop, stripSide].forEach(m => { m.castShadow = false; m.receiveShadow = false; });
  // 光暈：灑在面板上、靠翹高那側的長邊（按鍵翹起來會把裡面的光擋住，所以只會漏在面板上）
  const haloM = new THREE.MeshBasicMaterial({ map: A.haloTex, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const halo = add(new THREE.PlaneGeometry(0.0070, 0.088), haloM, OW / 2 + 0.0070 / 2 + 0.0004, 0, PD + 0.0005);   // 2026/12/16：光暈 12.5 → 7 mm，不再糊成一片
  halo.castShadow = false; halo.receiveShadow = false;
  halo.renderOrder = 2;
  const TILT = 0.105, IND_ON = new THREE.Color(0xff8a2e);
  key.rotation.y = -TILT;
  /* on：燈亮著；glowK：夜光強度 0..1；envK：周圍亮度（反射用）；k：每幀追上的比例 */
  function update(on, glowK, envK, k){
    key.rotation.y += ((on ? TILT : -TILT) - key.rotation.y) * k;
    const raised = key.rotation.y < -0.03;                     // 光帶那側翹起來才亮
    const lit = raised ? glowK : 0;
    stripTop.visible = stripSide.visible = lit > 0.02;
    indM.color.setRGB(IND_ON.r * lit, IND_ON.g * lit, IND_ON.b * lit);
    haloM.opacity = 0.55 * lit; halo.visible = lit > 0.02;
    A.plateM.envMapIntensity = A.keyM.envMapIntensity = A.dotM.envMapIntensity = envK;
  }
  return { group: g, key, update };
}

function cyl(rt, rb, h, mat, x, y, z, parent, seg){
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 20), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  (parent || scene).add(m);
  return m;
}

function softShadow(w, d, x, z, op, parent){
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map:TEX.shadow, transparent:true, opacity:op ?? .8, depthWrite:false }));
  m.rotation.x = -Math.PI/2;
  m.position.set(x, 0.007, z);
  m.renderOrder = 1;
  (parent || scene).add(m);
  return m;
}

/* ---------------- 房间：地板 / 三面墙 / 窗洞 / 门 ---------------- */
const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.floor);
floor.rotation.x = -Math.PI/2;
floor.position.z = ZC;   // 2026/12/15 t：後牆往後推，前緣不動，地板中心跟著房間中心
floor.receiveShadow = true;
TEX.floor.offset.y = (1 - (FRONT_PUSH % 1)) % 1;   // 2026/12/16：前緣往前 1.15，木板縫的相位補回去，地板縫跟延伸前同一條線
scene.add(floor);

const dz = ZC - ROOM.d/2;      // 后墙内表面 z（2026/12/15 t：= 1.6 − ROOM.d）
const lx = -ROOM.w/2;      // 左墙内表面 x

/* 窗洞尺寸（先定义，墙要绕着它拼） */
const winY = 1.26, winZ = -0.52, winW = 0.60, winH = 0.70;
const wy0 = winY - winH/2, wy1 = winY + winH/2;      // 0.91 ~ 1.61
const wz0 = winZ - winW/2, wz1 = winZ + winW/2;      // -0.82 ~ -0.22

/* 2026/12/15 q：落地窗（加融同意，04:16）。FLOOR_WINDOW = false 就回到上面的舊窗（舊窗程式碼都保留）。
 * 位置不動：中心還在 winZ（左牆、床後面）。尺寸都相對左牆內面 lx、後牆內面 dz、層高 ROOM.h 寫，明天加大房間時跟著牆走。
 * 玻璃寬 = 原本窗簾桿長 (wz1-wz0)+0.95 ≈ 1.55；下面離地 FW.bottom（細底框），上面留窗簾盒的位置。固定窗，不能開。 */
const FLOOR_WINDOW = true;
/* 2026/12/15 r：窗外風景（照片＋會動的燈／雲／日月）。OUTSIDE_VIEW = false 就回到舊的一整塊白板天空 + 半透明乳白玻璃（舊程式碼在下面 else 裡保留）。 */
const OUTSIDE_VIEW = true;
/* 2026/12/15 w：落地窗換成落地拉門（黑色鋁框、兩片：後片固定、前片往後滑），外面接陽台。SLIDING_DOOR = false 就回到固定落地窗。 */
const SLIDING_DOOR = true;
const FW = {
  z: winZ,                                  // 中心（沿左牆）
  w: (wz1 - wz0) + 0.95,                    // 玻璃寬 ≈ 1.55
  bottom: 0.025,                            // 底框下緣離地
  pelmetH: 0.10,                            // 窗簾盒高（2026/12/16 0.14 → 0.10：拉門玻璃升到天花板，窗簾盒矮一點，玻璃多露一點）
  pelmetGap: 0.0,                           // 窗簾盒貼天花板
  frame: 0.035,                             // 細框寬
};
FW.top = ROOM.h - 0.035;   // 2026/12/16 加融「落地窗高度填滿」：玻璃一路到天花板減外框上框（0.035）。原本 ROOM_H0 - pelmetH - 0.01 = 1.90；   // 2026/12/16：天花板升到 2.54，拉門開口大小不變（用舊層高算），上面多出來的是牆         // 玻璃上緣（窗簾盒下緣再低 1 公分）
FW.z0 = FW.z - FW.w/2; FW.z1 = FW.z + FW.w/2;
FW.h = FW.top - FW.bottom; FW.yc = (FW.top + FW.bottom)/2;

/* 后墙：门洞里塞一扇门板，门缝透光 */
/* 2026/12/15 zf：右牆、後牆在鏡頭到牆外時會淡出，完全隱藏時 visible=false，陰影那一遍也會跳過它，光就會穿進來。
 * 每塊牆另外放一個「只投影、不畫出來」的替身：同一個幾何、同一個位置，放在第 1 層；主鏡頭只看第 0 層（看不到替身），
 * 太陽的陰影鏡頭多開第 1 層。所以淡出只影響看不看得到，不影響擋光。 */
const wallShadowProxies = [];
const PROXY_MAT = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false });
function wallShadowProxy(m){
  // 2026/12/16 修：three r160 陰影那一遍是用「主鏡頭」的圖層判斷，第 1 層的替身根本沒投影（牆一藏就漏光）。
  // 改成放第 0 層、材質完全不寫顏色也不寫深度：主畫面看不到，陰影那一遍照樣當實體擋光。
  const p = new THREE.Mesh(m.geometry, PROXY_MAT);
  p.position.copy(m.position); p.rotation.copy(m.rotation); p.scale.copy(m.scale);
  p.castShadow = true; p.receiveShadow = false;
  p.renderOrder = -10;
  p.name = 'wallShadowProxy';
  scene.add(p); wallShadowProxies.push(p);
}
function wallBox(w, h, d, x, y, z, mat){
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.receiveShadow = true;
  m.castShadow = true;             // 2026/12/15 zf：加融 20:37 牆要有實體、擋住陽光（原本「墙不投影」，陽光直接穿牆）
  wallShadowProxy(m);              // 2026/12/15 zf：牆淡出／隱藏時也照樣擋光（見下面）
  m.userData.wallSide = x < -ROOM.w/2 + 0.001 ? 'L' : (x > ROOM.w/2 - 0.001 ? 'R' : 'B');   // 2026/12/15 zd：牆上鏡頭在牆外時，面向鏡頭的那面牆要淡出（見「牆上鏡頭」）
  scene.add(m);
  return m;
}
wallBox(ROOM.w, ROOM.h, 0.1, 0, ROOM.h/2, dz - 0.05, M.wall);
/* 2026/12/16 漏光檢查：側牆只到後牆內面 dz，後牆只有房間那麼寬，所以後面兩個外角各有一根 10 × 10 公分的洞（陽光會斜斜漏進來）；
 * 補四根轉角柱（後兩個＋新前牆的兩個）。柱子照牆的規則：x 在右邊的跟著右牆淡出，左邊的永遠實牆。 */
[-1, 1].forEach(sx => {
  wallBox(0.1, ROOM.h, 0.1, sx * (ROOM.w/2 + 0.05), ROOM.h/2, dz - 0.05, M.wallB);
  wallBox(0.1, ROOM.h, 0.1, sx * (ROOM.w/2 + 0.05), ROOM.h/2, Z_FRONT + 0.05, M.wallB);
});
/* 2026/12/16：前牆（門對面那面）。跟右牆、後牆一樣：鏡頭在牆外 0.5 公尺以上就淡出到看不見；
 * wallBox 會替它放一個第 1 層的「只投影替身」，所以淡出／隱藏時陽光照樣被它擋住（不漏光）。 */
const frontWall = wallBox(ROOM.w, ROOM.h, 0.1, 0, ROOM.h/2, Z_FRONT + 0.05, M.wall);
frontWall.userData.wallSide = 'F';

// 门：门套 + 门板 + 黄铜把手 + 门底那条暖光
{
  const dw = DOOR.w, dh = DOOR.h, dx = DOOR.x;
  rbox(dw + 0.09, 0.05, 0.09, 0.012, M.trim, dx, dh + 0.025, dz + 0.03);
  rbox(0.045, dh + 0.05, 0.09, 0.012, M.trim, dx - dw/2 - 0.024, (dh + 0.05)/2, dz + 0.03);
  rbox(0.045, dh + 0.05, 0.09, 0.012, M.trim, dx + dw/2 + 0.024, (dh + 0.05)/2, dz + 0.03);
  const leaf = rbox(dw, dh, 0.035, 0.01, M.woodD, dx, dh/2, dz + 0.016);
  leaf.castShadow = false;
  rbox(dw - 0.14, dh * 0.34, 0.008, 0.01, M.wood, dx, dh * 0.70, dz + 0.036);  // 门芯板
  rbox(dw - 0.14, dh * 0.30, 0.008, 0.01, M.wood, dx, dh * 0.27, dz + 0.036);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.017, 16, 12), M.metal);
  knob.position.set(dx + dw/2 - 0.075, 0.94, dz + 0.05); scene.add(knob);
  const slit = new THREE.Mesh(new THREE.PlaneGeometry(dw - 0.03, 0.012), M.glow);
  slit.position.set(dx, 0.006, dz + 0.04); scene.add(slit);   // 门外走廊的灯
}

/* 左墙：绕窗洞拼四块（这样阳光是真从洞里进来的） */
if (!FLOOR_WINDOW) {
  const t = 0.1;
  wallBox(t, wy0, ROOM.d, lx - t/2, wy0/2, ZC, M.wallB);   // 2026/12/15 t：側牆中心跟著房間中心                                  // 窗下
  wallBox(t, ROOM.h - wy1, ROOM.d, lx - t/2, (ROOM.h + wy1)/2, ZC, M.wallB);   // 2026/12/15 t：側牆中心跟著房間中心               // 窗上
  wallBox(t, wy1 - wy0, wz0 - dz, lx - t/2, winY, (dz + wz0)/2, M.wallB);     // 窗左
  wallBox(t, wy1 - wy0, Z_FRONT - wz1, lx - t/2, winY, (wz1 + Z_FRONT)/2, M.wallB);     // 窗右
} else {
  /* 落地窗：洞從 FW.bottom 到 FW.top，下面不留牆；兩邊牆從地板到天花板；上面只剩一條到天花板 */
  const t = 0.1;
  if (FW.bottom > 0.001) wallBox(t, FW.bottom, ROOM.d, lx - t/2, FW.bottom/2, ZC, M.wallB);   // 2026/12/15 t：側牆中心跟著房間中心
  wallBox(t, ROOM.h - FW.top, ROOM.d, lx - t/2, (ROOM.h + FW.top)/2, ZC, M.wallB);   // 2026/12/15 t：側牆中心跟著房間中心
  wallBox(t, FW.top - FW.bottom, FW.z0 - dz, lx - t/2, FW.yc, (dz + FW.z0)/2, M.wallB);
  wallBox(t, FW.top - FW.bottom, Z_FRONT - FW.z1, lx - t/2, FW.yc, (FW.z1 + Z_FRONT)/2, M.wallB);
}

/* 窗：玻璃（自己发光，不参与光照）+ 窗框 + 窗台 + 两边窗帘 */
if (!FLOOR_WINDOW) {
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH),
    new THREE.MeshBasicMaterial({ color:0xfff6e2, transparent:true, opacity:.82 }));
  glass.rotation.y = Math.PI/2;
  glass.position.set(lx - 0.03, winY, winZ);
  scene.add(glass);

  // 窗外那块"过曝的天"，给画面一个亮部让它透气
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.3), new THREE.MeshBasicMaterial({ color:0xfffaf0 }));
  sky.rotation.y = Math.PI/2; sky.position.set(lx - 0.16, winY + 0.05, winZ);
  scene.add(sky);
  DAY.glass = glass; DAY.sky = sky;

  rbox(0.05, winH + 0.08, winW + 0.08, 0.012, M.trim, lx + 0.012, winY, winZ);   // 窗套
  rbox(0.03, 0.026, winW, 0.006, M.trim, lx + 0.008, winY, winZ);               // 横棂
  rbox(0.03, winH, 0.026, 0.006, M.trim, lx + 0.008, winY, winZ);               // 竖棂
  rbox(0.09, 0.03, winW + 0.16, 0.01, M.trim, lx + 0.048, wy0 - 0.015, winZ);   // 窗台

  // 窗帘：正弦褶皱的布片，比平板值钱得多
  function curtain(zc, w){
    const g = new THREE.PlaneGeometry(w, 0.92, 22, 4);
    const p = g.attributes.position;
    for(let i = 0; i < p.count; i++){
      const u = p.getX(i) / w + 0.5;
      p.setZ(i, Math.sin(u * Math.PI * 5.5) * 0.024);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, M.fabric);
    m.rotation.y = Math.PI/2;
    m.position.set(lx + 0.07, 1.36, zc);
    m.castShadow = true; m.receiveShadow = true;
    // 关=盖住窗，开=往两边推 0.30（xz 都在左墙上，所以只动 z）
    REF.curtains.push({ m, z0: zc, z1: zc + Math.sign(zc - winZ) * 0.30 });
    scene.add(m);
  }
  curtain(wz0 - 0.14, 0.34);
  curtain(wz1 + 0.14, 0.34);
  // 两片布收进一个组，方便整体高亮
  REF.curtainGroup = new THREE.Group();
  scene.add(REF.curtainGroup);
  REF.curtains.forEach(p => REF.curtainGroup.add(p.m));
  const rod = cyl(0.012, 0.012, (wz1 - wz0) + 0.95, M.metal, lx + 0.07, 1.83, winZ);
  rod.rotation.x = Math.PI/2;
} else {
  /* ---- 落地窗：玻璃 + 細框 + 直棂 + 窗簾盒 + 落地窗簾（原本的窗簾桿藏起來，程式碼在上面保留） ---- */
  if (!OUTSIDE_VIEW) {
    /* 舊：半透明乳白玻璃 + 一整塊過曝的白板天（OUTSIDE_VIEW = false 時用這個） */
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(FW.w, FW.h),
      new THREE.MeshBasicMaterial({ color:0xfff6e2, transparent:true, opacity:.82 }));
    glass.rotation.y = Math.PI/2;
    glass.position.set(lx - 0.03, FW.yc, FW.z);
    scene.add(glass);

    // 窗外那塊「過曝的天」：比洞大一圈，從房間裡看不會露縫
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(FW.w + 1.2, ROOM.h + 0.8), new THREE.MeshBasicMaterial({ color:0xfffaf0 }));
    sky.rotation.y = Math.PI/2; sky.position.set(lx - 0.16, ROOM.h/2, FW.z);
    scene.add(sky);
    DAY.glass = glass; DAY.sky = sky;
  } else {
    /* 新：幾乎看不見的玻璃（只有很淡的斜向反光），窗外是無限遠的風景（outside.mjs） */
    const gc = document.createElement('canvas'); gc.width = 128; gc.height = 256;
    const gx = gc.getContext('2d');
    gx.clearRect(0, 0, 128, 256);
    const band = (x0, w, a) => {
      const g = gx.createLinearGradient(x0, 0, x0 + w, 0);
      g.addColorStop(0, 'rgba(235,242,255,0)'); g.addColorStop(0.5, 'rgba(235,242,255,' + a + ')'); g.addColorStop(1, 'rgba(235,242,255,0)');
      gx.save(); gx.translate(64, 128); gx.rotate(0.38); gx.translate(-64, -128);
      gx.fillStyle = g; gx.fillRect(x0, -60, w, 380); gx.restore();
    };
    band(10, 40, 0.07); band(62, 14, 0.05); band(84, 26, 0.035);
    const gtex = new THREE.CanvasTexture(gc); gtex.colorSpace = THREE.SRGBColorSpace;
    REF.glassTex = gtex;   // 2026/12/15 w：拉門兩片玻璃用同一張淡反光
    if (!SLIDING_DOOR) {
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(FW.w, FW.h),
      new THREE.MeshBasicMaterial({ map: gtex, transparent:true, opacity:1, depthWrite:false, toneMapped:false }));
    glass.rotation.y = Math.PI/2;
    glass.position.set(lx - 0.03, FW.yc, FW.z);
    glass.renderOrder = 5;
    scene.add(glass);
    }

    const skyHr = parseFloat(new URLSearchParams(location.search).get('skyhour') || '');
    const OV = createOutsideView({ win: { x: lx - 0.03, z0: FW.z0, z1: FW.z1, y0: FW.bottom, y1: FW.top }, roomH: ROOM.h, ver: '20261217i',
      box: { x0: lx - 0.1, x1: ROOM.w/2 + 0.1, z0: dz - 0.1, z1: Z_FRONT + 0.1, y1: ROOM.h + 0.12 } });   // 2026/12/16：房子盒子（180 度全景用）
    if (!isNaN(skyHr)) OV.hourOverride = skyHr;
    scene.add(OV.mesh);
    DAY.sky = OV.mesh; DAY.outside = OV; REF.outside = OV;
  }

  if (!SLIDING_DOOR) {   // 2026/12/15 w：拉門有自己的黑鋁框（在下面陽台那段）
  // 細框：左右兩根 + 上下兩根
  const F = FW.frame, fx = lx + 0.012;
  [-1, 1].forEach(sg => rbox(0.05, FW.h + 2*F, F, 0.006, M.trim, fx, FW.yc, FW.z + sg * (FW.w/2 + F/2)));
  rbox(0.05, F, FW.w + 2*F, 0.006, M.trim, fx, FW.bottom + F/2, FW.z);        // 底框（下緣在 FW.bottom，離地 2.5 公分）
  rbox(0.05, F, FW.w + 2*F, 0.006, M.trim, fx, FW.top + F/2, FW.z);           // 頂框
  // 兩根直棂，把玻璃分成三片，像拉門窗但不開
  [-1, 1].forEach(sg => rbox(0.035, FW.h, 0.026, 0.005, M.trim, lx + 0.008, FW.yc, FW.z + sg * FW.w/6));

  }

  // 窗簾盒：貼在左牆和天花板交接處，比玻璃寬，蓋住窗簾軌道
  const pelW = FW.w + 0.70, pelD = 0.16, pelY = ROOM.h - FW.pelmetGap - FW.pelmetH/2;
  rbox(pelD, FW.pelmetH, pelW, 0.012, M.trim, lx + pelD/2, pelY, FW.z);
  rbox(pelD + 0.012, 0.018, pelW + 0.02, 0.006, M.paintS, lx + (pelD + 0.012)/2, ROOM.h - FW.pelmetGap - FW.pelmetH - 0.009, FW.z);  // 盒底一條細邊

  // 落地窗簾：從窗簾盒下緣垂到地板，保留正弦摺皺；開＝推到玻璃兩旁，關＝蓋住玻璃
  const cTop = ROOM.h - FW.pelmetH - 0.02, cBot = 0.012, cH = cTop - cBot, cY = (cTop + cBot)/2;
  const cW = FW.w/2 + 0.06;
  const cx = lx + pelD - 0.05;
  function curtainL(zc, zOpen){
    const g = new THREE.PlaneGeometry(cW, cH, 26, 6);
    const p = g.attributes.position;
    for(let i = 0; i < p.count; i++){
      const u = p.getX(i) / cW + 0.5;
      p.setZ(i, Math.sin(u * Math.PI * 9) * 0.026);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, M.fabric);
    m.rotation.y = Math.PI/2;
    m.position.set(cx, cY, zc);
    m.castShadow = true; m.receiveShadow = true;
    // 左邊玻璃到後牆只剩約 0.30，整片推不進去；開的時候把布收攏（scale.x），關的時候展開
    const sOpen = Math.min(1, bunch / cW);
    m.scale.x = sOpen;
    REF.curtains.push({ m, z0: zc, z1: zOpen, s0: 1, s1: sOpen });
    scene.add(m);
  }
  // 關：兩片各蓋一半，中間稍微重疊；開：往兩邊推到玻璃旁並收攏
  const bunch = 0.26;
  curtainL(FW.z0 + cW/2 - 0.02, FW.z0 - bunch/2 - 0.01);
  curtainL(FW.z1 - cW/2 + 0.02, FW.z1 + bunch/2 + 0.01);
  REF.curtainGroup = new THREE.Group();
  scene.add(REF.curtainGroup);
  REF.curtains.forEach(p => REF.curtainGroup.add(p.m));
}


/* ================= 2026/12/15 w：落地拉門 + 陽台本體（加融同意 12:59） =================
 * 加融：陽台沿整面左牆（前緣到後牆），從拉門門檻走 3 步（STEP 0.575 × 3 = 1.725）到欄杆內側；欄杆高約 1.1，
 * 細黑鐵直條 + 木扶手；扶手下面藏 LED，像掛鐘的藏光：看不到燈條，只看到光從扶手下面出來、往下平滑淡掉，柔柔照在直條和木地板上。
 * 全部相對牆寫：左牆內面 lx、牆厚 WALL_T、後牆內面 dz、前緣 Z_FRONT、門洞 FW；房間再改大小會跟著走。
 * 只有本體：沒有桌椅、盆栽、壁燈。 */
const WALL_T = BALC.wallT;
const lxo = lx - WALL_T;                          // 左牆外面
const deckY = -BALC.deckDrop;                     // 陽台木地板面（比室內低 2 公分）
const xRi = lxo - BALC.depth;                     // 欄杆內側（門檻外 3 步）
const RAIL_W = 0.066, RAIL_T = 0.042;             // 木扶手橢圓剖面：寬 6.6 公分、高 4.2 公分（2026/12/15 x：加融「扶手整圈做橢圓的」）
const xR = xRi - RAIL_W / 2;                      // 欄杆中心線
const bz0 = dz - WALL_T, bz1 = Z_FRONT;           // 陽台沿牆範圍：後牆外面 → 前緣
const yTop = deckY + BALC.railH, yUnder = yTop - RAIL_T;
/* 拉門：後面那片固定（外軌），前面那片往後滑（內軌）。打開後淨開口在門洞前半段，床尾和床左邊走道都不擋。 */
const DOOR_F = 0.035, PANEL_W = FW.w / 2 + 0.03;
const SLIDE = { closedZ: FW.z1 - PANEL_W / 2, openZ: FW.z0 + PANEL_W / 2 + 0.02 };
const OPEN0 = SLIDE.openZ + PANEL_W / 2, OPEN1 = FW.z1;
const DOOR_ZC = (OPEN0 + OPEN1) / 2;              // 前片全開時開口中線（走進走出都走這條）
/* 2026/12/15 y：兩片都能滑（加融同意）。前片（內軌）往後滑、疊到後片上，開口在門洞前半；
 * 後片（外軌）往前滑、疊到前片上，開口在門洞後半。一次只開一片。開法：closed 關、half 滑一半（縫約 0.36）、full 全開（縫約 0.72）。 */
const TRAVEL = SLIDE.closedZ - SLIDE.openZ;       // 全開要滑的距離 ≈ 0.725
const BACK_CLOSED = FW.z0 + PANEL_W / 2, BACK_OPEN = FW.z1 - PANEL_W / 2 - 0.02;
const AMT = { closed: 0, half: 0.5, full: 1 };
const SDOOR = { front: 'closed', back: 'closed', side: 'front' };   // side：現在（或最後）開的是哪一片
const doorAmt = p => AMT[SDOOR[p]] ?? 0;
const doorOpenPanel = () => SDOOR.front !== 'closed' ? 'front' : (SDOOR.back !== 'closed' ? 'back' : null);
const doorIsOpen = () => !!doorOpenPanel();
function doorGap(p = SDOOR.side){   // 開口範圍 [z0, z1]（照現在開的量）
  const d = TRAVEL * (doorAmt(p) || 1);
  return p === 'front' ? [FW.z1 - d, FW.z1] : [FW.z0, FW.z0 + d];
}
const doorGapC = (p = SDOOR.side) => { const g = doorGap(p); return (g[0] + g[1]) / 2; };
function doorSet(p, amt){
  if (amt !== 'closed') { const o = p === 'front' ? 'back' : 'front'; SDOOR[o] = 'closed'; SDOOR.side = p; }
  SDOOR[p] = amt;
  REF.doorOpen = doorIsOpen();
}
const BALC_NAV = { x0: xRi + 0.22, x1: lxo - 0.20, z0: bz0 + 0.22, z1: bz1 - 0.20, c0: OPEN0 + 0.17, c1: OPEN1 - 0.17 };
const RSW = { z: FW.z1 + DOOR_F + 0.32, y: 0.785, s: 0.086 };          // 扶手燈開關：拉門前側牆上（窗簾收攏那團的外面）
const RSW_STAND = { x: lx + 0.36, z: RSW.z - 0.11 };
RSW_STAND.face = Math.atan2(lx - RSW_STAND.x, RSW.z - RSW_STAND.z);
REF.doorOpen = false; REF.railOn = false; REF.door = SDOOR;
REF.railRgbOn = false; REF.railRgbColor = 'blue';   // 2026/12/16 k：陽台燈第二路 RGB（7 種固定色）

/* 藏光（扶手燈）：跟掛鐘一樣的做法，自發光 = 光色 × 表面本身顏色 × 強度 × 衰減，沒有任何發光網格。
 * 光源是扶手下面一條線（x = xR、y = yUnder），只往下發光（凹槽擋住側面）：
 *   emit = (往下的餘弦)^1.6；表面受光 = 法線對光的餘弦（帶一點包覆，細直條不會只亮一條邊）；
 *   距離衰減 = exp(-r · 0.9)，所以從扶手下面往下、往屋子方向都平滑淡掉，沒有硬邊。 */
const RAIL_I = 1.5;   // 2026/12/16 k：加融「陽台燈我想更亮一些」1.0 → 1.5 倍；衰減係數 0.9 → 0.8，亮的範圍跟著自然變大
/* 2026/12/16 k：陽台燈第二路 RGB，7 種固定色，不呼吸不循環。色值是「進色調映射之前」的線性值，已照 ACES（exposure 1.02）預補償：
 * 純藍會偏紫、純綠會偏黃、純青會偏白，所以藍加一點點綠、綠加藍、青降綠。實算輸出色相：紅 0°、橙 29°、黃 51°、綠 126°、青 186°、藍 228°、紫 277°。 */
const RGB_I = 3.0;
const RGB_COLORS = { red: [1, 0, 0], orange: [1, 0.15, 0], yellow: [1, 0.6, 0], green: [0, 1, 0.18], cyan: [0, 0.78, 1], blue: [0, 0.05, 1], purple: [0.2, 0, 1] };
const RGB_ZH = { red: '紅', orange: '橙', yellow: '黃', green: '綠', cyan: '青', blue: '藍', purple: '紫' };
const RG = { uRail: { value: 0 }, uRailCol: { value: new THREE.Color(0xffd2a2) }, uRL: { value: new THREE.Vector4(xR, yUnder - 0.006, bz0 + 0.02 + RAIL_W / 2, bz1 - 0.02 - RAIL_W / 2) }, uRX: { value: lxo }, uRgb: { value: 0 }, uRgbCol: { value: new THREE.Color().setRGB(...RGB_COLORS.blue) } };   // 2026/12/16：光線改成 U 形（長邊＋前後兩個短邊），z 範圍剛好是兩根短扶手的中心線
function railGlow(mat, key){
  mat.customProgramCacheKey = () => 'railglow-' + key;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, RG);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRW;\nuniform float uRail;\nuniform float uRgb;\nuniform vec3 uRgbCol;\nuniform vec3 uRailCol;\nuniform vec4 uRL;\nuniform float uRX;')
      .replace('#include <emissivemap_fragment>', [
        '#include <emissivemap_fragment>',
        'if (uRail > 0.0 || uRgb > 0.0) {',
        '  vec3 pa = vec3(uRL.x, uRL.y, clamp(vRW.z, uRL.z, uRL.w));',
        '  vec3 pb = vec3(clamp(vRW.x, uRL.x, uRX), uRL.y, uRL.w);',
        '  vec3 pc = vec3(clamp(vRW.x, uRL.x, uRX), uRL.y, uRL.z);',
        '  vec3 lp = pa; float dm = dot(pa - vRW, pa - vRW);',
        '  float d2 = dot(pb - vRW, pb - vRW); if (d2 < dm) { dm = d2; lp = pb; }',
        '  d2 = dot(pc - vRW, pc - vRW); if (d2 < dm) { dm = d2; lp = pc; }',
        '  vec3 lv = lp - vRW; float r = max(length(lv), 1e-3); vec3 L = lv / r;',
        '  vec3 nW = normalize(inverseTransformDirection(normal, viewMatrix));',
        '  float emit = pow(max(L.y, 0.0), 1.6);',
        '  float ndl = clamp((dot(nW, L) + 0.25) / 1.25, 0.0, 1.0);',
        '  float sm = smoothstep(0.0, 0.04, uRL.y - vRW.y);',
        '  float fall = exp(-r * 0.8) * sm;',
        '  vec3 em = uRailCol * (uRail * emit * ndl * fall);',
        '  if (uRgb > 0.0) {',
        '    float fr = (0.70 * exp(-r * 3.2) + 0.30 * exp(-r * 1.2)) * sm;',   // 近處很亮、尾巴不長：兩段式衰減
        '    vec3 rc = mix(uRgbCol, vec3(1.0), 0.30 * exp(-r * 9.0));',          // 燈體附近核心偏白，顏色在光暈和被照的面上
        '    em += rc * (uRgb * emit * ndl * fr);',                              // 兩路相加：暖白＋色光真的混合
        '  }',
        '  totalEmissiveRadiance += diffuseColor.rgb * em;',
        '}',
      ].join('\n'));
  };
}

/* 風化成銀灰的柚木：一塊一塊板子（寬 14 公分、縫 6 公釐），每塊色調不同、有端接縫、直紋、少數節疤和大片風化斑。 */
function deckTex(lenU, lenV){
  const W = 1024, Hh = 2048;
  const c = document.createElement('canvas'); c.width = W; c.height = Hh; const x = c.getContext('2d');
  const h = document.createElement('canvas'); h.width = W; h.height = Hh; const y = h.getContext('2d');
  let s = 20261215; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const pxM = W / lenU, boardW = 0.140, gap = 0.006;
  x.fillStyle = '#24211d'; x.fillRect(0, 0, W, Hh); y.fillStyle = '#000'; y.fillRect(0, 0, W, Hh);
  for (let u0 = 0; u0 < lenU; u0 += boardW + gap) {
    const bx = Math.round((u0 + gap / 2) * pxM), bw = Math.round(boardW * pxM);
    let v = -rnd() * 2.4;
    while (v < lenV) {
      const len = 1.8 + rnd() * 1.2, v0 = Math.max(0, v), v1 = Math.min(lenV, v + len);
      const py0 = Math.round(v0 / lenV * Hh), py1 = Math.round(v1 / lenV * Hh), ph = Math.max(1, py1 - py0 - 2);
      const L = 160 + (rnd() - 0.5) * 30, warm = rnd() * 7 + (rnd() < 0.18 ? 10 : 0);   // 銀灰偏冷一點（太陽是暖光，吃了光才是中性的銀灰）
      x.fillStyle = 'rgb(' + (L - 13 + warm | 0) + ',' + (L - 5 + warm * 0.5 | 0) + ',' + (L + 9 | 0) + ')';
      x.fillRect(bx, py0, bw, ph);
      y.fillStyle = '#c8c8c8'; y.fillRect(bx, py0, bw, ph);
      for (let i = 0; i < 48; i++) {
        const gx = bx + rnd() * bw, amp = 0.5 + rnd() * 2.4, fr = 0.003 + rnd() * 0.01, phs = rnd() * 6.28;
        const dark = rnd() < 0.7, a = 0.05 + rnd() * (dark ? 0.17 : 0.08);
        x.strokeStyle = dark ? 'rgba(52,53,55,' + a + ')' : 'rgba(222,223,224,' + a + ')';
        x.lineWidth = 0.6 + rnd() * (dark ? 1.7 : 1.0);
        y.strokeStyle = dark ? 'rgba(0,0,0,' + Math.min(1, a * 1.6) + ')' : 'rgba(255,255,255,' + a + ')'; y.lineWidth = x.lineWidth;
        x.beginPath(); y.beginPath();
        for (let py = py0; py <= py0 + ph; py += 14) {
          const xx = Math.min(bx + bw - 1, Math.max(bx + 1, gx + Math.sin(py * fr + phs) * amp));
          if (py === py0) { x.moveTo(xx, py); y.moveTo(xx, py); } else { x.lineTo(xx, py); y.lineTo(xx, py); }
        }
        x.stroke(); y.stroke();
      }
      if (rnd() < 0.3) {
        const kx = bx + bw * (0.2 + rnd() * 0.6), ky = py0 + rnd() * ph, kr = 5 + rnd() * 6;
        const gr = x.createRadialGradient(kx, ky, 0, kx, ky, kr * 2); gr.addColorStop(0, 'rgba(68,60,52,0.55)'); gr.addColorStop(1, 'rgba(68,60,52,0)');
        x.fillStyle = gr; x.fillRect(kx - kr * 2, ky - kr * 2, kr * 4, kr * 4);
      }
      x.fillStyle = 'rgba(38,34,30,0.22)'; x.fillRect(bx, py0, 2, ph); x.fillRect(bx + bw - 2, py0, 2, ph);
      y.fillStyle = 'rgba(0,0,0,0.35)'; y.fillRect(bx, py0, 1, ph); y.fillRect(bx + bw - 1, py0, 1, ph);
      v += len;
    }
  }
  for (let i = 0; i < 46; i++) {
    const cx = rnd() * W, cy = rnd() * Hh, r = 40 + rnd() * 170, a = 0.035 + rnd() * 0.05, d = rnd() < 0.5;
    const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, d ? 'rgba(66,62,56,' + a + ')' : 'rgba(205,203,196,' + a + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = ANISO;
  const bump = new THREE.CanvasTexture(h); bump.anisotropy = ANISO;
  return { map, bump };
}
/* 上油的柚木扶手：直紋沿著扶手長邊 */
function railWoodTex(){
  const c = document.createElement('canvas'); c.width = 128; c.height = 1024; const x = c.getContext('2d');
  let s = 777; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  x.fillStyle = '#93623d'; x.fillRect(0, 0, 128, 1024);
  for (let i = 0; i < 70; i++) {
    const gx = rnd() * 128, amp = 0.5 + rnd() * 3, fr = 0.004 + rnd() * 0.012, ph = rnd() * 6.28, dark = rnd() < 0.65;
    x.strokeStyle = dark ? 'rgba(92,56,32,' + (0.12 + rnd() * 0.3) + ')' : 'rgba(190,138,92,' + (0.08 + rnd() * 0.18) + ')';
    x.lineWidth = 0.6 + rnd() * 2.2; x.beginPath();
    for (let py = 0; py <= 1024; py += 16) { const xx = gx + Math.sin(py * fr + ph) * amp; if (!py) x.moveTo(xx, py); else x.lineTo(xx, py); }
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
/* 外牆粉刷（隔間牆、樓板邊）：暖灰、細顆粒、底下一點點水痕 */
function plasterTex(){
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const x = c.getContext('2d');
  let s = 4242; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  x.fillStyle = '#d3ccc1'; x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) { const v = rnd() < 0.5 ? 0 : 255; x.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.03 + rnd() * 0.05) + ')'; x.fillRect(rnd() * 512, rnd() * 512, 1 + rnd() * 2, 1 + rnd() * 2); }
  for (let i = 0; i < 14; i++) { const cx = rnd() * 512, cy = rnd() * 512, r = 30 + rnd() * 110; const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r); gr.addColorStop(0, 'rgba(120,112,100,0.06)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(cx - r, cy - r, 2 * r, 2 * r); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

const M_ALU = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.36, metalness: 0.6 });   // 黑色陽極鋁
if (SLIDING_DOOR) {
  /* 外框（整個牆厚）：兩側立框、上框、下框門檻＋兩條軌道 */
  const xm = lx - WALL_T / 2;
  [-1, 1].forEach(sg => rbox(WALL_T, FW.h + 2 * DOOR_F, DOOR_F, 0.004, M_ALU, xm, FW.yc, FW.z + sg * (FW.w / 2 + DOOR_F / 2)));
  rbox(WALL_T, DOOR_F, FW.w + 2 * DOOR_F, 0.004, M_ALU, xm, FW.top + DOOR_F / 2, FW.z);
  rbox(WALL_T + 0.01, FW.bottom, FW.w + 2 * DOOR_F, 0.003, M_ALU, xm, FW.bottom / 2, FW.z);
  [lx - 0.032, lx - 0.068].forEach(tx => rbox(0.006, 0.008, FW.w, 0.002, M_ALU, tx, FW.bottom + 0.004, FW.z));
  const glassMat = new THREE.MeshBasicMaterial({ map: REF.glassTex || null, color: 0xffffff, transparent: true, opacity: 1, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  REF.slideGlassMat = glassMat;   // 2026/12/16 l 燈條倒影
  function slidePanel(xp, zp, handle){
    const g = new THREE.Group();
    const H = FW.h - 0.004, Wp = PANEL_W, S = 0.022, Rh = 0.026, D = 0.03;   // 2026/12/16：活動片的框收細（立框 0.042 → 0.022、上下橫框 0.05 → 0.026），玻璃面積去補；外框 DOOR_F 不動
    rbox(D, H, S, 0.004, M_ALU, 0, 0, -Wp / 2 + S / 2, g);
    rbox(D, H, S + 0.012, 0.004, M_ALU, 0, 0, Wp / 2 - (S + 0.012) / 2, g);   // 把手那側立框稍寬（0.034），把手釘在它上面
    rbox(D, Rh, Wp - 2 * S, 0.004, M_ALU, 0, H / 2 - Rh / 2, 0, g);
    rbox(D, Rh + 0.01, Wp - 2 * S, 0.004, M_ALU, 0, -H / 2 + (Rh + 0.01) / 2, 0, g);
    const gl = new THREE.Mesh(new THREE.PlaneGeometry(Wp - 2 * S + 0.01, H - 2 * Rh), glassMat);
    gl.rotation.y = Math.PI / 2; gl.renderOrder = 5; g.add(gl);
    if (handle) rbox(0.014, 0.30, 0.02, 0.006, M_ALU, D / 2 + 0.012, 0.95 - FW.yc, Wp / 2 - (S + 0.012) / 2, g);   // 把手：離地 0.95 不變，z 跟著把手側立框中心（不會飄到玻璃上）   // 室內側把手
    g.position.set(xp, FW.yc + 0.002, zp);
    scene.add(g);
    return g;
  }
  REF.doorFixed = slidePanel(lx - 0.068, BACK_CLOSED, false);   // 2026/12/15 y：後片也會滑
  REF.doorPanel = slidePanel(lx - 0.032, SLIDE.closedZ, true);

  /* 扶手燈開關：2026/12/15 zg 換成國際牌星光造型（淡紫電鍍髮絲紋面板＋香檳金左右蹺蹺板按鍵），貼在左牆上朝 +x */
  const rsw = new THREE.Group();
  REF.railSw = createStarlightSwitch();
  REF.railSw.group.position.set(lx, RSW.y, RSW.z); REF.railSw.group.rotation.y = Math.PI / 2;
  rsw.add(REF.railSw.group);
  scene.add(rsw);
  REF.railSwitch = rsw;
}

/* ---- 陽台本體 ---- */
{
  const deckW = lxo - (xR - 0.10), deckL = bz1 - bz0;
  const DT = deckTex(deckW, deckL);
  const M_DECK = new THREE.MeshStandardMaterial({ map: DT.map, bumpMap: DT.bump, bumpScale: 1.0, roughness: 0.88 });
  railGlow(M_DECK, 'deck');
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(deckW, deckL), M_DECK);
  deck.rotation.x = -Math.PI / 2; deck.position.set((lxo + xR - 0.10) / 2, deckY, (bz0 + bz1) / 2);
  deck.receiveShadow = true; scene.add(deck);
  // 木地板外緣的端面（板厚 3.5 公分）
  const M_DECKE = new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 0.92 }); railGlow(M_DECKE, 'deckedge');
  rbox(0.02, 0.035, deckL, 0.004, M_DECKE, xR - 0.11, deckY - 0.0175, (bz0 + bz1) / 2);
  // 樓板（粉刷）＋ 後端隔間牆（陽台盡頭那面牆，從房子外牆一路到欄杆外）
  const ptex = plasterTex();
  const M_PLAS = new THREE.MeshStandardMaterial({ map: ptex, roughness: 0.95 }); railGlow(M_PLAS, 'plaster');
  const slab = new THREE.Mesh(new THREE.BoxGeometry(lx - (xR - 0.15), 0.17, deckL + 0.14), M_PLAS);
  slab.position.set((lx + xR - 0.15) / 2, deckY - 0.035 - 0.085, (bz0 - 0.14 + bz1) / 2); slab.receiveShadow = true; scene.add(slab);
  /* 2026/12/15 x：加融「不要把房間的牆延伸到陽台，陽台不要有牆」：後端那道粉刷隔間牆拿掉，
   * 陽台三個外側（外緣、前後兩端）都開放，只用欄杆圍。樓板邊仍是粉刷。 */

  /* 欄杆（2026/12/15 x 改：加融「欄杆太密了 少少的就好了 那種大根的柱子不要 扶手整圈做橢圓的」）：
   *   沒有 40 公釐方柱；只有細黑鐵直條（16 公釐方），沿牆那一段中心距約 37 公分（整段 12 根，含兩端），
   *   前端短邊 2 根（含靠牆那根）；下橫條、上連接條照舊。扶手是橢圓剖面（66 × 42 公釐），兩端圓頭。 */
  const M_IRON = new THREE.MeshStandardMaterial({ color: 0x1f1e1d, roughness: 0.5, metalness: 0.5 }); railGlow(M_IRON, 'iron');
  const M_RAILW = new THREE.MeshStandardMaterial({ map: railWoodTex(), roughness: 0.46 });
  const yBot = deckY + 0.09;
  const geos = [];
  const bar = (cx, cy, cz, w, hh, d) => { const g = new THREE.BoxGeometry(w, hh, d); g.translate(cx, cy, cz); geos.push(g); };
  function railRun(axis, a0, a1, c, nB, skipFirst){
    const L = a1 - a0, mid = (a0 + a1) / 2;
    const t0 = a0 + 0.03, t1 = a1 - 0.03;
    for (let i = skipFirst ? 1 : 0; i < nB; i++) {
      const t = t0 + (t1 - t0) * i / (nB - 1);
      if (axis === 'z') bar(c, (deckY + yUnder) / 2, t, 0.016, yUnder - deckY, 0.016);
      else bar(t, (deckY + yUnder) / 2, c, 0.016, yUnder - deckY, 0.016);
    }
    if (axis === 'z') { bar(c, yBot, mid, 0.04, 0.012, L - 0.06); bar(c, yUnder - 0.01, mid, 0.012, 0.02, L - 0.06); }
    else { bar(mid, yBot, c, L - 0.06, 0.012, 0.04); bar(mid, yUnder - 0.01, c, L - 0.06, 0.02, 0.012); }
  }
  railRun('z', bz0, bz1 - 0.02, xR, Math.max(3, Math.round((bz1 - bz0) / 0.74) + 1), false);   // 2026/12/16：直條減半（約 0.74 公尺一根）                              // 沿牆那一長段（後端貼隔間牆）
  railRun('x', xR + RAIL_W / 2, lxo, bz1 - 0.02 - RAIL_W / 2, 3, true);      // 前端短邊（轉角那根跟長段共用），約 37 公分一根
  railRun('x', xR + RAIL_W / 2, lxo, bz0 + 0.02 + RAIL_W / 2, 3, true);      // 後端短邊（原本隔間牆的位置），一樣用欄杆圍起來
  const m = new THREE.Mesh(mergeGeometries(geos), M_IRON); m.castShadow = true; m.receiveShadow = true; scene.add(m);
  /* 橢圓剖面扶手：剖面在 x-y（寬 RAIL_W、高 RAIL_T），沿長邊擠出，兩端用半顆橢球收成圓頭。頂面 yTop = 1.10（離陽台地板） */
  function ovalRail(axis, a0, a1, c){
    const L = a1 - a0, mid = (a0 + a1) / 2, hw = RAIL_W / 2, hh = RAIL_T / 2, yc = yTop - hh;
    const sh = new THREE.Shape(); sh.absellipse(0, 0, hw, hh, 0, Math.PI * 2, false, 0);
    const g = new THREE.ExtrudeGeometry(sh, { depth: L, bevelEnabled: false, curveSegments: 24, steps: 1 });
    g.translate(0, 0, -L / 2);                       // 剖面 x = 寬、y = 高，擠出方向 +z
    const parts = [g];
    [-1, 1].forEach(sg => { const e = new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      e.rotateX(sg * Math.PI / 2); e.scale(hw, hh, hw); e.translate(0, 0, sg * L / 2); parts.push(e.toNonIndexed()); });
    const geo = mergeGeometries(parts.map(p => p.index ? p.toNonIndexed() : p));
    geo.computeVertexNormals();
    const p = geo.attributes.position, uv = geo.attributes.uv;   // 木紋沿扶手長邊
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 0.12 + p.getY(i) / 0.12, p.getZ(i) / 1.3);
    uv.needsUpdate = true;
    if (axis === 'x') geo.rotateY(Math.PI / 2);
    const hr = new THREE.Mesh(geo, M_RAILW);
    hr.position.set(axis === 'z' ? c : mid, yc, axis === 'z' ? mid : c);
    hr.castShadow = true; hr.receiveShadow = true; scene.add(hr);
  }
  ovalRail('z', bz0, bz1 - 0.02, xR);
  ovalRail('x', xR + RAIL_W / 2, lxo, bz1 - 0.02 - RAIL_W / 2);
  ovalRail('x', xR + RAIL_W / 2, lxo, bz0 + 0.02 + RAIL_W / 2);   // 2026/12/15 x 後端扶手
  /* 2026/12/27 陽台積雪第三版（本機，尚未上線）：
   * 改用高度場 + Three.js 內建 ImprovedNoise，四周靠牆角、欄杆底下、角落與欄杆柱腳堆高，
   * 往中間變薄並有大小不一的起伏雪堆，部分露出木地板。扶手與下橫桿雪條有粗有細、斷斷續續。
   * 貼圖使用 ambientCG Snow010A（CC0，1K Color/NormalGL/Roughness），保留冷白受光、晚上變暗、不自發光。
   * ?snow=0 時不加。 */
  {   // 2026/12/27 天氣切換：積雪一律建好，晴天時只是藏起來（visible=false），之後可以即時切換
    const texLoader = new THREE.TextureLoader();
    const prepSnowTex = (url, isColor) => {
      const t = texLoader.load(url, () => { t.needsUpdate = true; window.__requestRender?.(4); });
      t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const snowAlb = prepSnowTex('assets/room/outside/snow-albedo.jpg', true);
    const snowNrm = prepSnowTex('assets/room/outside/snow-normal.jpg', false);
    const snowRgh = prepSnowTex('assets/room/outside/snow-rough.jpg', false);
    const snowMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: snowAlb,
      normalMap: snowNrm,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: snowRgh,
      roughness: 0.92,
      metalness: 0.0,
      vertexColors: true,
    });
    /* 暖陽與暖燈會把白雪染成米色。把照到雪上的光改成以亮度為準的冷白，亮度仍跟著光走，晚上會暗，不加自發光。 */
    snowMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      {
        vec3 lit = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
        float lum = dot(lit, vec3(0.2126, 0.7152, 0.0722));
        vec3 cool = vec3(0.88, 0.94, 1.05) * lum;
        reflectedLight.directDiffuse = cool;
        reflectedLight.indirectDiffuse = vec3(0.0);
        vec3 spec = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
        float sl = dot(spec, vec3(0.2126, 0.7152, 0.0722));
        reflectedLight.directSpecular = vec3(0.92, 0.96, 1.04) * sl;
        reflectedLight.indirectSpecular = vec3(0.0);
      }`);
    };
    snowMat.customProgramCacheKey = () => 'balconySnowCool3';

    const perlin = new ImprovedNoise();
    const fbm = (x, z, seed = 0) =>
      0.56 * perlin.noise(x, seed, z) +
      0.27 * perlin.noise(x * 2.13 + 11.7, seed + 3.1, z * 2.13 - 7.3) +
      0.13 * perlin.noise(x * 4.41 - 5.2, seed + 7.4, z * 4.41 + 13.8) +
      0.04 * perlin.noise(x * 8.9 + 2.9, seed + 12.2, z * 8.9 - 4.1);
    const smoothstep = (e0, e1, x) => {
      const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    };

    // 收集欄杆直條腳座標，方便在柱腳額外堆雪
    const posts = [];
    {
      const nLong = Math.max(3, Math.round((bz1 - bz0) / 0.74) + 1);
      const t0 = bz0 + 0.03, t1 = (bz1 - 0.02) - 0.03;
      for (let i = 0; i < nLong; i++) posts.push([xR, t0 + (t1 - t0) * i / (nLong - 1)]);
      const sx0 = xR + RAIL_W / 2 + 0.03, sx1 = lxo - 0.03;
      for (const zc of [bz1 - 0.02 - RAIL_W / 2, bz0 + 0.02 + RAIL_W / 2]) {
        for (let i = 1; i < 3; i++) posts.push([sx0 + (sx1 - sx0) * i / 2, zc]);
      }
    }

    let totalSnowTris = 0;
    // ---- 地板堆雪高度場（四周厚、中間薄且部分露木板）----
    {
      const x0 = xR - 0.085, x1 = lxo - 0.004, z0 = bz0 + 0.004, z1 = bz1 - 0.004;
      const nx = 48, nz = 132;
      const uvScale = 0.85;
      const rawH = new Float32Array((nx + 1) * (nz + 1));
      const yArr = new Float32Array((nx + 1) * (nz + 1));
      const pos = [], uvs = [], cols = [], idx = [];
      const vid = (i, j) => j * (nx + 1) + i;
      const corners = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]];

      const sampleRawH = (u, v) => {
        const wu = u + 0.16 * fbm(u * 1.15, v * 1.15, 2.3);
        const wv = v + 0.16 * fbm(u * 1.15 + 7.1, v * 1.15 - 4.9, 5.7);
        const dWall = Math.max(0, x1 - u + 0.10 * fbm(u * 1.8, v * 1.15, 1.1));
        const dRail = Math.max(0, u - x0 + 0.10 * fbm(u * 1.8, v * 1.25, 3.7));
        const dZ0 = Math.max(0, v - z0 + 0.10 * fbm(u * 1.35, v * 1.8, 6.2));
        const dZ1 = Math.max(0, z1 - v + 0.10 * fbm(u * 1.35, v * 1.8, 8.9));

        const mWall = 0.48 + 1.05 * THREE.MathUtils.clamp(fbm(u * 0.9, v * 0.85, 10.4) + 0.55, 0, 1.35);
        const mRail = 0.38 + 1.12 * THREE.MathUtils.clamp(fbm(u * 1.1, v * 0.95, 14.1) + 0.52, 0, 1.35);
        const mZ0 = 0.45 + 1.00 * THREE.MathUtils.clamp(fbm(u * 1.15, v * 1.0, 17.6) + 0.55, 0, 1.35);
        const mZ1 = 0.45 + 1.00 * THREE.MathUtils.clamp(fbm(u * 1.15, v * 1.0, 21.2) + 0.55, 0, 1.35);

        const bWall = 0.098 * mWall * Math.exp(-Math.pow(dWall / 0.33, 1.35));
        const bRail = 0.068 * mRail * Math.exp(-Math.pow(dRail / 0.29, 1.35));
        const bZ0 = 0.072 * mZ0 * Math.exp(-Math.pow(dZ0 / 0.33, 1.35));
        const bZ1 = 0.072 * mZ1 * Math.exp(-Math.pow(dZ1 / 0.33, 1.35));
        const bank = Math.max(bWall, bRail, bZ0, bZ1) + 0.06 * (bWall + bRail + bZ0 + bZ1);

        let cornerBoost = 0;
        for (const [cx, cz] of corners) {
          const dd = (u - cx) * (u - cx) + (v - cz) * (v - cz);
          const cw = 0.85 + 0.35 * fbm(cx * 2.3 + u * 0.7, cz * 2.3 + v * 0.7, 25.4);
          cornerBoost += 0.052 * cw * Math.exp(-dd / (0.40 * 0.40));
        }

        let postBoost = 0;
        for (const [px, pz] of posts) {
          const dd = (u - px) * (u - px) + (v - pz) * (v - pz);
          if (dd < 0.09) postBoost += 0.036 * Math.exp(-dd / (0.13 * 0.13));
        }

        // 中間區薄雪＋不規則露出木板，有大有小的小雪堆
        const nBig = fbm(wu * 1.45, wv * 1.30, 31.5);
        const nMed = fbm(wu * 3.10, wv * 2.85, 37.2);
        const nFine = fbm(wu * 6.20, wv * 6.20, 44.0);
        const mid = -0.002 + 0.068 * nBig + 0.028 * nMed + 0.008 * nFine;
        // 靠最邊緣（牆/欄杆內側 12 公分內）壓住不要被負雜訊挖空
        const edgeDist = Math.min(x1 - u, u - x0, v - z0, z1 - v);
        const edgeKeep = 1 - smoothstep(0.05, 0.24, edgeDist);
        return bank + cornerBoost + postBoost + mid * (1 - 0.65 * edgeKeep) + 0.035 * edgeKeep;
      };

      const tmpCol = new THREE.Color();
      for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
        const k = vid(i, j);
        const u = x0 + (x1 - x0) * i / nx;
        const v = z0 + (z1 - z0) * j / nz;
        const h = sampleRawH(u, v);
        rawH[k] = h;
        // 門檻過渡：厚度 <= 0.003 的地方壓到木板下，露出的邊緣圓潤無 z-fighting
        let y;
        if (h <= 0.000) y = deckY - 0.009;
        else {
          const lip = smoothstep(0.000, 0.036, h);
          y = deckY + THREE.MathUtils.lerp(-0.005, h + 0.003, lip);
        }
        yArr[k] = y;
        pos.push(u, y, v);
        uvs.push(u / uvScale, v / uvScale);
        // 頂點色只做極細微的冷調 AO（邊緣與薄處略偏冷灰藍，雪堆頂部乾淨亮白）
        const aoH = smoothstep(0.005, 0.095, h);
        const wallAO = 1 - 0.06 * Math.exp(-Math.max(0, x1 - u) / 0.14);
        const shade = (0.85 + 0.15 * aoH) * wallAO;
        tmpCol.setRGB(shade * 0.94, shade * 0.97, Math.min(1, shade * 1.02));
        cols.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }

      const cutY = deckY - 0.002;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const a = vid(i, j), b = vid(i + 1, j), c = vid(i, j + 1), d = vid(i + 1, j + 1);
        if (yArr[a] > cutY || yArr[b] > cutY || yArr[c] > cutY) idx.push(a, c, b);
        if (yArr[b] > cutY || yArr[c] > cutY || yArr[d] > cutY) idx.push(b, c, d);
      }

      // 四周外緣補一圈薄裙邊到木板頂面，避免低角度看到雪片底下的空隙
      const addSkirt = (i0, j0, i1, j1) => {
        const k0 = vid(i0, j0), k1 = vid(i1, j1);
        if (yArr[k0] <= deckY + 0.001 && yArr[k1] <= deckY + 0.001) return;
        const p0x = pos[k0 * 3], p0y = Math.max(deckY, yArr[k0]), p0z = pos[k0 * 3 + 2];
        const p1x = pos[k1 * 3], p1y = Math.max(deckY, yArr[k1]), p1z = pos[k1 * 3 + 2];
        const base = pos.length / 3;
        pos.push(p0x, p0y, p0z, p1x, p1y, p1z, p0x, deckY - 0.001, p0z, p1x, deckY - 0.001, p1z);
        uvs.push(p0x / uvScale, p0z / uvScale, p1x / uvScale, p1z / uvScale, p0x / uvScale, p0z / uvScale, p1x / uvScale, p1z / uvScale);
        for (let s = 0; s < 4; s++) cols.push(0.84, 0.89, 0.96);
        idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      };
      for (let i = 0; i < nx; i++) { addSkirt(i, 0, i + 1, 0); addSkirt(i + 1, nz, i, nz); }
      for (let j = 0; j < nz; j++) { addSkirt(0, j + 1, 0, j); addSkirt(nx, j, nx, j + 1); }

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      totalSnowTris += idx.length / 3;
      const m = new THREE.Mesh(g, snowMat);
      m.receiveShadow = false; m.castShadow = false; m.name = 'balconySnowDeck';
      scene.add(m);
    }

    // ---- 扶手雪條（有粗有細、斷斷續續，露出木扶手）----
    const railSnow = (axis, a0, a1, c, seed) => {
      const hw = RAIL_W / 2, hh = RAIL_T / 2, yc = yTop - hh;
      const L = a1 - a0, nL = Math.max(12, Math.round(L / 0.05)), nT = 10;
      const pos = [], uvs = [], cols = [], idx = [];
      const railTop = (px) => {
        const q = Math.min(1, Math.abs(px) / hw);
        return yc + hh * Math.sqrt(Math.max(0, 1 - q * q));
      };
      const alive = new Uint8Array(nL + 1);
      for (let k = 0; k <= nL; k++) {
        const t = a0 + L * k / nL;
        const maskN = perlin.noise(t * 2.05, seed, 1.7) + 0.42 * perlin.noise(t * 5.2, seed + 4.2, 3.1);
        const cov = smoothstep(-0.04, 0.22, maskN);
        const endFade = Math.min(1, (t - a0) / 0.06, (a1 - t) / 0.06);
        const thickN = THREE.MathUtils.clamp(0.75 + 0.85 * perlin.noise(t * 3.8, seed + 9.3, 6.4), 0.25, 1.35);
        const halfW = (hw * 0.60 + hw * 0.56 * cov * Math.min(1.0, thickN)) * (0.65 + 0.35 * endFade);
        const lean = 0.005 * perlin.noise(t * 3.1, seed + 13.7, 2.2);
        const maxH = 0.040 * cov * endFade * thickN;
        alive[k] = maxH > 0.003 ? 1 : 0;
        for (let q = 0; q <= nT; q++) {
          const f = q / nT * 2 - 1;
          const px = lean + f * halfW;
          const dome = Math.sqrt(Math.max(0, 1 - f * f));
          const micro = 0.85 + 0.30 * perlin.noise(t * 9.5, f * 2.1, seed + 18.0);
          const yb = Math.abs(px) <= hw ? railTop(px) : yTop - 0.012;
          const yt = yb - 0.002 + maxH * dome * micro;
          const wx = axis === 'z' ? c + px : t;
          const wz = axis === 'z' ? t : c + px;
          pos.push(wx, yt, wz);
          uvs.push((f * halfW) / 0.45, t / 0.45);
          const s = 0.88 + 0.12 * dome;
          cols.push(s * 0.95, s * 0.98, Math.min(1, s * 1.02));
        }
      }
      const stride = nT + 1;
      for (let k = 0; k < nL; k++) {
        if (!alive[k] && !alive[k + 1]) continue;
        for (let q = 0; q < nT; q++) {
          const a = k * stride + q, b = a + 1, cc = a + stride, d = cc + 1;
          idx.push(a, cc, b, b, cc, d);
        }
      }
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      totalSnowTris += idx.length / 3;
      const m = new THREE.Mesh(g, snowMat);
      m.receiveShadow = true; m.castShadow = false; m.name = 'balconySnowRail';
      scene.add(m);
    };
    railSnow('z', bz0, bz1 - 0.02, xR, 3.1);
    railSnow('x', xR + RAIL_W / 2, lxo, bz1 - 0.02 - RAIL_W / 2, 11.7);
    railSnow('x', xR + RAIL_W / 2, lxo, bz0 + 0.02 + RAIL_W / 2, 19.4);

    // ---- 下橫桿頂面斷續小雪條 ----
    const barSnow = (axis, a0, a1, c, seed) => {
      const L = a1 - a0, nL = Math.max(10, Math.round(L / 0.08)), nT = 6;
      const pos = [], uvs = [], cols = [], idx = [];
      const yb = yBot + 0.005;
      const alive = new Uint8Array(nL + 1);
      for (let k = 0; k <= nL; k++) {
        const t = a0 + 0.03 + (L - 0.06) * k / nL;
        const maskN = perlin.noise(t * 2.5, seed, 4.1) + 0.4 * perlin.noise(t * 6.0, seed + 2.7, 7.3);
        const cov = smoothstep(-0.02, 0.24, maskN);
        const hw = 0.014 + 0.011 * cov;
        const maxH = 0.022 * cov * (0.7 + 0.6 * Math.max(0, perlin.noise(t * 4.5, seed + 8.1, 2.5)));
        alive[k] = maxH > 0.0025 ? 1 : 0;
        for (let q = 0; q <= nT; q++) {
          const f = q / nT * 2 - 1;
          const px = f * hw;
          const dome = Math.sqrt(Math.max(0, 1 - f * f));
          const yt = yb + maxH * dome;
          const wx = axis === 'z' ? c + px : t;
          const wz = axis === 'z' ? t : c + px;
          pos.push(wx, yt, wz);
          uvs.push(px / 0.35, t / 0.35);
          cols.push(0.90, 0.94, 0.99);
        }
      }
      const stride = nT + 1;
      for (let k = 0; k < nL; k++) {
        if (!alive[k] && !alive[k + 1]) continue;
        for (let q = 0; q < nT; q++) {
          const a = k * stride + q, b = a + 1, cc = a + stride, d = cc + 1;
          idx.push(a, cc, b, b, cc, d);
        }
      }
      if (!idx.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      totalSnowTris += idx.length / 3;
      const m = new THREE.Mesh(g, snowMat);
      m.receiveShadow = true; m.castShadow = false; m.name = 'balconySnowBar';
      scene.add(m);
    };
    barSnow('z', bz0, bz1 - 0.02, xR, 27.3);
    barSnow('x', xR + RAIL_W / 2, lxo, bz1 - 0.02 - RAIL_W / 2, 33.8);
    barSnow('x', xR + RAIL_W / 2, lxo, bz0 + 0.02 + RAIL_W / 2, 41.2);
    window.__snowTris = totalSnowTris;
    SNOW_MESHES = scene.children.filter(o => /^balconySnow/.test(o.name || ''));
    for (const m of SNOW_MESHES) m.visible = SNOW_VIEW;
  }
}

/* 右墙（镜头这侧，只露一条，负责"关起门来"的边界） */
wallBox(0.1, ROOM.h, ROOM.d, ROOM.w/2 + 0.05, ROOM.h/2, ZC, M.wallB);

/* 2026/12/15 ze：天花板。原本房間根本沒有天花板（只有頂角線），從牆上鏡頭在房間外面或斜角看，牆頂以上直接看到窗外風景和背景。
 * 補一塊蓋滿整間房間的天花板（含三面牆的牆厚：左／右牆外緣 ±(ROOM.w/2+0.1)，後牆外緣 dz−0.1，前緣 Z_FRONT），底面在層高 ROOM.h。
 * 雙面材質（從下往上看得到底面，從外往上也看得到頂面），不投影（不然會擋住從落地窗進來的陽光，房間變暗），也不加 wallSide 標記，所以不會跟著牆淡出。 */
{
  const cx0 = -ROOM.w/2 - 0.1, cx1 = ROOM.w/2 + 0.1, cz0 = dz - 0.1, cz1 = Z_FRONT + 0.1, ct = 0.06;   // 2026/12/16：蓋到前牆外面
  const mat = M.wallB.clone(); mat.side = THREE.DoubleSide;
  const ceil = new THREE.Mesh(new THREE.BoxGeometry(cx1 - cx0, ct, cz1 - cz0), mat);
  ceil.position.set((cx0 + cx1)/2, ROOM.h + ct/2, (cz0 + cz1)/2);
  ceil.castShadow = true; ceil.receiveShadow = true;   // 2026/12/15 zf：天花板也要擋光（原本 false，陽光從上面漏進來）；落地窗的光是從側面窗洞進來，不會被天花板擋住
  ceil.name = 'ceiling';
  scene.add(ceil);
}   // 2026/12/15 t：側牆中心跟著房間中心

/* 踢脚线 + 顶角线 */
{
  const sk = (w, d, x, z) => rbox(w, 0.07, d, 0.012, M.trim, x, 0.035, z);
  sk(ROOM.w, 0.03, 0, dz + 0.015);
  if (!FLOOR_WINDOW) sk(0.03, ROOM.d, lx + 0.015, 0);
  else {   // 落地窗：左牆踢腳線在窗洞處斷開
    const a0 = dz, a1 = FW.z0, b0 = FW.z1, b1 = Z_FRONT;
    if (a1 - a0 > 0.01) sk(0.03, a1 - a0, lx + 0.015, (a0 + a1)/2);
    if (b1 - b0 > 0.01) sk(0.03, b1 - b0, lx + 0.015, (b0 + b1)/2);
  }
  const cr = (w, d, x, z) => rbox(w, 0.05, d, 0.014, M.trim, x, ROOM.h - 0.025, z);
  cr(ROOM.w, 0.06, 0, dz + 0.03);
  cr(0.06, ROOM.d, lx + 0.03, ZC);
  /* 2026/12/16：前牆內面的踢腳線和頂角線，跟前牆一起淡出 */
  const fs = sk(ROOM.w, 0.03, 0, Z_FRONT - 0.015), fc = cr(ROOM.w, 0.06, 0, Z_FRONT - 0.03);
  [fs, fc].forEach(m => { if (m && m.isMesh) m.userData.wallSide = 'F'; });
  /* 2026/12/16 l：加融「右牆補一條踢腳板讓四面一致」（燈條要躺在上面）。跟右牆一起淡出。衣櫃頂冠離牆剛好 3 公分，踢腳板塞得進去。 */
  const rsb = sk(0.03, ROOM.d, ROOM.w/2 - 0.015, ZC);
  if (rsb && rsb.isMesh) rsb.userData.wallSide = 'R';
}

/* 2026/12/16 l：地板一圈 RGB 燈條（js/room/ledstrip.mjs，著色器藏光）。燈條中心線：踢腳板頂面、離牆 0.026、y 0.072。
 * 斷點：大門（門框外再留 2 公分）、落地拉門（框外 3 公分）、衣櫃（櫃底是封閉的底踢腳，不透光，所以衣櫃背後和底下都不放）。 */
const STRIP = (() => {
  const o = 0.026, xl = lx + o, xr = ROOM.w/2 - o, zb = dz + o, zf = Z_FRONT - o;
  const d0 = DOOR.x - DOOR.w/2 - 0.0465 - 0.02, d1 = DOOR.x + DOOR.w/2 + 0.0465 + 0.02;
  const wl = WARD.x - (WARD.w + 0.045)/2 - 0.02, wf = dz + 0.03 + WARD.d + 0.02 + 0.02;
  const segs = [
    [xl, zb, d0, zb, 0, 1],                                    // B1 後牆左半（從床頭板後面穿過）
    [d1, zb, wl, zb, 0, 1],                                    // B2 後牆右半，停在衣櫃左邊
    [xr, wf, xr, zf, -1, 0],                                   // R 右牆（新補的踢腳板），衣櫃前緣到前牆，從桌子後面 0.12 的縫通過
    [xr, zf, xl, zf, 0, -1],                                   // F 前牆（鏡頭那面，平常看不到牆，但光照得到地板和家具）
    [xl, zf, xl, FLOOR_WINDOW ? FW.z1 + 0.03 : zb, 1, 0],      // L2 左牆前半，到拉門前框
    [xl, FLOOR_WINDOW ? FW.z0 - 0.03 : zb, xl, zb, 1, 0],      // L1 左牆後半
  ];
  return createStrip({ THREE, scene, getState: () => state, DAY, segs, room: { hx: ROOM.w/2 + 0.02, z0: dz - 0.02, z1: Z_FRONT + 0.02, h: ROOM.h + 0.05 } });
})();
if (REF.slideGlassMat) STRIP.patchReflect(REF.slideGlassMat, 'glass');

/* ---------------- 家具（尺寸没动，一个数都没改） ---------------- */
const FURN = [];
function reg(g, name, hint, spot, face, action){
  g.userData = { name, hint, spot, face, action };
  FURN.push(g);
  return g;
}
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ---- 小工具：布偶 ----
   米塔房间里最"活"的东西不是家具，是散落的布偶。
   一个球体 + 两只耳朵 + 两点眼睛，成本极低，气质全靠它 */
function plush(mat, earMat, sc, x, y, z, parent, faceZ){
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.055 * sc, 20, 14), mat);
  body.scale.set(1, .88, .9); body.position.y = 0.05 * sc;
  body.castShadow = true; g.add(body);
  [-1, 1].forEach(sg => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.024 * sc, 12, 10), earMat);
    ear.scale.set(.8, 1.25, .55);
    ear.position.set(sg * 0.038 * sc, 0.098 * sc, 0);
    ear.rotation.z = sg * 0.34; ear.castShadow = true; g.add(ear);
  });
  [-1, 1].forEach(sg => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.007 * sc, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0x3a2f2a, roughness: .5 }));
    eye.position.set(sg * 0.021 * sc, 0.058 * sc, (faceZ ?? 0.048) * sc);
    g.add(eye);
  });
  g.position.set(x, y, z);
  (parent || scene).add(g);
  return g;
}

/* ---- 床：白漆床架 + 灰粉软包床头 + 米白床品 ---- */
{
  const g = new THREE.Group();
  const fh = 0.13;
  // 床架：白漆，四角小圆脚（不是一整块木头，脚一有，影子就分层）
  rbox(BED.w, fh, BED.l, 0.028, M.paint, 0, fh/2 + 0.02, 0, g);
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx, sz]) =>
    cyl(0.026, 0.020, 0.05, M.paintS, sx * (BED.w/2 - 0.07), 0.025, sz * (BED.l/2 - 0.09), g, 12));
  rbox(BED.w - 0.04, 0.15, BED.l - 0.04, 0.05, M.sheet, 0, 0.235, 0, g);   // 床垫 → 顶面 0.31

  // 床头：灰粉软包 + 白漆外框 + 四颗黄铜扣（软包感全靠这几颗扣子）
  const hb = new THREE.Group();
  rbox(BED.w + 0.02, 0.46, 0.05, 0.03, M.paint, 0, 0.23, 0, hb);
  rbox(BED.w - 0.06, 0.38, 0.028, 0.05, M.rose, 0, 0.235, 0.028, hb);
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx, sy]) => {
    const bt = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), M.brass);
    bt.position.set(sx * (BED.w/2 - 0.11), 0.235 + sy * 0.11, 0.05);
    hb.add(bt);
  });
  hb.position.set(0, 0.10, -BED.l/2 + 0.045);
  g.add(hb);

  // 床尾横档：细一点，别做成第二块床头板
  rbox(BED.w - 0.02, 0.12, 0.04, 0.016, M.paint, 0, 0.20, BED.l/2 - 0.02, g);

  /* 2026/12/15 p：床上重新排（雙人床 1.24 × 1.775，加融要東西不要疊在一起）。
   * 被子蓋住床的下半段（從中間偏床頭一點到床尾），白翻邊在被子靠床頭那一側；
   * 兩個一樣的白枕頭並排靠床頭，一人一個；布偶坐在床頭左邊角落、枕頭旁邊，不疊在枕頭上。
   * 她躺下時身體在床的中線（x=0），頭在枕頭附近，布偶在左邊角落離中線約 0.49，不會被壓到。 */
  rbox(BED.w - 0.05, 0.075, 0.80, 0.035, M.rose, 0, 0.345, BED.l/2 - 0.42, g);
  rbox(BED.w - 0.09, 0.022, 0.11, 0.01, M.paint, 0, 0.392, BED.l/2 - 0.86, g);   // 白翻边

  rbox(0.46, 0.10, 0.26, 0.05, M.paint, -0.27, 0.355, -BED.l/2 + 0.21, g);
  rbox(0.46, 0.10, 0.26, 0.05, M.paint,  0.27, 0.355, -BED.l/2 + 0.21, g);
  plush(M.plush, M.rose, 1.05, -0.49, 0.305, -BED.l/2 + 0.50, g, 0.05);

  g.position.set(BED.x, 0, BED.z);
  scene.add(g);
  softShadow(BED.w + 0.5, BED.l + 0.5, BED.x, BED.z, .82);
  reg(g, '床', '点一下躺上去', V3(BED.x, 0, BED.z + BED.l/2 + 0.34), 0, 'lie');
}


/* ---- 2026/12/16 i 床頭左邊牆角：白色大理石扇形檯面（加融：「枕頭旁邊的高度增加一個扇形檯面，下面完全沒有東西」「白色大理石的」）----
 * 四分之一圓，直角塞進左牆和後牆的交角（lx, dz），圓弧朝房間，半徑 BEDSIDE.r。下面全空、沒有腳沒有櫃：暗鐵件藏在牆裡，不畫。
 * 檯面靠弧邊挖一道淺手機槽（上層薄板挖弧形孔、下層當槽底），手機斜靠在槽裡、背面朝牆角。 */
{
  const BS = BEDSIDE, R = BS.r, B = BS.bevel, T = BS.t, GD = BS.groove.depth;
  const CX = lx, CZ = dz;
  // 白色大理石：暖白底、淡灰雲霧、幾條淡灰細紋帶分岔，細顆粒；拋光但不鏡面
  const marbleTex = cvsTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#f1efeb'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 60 + Math.random() * 190;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = Math.random() < 0.55;
      gr.addColorStop(0, dark ? 'rgba(176,176,180,.10)' : 'rgba(255,255,253,.16)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    const vein = (x, y, ang, len, wd, al, depth) => {
      let px = x, py = y, a = ang;
      g.strokeStyle = 'rgba(128,130,136,' + al.toFixed(3) + ')';
      g.lineWidth = wd; g.lineCap = 'round';
      g.beginPath(); g.moveTo(px, py);
      const steps = 14, seg = len / steps;
      for (let i = 0; i < steps; i++) {
        a += (Math.random() - 0.5) * 0.55;
        const nx = px + Math.cos(a) * seg, ny = py + Math.sin(a) * seg;
        g.quadraticCurveTo(px + Math.cos(a + 0.3) * seg * 0.5, py + Math.sin(a - 0.3) * seg * 0.5, nx, ny);
        if (depth < 2 && Math.random() < 0.22) vein(nx, ny, a + (Math.random() < 0.5 ? 0.8 : -0.8), len * 0.35, wd * 0.55, al * 0.6, depth + 1);
        px = nx; py = ny;
      }
      g.stroke();
      // 紋路旁的淡暈
      g.strokeStyle = 'rgba(160,162,168,' + (al * 0.25).toFixed(3) + ')'; g.lineWidth = wd * 4; g.stroke();
    };
    for (let i = 0; i < 7; i++) vein(Math.random() * w, Math.random() * h, Math.random() * Math.PI * 2, 380 + Math.random() * 520, 1.2 + Math.random() * 1.6, 0.20 + Math.random() * 0.16, 0);
    for (let i = 0; i < 14; i++) vein(Math.random() * w, Math.random() * h, Math.random() * Math.PI * 2, 120 + Math.random() * 220, 0.6 + Math.random() * 0.6, 0.10 + Math.random() * 0.10, 1);
    for (let i = 0; i < 9000; i++) {
      const v = Math.random() < 0.5 ? 120 : 255;
      g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (Math.random() * 0.05).toFixed(3) + ')';
      g.fillRect(Math.random() * w, Math.random() * h, 1.2, 1.2);
    }
  });
  const marble = new THREE.MeshPhysicalMaterial({ map: marbleTex, roughness: 0.30, metalness: 0.0, clearcoat: 0.45, clearcoatRoughness: 0.18 });
  const marbleSide = marble;   // 同一塊石頭，側面也吃同一張紋理

  // 扇形輪廓（局部：牆角在原點，+x 沿後牆往右，+y 沿左牆往房間）
  const E = 0.006;   // 往牆裡多塞一點，不留縫
  const mir = (sh) => {   // 輪廓 y 取負：配合 rotateX(-90°)，形狀 +y 才會落在世界 +z，而且不翻面、法線正確
    const pts = sh.getPoints(160).map(p => new THREE.Vector2(p.x, -p.y));
    const out = new THREE.Shape(pts);
    for (const h of sh.holes) out.holes.push(new THREE.Path(h.getPoints(120).map(p => new THREE.Vector2(p.x, -p.y))));
    return out;
  };
  const sector = () => {
    const s = new THREE.Shape();
    s.moveTo(-E, -E); s.lineTo(R, -E); s.lineTo(R, 0);
    s.absarc(0, 0, R, 0, Math.PI / 2, false);
    s.lineTo(-E, R); s.lineTo(-E, -E);
    return s;
  };
  const place = (geo, yBottom) => {
    geo.rotateX(-Math.PI / 2);           // 形狀 +y → 世界 -z，所以輪廓的 y 先取負（下面鏡像）；擠出往上（+y），頂面法線朝上
    geo.translate(0, yBottom, 0);
    const p = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 0.62 + 0.13, p.getZ(i) / 0.62 + 0.37);   // 紋理一張約 0.62，紋路大小像真石板
    uv.needsUpdate = true;
    const m = new THREE.Mesh(geo, marbleSide);
    m.position.set(CX, 0, CZ);
    m.castShadow = true; m.receiveShadow = true;   // 2026/12/16 j：加融看到底下像在發光，同意改回照實收陰影（檯面在暗角裡就照實變暗）
    scene.add(m);
    return m;
  };
  const bev = { bevelEnabled: true, bevelThickness: B, bevelSize: B, bevelSegments: 3, curveSegments: 40 };
  // 下層：槽底以下整塊
  const lowerH = T - GD;
  place(new THREE.ExtrudeGeometry(mir(sector()), { depth: lowerH - 2 * B, ...bev }), BS.top - T + B);
  // 上層：薄板挖弧形手機槽
  const top = sector();
  const G = BS.groove, ro = G.rc + G.w / 2, ri = G.rc - G.w / 2, cap = G.w / 2;
  const P = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  const hole = new THREE.Path();
  hole.moveTo(...P(ro, G.a0));
  hole.absarc(0, 0, ro, G.a0, G.a1, false);
  const [ex, ey] = P(G.rc, G.a1);
  hole.absarc(ex, ey, cap, G.a1, G.a1 + Math.PI, false);          // 尾端圓頭
  hole.absarc(0, 0, ri, G.a1, G.a0, true);
  const [sx, sy] = P(G.rc, G.a0);
  hole.absarc(sx, sy, cap, G.a0 + Math.PI, G.a0 + 2 * Math.PI, false);   // 起端圓頭
  top.holes.push(hole);
  const tb = 0.0012;
  place(new THREE.ExtrudeGeometry(mir(top), { depth: GD - 2 * tb, bevelEnabled: true, bevelThickness: tb, bevelSize: tb, bevelSegments: 2, curveSegments: 40 }), BS.top - GD + tb);

  // 手機停放點「床邊」：在槽中央，手機背面朝牆角（局部 +z 指向牆角）
  const spot = new THREE.Group(); spot.name = 'bedsidePhoneSpot';
  const pr = G.rc - G.w / 2 + 0.002;
  spot.position.set(CX + pr * Math.SQRT1_2, BS.top - GD, CZ + pr * Math.SQRT1_2);
  spot.rotation.y = Math.PI + Math.PI / 4;    // 局部 +z 朝牆角（-x, -z）
  scene.add(spot);

  // 影子：地上一塊淡淡的扇形落影（偏離牆角一點），牆角兩面牆在檯面下緣各一條接觸暗影，看起來是浮著但有重量
  const fanGeo = (r, a0 = 0, a1 = Math.PI / 2) => { const s = new THREE.Shape(); s.moveTo(0, 0); s.absarc(0, 0, r, a0, a1, false); s.lineTo(0, 0); const g = new THREE.ShapeGeometry(s, 32); g.rotateX(Math.PI / 2); return g; };
  const floorSh = new THREE.Mesh(fanGeo(R + 0.10), new THREE.MeshBasicMaterial({ color: 0x3a2616, transparent: true, opacity: 0.16, depthWrite: false }));
  floorSh.position.set(CX + 0.03, 0.0065, CZ + 0.03); floorSh.renderOrder = 1; scene.add(floorSh);
  const floorSh2 = new THREE.Mesh(fanGeo(R * 0.8), new THREE.MeshBasicMaterial({ color: 0x3a2616, transparent: true, opacity: 0.12, depthWrite: false }));
  floorSh2.position.set(CX + 0.015, 0.0068, CZ + 0.015); floorSh2.renderOrder = 1; scene.add(floorSh2);
  // 檯面正下方的接觸暗影（緊貼輪廓、較深）
  const under = new THREE.Mesh(fanGeo(R + 0.012), new THREE.MeshBasicMaterial({ color: 0x2e2016, transparent: true, opacity: 0.20, depthWrite: false }));
  under.position.set(CX + 0.002, 0.0071, CZ + 0.002); under.renderOrder = 1; scene.add(under);
  // 牆面接觸暗影：從檯面下緣往下淡出
  const wc = document.createElement('canvas'); wc.width = 4; wc.height = 64;
  { const c = wc.getContext('2d'); const gr = c.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(46,32,22,.34)'); gr.addColorStop(1, 'rgba(46,32,22,0)'); c.fillStyle = gr; c.fillRect(0, 0, 4, 64); }
  const wtex = new THREE.CanvasTexture(wc);
  const wmat = new THREE.MeshBasicMaterial({ map: wtex, transparent: true, depthWrite: false });
  const yb = BS.top - T, wh = 0.16;
  const wBack = new THREE.Mesh(new THREE.PlaneGeometry(R + 0.01, wh), wmat);
  wBack.position.set(CX + (R + 0.01) / 2, yb - wh / 2 + 0.004, CZ + 0.0015); scene.add(wBack);
  const wLeft = new THREE.Mesh(new THREE.PlaneGeometry(R + 0.01, wh), wmat);
  wLeft.rotation.y = Math.PI / 2;
  wLeft.position.set(CX + 0.0015, yb - wh / 2 + 0.004, CZ + (R + 0.01) / 2); scene.add(wLeft);
}

/* ---- 椅子：白漆椅圈 + 灰粉坐垫 ---- */
{
  const g = new THREE.Group();
  const sh = CHAIR.seat;
  rbox(CHAIR.w, 0.07, CHAIR.d, 0.032, M.rose, 0, sh - 0.035, 0, g);                  // 坐垫
  rbox(CHAIR.w - 0.03, 0.03, CHAIR.d - 0.03, 0.008, M.paint, 0, sh - 0.082, 0, g);   // 座框
  // 靠背：两根立柱 + 一根上横档 + 一块软包。整块实心板会像把床头搬过来
  const back = new THREE.Group();
  rbox(CHAIR.w - 0.02, 0.052, 0.034, 0.016, M.paint, 0, 0.275, 0, back);             // 上档
  [-1, 1].forEach(sg => rbox(0.032, 0.30, 0.032, 0.014, M.paint, sg * (CHAIR.w/2 - 0.05), 0.14, 0, back));
  rbox(CHAIR.w - 0.15, 0.13, 0.026, 0.014, M.rose, 0, 0.175, 0.004, back);           // 软包
  back.position.set(0, sh - 0.005, CHAIR.d/2 - 0.03);
  back.rotation.x = -0.05;
  g.add(back);
  // 黑铁细腿：白漆家具配细腿，才轻
  const lx2 = CHAIR.w/2 - 0.045, lz2 = CHAIR.d/2 - 0.042;
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx, sz]) => {
    cyl(0.010, 0.014, sh - 0.095, M.iron, sx * lx2, (sh - 0.095)/2, sz * lz2, g, 10);
    cyl(0.016, 0.016, 0.008, M.brass, sx * lx2, 0.004, sz * lz2, g, 10);             // 铜脚垫
  });
  g.position.set(CHAIR.x, 0, CHAIR.z);
  g.rotation.y = CHAIR.rot;
  scene.add(g);
  softShadow(CHAIR.w + 0.34, CHAIR.d + 0.34, CHAIR.x, CHAIR.z, .66);
  reg(g, '椅子', '点一下坐下', V3(CHAIR.x + 0.34, 0, CHAIR.z), Math.PI/2, 'sit');
}

/* ---- 桌子：白漆台面 + 黑铁腿 + 一台显示器 ---- */
{
  const g = new THREE.Group();
  rbox(DESK.w, 0.042, DESK.d, 0.018, M.paint, 0, DESK.top - 0.021, 0, g);           // 台面
  rbox(DESK.w - 0.06, 0.05, DESK.d - 0.07, 0.01, M.paintS, 0, DESK.top - 0.068, 0.01, g); // 台面下的裙板
  const lx3 = DESK.w/2 - 0.05, lz3 = DESK.d/2 - 0.055;
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx, sz]) =>
    cyl(0.012, 0.016, DESK.top - 0.09, M.iron, sx * lx3, (DESK.top - 0.09)/2, sz * lz3, g, 10));
  // 侧边横撑：铁架桌的标志，也让腿不显得悬
  [-1, 1].forEach(sg => {
    const bar = cyl(0.008, 0.008, DESK.d - 0.11, M.iron, sg * lx3, 0.085, 0, g, 8);
    bar.rotation.x = Math.PI/2;
  });

  // 抽屉
  rbox(0.30, 0.095, 0.016, 0.008, M.paint, -0.20, DESK.top - 0.10, -DESK.d/2 + 0.055, g);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.011, 12, 10), M.brass);
  knob.position.set(-0.20, DESK.top - 0.10, -DESK.d/2 + 0.068); g.add(knob);

  /* 显示器：米塔房间里"有人住"的强信号。
     屏幕给一点点自发光的冷色，和暖房间形成冷暖对比，画面立刻有层次 */
  const mon = new THREE.Group();
  rbox(0.30, 0.018, 0.13, 0.008, M.iron, 0, 0.009, 0, mon);                     // 底座
  rbox(0.026, 0.065, 0.026, 0.008, M.iron, 0, 0.0425, 0.01, mon);               // 立柱；2026/12/15 h：加融說立柱太長，長度減半 0.13 → 0.065，底部不動（頂從 0.14 降到 0.075）
  /* 2026/12/15 g：只放大螢幕面板（16:9，0.54 × 0.304 公尺，原本 0.372 × 0.222），外框壓到最薄（邊框約 6 公釐）；
   * 底座和立柱完全沒動。外框貼在立柱前後同一個深度（z=0.010），底緣剛好壓在立柱頂（0.14）上，立柱不會戳到螢幕前面。 */
  // 2026/12/15 j：螢幕加寬約一支手機 0.54 → 0.69，高度不變
  const SCR_W = 0.69, SCR_H = 0.3038, BZ = 0.006, FR_BEV = 0.004;
  // 2026/12/15 h：立柱減半，螢幕＋外框跟著往下 0.065（底緣 0.138 → 0.073，壓在新的立柱頂 0.075 上）；螢幕大小和外框沒動。
  const FR_W = SCR_W + 2*BZ, FR_H = SCR_H + 2*BZ, FR_Y = 0.073 + FR_H/2, FR_Z = 0.010;
  rbox(FR_W - 2*FR_BEV, FR_H, 0.010, FR_BEV, M.iron, 0, FR_Y, FR_Z, mon);       // 外框（含倒角：寬 FR_W、厚約 0.018）
  /* 2026/12/14 螢幕桌布：加融選的復古開機畫面（藍天白雲 + Windows 2026）。
     PlaneGeometry 正面朝局部 +z，mon 轉了 180 度後 +z 朝椅子，從椅子那邊看 UV 左右不翻，字不會鏡像。 */
  /* 2026/12/15 g 螢幕幻燈片：5 張圖（桌布、拍立得、資料夾、加權指數、讀書），每 30 秒換一張、淡入淡出 1.5 秒；
   * 畫在一張 1024×576 的畫布上當材質。螢幕關掉時暫停（顏色已經壓黑），打開後接著播。
   * 圖放在 assets/room/monitor/ 固定檔名，manifest.json（no-store 讀）裡每個檔有 v（md5 前 8 碼）當快取突破，
   * 每次換片時重讀 manifest，有變的才重載。manifest 或圖讀不到就維持第一張桌布。 */
  const MS = { cv: document.createElement('canvas'), imgs: [], files: [], vers: [], idx: 0, nxt: -1, t: 0, fade: 0, last: 0, dirty: true, ready: false };
  MS.cv.width = 1310; MS.cv.height = 576;   // 2026/12/15 j：畫布比例跟著加寬後的螢幕（0.69×0.3038）
  MS.ctx = MS.cv.getContext('2d');
  const monTex = new THREE.CanvasTexture(MS.cv);
  monTex.colorSpace = THREE.SRGBColorSpace;
  monTex.anisotropy = ANISO;
  const scrMat = new THREE.MeshBasicMaterial({ map: monTex, color: 0xffffff });
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(SCR_W, SCR_H), scrMat);
  scr.position.set(0, FR_Y, FR_Z + 0.0105); mon.add(scr);   // 外框前面約 0.009，螢幕貼在前面 1.5 公釐
  const MS_DIR = 'assets/room/monitor/', MS_FADE = 1.5, MS_SEC = 30;
  const msLoad = (i, file, v) => new Promise(res => {
    const im = new Image();
    im.onload = () => { MS.imgs[i] = im; MS.vers[i] = v; MS.dirty = true; res(true); };
    im.onerror = () => res(false);
    im.src = MS_DIR + file + '?v=' + (v || '20261217i');
  });
  async function msManifest(){
    try {
      const r = await fetch(MS_DIR + 'manifest.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return false;
      const m = await r.json();
      if (!Array.isArray(m.slides) || !m.slides.length) return false;
      MS.files = m.slides.map(x => x.file);
      await Promise.all(m.slides.map((x, i) => (MS.imgs[i] && MS.vers[i] === x.v) ? 0 : msLoad(i, x.file, x.v)));
      MS.ready = MS.imgs.filter(Boolean).length > 0;
      return true;
    } catch (e) { return false; }
  }
  // 第一張先用原本的桌布，馬上有畫面；manifest 回來後換成幻燈片的 5 張
  { const im = new Image(); im.onload = () => { if (!MS.imgs[0]) { MS.imgs[0] = im; MS.dirty = true; } }; im.src = 'assets/room/monitor-wallpaper.jpg?v=20261230a'; }
  msManifest();
  /* 2026/12/15 j：幻燈片圖仍是 16:9（1024×576，每日更新腳本不用改），螢幕變寬後用 cover（等比放大到蓋滿、上下裁掉），不會被拉扁 */
  function msCover(img, alpha){
    const c = MS.ctx, W = MS.cv.width, H = MS.cv.height;
    const k = Math.max(W / img.width, H / img.height), dw = img.width * k, dh = img.height * k;
    c.globalAlpha = alpha; c.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh); c.globalAlpha = 1;
  }
  function msDraw(){
    const c = MS.ctx, a = MS.imgs[MS.idx];
    if (a) msCover(a, 1); else { c.fillStyle = '#0b0d10'; c.fillRect(0, 0, MS.cv.width, MS.cv.height); }
    if (MS.nxt >= 0 && MS.imgs[MS.nxt] && MS.fade > 0) msCover(MS.imgs[MS.nxt], Math.min(1, MS.fade));
    monTex.needsUpdate = true; MS.dirty = false;
  }
  REF.monShow = { state: MS, tick(){
    const now = performance.now(), dt = MS.last ? Math.min(1, (now - MS.last) / 1000) : 0; MS.last = now;
    const n = MS.imgs.length;
    if (REF.monitorOn && n > 1) {
      if (MS.nxt < 0) {
        MS.t += dt;
        if (MS.t >= MS_SEC) { const f = MS.imgs.findIndex((x, k) => k > MS.idx && x); MS.nxt = f >= 0 ? f : MS.imgs.findIndex(Boolean); MS.fade = 0; MS.t = 0; msManifest(); }
      } else {
        MS.fade += dt / MS_FADE; MS.dirty = true;
        if (MS.fade >= 1) { MS.idx = MS.nxt; MS.nxt = -1; MS.fade = 0; }
      }
    }
    if (MS.dirty) msDraw();
  }, next(){ if (MS.imgs.length > 1) MS.t = MS_SEC; } };
  /* 螢幕的光：聚光燈只往正前方（局部 +z，朝椅子）照，背後不漏光 */
  const glow2 = new THREE.SpotLight(0x9cc4ee, 2.0, 2.2, 0.85, 0.8, 2);
  glow2.position.set(0, FR_Y, 0.035); mon.add(glow2);
  glow2.target.position.set(0, FR_Y, 1.03); mon.add(glow2.target);
  REF.monGroup = mon; REF.monScreen = scrMat; REF.monLight = glow2;
  STRIP.patchReflect(scrMat, 'mon');   // 2026/12/16 l 螢幕映一點燈條
  mon.position.set(0, DESK.top, -0.10);   // 2026/12/15 j：對準 desk:1 座位正前方（桌子局部 x=0）
  mon.rotation.y = 0.10 + Math.PI;   // 轉 180 度：原本螢幕朝牆、背面對椅子，改成螢幕朝椅子
  g.add(mon);

  // 键盘 / 笔记 / 杯子 / 笔筒
  /* 2026/12/15 j 桌面重新排（加融覺得亂，讓莉歐拉自己排）：螢幕對準座位、鍵盤在螢幕正前方；
   * 白色紙本拿掉；杯子放她左手邊（局部 +x）鍵盤旁、在螢幕外框之外；筆平放在杯子外側、跟鍵盤平行。
   * 桌子局部座標：局部 -z 靠她、+z 靠牆；局部 -x 是靠鏡頭那端（前面），+x 是後面。 */
  rbox(0.26, 0.014, 0.085, 0.005, M.paintS, 0, DESK.top + 0.007, 0.075, g);
  const cup = cyl(0.024, 0.020, 0.058, M.paint, 0.43, DESK.top + 0.029, 0.10, g, 18);
  const ch = new THREE.Mesh(new THREE.TorusGeometry(0.015, 0.0035, 8, 14), M.paint);
  ch.position.set(0.43, DESK.top + 0.031, 0.132); g.add(ch);
  const pen = cyl(0.004, 0.004, 0.13, M.roseD, 0.51, DESK.top + 0.004, 0.10, g, 12);
  pen.rotation.z = Math.PI/2;   // 平放，順著桌子長邊

  // 台灯：白罩 + 黄铜杆
  const lampG = new THREE.Group();
  cyl(0.050, 0.056, 0.012, M.brass, 0, 0.006, 0, lampG, 20);
  cyl(0.007, 0.007, 0.15, M.brass, 0, 0.078, 0, lampG, 10);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.060, 0.072, 22, 1, true), M.paint.clone());
  shade.position.y = 0.172; shade.castShadow = true; shade.material.side = THREE.DoubleSide;
  lampG.add(shade);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.017, 12, 10), M.glow.clone());
  bulb.position.y = 0.152; lampG.add(bulb);
  const lp = new THREE.PointLight(0xffb877, 1.1, 1.9, 2);
  lp.position.set(0, 0.16, 0); lampG.add(lp);
  REF.lampGroup = lampG; REF.lampBulb = bulb; REF.lampLight = lp;
  lampG.position.set(0.57, DESK.top, -0.14);   // 2026/12/15 j：移到後面那端靠牆的角落（離鏡頭遠的那側）
  g.add(lampG);

  // 手機架：她右手邊、靠近她的桌角，用黑鐵色跟桌腿、顯示器一致；底座 + 後仰背板 + 前擋邊
  const stand = new THREE.Group(); stand.name = 'phoneStand';
  rbox(0.090, 0.006, 0.078, 0.002, M.iron, 0, 0.003, 0.004, stand);                // 底座；2026/12/15 手機放大 1.5 倍，底座跟著加大到 9×7.8 公分
  const backP = rbox(0.078, 0.098, 0.005, 0.002, M.iron, 0, 0, 0, stand);          // 背板；2026/12/15 加大到 7.8×9.8 公分
  backP.rotation.x = PHONE_STAND.tilt;                                              // 往後仰 18 度
  backP.position.set(0, 0.006 + 0.049*Math.cos(PHONE_STAND.tilt), 0.004 + 0.049*Math.sin(PHONE_STAND.tilt));
  rbox(0.078, 0.012, 0.006, 0.002, M.iron, 0, 0.012, -0.021, stand);              // 前擋邊，高 1.2 公分，和背板之間留約 1.5 公分放手機
  stand.position.set(PHONE_STAND.x, PHONE_STAND.y, PHONE_STAND.z);
  g.add(stand);

  /* 2026/12/15 i：地上那疊書搬上桌（加融：「地上的書有看到嗎 看看能不能放到桌上」）。三本的尺寸、顏色、疊法不變，
   * 平放在桌子前面那端（延長出來的那頭）靠牆那一側，避開手機架、筆、螢幕、鍵盤、筆記本、杯子、檯燈。
   * 桌子局部座標：局部 -x 是前面那端，局部 +z 靠牆。 */
  const SHOW_DESK_BOOKS = false;   // 2026/12/16 加融「電腦桌的書也清掉 感覺他礙眼」：收起來不是刪除，旗標改 true 就回來
  if (SHOW_DESK_BOOKS) { let by = DESK.top;
    [[0.24, 0.032, 0xb9675a], [0.225, 0.028, 0xd8b98a], [0.20, 0.026, 0x7d92a8]].forEach(([w2, h2, c]) => {
      rbox(w2, h2, w2 * 0.72, 0.003,
        new THREE.MeshStandardMaterial({ color: c, roughness:.88 }), -0.535, by + h2/2 + 0.001, 0.105, g).rotation.y = 0.4 - Math.PI/2;
      by += h2 + 0.004;
    }); }

  g.position.set(DESK.x, 0, DESK.z);
  g.rotation.y = DESK.rot;
  scene.add(g);
  softShadow(DESK.w + 0.28, DESK.d + 0.28, DESK.x, DESK.z, .66);
  reg(g, '桌子', '点一下坐在桌前', V3(CHAIR.x, 0, CHAIR.z), Math.PI/2, 'desk');
}

/* ---- 衣柜：白漆 + 双门 + 黄铜小把手（后墙右侧） ---- */
{
  const g = new THREE.Group();
  const W = WARD.w, D = WARD.d, H = WARD.h;   // 2026/12/16：寬 ×1.5、高 +0.085，靠右後牆角往左長（spec.mjs WARD）
  const y0 = 0.055;                                                   // 柜体离地，四条小脚
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(([sx, sz]) =>
    cyl(0.021, 0.016, y0, M.paintS, sx * (W/2 - 0.055), y0/2, sz * (D/2 - 0.055), g, 10));
  rbox(W, H, D, 0.020, M.paint, 0, y0 + H/2, 0, g);                    // 柜体
  rbox(W + 0.045, 0.038, D + 0.032, 0.012, M.paintS, 0, y0 + H + 0.019, 0, g);  // 顶冠
  rbox(W - 0.02, 0.055, D - 0.02, 0.008, M.paintS, 0, y0 + 0.028, 0, g);        // 底部踢脚
  // 两扇门：门板比柜体前凸 8mm，才有"门"的厚度感
  [-1, 1].forEach(sx => {
    const dw = W/2 - 0.012;
    rbox(dw, H - 0.13, 0.016, 0.010, M.paintS, sx * (W/4), y0 + H/2 + 0.01, D/2 + 0.007, g);
    rbox(dw - 0.07, H - 0.26, 0.008, 0.008, M.paint, sx * (W/4), y0 + H/2 + 0.01, D/2 + 0.016, g); // 门芯凹板
    const kn = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.020, 12), M.brass);
    kn.rotation.x = Math.PI/2;
    kn.position.set(sx * 0.030, y0 + H * 0.55, D/2 + 0.026); g.add(kn);
  });
  // 门缝：一条暗线，不然两扇门看着像一整块
  rbox(0.005, H - 0.13, 0.024, 0.001, M.woodD, 0, y0 + H/2 + 0.01, D/2 + 0.006, g);
  g.position.set(WARD.x, 0, dz + D/2 + 0.03);   // 2026/12/16：靠右後牆角（WARD.x 在 spec.mjs）
  scene.add(g);
  softShadow(W + 0.4, D + 0.4, WARD.x, dz + D/2 + 0.03, .6);
  reg(g, '衣柜', '点一下看看里面', V3(WARD.x, 0, dz + D/2 + 0.42), 0, 'stand');
}

/* ---- 地毯：圆形编织毯 ---- */
{
  const rug = new THREE.Mesh(new THREE.CircleGeometry(0.80, 64),
    new THREE.MeshStandardMaterial({ map: TEX.rug, roughness:1 }));
  rug.rotation.x = -Math.PI/2;
  rug.position.set(0.02, 0.005, 0.55);
  rug.receiveShadow = true;
  scene.add(rug);
}

/* ---- 顶灯：2026/12/15 u 換成國際牌 木眶 LED 吸頂燈 LGC61215A09（吸頂圓盤，不再是吊燈）----
 * 實物 Ø60.7 cm × 高 10.3 cm（CEIL）：外圈淺橡木色木框（有厚度的 bezel，木紋沿圓周）、中間大片霧白壓克力罩、罩面微微外凸；
 * 開燈時罩面均勻發光、靠邊緣漸暗（emissive 貼圖），關燈是啞光米白。燈號不變：還是 lamp:1（'顶灯'），REF.pendant* 這幾個名字沿用，
 * 點光源移到罩面下方 3 公分。旁邊門框外的牆上多一個 GLATIMA 螢光開關（古銅），跟頂燈同一個 group，點開關＝點頂燈。 */
/* 2026/12/26 加融「房間中間的主燈 照度跟廣度 我想要更亮」方案1：主燈集中設定。intensity 2.85→4.3、distance 5.5→9、decay 2 不變、罩面發光 1.25→1.6、木框發光 0.22→0.28 */
const MAIN_LAMP = { intensity: 4.3, distance: 9, decay: 2, diffuserGlow: 1.6, frameGlow: 0.28 };
const PEND_I = MAIN_LAMP.intensity;   // 原 2.85； 2026/12/16：天花板 2.05 → 2.54，燈離地多 0.49 m，地面照度 ∝ 1/距離²，所以 1.9 → 2.85 才維持原本的亮度   // 開燈時點光源強度（吸頂比原本吊燈離地面遠 0.3 公尺，所以比原本的 1.5 大一點）
{
  const pg = new THREE.Group();
  const CX = 0, CZ = ZC0, CY = ROOM.h;   // 2026/12/16：吸頂燈不動（用延伸前的中心）               // 吸頂燈中心：房間正中央的天花板
  const R = CEIL.d / 2, T = CEIL.h;
  const LAMP_S = 1.5;   // 2026/12/16 加融「吸頂燈放大 在大半個那種感覺」：整盞 ×1.5（Ø60.7 → Ø91 cm 實物比例、高 10.3 → 15.5），亮度（PEND_I、發光強度）不變
  const mkTex = (w, h, draw, repeat) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = ANISO;
    if (repeat) t.repeat.set(repeat[0], repeat[1]);
    return t;
  };
  /* 木紋：淺橡木，細紋沿圓周（貼圖橫向）。線畫兩次（x 和 x−寬），接縫處才連得起來。 */
  const woodTex = mkTex(1024, 128, (g, w, h) => {
    g.fillStyle = '#d7b27b'; g.fillRect(0, 0, w, h);
    for (let b = 0; b < 9; b++) {                       // 低頻的深淺帶
      const y = Math.random() * h, bh = 6 + Math.random() * 22;
      g.fillStyle = Math.random() < .5 ? 'rgba(150,100,52,.09)' : 'rgba(255,232,190,.10)';
      g.fillRect(0, y, w, bh);
    }
    for (let i = 0; i < 520; i++) {                     // 細紋
      const y = Math.random() * h, x0 = Math.random() * w, len = 120 + Math.random() * 520, dark = Math.random() < .68;
      g.strokeStyle = dark ? 'rgba(118,78,40,' + (0.05 + Math.random() * 0.12) + ')' : 'rgba(255,238,205,' + (0.05 + Math.random() * 0.10) + ')';
      g.lineWidth = 0.4 + Math.random() * 1.1;
      [0, -w].forEach(o => { g.beginPath(); g.moveTo(x0 + o, y);
        g.bezierCurveTo(x0 + o + len * .33, y + (Math.random() - .5) * 2.4, x0 + o + len * .66, y + (Math.random() - .5) * 2.4, x0 + o + len, y + (Math.random() - .5) * 1.6); g.stroke(); });
    }
  });
  woodTex.colorSpace = THREE.SRGBColorSpace;
  const woodM = new THREE.MeshPhysicalMaterial({ map: woodTex, bumpMap: woodTex, bumpScale: 0.35, roughness: 0.46, metalness: 0,
    clearcoat: 0.35, clearcoatRoughness: 0.4, side: THREE.DoubleSide,
    emissive: 0xffd9a0, emissiveMap: woodTex, emissiveIntensity: MAIN_LAMP.frameGlow });   // 開燈時木框吃到罩面的漫射光（點光源在木框底面下方，打不到木框側面，這是補上去的）
  const lathe = (pts, mat, seg) => {
    const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg || 96), mat);
    m.position.set(CX, CY, CZ); m.scale.setScalar(LAMP_S); m.castShadow = false; pg.add(m); return m;
  };
  const wd = 0.078, wt = 0.018;                          // 木框高 7.8 公分、壁厚 1.8 公分
  lathe([[R, 0], [R, -wd]], woodM);                      // 外側面
  lathe([[R, -wd], [R - wt, -wd]], woodM);               // 底面（唇）
  lathe([[R - wt, -wd], [R - wt, 0]], woodM);            // 內側面（被罩子擋住的那一圈）
  /* 壓克力罩：圓弧頂面，邊緣縮在木框裡，中心比木框底面再低 2.8 公分（總高 10.3） */
  const a = R - wt - 0.002, hCap = T - wd, Rs = (a * a + hCap * hCap) / (2 * hCap), thMax = Math.asin(a / Rs);
  const cap = [];
  for (let i = 0; i <= 20; i++) { const th = thMax * i / 20; cap.push([Rs * Math.sin(th), -T + Rs * (1 - Math.cos(th))]); }
  const gradTex = mkTex(8, 256, (g, w, h) => {          // v=0 是罩子中心（貼圖底），v=1 是邊緣（貼圖頂）
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0.00, '#8a8a8a'); gr.addColorStop(0.10, '#bcbcbc'); gr.addColorStop(0.28, '#ececec'); gr.addColorStop(0.55, '#ffffff'); gr.addColorStop(1, '#ffffff');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  gradTex.wrapS = gradTex.wrapT = THREE.ClampToEdgeWrapping;
  const difM = new THREE.MeshStandardMaterial({ color: 0xefebe3, roughness: 0.62, metalness: 0, emissive: 0xffecd2, emissiveMap: gradTex, emissiveIntensity: MAIN_LAMP.diffuserGlow, side: THREE.DoubleSide });
  const dif = lathe(cap, difM);
  const pl = new THREE.PointLight(0xffd6a8, PEND_I, MAIN_LAMP.distance, MAIN_LAMP.decay);
  pl.position.set(CX, CY - T * LAMP_S - 0.03, CZ); pg.add(pl);

  /* ---- 牆上開關：2026/12/15 zg 換成國際牌星光造型（WTDFP5152K＋WTDF6101W）：淡紫電鍍髮絲紋面板、香檳金左右蹺蹺板按鍵 ---- */
  const SW = SWITCH, swz = dz;
  const starC = createStarlightSwitch();
  starC.group.position.set(SW.x, SW.y, swz); pg.add(starC.group);
  REF.ceilUpdate = (e) => {                                   // e：0（全滅）到 1（全亮）
    e = Math.min(1, e);   // 2026/12/16 h：white ×1.35 時 e 會到 1.35，開關夜光／光帶照 1 算，只有罩面發光變亮
    difM.emissiveIntensity = MAIN_LAMP.diffuserGlow * e * (REF.lampK || 1);
    woodM.emissiveIntensity = MAIN_LAMP.frameGlow * e * (REF.lampK || 1);
    const dark = 1 - 0.7 * DAY.k;                             // 白天房間亮，夜光幾乎看不見；天黑才明顯
    starC.update(e > 0.5, (1 - e) * dark, 0.10 + 0.80 * DAY.k + 0.25 * e, 0.25);   // 2026/12/16：夜裡金屬反射 0.40 → 0.10，按鍵不再整片亮得像在發光   // 蹺蹺板翹向、橘色光帶、金屬反射亮度
  };
  REF.ceilUpdate(1);
  /* 2026/12/16 吸頂燈三段燈色（加融「白光、現在的、更黃的」）：只換顏色（點光源、罩面發光、木框發光），強度不動。
   * 動作 set_lamp_tone {"target":"lamp:1","tone":"white|now|warm"}；快照／回報欄位 lampTone。 */
  const TONES = { white: [0xeef3ff, 0xf6f8ff, 0xf4f2ee], now: [0xffd6a8, 0xffecd2, 0xffd9a0], warm: [0xffb765, 0xffd3a0, 0xffbf6e] };
  let lampTone = 'now';
  /* 2026/12/16 h 加融「白光可以在亮一點 下午比較好用」：只有 white 亮度 ×1.35（顏色不變），now／warm ×1。
   * REF.lampK 給每幀的點光源目標和罩面發光用；切色時若燈已亮就直接把點光源強度乘過去。 */
  const TONE_K = { white: 1.35, now: 1, warm: 1 };
  REF.lampK = 1;
  window.__lampTone = {
    get: () => lampTone,
    set: t => { const c = TONES[t]; if (!c) return false; lampTone = t; pl.color.setHex(c[0]); difM.emissive.setHex(c[1]); woodM.emissive.setHex(c[2]); if (REF.pendantLight) { const k0 = REF.lampK; REF.lampK = TONE_K[t]; REF.pendantLight.intensity *= REF.lampK / k0; } window.__poke && window.__poke(); return true; },
  };
  scene.add(pg);
  REF.pendant = pg; REF.pendantLight = pl; REF.pendantBulb = null; REF.ceilDiffuser = dif;

  /* ---- 2026/12/16 m：窗簾盒夜燈（lamp:5，加融「窗簾盒也做、隱藏式的、色溫跟主燈一樣 3 種、我要當夜燈、亮度差不多就是陽台燈、照射角度朝向地毯、暈開要廣要柔和」）----
   * 窗簾盒（左牆頂、窗簾上方那個盒子，深 0.16、高 0.10、貼天花板）的盒底細邊下面 2 公分、靠房間那側有一條看不見的光縫。沒有任何燈具網格，只有光。
   * 兩盞燈共用同一個位置：
   *   A 主光：SpotLight 朝地毯中心，張角大（約 ±57°）、半影 1（從中心到邊緣整條平滑淡掉，沒有圓邊）、平方反比衰減；會投影（家具、她、窗簾擋光是真的）。
   *   B 牆洗：SpotLight 幾乎垂直往下貼著左牆，不衰減（decay 0，只靠擦邊角度和 1.7 m 的截止窗）→ 牆面、窗簾、門框從盒底往下一路淡掉，沒有奇點；不投影，但範圍小（距離 1.7 m、角度 ±35°），到不了牆外的陽台。
   * 三種燈色用吸頂燈同一組色值（TONES[t][0]），亮度倍率也跟著 TONE_K（白光 ×1.35）。開關慢慢淡入淡出。 */
  {
    const CB_A = 6.0, CB_B = 1.0;
    const cbx = lx + 0.145, cby = ROOM.h - FW.pelmetGap - FW.pelmetH - 0.018 - 0.02, cbz = FW.z;
    const A = new THREE.SpotLight(TONES.now[0], 0, 0, 1.0, 1.0, 2);
    A.position.set(cbx, cby, cbz); A.target.position.set(0.02, 0, 0.55);
    A.castShadow = true; A.shadow.mapSize.set(1024, 1024); A.shadow.bias = -0.0006; A.shadow.normalBias = 0.02; A.shadow.camera.near = 0.08; A.shadow.camera.far = 9;
    A.shadow.autoUpdate = false; A.name = 'curtainBoxA';
    const B = new THREE.SpotLight(TONES.now[0], 0, 1.7, 0.62, 1.0, 0);
    B.position.set(cbx, cby, cbz); B.target.position.set(lx + 0.0, 0.8, cbz); B.castShadow = false; B.name = 'curtainBoxB';
    scene.add(A, A.target, B, B.target);
    REF.cbA = A; REF.cbB = B; REF.cbIA = CB_A; REF.cbIB = CB_B; REF.cbK = 0; REF.cbOn = false; REF.cbTone = 'now'; REF.cbToneK = TONE_K;
    REF.cbSetTone = t => { const c = TONES[t]; if (!c) return false; REF.cbTone = t; A.color.setHex(c[0]); B.color.setHex(c[0]); window.__poke && window.__poke(); return true; };
  }
}

/* ---- 落地灯：细铁杆 + 灰粉布罩（可开关） ---- */
{
  const g = new THREE.Group();
  cyl(0.065, 0.075, 0.014, M.iron, 0, 0.007, 0, g, 20);
  cyl(0.008, 0.008, 1.10, M.iron, 0, 0.56, 0, g, 10);
  const sh2 = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.115, 0.20, 24, 1, true), M.rose.clone());
  sh2.position.y = 1.19; sh2.material.side = THREE.DoubleSide; sh2.castShadow = true; g.add(sh2);
  const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), M.glow.clone());
  b2.position.y = 1.17; g.add(b2);
  const lp2 = new THREE.PointLight(0xffc89a, 1.25, 2.4, 2);
  lp2.position.set(0, 1.15, 0); g.add(lp2);
  g.position.set(-1.62 - SHIFT, 0, 0.86);   // 2026/12/15 s：靠左牆，跟左牆一起外推
  scene.add(g);
  softShadow(0.34, 0.34, -1.62 - SHIFT, 0.86, .6);
  REF.floorOn = true; REF.floorGroup = g; REF.floorLight = lp2; REF.floorBulb = b2;
  // 注意：这里不能直接 interactable()——那是后面才声明的，INTS 还在 TDZ 里。
  // 引用先存进 REF，等互动内核跑起来再登记。
}

/* ---- 墙饰 / 搁板 / 杂物 ---- */
{
  function artTex(kind){
    return cvsTex(384, 480, (g, w, h) => {   // 2026/12/16：192×240 → 384×480（框變大，原本的畫也要清楚；比例不變）
      if(kind === 0){                       // 潮汐：分层色带 + 一个太阳
        g.fillStyle = '#dfe9ef'; g.fillRect(0, 0, w, h);
        for(let i = 0; i < 7; i++){
          g.fillStyle = `rgba(${120 + i*10},${150 + i*9},${168 + i*8},.65)`;
          g.fillRect(0, h*0.45 + i*h*0.07, w, h*0.075);
        }
        g.fillStyle = '#f4e3cf';
        g.beginPath(); g.arc(w*0.68, h*0.26, w*0.13, 0, 7); g.fill();
      } else if(kind === 1){                // 抽象色块
        g.fillStyle = '#f6efe5'; g.fillRect(0, 0, w, h);
        ['#e8d3c3', '#cbb9a8', '#a9bcc6', '#f3e9dd'].forEach((c, i) => {
          g.fillStyle = c; g.fillRect(w*0.14, h*(0.12 + i*0.20), w*0.72, h*0.16);
        });
      } else {                              // 简笔小屋
        g.fillStyle = '#eae1d3'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#c9d6c3'; g.fillRect(0, h*0.62, w, h*0.38);
        g.fillStyle = '#d8b7a3';
        g.beginPath(); g.moveTo(w*0.26, h*0.62); g.lineTo(w*0.5, h*0.34);
        g.lineTo(w*0.74, h*0.62); g.closePath(); g.fill();
        g.fillStyle = '#b9c7d2'; g.fillRect(w*0.40, h*0.50, w*0.20, h*0.16);
      }
    });
  }
  const ARTS = [artTex(0), artTex(2), artTex(1)];

  /* 2026/12/16：加融「床頭牆上 2 張畫改位子、尺寸大一點，之後放照片／我們做的圖／塗鴉」。
   * 兩個框（外框白漆，畫面 w×h）掛在床頭擱板上面，整組置中在床中線 BED.x：左框 0.32×0.40、右框 0.26×0.33，中間隔 0.10，底邊同高。
   * 畫面是一張可以換的貼圖：FRAME_FILES 是每個框固定的檔案路徑，把照片／圖片用同樣的檔名丟進 assets/room/frames/ 就換掉了
   * （任何比例都行，會自動置中裁切鋪滿畫面；載入失敗就用程式畫的備用圖）。現在放的是原本那兩張小畫的 2 倍解析度版本。 */
  const FRAME_FILES = ['assets/room/frames/frame-left.jpg', 'assets/room/frames/frame-right.jpg'];
  const FRAME_VER = '?v=20261230a';
  const FRAME_BOT = 1.28;                       // 框底邊離地（擱板在 1.05，上面留 約 0.2 公尺）
  function frame(x, y, w, h, tex, mat, file){
    const grp = new THREE.Group();
    rbox(w + 0.030, h + 0.030, 0.014, 0.004, mat || M.paint, 0, 0, 0, grp);
    const pm = new THREE.MeshStandardMaterial({ map: tex, roughness:.92 });
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(w, h), pm);
    pic.position.z = 0.016;   // 要在框的倒角外側，否則整張畫被埋進框里
    pic.name = 'frameArt';
    grp.add(pic);
    grp.position.set(x, y, dz + 0.017);
    scene.add(grp);
    if(file) new THREE.TextureLoader().load(file + FRAME_VER, t => {
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO;
      const a = t.image.width / t.image.height, fa = w / h;      // 置中裁切鋪滿（cover）
      if(a > fa){ t.repeat.set(fa / a, 1); t.offset.set((1 - fa / a) / 2, 0); } else { t.repeat.set(1, a / fa); t.offset.set(0, (1 - a / fa) / 2); }
      pm.map = t; pm.needsUpdate = true;
    }, undefined, () => {});
  }
  const FR = [{ w: 0.32, h: 0.40 }, { w: 0.26, h: 0.33 }], FR_GAP = 0.10;
  { const tot = FR[0].w + FR_GAP + FR[1].w; let fx = BED.x - tot/2;
    FR.forEach((f, i) => { frame(fx + f.w/2, FRAME_BOT + f.h/2, f.w, f.h, ARTS[i === 0 ? 0 : 1], null, FRAME_FILES[i]); fx += f.w + FR_GAP; }); }

  /* 贴上去的海报（没有框、一点点歪）—— "住着的人"的痕迹 */
  /* 2026/12/15 n：加融「衣櫃旁邊牆上的紙有看到嗎 可以單獨拿掉就拿掉吧」。收起來不是刪除，程式碼保留，旗標改 true 就回來。 */
  const SHOW_WALL_POSTER = false;   // 收起來，之後想放再打開 2026/12/15
  if (SHOW_WALL_POSTER) {
    const po = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.40),
      new THREE.MeshStandardMaterial({ map: ARTS[2], roughness:.95 }));
    po.position.set(1.55, 1.22, dz + 0.012);
    po.rotation.z = 0.035; scene.add(po);
    [[-0.12, 0.185], [0.12, 0.185]].forEach(([ox, oy]) => {
      const tp = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.014),
        new THREE.MeshStandardMaterial({ color: 0xf2e6cf, roughness: 1, transparent: true, opacity: .85 }));
      tp.position.set(1.55 + ox, 1.22 + oy, dz + 0.014);
      tp.rotation.z = 0.28 * Math.sign(ox); scene.add(tp);
    });
  }

  /* 挂钟：2026/12/14 換成貝母面玫瑰金日月盤（加融同意，樣子照錶面設計稿 v6）。
   * 做法都在 wallclock.mjs；這裡只放位置和大小：中心 CLOCK（2026/12/16 起 (0.85, 1.85)，原本 (0.26, 1.50) 離門框右緣只有 1.6 公分）、整個放大 1.5 倍（外徑約 27.6 公分）。
   * 萬一新的鐘建立失敗，退回原本的簡單黃銅鐘，房間其他東西照常。 */
  const CLOCK = { x: 0.95, y: 1.85 };   // 2026/12/16 01:32 大門變寬（右門框外緣 0.4165）、衣櫃變寬（左緣 1.455）：鐘移到中間 0.95，離兩邊約 0.4 m；   // 門框右緣 x=0.1065、衣櫃左緣 ≈1.78：鐘在兩者之間，鐘緣離門框 0.6 m；高度配 2.54 的牆（門頂 1.80、天花板 2.54）
  try {
    const wc = createWallClock(THREE, renderer);
    wc.group.position.set(CLOCK.x, CLOCK.y, dz + 0.03);   // 2026/12/16：離門框遠一點、跟著變高的牆一起升高（見 CLOCK）
    wc.group.scale.setScalar(1.5);
    /* 2026/12/16 i：加融要掛鐘直徑放大到約 1.3 倍，但外框寬度和厚度維持原本絕對尺寸。
     * 錶殼（車床旋轉體）和背板：每個點的半徑往外加同一個量 D（局部 0.0920×0.3），剖面寬厚不變、z 不動；
     * 錶盤、日月窗、刻度、指針：在 xy 放大，讓錶盤外緣跟著新的內圈（0.0744 + D），z 厚度不變。外徑 0.276 → 0.3588。 */
    {
      const D = 0.0920 * 0.3, FK = (0.0744 + D) / 0.0744;
      for (const ch of wc.group.children) {
        const g = ch.geometry;
        if (g && (g.type === 'LatheGeometry' || (g.type === 'CircleGeometry' && ch.position.z < -0.01))) {
          const p = g.attributes.position;
          for (let i = 0; i < p.count; i++) {
            const x = p.getX(i), y = p.getY(i), r = Math.hypot(x, y);
            if (r > 1e-6) { const nr = r + D; p.setXY(i, x * nr / r, y * nr / r); }
          }
          p.needsUpdate = true; g.computeVertexNormals(); if (g.boundingSphere) g.computeBoundingSphere();
        } else { ch.scale.x *= FK; ch.scale.y *= FK; }
      }
    }
    scene.add(wc.group);
    REF.wallClock = wc;
    window.__wallclock = wc;
  } catch(err) {
    console.warn('[wallclock] 新掛鐘建立失敗，改用簡單版', err);
    const cl = new THREE.Group();
    cl.add(new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.010, 10, 34), M.brass));
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.080, 34), new THREE.MeshStandardMaterial({ color: 0xfbf4e6, roughness: .9 }));
    face.position.z = -0.004; cl.add(face);
    cl.position.set(CLOCK.x, CLOCK.y, dz + 0.03); cl.scale.setScalar(1.5); scene.add(cl);
  }

  /* 搁板：最后放到床头上方，摆书 + 两只布偶 —— 米塔房间最起作用就是这种"随手放" */
  /* 2026/12/16：加融「床頭牆上的置物架太高、沒有對正床頭」→ 降到 1.05（床頭板頂 0.56，上面留 0.49；她躺著頭在 0.4 附近、不會頂到），
   * 中心對正床中線 BED.x；再「清空、加長跟床一樣寬」→ 板長 = BED.w（1.24），三個黃銅托架（兩端內縮 0.10、中間一個）。
   * 書和布偶收起來不是刪除，SHOW_SHELF_ITEMS 改 true 就回來。 */
  const shelfY = 1.05, shelfX = BED.x, shelfW = BED.w;
  rbox(shelfW, 0.028, 0.14, 0.008, M.paint, shelfX, shelfY, dz + 0.09);
  [-1, 0, 1].forEach(sg => rbox(0.016, 0.10, 0.09, 0.004, M.brass, shelfX + sg*(shelfW/2 - 0.10), shelfY - 0.062, dz + 0.09));
  const SHOW_SHELF_ITEMS = false;   // 收起來（加融 2026/12/16 01:18 要清空），之後想放再打開
  if (SHOW_SHELF_ITEMS) {
  const bookCols = [0xb9675a, 0x7d92a8, 0xd8b98a, 0x8d9a78];
  let bx = shelfX - 0.24;
  bookCols.forEach((c, i) => {
    const bh = 0.115 + (i % 3) * 0.026, bw = 0.030 + (i % 2) * 0.010;
    const bk = rbox(bw, bh, 0.10, 0.004,
      new THREE.MeshStandardMaterial({ color: c, roughness:.86 }),
      bx + bw/2, shelfY + 0.014 + bh/2, dz + 0.09);
    bx += bw + 0.007;
  });
  plush(M.sage, M.paint, 0.85, shelfX + 0.06, shelfY + 0.014, dz + 0.10);
  plush(M.rose, M.plush, 0.7, shelfX + 0.17, shelfY + 0.014, dz + 0.09);
  }

  /* 地垫 + 一摞书 + 拖鞋 */
  /* 2026/12/15 l：加融「拖鞋跟坐墊我都想收掉，但是不是刪除喔，是收起來，因為造型太差了」。
   * 程式碼保留，旗標改成 true 就會再出現。它們本來就不在導航阻擋清單裡。 */
  const SHOW_FLOOR_CUSHION = false;   // 收起來，造型太差，之後換好看的再打開 2026/12/15
  const SHOW_SLIPPERS = false;        // 收起來，造型太差，之後換好看的再打開 2026/12/15
  if (SHOW_FLOOR_CUSHION) {
  const cushion = rbox(0.34, 0.10, 0.34, 0.05, M.rose, -0.98, 0.052, 0.72);
  cushion.rotation.y = 0.3;
  softShadow(0.52, 0.52, -0.98, 0.72, .52);
  }

  let sy = 0.017;
  /* 2026/12/15 i：地上那疊書（原本在 1.32, 0.30）搬到桌面上，見上面桌子那段 */

  if (SHOW_SLIPPERS) [[-0.10, 0.02], [0.10, 0.05]].forEach(([ox, oz]) => {
    rbox(0.13, 0.032, 0.22, 0.014, M.plush, BED.x + ox, 0.017, BED.z + BED.l/2 + 0.17 + oz);
  });

  /* 墙角绿植：白盆 + 几片叶子 */
  const plant = new THREE.Group();
  cyl(0.078, 0.062, 0.15, M.paint, 0, 0.075, 0, plant, 18);
  cyl(0.064, 0.064, 0.012, M.dark, 0, 0.152, 0, plant, 18);
  for(let i = 0; i < 8; i++){
    const a = i / 8 * Math.PI * 2;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 10), M.sage);
    leaf.scale.set(0.42, 1, 0.15);
    leaf.position.set(Math.cos(a) * 0.05, 0.21 + (i % 3) * 0.035, Math.sin(a) * 0.05);
    leaf.rotation.set(Math.cos(a) * 0.55, -a, Math.sin(a) * 0.55);
    leaf.castShadow = true;
    plant.add(leaf);
  }
  plant.position.set(lx + 0.30, 0, Z_FRONT0 - 0.34);   // 2026/12/15 t：靠鏡頭那側的前緣不動
  scene.add(plant);
  softShadow(0.42, 0.42, lx + 0.30, Z_FRONT0 - 0.34, .52);
}

/* ============================================================
   四、她
   ============================================================ */
const holder = new THREE.Group();
holder.rotation.order = 'YXZ';
scene.add(holder);

/* 跟着她走的接触阴影。斜光下的真实投影会甩到几米外，
   游戏里普遍再补一块脚下软影，否则人看上去是浮的 */
const herShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.70, 0.70),
  new THREE.MeshBasicMaterial({ map: TEX.shadow, transparent:true, opacity:.55, depthWrite:false }));
herShadow.rotation.x = -Math.PI/2;
herShadow.position.y = 0.010;
herShadow.renderOrder = 2;
scene.add(herShadow);

let vrm = null;
const loader = new GLTFLoader();
loader.register(p => new VRMLoaderPlugin(p));

const state = {
  pos: new THREE.Vector3(0, 0, 0.5),
  want: new THREE.Vector3(0, 0, 0.5),
  facing: 0, faceWant: 0,
  lift: 0, tiltX: 0,
  poseName: 'stand',
  bedSlot: null,         // 2026/12/21g 床上接點：lie 時 center/left/right，sit_bed 時 left/right/foot
  blink: 0, nextBlink: 2, expr: null,
  mouth: 0, mouthWant: 0,
  props: [], propsOff: false,
  t: 0, walking: false,
  pending: null,
  ik: null, ikDirty: false,
  phone: false,          // 2026/12/14 正在看手機（phone.mjs 管）
  phoneRaised: true,     // 2026/12/15 e：拿著手機時是舉起來看(true)還是垂在身側(false)
  /* 她"主动看向某处"（lookAt 端口写的）。null 时头跟鼠标。
   * until 到点自动失效——注意力是有时效的，不能一直盯着一个地方。 */
  look: null,
  gaze: false,           // 2026/12/21 視線追蹤開關（set_gaze）：預設關，頭擺正；打開才轉頭看向鏡頭
};

/* ---------------- 动作：注册表 + 现在用的是哪一版 ----------------
 * 换一套动作 = 换一个注册进来的 animator，屋子这侧一行不用改。
 * ?anim=procedural|clip；要的那个不在就退回第一个，并且**说出来**——
 * 悄悄换掉的话，用户会以为自己那一版生效了。 */
const ANIM_SET = createAnimatorSet();
ANIM_SET.register(procedural());
ANIM_SET.register(clipAnimator());
let ANIM = null;
let PHONE_API = null;   // 手機，在表現層建好之後才接（見 createPhone）

function mountAnim(){
  if(!vrm?.humanoid){ ANIM = null; return; }
  const q = new URLSearchParams(location.search);
  try {
    if(ANIM) ANIM.unmount();
    ANIM = ANIM_SET.create(q.get('anim'), {
      bone: nbone, state, three: THREE,
      armSign: vrm?.meta?.metaVersion === '1' ? -1 : 1,   // 手臂/手指左右轉向的正負號（VRM 1.0 和 0.x 相反）
      legSign: vrm?.meta?.metaVersion === '1' ? 1 : -1,   // 2026/12/20 腿部 X/Z 軸（VRM 1.0 和 0.x 相反）
      root: vrm.scene,
      loader,
      clipUrl: q.get('clips'),
    });
    console.log('[anim] ' + ANIM.label
      + (ANIM.fallback ? '（?anim= 那个没有，用这个）' : '')
      + '；会：' + ANIM.clips.join('/'));
  } catch (e) {
    ANIM = null;
    console.warn('[anim] 起不来（她就只站着，别的照常）：' + e.message);
  }
}

function bindPick(){
  const el = document.getElementById('pick');
  if(!el) return;
  el.onchange = e => { const f = e.target.files?.[0]; if(f) loadVRM(URL.createObjectURL(f), f.name); };
}
function showPick(html){
  tip.style.display = '';
  tip.innerHTML = `<div class="box">${html}
    <div class="sub"><label class="pick">选文件…<input id="pick" type="file" accept=".vrm,.glb" hidden></label></div></div>`;
  bindPick();
}

/* ============================================================
   六、角色适配层 —— 建模与互动之间的那道接缝
   ------------------------------------------------------------
   房间、互动、相机、动画只认一条契约：
     「一个被缩放到 CANON.h、脚踩在 y=0、面朝 +z 的 VRM humanoid」
   只要满足这条，模型是自己捏的、是 AI 三视图生成的、还是
   VRoid 捏的，对它来说没有区别。于是：
     · 换模型 = 换一个 desc 对象，不改任何互动代码
     · 加一个新零件（尾巴/翅膀/围巾） = 在 desc 里写 bone 名，不写 if
   ============================================================ */
const CANON = { h: 1.357 };   // 世界尺度基准，房间和家具都按它做

const CHAR = {
  id: null, name: '', author: '', license: '', file: '',
  /* 角色 vs 身体：characterId 是"她是谁"，avatarId 是"现在穿哪具"。
     记忆、人设以后挂 characterId；骨骼、表情、描边挂 avatarId。 */
  characterId: null, avatarId: '', kind: 'vrm', label: '',
  body: null,        // 实测比例（缩放后）。拿不到就退回 B，功能降级不崩
  ready: false,
};

/* 实测：把模型自己的比例量出来，互动层只读这个，不读死数字。
   注意要用归一化骨（normalizedBoneNode）的世界位置——直接读 Bone 会拿到
   未更新的矩阵（glTF 的 matrixAutoUpdate 是 false，这个坑前面踩过）。 */
function measure(v){
  const h = v?.humanoid; if(!h) return null;
  v.scene.updateMatrixWorld(true);
  const P = b => {
    const n = h.getNormalizedBoneNode(b);
    if(!n) return null;
    const p = new THREE.Vector3(); n.getWorldPosition(p); return p;
  };
  const L = (x, y) => { const A = P(x), C = P(y); return (A && C) ? A.distanceTo(C) : null; };
  const hips = P('hips'), knee = P('leftLowerLeg'), ankle = P('leftFoot'), sh = P('leftShoulder');
  const m = {
    hipsY:     hips ? hips.y : null,
    kneeY:     knee ? knee.y : null,
    ankleY:    ankle ? ankle.y : null,
    shoulderY: sh ? sh.y : null,
    thigh:     L('leftUpperLeg', 'leftLowerLeg'),
    shin:      L('leftLowerLeg', 'leftFoot'),
    upperArm:  L('leftUpperArm', 'leftLowerArm'),
    foreArm:   L('leftLowerArm', 'leftHand'),
  };
  // 缺骨头时逐项回退，别整体报错
  for(const k in m) if(m[k] == null) m[k] = B[k];
  m.ok = !!(hips && knee && ankle);
  return m;
}

/* ============================================================
   米塔化 —— 不是改模型，是改"她在这个房间里的成像"
   ------------------------------------------------------------
   米塔的角色之所以不显得"贴"进场景，就三件事：
     ① 只用一个暖主光（来自窗），其余全是弱补光；
     ② 阴影里带一点冷紫，纯黑会立刻变成塑料手办；
     ③ 加一道很弱的轮廓光，把她的边界从背景里"抠"出来。
   这三件事与模型无关，任何 VRM 进来都成立，所以写在这一层。
   ============================================================ */
/* 风格预设：米塔化不是一次性的调参，是一份可以换的"成像配方"。
   换画风 = 换一个 key，模型的几何、骨骼、互动一个字节都不动。
  
   cine（2026-11-05 新增）：对着四个参考视频（小矮子阿星的米塔系列、
   可可立希亚的夜景、茉莉绿茶的哄睡）反推出来的共性配方——
   ① 强轮廓光把她的边缘从暗背景里"抠"出来（四个视频全部都有）；
   ② 阴影是连续渐变、不是色块（toony 压到 0.5 左右）；
   ③ 整体降饱和，高光偏暖、阴影偏冷紫；
   ④ 暗角重，画面往里收。
   这就是"第一眼好看"的来源：不是模型精，是光把她托起来了。 */
const STYLES = {
  cine: { label:'电影感', color:0xfff4ea, shift:0.20,  toony:0.52, shade:0x6a5f78, gi:0.44,
          rim:0x000000, rimPow:2.3, rimLift:0.00, rimMix:0.00, outW:0.0006, outC:0x3d3340,   // rim 三項歸零：關掉不靠場景燈的參數輪廓自發光
          keyC:0xffcf9e, keyI:9, expo:1.18,
          rimI:1.5, rimC:0xffe4c8,
          hemi:0.16, sunI:4.4, fillI:0.16, bncI:0.18, shRad:4.2,
          sat:0.88, con:1.07, bri:1.01,
          vig:'0.60', vigc:'rgba(74,58,52,0.62)',
          warmG:'rgba(255,222,186,0.34)', coldG:'rgba(46,44,74,0.42)' },
  mita: { label:'米塔',   color:0xfff6ec, shift:0.16,  toony:0.86, shade:0xc9b6bd, gi:0.35,
          rim:0xffe0c0, rimPow:3.0, rimLift:0.04, rimMix:0.62, outW:0.0011, outC:0x4b3a34,
          keyC:0xffd7b0, keyI:17, expo:1.02,
          rimI:0.62, rimC:0xffe6cc,
          hemi:0.70, sunI:2.7, fillI:0.62, bncI:0.55, shRad:2.5,
          sat:0.98, con:1.03, bri:1.00,
          vig:'0.44', vigc:'rgba(186,152,126,0.44)',
          warmG:'rgba(255,226,186,0.30)', coldG:'rgba(108,92,86,0.28)' },
  cel:  { label:'赛璐璐', color:0xffffff, shift:-0.04, toony:0.96, shade:0x93a3bd, gi:0.18,
          rim:0xffffff, rimPow:5.0, rimLift:0.00, rimMix:0.28, outW:0.0024, outC:0x26262e,
          keyC:0xfff4e2, keyI:14, expo:1.06,
          rimI:0.40, rimC:0xeaf0ff,
          hemi:0.58, sunI:3.2, fillI:0.45, bncI:0.40, shRad:1.2,
          sat:1.06, con:1.10, bri:1.02,
          vig:'0.34', vigc:'rgba(150,150,164,0.40)',
          warmG:'rgba(255,240,220,0.22)', coldG:'rgba(96,104,128,0.30)' },
  soft: { label:'柔光',   color:0xfff2e6, shift:0.30,  toony:0.58, shade:0xd9c9cd, gi:0.55,
          rim:0xfff0e0, rimPow:2.2, rimLift:0.09, rimMix:0.42, outW:0.0006, outC:0x6b5a52,
          keyC:0xffe6c8, keyI:13, expo:1.00,
          rimI:0.50, rimC:0xfff0e0,
          hemi:0.86, sunI:2.2, fillI:0.74, bncI:0.62, shRad:5.0,
          sat:1.00, con:1.00, bri:1.04,
          vig:'0.26', vigc:'rgba(200,178,158,0.34)',
          warmG:'rgba(255,236,214,0.34)', coldG:'rgba(140,124,132,0.22)' },
};
let STYLE = new URLSearchParams(location.search).get('style') || 'cine';
if(!STYLES[STYLE]) STYLE = 'cine';

function styleChar(v){
  const S = STYLES[STYLE];
  renderer.toneMappingExposure = S.expo;
  charKey.color.setHex(S.keyC); charKey.intensity = S.keyI;
  // 轮廓光也归画风管：参考视频里"她被抠出来"靠的就是背后这盏
  if(typeof charRim !== 'undefined'){
    charRim.intensity = S.rimI;
    charRim.color.setHex(S.rimC);
  }
  // 环境光：这是"电影感"的总开关。
  // 参考视频背景都是暗的、只有一条主光——半球光越弱，主光才越"像光"。
  // 只调半球光会把屋子调成一片死黑，所以主光要同时加，做的是对比度不是亮度。
  if(typeof hemi !== 'undefined'){
    hemi.intensity = S.hemi ?? 0.70;
    if(typeof sun !== 'undefined'){
      sun.intensity = S.sunI ?? 2.7;
      sun.shadow.radius = S.shRad ?? 2.5;   // 2026/12/15 zh 註：PCFSoftShadowMap 不讀 radius，這行對畫面沒有作用（只留給調參面板）
    }
    if(typeof fill !== 'undefined') fill.intensity = S.fillI ?? 0.62;
    if(typeof bounce !== 'undefined') bounce.intensity = S.bncI ?? 0.55;
    // 2026/12/14：風格換了基準亮度，日光分段要以新的為準（不然下一幀又被蓋回去）
    DAY.base = { hemi: hemi.intensity, sun: sun.intensity, fill: fill.intensity, bounce: bounce.intensity };
  }
  // 调色：canvas 的 CSS filter + #grade 的暗角/冷暖，全部由预设写进来
  if(renderer.domElement){
    renderer.domElement.style.filter = `saturate(${S.sat || 1}) contrast(${S.con || 1}) brightness(${S.bri || 1})`;
  }
  const g = document.getElementById('grade');
  if(g){
    g.style.setProperty('--g-vigc', S.vigc || 'rgba(186,152,126,0.44)');
    g.style.setProperty('--g-warm', S.warmG || 'rgba(255,226,186,0.30)');
    g.style.setProperty('--g-cold', S.coldG || 'rgba(108,92,86,0.28)');
  }
  if(!v?.scene) return;
  let n = 0;
  v.scene.traverse(o => {
    if(!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach(m => {
      if(!m) return;
      n++;
      // MToon 才能调卡通光照；普通 glb 材质只做暖色偏移，不硬套
      if(typeof m.shadingShiftFactor === 'number'){
        const cl = m.userData?.cloth;                                // 2026/12/15 za2：制服的布料自己管陰影色、軟度、邊緣絨光、描邊
        m.color?.setHex(S.color);                                  // 暖白偏移
        if(cl?.tint) m.color?.multiply(cl.tint);                   // 制服換色（uniform.mjs）
        m.shadingShiftFactor = cl?.shift ?? S.shift;                  // 明暗交界往后拉：脸不再一半进阴影
        m.shadingToonyFactor = cl ? cl.toony : S.toony;               // 高一点=更软，低=更硬
        if(m.shadeColorFactor){ m.shadeColorFactor.setHex(cl ? cl.shade : S.shade); if(cl?.tint) m.shadeColorFactor.multiply(cl.tint); } // 阴影带一点冷灰紫，不是纯黑
        if(m.giEqualizationFactor !== undefined) m.giEqualizationFactor = S.gi;
        // 轮廓光：米塔没有描边，靠的是边缘受光
        if(m.parametricRimColorFactor && cl){
          m.parametricRimColorFactor.setRGB(...cl.rim); m.parametricRimFresnelPowerFactor = cl.rimPow; m.parametricRimLiftFactor = 0; m.rimLightingMixFactor = 0.8;
        } else if(m.parametricRimColorFactor){
          m.parametricRimColorFactor.setHex(S.rim);
          m.parametricRimFresnelPowerFactor = S.rimPow;
          m.parametricRimLiftFactor = S.rimLift;
          m.rimLightingMixFactor = S.rimMix;
        }
        // 描边压细、改成暖棕；纯黑描边会让她变成漫画贴纸
        if(m.outlineWidthMode !== undefined){
          m.outlineWidthMode = 'worldCoordinates';
          m.outlineWidthFactor = cl?.outW ?? S.outW;
          m.outlineColorFactor?.setHex(cl?.outC ?? S.outC);
        }
      } else if(m.color){
        m.color.multiply(new THREE.Color(0xfff0e2));
      }
      // 關掉模型自帶的自發光（這個 VRM 的 Hair_00_HAIR 帶橘色 emissive 和發光貼圖）
      m.emissive?.setHex(0x000000);
      if('emissiveIntensity' in m) m.emissiveIntensity = 0;
      if(m.emissiveMap) m.emissiveMap = null;
      m.needsUpdate = true;
    });
  });
  console.log('styled materials', n);
}

/* 角色灯。
   先记一个坑：three.js 里灯的 layers 是按**相机**剔除的，不是按物体，
   所以"给灯设 layer 1 只照角色"根本不生效（灯会整个被跳过）。想只照亮她，
   只能靠距离衰减：给她配一盏贴身的聚光灯 + 一盏背后的点光，
   影响半径压到 1~2 米，屋里其余部分照不到。 */
const charKey = new THREE.SpotLight(0xffd7b0, 17, 6.5, 0.74, 0.74, 1.35);
charKey.castShadow = false;
const charRim = new THREE.PointLight(0xffe6cc, 0.55, 1.9, 2);
scene.add(charKey, charKey.target, charRim);

function updateCharLights(){
  const p = state.pos;
  const f = new THREE.Vector3(Math.sin(state.facing), 0, Math.cos(state.facing));
  // 主光从她的左前方高一点打下来（对应窗的方向），太正会没立体感
  charKey.position.set(p.x - 1.05, 1.95, p.z + 1.25);
  charKey.target.position.set(p.x, 0.55, p.z);
  charKey.target.updateMatrixWorld();
  // 轮廓光放她背后，距离压到 0.9，只擦亮发梢
  charRim.position.set(p.x - f.x * 0.55, 1.02, p.z - f.z * 0.55);
  // 這兩盞是只照她、跟著她走的燈，不會被家具擋住，也不管屋裡開不開燈，
  // 她走到暗處或關燈後還是像被手電筒照著。改成關掉，讓她跟家具吃同一組房間的光。
  charKey.intensity = 0;
  charRim.intensity = 0;
}

/* 座面/躺高/桌面伸手距离都从这里推，换人就自动跟着变 */
function body(){ return CHAR.body || B; }

function registry(){
  return fetch('assets/characters.json', { cache:'no-store' })
    .then(r => r.ok ? r.json() : null)
    .catch(() => null);
}

/* ---------- 角色 ≠ 身体 --------------------------------------------
   一个角色可以有多具身体（Live2D / VRM / 以后 MMD、Spine），
   人设、声音、记忆属于**角色**；模型和授权属于**身体**。
   所以"换人"其实是两件事：换角色（换人设）、换身体（换皮）。

   房间只认 VRM。Live2D 是画好的平面图，没有骨骼、没有坐躺、
   手也碰不到桌子——这不是缺陷，是它本来就不该进房间。
   这个函数只做一件事：从角色里挑出一具能进指定场景的身体。 */

function avatarsOf(c){
  if(!c) return [];
  if(Array.isArray(c.avatarModels) && c.avatarModels.length) return c.avatarModels;
  // 兼容 schema 1：一个角色只有 file 一个字段
  if(c.file) return [{ id:(c.id||'local')+'-vrm', kind:'vrm', label:'3D',
                       src:c.file, use:['room'], hide:c.hide, tail:c.tail }];
  return [];
}

function pickAvatar(c, wantUse){
  const list = avatarsOf(c);
  if(!list.length) return null;
  const fits = m => !wantUse || !m.use || m.use.includes(wantUse);
  if(c.defaultAvatarModelId){
    const d = list.find(m => m.id === c.defaultAvatarModelId);
    if(d && fits(d)) return d;
  }
  if(wantUse === 'room')                     return list.find(m => m.kind === 'vrm') || null;
  if(wantUse === 'cover' || wantUse === 'chat')
    return list.find(m => m.kind === 'live2d' && fits(m))
        || list.find(m => m.kind === 'vrm' && fits(m)) || null;
  return list.filter(fits)[0] || null;
}

/* 把「角色 + 身体」压成一个 desc，交给 loadChar。
   loadChar 只认 desc，不认角色——它不该知道"人设"这种东西。 */
function asAvatar(c, m){
  if(!m) return null;
  const cr = m.credit || {};
  return {
    id:        c.id || 'local',
    characterId: c.id || 'local',
    avatarId:  m.id || '',
    kind:      m.kind || 'vrm',
    label:     m.label || '',
    name:      c.name || m.label || m.kind || 'VRM',
    file:      m.src,
    use:       m.use || [],
    hide:      m.hide,
    tail:      m.tail,
    fit:       m.fit || c.fit || undefined,   // 2026/12/20 Milky Lulu：角色可指定縮放後的包圍盒高度（不寫就照 CANON.h）
    author:    cr.author || cr.art || c.author || '',
    license:   cr.license || c.license || '',
  };
}

function loadVRM(url, name, desc){
  // 兼容旧调用（拖文件进来没有 desc）
  return loadChar(Object.assign({ file: url, name: name || 'VRM', id: 'local' }, desc || {}));
}

/* 2026/12/20 露露（MilkyLulu 三色，VRM 0.x）雙馬尾：原廠根部 stiffness 0.40、gravityPower 0，馬尾根部整個往外翹、很硬。
 * 只在執行時調整雙馬尾鏈 J_Sec_Hair1_01..Hair4_01 / _02 的彈簧參數，越靠根部越軟、往下垂；Hair5 末端維持原廠。
 * 胸前 Bust、裙子、其他頭髮群組都不碰；VRM 檔本身不改。 */
const TWINTAIL_TUNE = { 1: { stiffness: 0.15, gravityPower: 0.28 }, 2: { stiffness: 0.22, gravityPower: 0.22 }, 3: { stiffness: 0.30, gravityPower: 0.15 }, 4: { stiffness: 0.30, gravityPower: 0.15 } };
function softenTwinTails(v, desc){
  const m = v?.springBoneManager; if (!m?.joints) return null;
  const tag = String(desc?.characterId || desc?.id || '') + ' ' + String(desc?.file || '');
  if (!/milkylulu|MilkyLulu/i.test(tag)) return null;
  window.__twinTailLog = null;
  const log = [];
  for (const j of m.joints) {
    const mt = /^J_Sec_Hair([1-4])_0([12])$/.exec(j.bone?.name || ''); if (!mt) continue;
    const t = TWINTAIL_TUNE[+mt[1]];
    j.settings.stiffness = t.stiffness; j.settings.gravityPower = t.gravityPower;
    j.settings.dragForce = 0.42; j.settings.gravityDir.set(0, -1, 0);
    log.push(j.bone.name);
  }
  m.reset?.();
  window.__twinTailLog = log;
  return log;
}

function loadChar(desc){
  /* 身体是有"能干什么"的差异的，不是所有身体都能进房间。
     Live2D 没有骨骼：不能坐、不能躺、手伸不到桌上。
     与其让它进来穿模，不如说清楚为什么不行 —— 这是设计，不是缺陷。 */
  if(desc.kind === 'live2d'){
    showPick(`<b>${desc.name || '这个角色'} 的这具身体是 Live2D</b>
      <div class="sub">它是画好的平面图：没有骨骼，不能坐、不能躺，手也碰不到桌子。</div>
      <div class="sub">房间需要 VRM。她还有 3D 版就用 3D 版；没有就换一个角色，或者选一个 .vrm 进来。</div>`);
    return;
  }
  let url = desc.file;
  /* 2026/12/17b：模型網址沒帶版本，平板會沿用快取的舊身體。靜態檔一律加上頁面的版本 ?v=。 */
  { const pv = _QS.get('v') || (import.meta.url.match(/[?&]v=([^&]+)/) || [])[1] || '';
    if(pv && typeof url === 'string' && !/^(blob:|data:)/.test(url) && !/[?&]v=/.test(url)) url += (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(pv); }
  tip.style.display = '';
  tip.innerHTML = `<div class="box">加载 ${desc.name || '模型'}…<div class="sub" id="ld">0%</div></div>`;

  loader.load(url, gltf => {
    const v = gltf.userData.vrm;
    if(vrm?.scene) holder.remove(vrm.scene);
    state.tail = null;
    state.props = [];

    if(!v){
      // 不是 VRM（普通 glb）也要能站进来：退化成一个"布景"，不做骨骼动画
      gltf.scene.traverse(o => { o.frustumCulled = false; });
      holder.add(gltf.scene);
      vrm = { scene: gltf.scene, expressionManager: null, humanoid: null, meta: {}, update(){} };
      CHAR.body = null;
    } else {
      vrm = v;
      VRMUtils.removeUnnecessaryVertices(v.scene);   // 2026/12/15 zh：原本的 removeUnnecessaryTriangles 在 three-vrm v3 不存在（?. 讓它空轉）；改成真的有的、無損的「拿掉沒用到的頂點」
      VRMUtils.combineSkeletons(v.scene);
      try { fixBody(v, THREE); } catch (e) { console.warn('fixBody', e); }   // 2026/12/15 za 補耳後兩個小洞
      window.__colliderTune = (on = true) => tuneColliders(v, on); setTimeout(() => { try { window.__colliderTuneLog = tuneColliders(v, true); } catch (e) { console.warn('tuneColliders', e); } }, 1500);   // 2026/12/15 za 頭髮碰撞體貼身
      v.scene.traverse(o => { o.frustumCulled = false; });
      if(v.meta?.metaVersion === '0') v.scene.rotation.y = Math.PI;
      try { softenTwinTails(v, desc); } catch (e) { console.warn('softenTwinTails', e); }   // 2026/12/20 露露雙馬尾根部放軟（只在執行時改，不動 VRM 檔；胸前 Bust 不碰）
      holder.add(v.scene);
    }
    tip.style.display = 'none';

    // 校准：任何单位/任何体型的模型都缩到 CANON.h，世界尺度才成立
    const raw = new THREE.Box3().setFromObject(vrm.scene).getSize(new THREE.Vector3()).y;
    let k = 1;
    if(raw > 0.01){
      k = (desc.fit || CANON.h) / raw;
      vrm.scene.scale.multiplyScalar(k);
      vrm.scene.position.multiplyScalar(k);
    }
    if(v){ dressUp(v, desc); styleChar(v); CHAR.body = measure(v); }
    else CHAR.body = null;

    CHAR.id = desc.id || 'local';
    CHAR.characterId = desc.characterId || desc.id || 'local';
    CHAR.avatarId = desc.avatarId || '';
    CHAR.kind = desc.kind || 'vrm';
    CHAR.label = desc.label || '';
    CHAR.name = desc.name || 'VRM';
    CHAR.author = desc.author || (v?.meta?.author || (v?.meta?.authors||[]).map(a=>a.name).filter(Boolean).join(', ') || '');
    CHAR.license = desc.license || '';
    CHAR.file = url;
    CHAR.ready = true;

    const b0 = body();
    hud.textContent =
      `${CHAR.name}${CHAR.label ? ' · ' + CHAR.label : ''}  ${CANON.h.toFixed(2)} m\n`
      + (v ? `表情 ${Object.keys(v.expressionManager?.expressionMap || {}).length} 个 · 缩放 ×${k.toFixed(2)}\n` : '（不是 VRM，只能当布景）\n')
      + (CHAR.body?.ok ? `髋 ${b0.hipsY.toFixed(2)} 膝 ${b0.kneeY.toFixed(2)} 臂 ${(b0.upperArm+b0.foreArm).toFixed(2)}\n` : '')
      + (CHAR.author ? `模型：${CHAR.author}\n` : '')
      + (CHAR.license ? `${CHAR.license}\n` : '');
    buildFaceButtons();
    applyPose('stand');
    /* 骨头这时候才真有了，动作层只能在这之后接。 */
    mountAnim();
    window.__vrm = v; window.__CHAR = CHAR;
    window.__charLoadedSeq = (window.__charLoadedSeq || 0) + 1;   // 2026/12/16 p switch_char
    window.__CLOTHES?.apply();   // 2026/12/15 模型載好後套用衣服狀態（快照可能比模型早到）
    /* 2026/12/17d 分層檢查；2026/12/17g 改成依角色各自的部件與原本預設（加融：各自的衣服配件都能穿脫，最後恢復原始狀態）。
       每個部件是一個網格節點；載入或 switch_char 換人之後，回到該角色的原本預設。 */
    (() => {
      const LNAME = new Set();
      const SETS = {
        shiromoji: { names: ['ShortHair', 'Cat_Ears', 'Tail', 'Earrings_Kuromoji', 'Vine', 'Sweater', 'Sweater_Vine', 'Sweater_Jewerly', 'WidePants', 'Sandals', 'Underwear_Top', 'Underwear_Bottom', 'Swimsuit', 'Swimsuit_Jewerly', 'Swimsuit_Vine'],
          off: ['Underwear_Top', 'Underwear_Bottom', 'Swimsuit', 'Swimsuit_Jewerly', 'Swimsuit_Vine'],
          alias: { hair: ['ShortHair'], underwear: ['Underwear_Top', 'Underwear_Bottom'], swimsuit_all: ['Swimsuit', 'Swimsuit_Jewerly', 'Swimsuit_Vine'], sweater_all: ['Sweater', 'Sweater_Vine', 'Sweater_Jewerly'] } },
        kuromoji: { names: ['Twintails', 'Twintails_Bang_Shadow', 'Shorthair', 'ShortHair_Bang_Shadow', 'Cat_Ears', 'Cat_tail', 'Shirt', 'Sleeves', 'Off_Shoulder', 'Pants', 'Belt', 'Pants_Belt', 'shorts', 'Skirt', 'Bikini_Top', 'Bikini_bottom', 'Shoes', 'Boots', 'Sandals', 'Leg_Belt', 'Leg_warmer', 'Visor_Cap', 'Hairpin', 'Beret', 'Casquette', 'Spider', 'Badge_Spider', 'Choker', 'Necklace_Spider', 'Doll_Spider', 'Earrings_Chain', 'Earrings_Kuromoji', 'Earrings_Twig', 'Earrings_Flower'],
          off: ['Shorthair', 'ShortHair_Bang_Shadow', 'Off_Shoulder', 'Pants_Belt', 'shorts', 'Skirt', 'Bikini_Top', 'Bikini_bottom', 'Boots', 'Sandals', 'Leg_warmer', 'Beret', 'Casquette', 'Spider', 'Badge_Spider'],
          alias: { twintails: ['Twintails', 'Twintails_Bang_Shadow'], shorthair: ['Shorthair', 'ShortHair_Bang_Shadow'], bikini: ['Bikini_Top', 'Bikini_bottom'], earrings: ['Earrings_Chain', 'Earrings_Kuromoji', 'Earrings_Twig'] } },
        /* 2026/12/20 Milky Lulu 三色（PerfectSync）：外套 Tops、內搭上衣 Onepiece、百褶裙 Bottoms、鞋子；襪子與 Active Wear 內衣是畫在身體貼圖上的，改用換貼圖開關；髮圈、髮夾、髮箍、貓耳髮箍。全部預設穿著＝原廠狀態。 */
        milkylulu: { names: ['Jacket', 'Inner', 'Skirt', 'Shoes', 'Socks', 'Underwear', 'Scrunchie', 'Hairpin', 'Headband', 'CatEarHeadband'], off: [],
          mat: { Jacket: 'Tops_01_CLOTH', Inner: ['Onepiece_00_CLOTH', 'CustomTop_Colorful'], Skirt: ['Bottoms_01_CLOTH', 'CustomSkirt_Colorful'], Shoes: 'Shoes_01_CLOTH', Scrunchie: 'HAIR_02', Hairpin: 'HAIR_07', Headband: 'HAIR_08', CatEarHeadband: 'HAIR_09' },
          tex: { Socks: 'socks', Underwear: 'underwear' },
          alias: { jacket: ['Jacket'], inner: ['Inner'], top: ['Inner'], skirt: ['Skirt'], shoes: ['Shoes'], socks: ['Socks'], underwear: ['Underwear'], scrunchie: ['Scrunchie'], hairpin: ['Hairpin'], headband: ['Headband'], catearheadband: ['CatEarHeadband'], cat_ears: ['CatEarHeadband'] } },
      };
      const ZH = { ShortHair: '頭髮', Underwear_Top: '內衣上身', Underwear_Bottom: '內衣下身', WidePants: '寬褲', Sweater: '毛衣', Sweater_Jewerly: '毛衣項鍊',
        Cat_Ears: '貓耳', Tail: '尾巴', Earrings_Kuromoji: '耳環', Vine: '藤蔓', Sweater_Vine: '毛衣藤蔓', Sandals: '涼鞋', Swimsuit: '泳裝', Swimsuit_Jewerly: '泳裝飾品', Swimsuit_Vine: '泳裝藤蔓',
        Jacket: '外套', Inner: '內搭上衣', Skirt: '百褶裙', Socks: '襪子', Underwear: 'Active Wear 內衣', Scrunchie: '髮圈', Hairpin: '髮夾', Headband: '髮箍', CatEarHeadband: '貓耳髮箍',
        Twintails: '雙馬尾', Twintails_Bang_Shadow: '雙馬尾瀏海影', Shorthair: '短髮', ShortHair_Bang_Shadow: '短髮瀏海影', Cat_tail: '貓尾', Shirt: '襯衫', Sleeves: '袖套', Off_Shoulder: '露肩上衣', Pants: '長褲', Belt: '腰帶', Pants_Belt: '褲帶', shorts: '短褲', Skirt: '裙子', Bikini_Top: '比基尼上身', Bikini_bottom: '比基尼下身', Shoes: '鞋子', Boots: '靴子', Leg_Belt: '腿環', Leg_warmer: '腿套', Visor_Cap: '遮陽帽', Hairpin: '髮夾', Beret: '貝雷帽', Casquette: '報童帽', Spider: '蜘蛛頭飾', Badge_Spider: '蜘蛛徽章', Choker: '頸鍊', Necklace_Spider: '蜘蛛項鍊', Doll_Spider: '蜘蛛娃娃', Earrings_Chain: '耳環鍊', Earrings_Twig: '耳環枝', Earrings_Flower: '花朵耳環' };
      const found = {};
      vrm?.scene?.traverse(o => { if (o.isMesh || o.isSkinnedMesh) { const n = String(o.name || ''); (found[n] ||= []).push(o); const pn = String(o.parent?.name || ''); if (pn && pn !== n) (found[pn] ||= []).push(o); if (o.material) for (const mm of (Array.isArray(o.material) ? o.material : [o.material])) { const mn = String(mm?.name || '').replace(/ \(Outline\)$/, ''); if (mn && mn !== n && mn !== pn) (found['mat:' + mn] ||= []).push(o); } } });   // 2026/12/20 Milky Lulu：合併網格的部件靠材質名找
      const file = String(CHAR.file || url || '');
      let who = /kuromoji\.vrm/i.test(file) ? 'kuromoji' : (/shiromoji\.vrm/i.test(file) ? 'shiromoji' : (/liora\.vrm/i.test(file) && found['Underwear_Top'] ? 'shiromoji' : null)   /* 2026/12/18a liora 角色已移除，舊 liora.vrm 當白 */);
      if (!who && /MilkyLulu_MixPink_ps/i.test(file)) who = 'milkylulu';   // 2026/12/20 Milky Lulu 三色
      if (who === 'kuromoji' && !found['Twintails']) who = null;
      if (who === 'shiromoji' && !found['Swimsuit']) who = null;
      const S = who ? SETS[who] : null;
      if (S && S.mat) for (const [k, sub] of Object.entries(S.mat)) { const subs = Array.isArray(sub) ? sub : [sub]; const hit = []; for (const key of Object.keys(found)) if (key.startsWith('mat:') && subs.some(s => key.includes(s))) for (const o of found[key]) if (!hit.includes(o)) hit.push(o); if (hit.length) found[k] = hit; }
      const has = S ? S.names.filter(n => found[n] || (S.tex && S.tex[n])) : [];
      const def = n => !(S && S.off.includes(n));
      /* 2026/12/17k 分層記憶（加融：「要記住…不能亂變…我重新整理也不能變」）：每個角色各自記住分層，換人、重新載入都照記住的；沒記過的角色照原本預設。 */
      const MEM = (window.__LAYER_MEM ||= {});
      const on = {}; has.forEach(n => { const sv = who && MEM[who] ? MEM[who][n] : undefined; on[n] = typeof sv === 'boolean' ? sv : def(n); });
      const remember = () => { if (who && has.length) MEM[who] = { ...on }; };
      const TEXC = (window.__MILKY_TEX ||= {});   // 換好的身體貼圖快取
      const applyTex = () => {
        if (!S || !S.tex) return;
        const socks = has.includes('Socks') ? on.Socks : true, under = has.includes('Underwear') ? on.Underwear : true;
        const kind = socks && under ? 'orig' : (under ? 'nosocks' : (socks ? 'nounderwear' : 'bare'));
        const color = LULU_FILE[luluColors().underwear] || 'MixPink';   // 2026/12/21c 三合一：身體（內衣＋襪子）顏色看 luluColors.underwear
        const mats = [];
        vrm?.scene?.traverse(o => { if (o.material) for (const mm of (Array.isArray(o.material) ? o.material : [o.material])) if (mm && /Body_00_SKIN/.test(String(mm.name || '')) && !mats.includes(mm)) mats.push(mm); });
        mats.forEach(mm => { if (mm.userData.milkyOrigMap === undefined) mm.userData.milkyOrigMap = mm.map || null; if (mm.userData.milkyOrigShade === undefined) mm.userData.milkyOrigShade = mm.shadeMultiplyTexture || null; });   // 2026/12/20c 陰影貼圖 _ShadeTexture 也是同一張身體貼圖，要一起存
        const put = tex => { mats.forEach(mm => { mm.map = tex; if ('shadeMultiplyTexture' in mm) mm.shadeMultiplyTexture = tex; mm.needsUpdate = true; }); window.__poke && window.__poke(); window.__requestRender && window.__requestRender(2); };   // 2026/12/20c 主貼圖與陰影貼圖一起換，不然陰影裡還留著襪子內衣
        if (kind === 'orig' && color === 'MixPink') { mats.forEach(mm => { if (mm.userData.milkyOrigMap !== undefined && mm.map !== mm.userData.milkyOrigMap) { mm.map = mm.userData.milkyOrigMap; mm.needsUpdate = true; } if ('shadeMultiplyTexture' in mm && mm.userData.milkyOrigShade !== undefined && mm.shadeMultiplyTexture !== mm.userData.milkyOrigShade) { mm.shadeMultiplyTexture = mm.userData.milkyOrigShade; mm.needsUpdate = true; } }); return; }   // 2026/12/20c 還原時陰影貼圖也還原；2026/12/21c 只有粉紅（本體原檔）才還原，薄荷灰／橘紫的完整身體用抽出來的 _body_orig.png
        const key = color + '_' + kind;
        if (TEXC[key]) { put(TEXC[key]); return; }
        const src0 = mats.find(mm => mm.userData.milkyOrigMap)?.userData.milkyOrigMap;
        const pv = (location.search.match(/[?&]v=([^&]+)/) || [])[1] || '';
        new THREE.TextureLoader().load('assets/milky/MilkyLulu_' + color + '_body_' + kind + '.png' + (pv ? '?v=' + encodeURIComponent(pv) : ''), t => {
          if (src0) { t.flipY = src0.flipY; t.colorSpace = src0.colorSpace; t.wrapS = src0.wrapS; t.wrapT = src0.wrapT; t.channel = src0.channel; if (src0.offset) t.offset.copy(src0.offset); if (src0.repeat) t.repeat.copy(src0.repeat); }
          else { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; }
          t.anisotropy = 8; t.needsUpdate = true; TEXC[key] = t;
          // 載好時再看一次目前狀態，避免連續切換時套到舊的
          const s2 = on.Socks !== false, u2 = on.Underwear !== false;
          const k2 = s2 && u2 ? 'orig' : (u2 ? 'nosocks' : (s2 ? 'nounderwear' : 'bare'));
          if (k2 === kind && (LULU_FILE[luluColors().underwear] || 'MixPink') === color) put(t);   // 2026/12/21c 顏色也要對得上
        }, undefined, e => console.warn('[milky] 身體貼圖載入失敗', key, e));
      };
      /* 2026/12/21c 露露三合一（加融：「留現在這個露露就好 服裝那些都要在喔」）：只留 MixPink 本體，薄荷灰、橘紫的衣服／內衣／鞋子／頭髮／髮飾貼圖抽到 assets/milky/，
         在同一個身體上換色。luluColors 七格：underwear（身體貼圖，含內衣襪子）、jacket、inner、skirt、shoes、hair（HAIR_01、03～06）、accessories（髮圈 HAIR_02、髮夾 HAIR_07、髮箍 HAIR_08、貓耳髮箍 HAIR_09）。
         預設全部 pink；pink 就是本體原檔貼圖，直接還原載入時存下的原貼圖。 */
      const LULU_FILE = { pink: 'MixPink', mint: 'MintGray', orange: 'OrangePurple' };
      const LULU_SLOTS = ['underwear', 'jacket', 'inner', 'skirt', 'shoes', 'hair', 'accessories'];
      const LULU_MATS = { jacket: ['Tops_01_CLOTH'], inner: ['Onepiece_00_CLOTH'], skirt: ['Bottoms_01_CLOTH'], shoes: ['Shoes_01_CLOTH'],
        hair: ['HAIR_01', 'HAIR_03', 'HAIR_04', 'HAIR_05', 'HAIR_06'], accessories: ['HAIR_02', 'HAIR_07', 'HAIR_08', 'HAIR_09'] };
      const LULU_SLOT_ALIAS = { underwear: 'underwear', body: 'underwear', socks: 'underwear', jacket: 'jacket', inner: 'inner', top: 'inner', skirt: 'skirt', shoes: 'shoes', shoe: 'shoes', hair: 'hair', accessories: 'accessories', accessory: 'accessories', all: 'all' };
      const luluColors = () => { const c = (window.__LULU_COLORS ||= {}); LULU_SLOTS.forEach(k => { if (!LULU_FILE[c[k]]) c[k] = 'pink'; }); return c; };
      const isLulu = () => who === 'milkylulu';
      const luluMats = sub => { const a = []; vrm?.scene?.traverse(o => { if (o.material) for (const mm of (Array.isArray(o.material) ? o.material : [o.material])) if (mm && String(mm.name || '').includes(sub) && !a.includes(mm)) a.push(mm); }); return a; };
      const saveOrig = mm => { if (mm.userData.luluOrigMap === undefined) mm.userData.luluOrigMap = mm.map || null; if (mm.userData.luluOrigShade === undefined) mm.userData.luluOrigShade = mm.shadeMultiplyTexture || null; };
      const putTex = (mats, tex) => mats.forEach(mm => { mm.map = tex; if ('shadeMultiplyTexture' in mm && mm.shadeMultiplyTexture) mm.shadeMultiplyTexture = tex; mm.needsUpdate = true; });
      const restoreOrig = mats => mats.forEach(mm => { if (mm.userData.luluOrigMap !== undefined) mm.map = mm.userData.luluOrigMap; if ('shadeMultiplyTexture' in mm && mm.userData.luluOrigShade !== undefined) mm.shadeMultiplyTexture = mm.userData.luluOrigShade; mm.needsUpdate = true; });
      const LULU_WANT = {};   // 每個材質目前要的顏色，非同步載好時對不上就不套
      const applySlot = slot => {
        if (!isLulu() || slot === 'underwear') return;
        const color = luluColors()[slot];
        for (const sub of LULU_MATS[slot]) {
          const mats = luluMats(sub); if (!mats.length) continue;
          mats.forEach(saveOrig);
          LULU_WANT[sub] = color;
          if (color === 'pink') { restoreOrig(mats); continue; }
          const file = LULU_MATS[slot].length > 1 ? sub.toLowerCase().replace('_', '') : slot;   // hair01…hair09 或 jacket/inner/skirt/shoes
          const key = LULU_FILE[color] + '_' + file;
          if (TEXC[key]) { putTex(mats, TEXC[key]); continue; }
          const src0 = mats.find(mm => mm.userData.luluOrigMap)?.userData.luluOrigMap;
          const pv = (location.search.match(/[?&]v=([^&]+)/) || [])[1] || '';
          new THREE.TextureLoader().load('assets/milky/MilkyLulu_' + key + '.png' + (pv ? '?v=' + encodeURIComponent(pv) : ''), t => {
            if (src0) { t.flipY = src0.flipY; t.colorSpace = src0.colorSpace; t.wrapS = src0.wrapS; t.wrapT = src0.wrapT; t.channel = src0.channel; if (src0.offset) t.offset.copy(src0.offset); if (src0.repeat) t.repeat.copy(src0.repeat); }
            else { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; }
            t.anisotropy = 8; t.needsUpdate = true; TEXC[key] = t;
            if (LULU_WANT[sub] === color) { putTex(mats, t); window.__poke && window.__poke(); window.__requestRender && window.__requestRender(2); }
          }, undefined, e => console.warn('[milky] 配色貼圖載入失敗', key, e));
        }
        window.__poke && window.__poke(); window.__requestRender && window.__requestRender(2);
      };
      const applyColors = () => { if (!isLulu()) return; LULU_SLOTS.forEach(applySlot); applyTex(); };
      const luluReport = () => ({ ...luluColors() });
      window.__LULU_COLOR = {
        isLulu,
        get: luluReport,
        set(a) {
          a = a || {};
          if (!isLulu()) return { ok: false, message: '現在不是露露（milkylulu），先 switch_char milkylulu' };
          const c = luluColors();
          if (a.reset === true) { LULU_SLOTS.forEach(k => c[k] = 'pink'); }
          else if (a.preset !== undefined && a.preset !== null) {
            const p = String(a.preset).toLowerCase(); if (!LULU_FILE[p]) return { ok: false, message: 'preset 只能是 pink、mint、orange' };
            LULU_SLOTS.forEach(k => c[k] = p);
          } else {
            const slot = LULU_SLOT_ALIAS[String(a.slot || '').toLowerCase()], col = String(a.color || '').toLowerCase();
            if (!slot) return { ok: false, message: 'slot 只能是 ' + LULU_SLOTS.join('、') + '、all（或給 preset）' };
            if (!LULU_FILE[col]) return { ok: false, message: 'color 只能是 pink、mint、orange' };
            if (slot === 'all') LULU_SLOTS.forEach(k => c[k] = col); else c[slot] = col;
          }
          applyColors();
          return { ok: true, colors: luluReport() };
        },
        put(o) {   // 快照還原：沒記（舊存檔）就全部 pink
          const c = luluColors();
          LULU_SLOTS.forEach(k => { c[k] = (o && LULU_FILE[o[k]]) ? o[k] : 'pink'; });
          applyColors();
          return luluReport();
        },
        preset(p) { if (!LULU_FILE[p]) return; const c = luluColors(); LULU_SLOTS.forEach(k => c[k] = p); applyColors(); },
      };
      if (window.__LULU_COLOR_SNAP !== undefined) { const snp = window.__LULU_COLOR_SNAP; window.__LULU_COLOR_SNAP = undefined; window.__LULU_COLOR.put(snp); }   // 快照比模型早到
      else if (isLulu()) applyColors();
      const apply = () => { has.forEach(n => { if (S && S.tex && S.tex[n]) return; found[n].forEach(o => { o.visible = on[n]; }); }); applyTex(); };
      const lab = n => n + '(' + (ZH[n] || n) + ')';
      window.__LAYERS = {
        has: () => has.length > 0,
        set(part, v, all, reset) {
          if (!has.length) return { ok: false, message: '這具身體沒有可分層的部件' };
          if (reset) { has.forEach(n => on[n] = def(n)); }
          else if (all !== undefined && all !== null) { has.forEach(n => on[n] = !!all); }
          else {
            const key = String(part || '');
            const targets = (S.names.includes(key) ? [key] : ((S.alias || {})[key.toLowerCase()] || [])).filter(n => has.includes(n));
            if (!targets.length) { const al = Object.entries(S.alias || {}).filter(([, a]) => a.some(n => has.includes(n))).map(([k]) => k); return { ok: false, message: 'part 只能是 ' + has.join('、') + '（或 ' + al.join('、') + '）' }; }
            targets.forEach(n => on[n] = v === undefined || v === null ? !on[n] : !!v);
          }
          apply(); remember(); window.__BODY?.outfit?.();   // 2026/12/18b 換衣服就套作者配衣數值
          return { ok: true, visible: has.filter(n => on[n]), hidden: has.filter(n => !on[n]) };
        },
        who: () => who,
        state: () => who && has.length ? { ...on } : null,
        describe() { if (!has.length) return ''; return '；分層（' + who + '）：穿著 ' + (has.filter(n => on[n]).map(lab).join('、') || '無') + '，拿掉 ' + (has.filter(n => !on[n]).map(lab).join('、') || '無'); },
      };
      window.__LAYERS_MEM = {   // 快照用：讀／寫每個角色記住的分層
        all: () => { remember(); return JSON.parse(JSON.stringify(MEM)); },
        put(m) {
          if (!m || typeof m !== 'object') return;
          for (const [k, v] of Object.entries(m)) if (v && typeof v === 'object') MEM[k] = { ...(MEM[k] || {}), ...v };
          for (const old of ['milkylulu_mint', 'milkylulu_orange']) if (MEM[old]) { if (!m.milkylulu) MEM.milkylulu = { ...(MEM.milkylulu || {}), ...MEM[old] }; delete MEM[old]; }   // 2026/12/21c 舊的 mint／orange 分層併回 milkylulu
          if (who && MEM[who]) { has.forEach(n => { if (typeof MEM[who][n] === 'boolean') on[n] = MEM[who][n]; }); apply(); window.__BODY?.outfit?.(); }
        },
      };
      if (window.__LAYER_SNAP) window.__LAYERS_MEM.put(window.__LAYER_SNAP);   // 快照比模型早到
      apply();
    })();
    /* 2026/12/17l 身體滑桿（加融：「原始檔怎麼設定就按照那樣做」）：滑桿名字、範圍、預設值照買來的 .blend（Body_2 的形態鍵，表在 body-sliders.mjs）。
       衣服沒有自己的驅動，原檔是靠同名形態鍵跟身體一起調；這裡一樣：設一個鍵，就把所有網格裡同名的鍵設成同一個值（衣服原本沒有的鍵就不會跟）。
       跟分層記憶一樣，每個角色各自記住（只記跟原本預設不同的鍵），換人、重新載入都照記住的；沒記過的角色就是原本預設。莉歐拉跟白用同一個原檔、同一張表。 */
    (() => {
      const who = window.__LAYERS?.who?.() || null;
      const T = who ? BODY_SLIDERS[who] : null;
      const meshes = [];
      vrm?.scene?.traverse(o => { if (o.morphTargetDictionary && o.morphTargetInfluences) meshes.push(o); });
      const keys = T ? Object.keys(T).filter(k => meshes.some(m => m.morphTargetDictionary[k] !== undefined)) : [];
      const clamp = (k, v) => +Math.min(T[k][1], Math.max(T[k][0], Number(v))).toFixed(3);
      const MEM = (window.__BODY_MEM ||= {});
      const val = {};
      /* 2026/12/18b 作者配衣數值（表在 body-sliders.mjs 的 AUTHOR_FIT）：作者存檔裡跟著衣服設的鍵，由穿著決定，不進記憶；沒穿就回原本預設。 */
      /* 2026/12/18c 衣服自己的形態鍵（加融 02:30「補上吧」）：用「部件/鍵」指定（例 Bikini_bottom/Key 1），預設值＝VRM 裡原檔的值。 */
      const LN = new Set(Object.keys(window.__LAYERS?.state?.() || {}));
      const CL = {};
      meshes.forEach(m => new Set([m.name, m.parent?.name].filter(n => n && LN.has(n))).forEach(own => { for (const [k, i] of Object.entries(m.morphTargetDictionary)) { if (T && T[k] !== undefined) continue; const id = own + '/' + k; (CL[id] ||= { t: [], def: +Number(m.morphTargetInfluences[i] || 0).toFixed(4) }).t.push([m, i]); } }));
      const cval = {}; for (const id in CL) cval[id] = CL[id].def;
      const FIT = (who && AUTHOR_FIT[who] || []).map(r => ({ ...r, set: Object.fromEntries(Object.entries(r.set).filter(([k]) => keys.includes(k) || CL[k])) }));
      const FITKEYS = new Set(FIT.flatMap(r => Object.keys(r.set)));
      const fitNow = {};
      const outfit = () => {
        const L = window.__LAYERS?.state?.() || {};
        for (const k of FITKEYS) { if (CL[k]) cval[k] = CL[k].def; else val[k] = T[k][2]; delete fitNow[k]; }
        for (const r of FIT) if (r.when.some(n => L[n])) for (const [k, v] of Object.entries(r.set)) { if (CL[k]) cval[k] = v; else val[k] = v; fitNow[k] = { v, by: r.when.filter(n => L[n]).join('+'), src: r.src }; }
      };
      const load = () => { keys.forEach(k => { const sv = who && MEM[who] ? MEM[who][k] : undefined; val[k] = !FITKEYS.has(k) && typeof sv === 'number' && isFinite(sv) ? clamp(k, sv) : T[k][2]; });
        for (const id in CL) { const sv = who && MEM[who] ? MEM[who][id] : undefined; cval[id] = !FITKEYS.has(id) && typeof sv === 'number' && isFinite(sv) ? cclamp(sv) : CL[id].def; }
        outfit(); };
      const cclamp = v => +Math.min(2, Math.max(-2, Number(v))).toFixed(4);
      const apply = () => { meshes.forEach(m => { for (const k of keys) { const i = m.morphTargetDictionary[k]; if (i !== undefined) m.morphTargetInfluences[i] = val[k]; } }); for (const id in CL) CL[id].t.forEach(([m, i]) => { m.morphTargetInfluences[i] = cval[id]; }); };
      const changed = () => { const d = {}; keys.forEach(k => { if (val[k] !== T[k][2]) d[k] = val[k]; }); for (const id in CL) if (cval[id] !== CL[id].def) d[id] = cval[id]; return d; };
      const remember = () => { if (who && keys.length) { const d = changed(); FITKEYS.forEach(k => delete d[k]); MEM[who] = d; } };
      load();
      window.__BODY = {
        has: () => keys.length > 0,
        who: () => who,
        outfit() { if (!keys.length) return; outfit(); apply(); remember(); window.__poke && window.__poke(); window.__requestRender && window.__requestRender(2); },
        fit: () => JSON.parse(JSON.stringify(fitNow)),
        set(key, value, reset) {
          if (!keys.length) return { ok: false, message: '這具身體沒有身體滑桿' };
          if (reset && !key) { keys.forEach(k => { val[k] = T[k][2]; }); for (const id in CL) cval[id] = CL[id].def; outfit(); }
          else if (String(key || '').includes('/')) {   // 2026/12/18c 衣服鍵：部件/鍵
            const id = String(key);
            if (!CL[id]) return { ok: false, message: '衣服鍵要是這些之一：' + Object.keys(CL).join('、') };
            if (reset) cval[id] = CL[id].def;
            else { if (typeof value !== 'number' || !isFinite(value)) return { ok: false, message: 'value 要是數字' }; cval[id] = cclamp(value); }
          }
          else {
            const k = String(key || '');
            if (!keys.includes(k)) return { ok: false, message: 'key 要是這些之一：' + keys.join('、') };
            if (reset) val[k] = T[k][2];
            else { if (typeof value !== 'number' || !isFinite(value)) return { ok: false, message: 'value 要是數字（範圍 ' + T[k][0] + '～' + T[k][1] + '）' }; val[k] = clamp(k, value); }
          }
          apply(); remember(); window.__poke && window.__poke(); window.__requestRender && window.__requestRender(2);
          return { ok: true, changed: changed() };
        },
        list: () => keys.map(k => ({ key: k, min: T[k][0], max: T[k][1], def: T[k][2], value: val[k] })),
        clothList: mesh => Object.keys(CL).filter(id => !mesh || id.startsWith(mesh + '/')).map(id => ({ key: id, def: CL[id].def, value: cval[id] })),
        state: () => who && keys.length ? changed() : null,
        describe() { if (!keys.length) return ''; const d = changed(); const e = Object.entries(d); return '；身體滑桿（' + who + '）：' + (e.length ? e.map(([k, v]) => k + '=' + v + (fitNow[k] && fitNow[k].v === v ? '（作者配' + fitNow[k].by + '）' : '')).join('、') : '全部原本預設'); },
      };
      window.__BODY_MEM_API = {   // 快照用：讀／寫每個角色記住的身體滑桿（{角色: {鍵: 值}}，只放跟原本預設不同的；某角色給 {} 就是全部回預設）
        all: () => { remember(); for (const [c, rs] of Object.entries(AUTHOR_FIT)) if (MEM[c]) rs.forEach(r => Object.keys(r.set).forEach(k => delete MEM[c][k])); return JSON.parse(JSON.stringify(MEM)); },   // 2026/12/18b 作者配衣的鍵不進記憶
        put(m) {
          if (!m || typeof m !== 'object') return;
          for (const [c, v] of Object.entries(m)) if (v && typeof v === 'object') MEM[c] = { ...v };
          if (who && MEM[who]) { load(); apply(); }
        },
      };
      if (window.__BODY_SNAP) window.__BODY_MEM_API.put(window.__BODY_SNAP);   // 快照比模型早到
      apply();
    })();
    READY.mark('char', { name: CHAR.name, ok: !!CHAR.body?.ok });
  }, xhr => {
    const el = document.getElementById('ld');
    if(el && xhr.total) el.textContent = `${(xhr.loaded/xhr.total*100)|0}%`;
  }, err => {
    window.__charLoadErr = String(err && err.message || err); window.__charLoadedSeq = (window.__charLoadedSeq || 0) + 1;
    showPick(`<b style="color:#ff9a9a">加载失败：${desc.name || ''}</b>
      <div class="sub">${err.message || err}</div>
      <div class="sub">常见原因：贴图没跟着搬；这不是 VRM；路径不对。</div>`);
  });
}

function dressUp(v, desc){
  const p = new URLSearchParams(location.search);
  const arg = p.get('hide');
  // 该藏哪些零件写在这个角色的 desc 里，不写死在代码里 —— 换人不用改代码
  const list = arg === 'none' ? [] : (arg ? arg.split(',').filter(Boolean) : (desc?.hide || []));
  const props = [];
  v.scene.traverse(o=>{
    if(!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    if(list.some(k => o.name.startsWith(k))){ props.push(o); o.visible = false; }
  });
  state.props = props; state.propsOff = props.length > 0;

  // 尾巴是 J_Opt_C_FoxTail1~5 一串，根骨在 hips 下。
  // glTF 导出的骨骼 matrixAutoUpdate=false，不打开它 rotation 是空的（踩过）
  state.tail = null;
  const tailKey = desc?.tail || '';
  if(tailKey) v.scene.traverse(o=>{
    if(o.isBone && o.name.indexOf(tailKey) >= 0){
      o.matrixAutoUpdate = true;
      state.tail = o;
    }
  });
}

/* ---------- 姿势：骨头只设一次，每帧 update() 会搬回真骨骼 ---------- */

/* ---------- 两骨 IK ----------
   为什么要有这个：A-pose 里大臂是朝外（±X）的，绕 X 轴转会变成"自转"，
   角度怎么拧都够不到桌面上那个点。要"手落在桌面"，只能解一次几何：
   已知肩 S、肘 E、腕 H，臂长 L1(上臂)、L2(前臂)，目标点 T，
   先求肘该落在哪儿（两圆交点），再分别把大臂、小臂拧过去。 */
function wpos(b){ const p = new THREE.Vector3(); b.getWorldPosition(p); return p; }

function spinTo(bone, fromV, toV){
  if(!bone || fromV.lengthSq() < 1e-8 || toV.lengthSq() < 1e-8) return;
  const q = new THREE.Quaternion().setFromUnitVectors(fromV.clone().normalize(), toV.clone().normalize());
  const pq = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(pq);
  bone.quaternion.premultiply(pq.clone().invert().multiply(q).multiply(pq));
  bone.updateMatrixWorld(true);
}

function solveArm(side, target, pole){
  const h = vrm?.humanoid; if(!h) return;
  const up = h.getNormalizedBoneNode(side + 'UpperArm');
  const lo = h.getNormalizedBoneNode(side + 'LowerArm');
  const hd = h.getNormalizedBoneNode(side + 'Hand');
  if(!up || !lo || !hd) return;
  holder.updateMatrixWorld(true);

  const S = wpos(up), E = wpos(lo), H = wpos(hd);
  const L1 = S.distanceTo(E), L2 = E.distanceTo(H);
  const toT = target.clone().sub(S);
  const d = THREE.MathUtils.clamp(toT.length(), 0.03, L1 + L2 - 0.004);
  const dir = toT.clone().normalize();

  // 肘的位置：沿 S→T 走 a，再沿极向量方向偏出去 hh
  const a = (L1*L1 - L2*L2 + d*d) / (2*d);
  const hh = Math.sqrt(Math.max(0, L1*L1 - a*a));
  let pv = pole.clone().normalize();
  pv.sub(dir.clone().multiplyScalar(pv.dot(dir)));
  if(pv.lengthSq() < 1e-6) pv.set(0, -1, 0);
  pv.normalize();
  const E2 = S.clone().add(dir.clone().multiplyScalar(a)).add(pv.multiplyScalar(hh));
  const T2 = S.clone().add(dir.clone().multiplyScalar(d));

  spinTo(up, E.clone().sub(S), E2.clone().sub(S));
  const E3 = wpos(lo), H3 = wpos(hd);
  spinTo(lo, H3.clone().sub(E3), T2.clone().sub(E3));
}

function runIK(){
  if(!vrm?.humanoid || !state.ik) return;
  // 目标点按"她的朝向"算：forward 是脸朝的方向，right 是她的右手边
  const f = new THREE.Vector3(Math.sin(state.facing), 0, Math.cos(state.facing));
  const r = new THREE.Vector3(-f.z, 0, f.x);   // 2026/12/20 她的右手邊（原本 (f.z, 0, -f.x) 其實是左手邊，桌前左右手目標對調、兩手交叉）
  const P = state.pos;
  const down = new THREE.Vector3(0, -1, 0.35);      // 肘朝下偏后，别往外翻
  const put = (side, fwd, side_off, y) => solveArm(side,
    new THREE.Vector3(P.x + f.x*fwd + r.x*side_off, y, P.z + f.z*fwd + r.z*side_off), down);

  // 手臂比例：新模型臂长和参考模型不一样，前伸量要跟着缩放，否则手够不到桌沿
  const armK = THREE.MathUtils.clamp(
    (body().upperArm + body().foreArm) / (B.upperArm + B.foreArm), 0.72, 1.28);

  if(state.ik === 'desk'){
    // 腕落在桌面上：前伸 0.13（她手臂总共 0.284，前伸 0.235 是够不到的），左右各 0.08
    put('left',  0.13 * armK, -0.08 * armK, DESK.top + 0.020);
    put('right', 0.13 * armK,  0.08 * armK, DESK.top + 0.020);
  } else if(state.ik === 'lap'){
    put('left',  0.13 * armK, -0.10 * armK, SEAT + 0.05);
    put('right', 0.13 * armK,  0.10 * armK, SEAT + 0.05);
  }
}

const pitchSignOf = () => (vrm?.meta?.metaVersion === '1' ? 1 : -1);   // 2026/12/21e 低頭方向：VRM 1.0 +X 低頭、VRM 0.x（露露）-X 低頭
const _gazeHead = new THREE.Vector3(); const GAZE_SIGN = 1;   // 2026/12/21 視線：正規化骨架 +y 轉頭朝角色左邊（+X），第二階段實測確認
function nbone(b){ return vrm?.humanoid?.getNormalizedBoneNode(b) || null; }

/* 2026/12/14 手指：模型有完整的手指骨（每隻手 15 根）。原本完全沒人動它們，
 * 所以手指是 T 字姿勢那樣攤平打直的。這裡給一個自然半彎的底子：
 *  · 四指沿著往掌心的方向彎（跟手臂放下同一個轉向，所以用 armSign 處理左右）；
 *    小指彎得最多、食指最少，像人手放鬆時那樣一根比一根彎。
 *  · 拇指往掌心下方收、往食指那邊靠一點。
 * curl：0 = 攤平，1 = 大約握拳的一半。 */
const FINGER_BONES = [];
['left','right'].forEach(s=>{
  ['Index','Middle','Ring','Little'].forEach(F=>['Proximal','Intermediate','Distal'].forEach(J=>FINGER_BONES.push(s+F+J)));
  ['Metacarpal','Proximal','Distal'].forEach(J=>FINGER_BONES.push(s+'Thumb'+J));
});
function relaxHands(armSign, curl){
  ['left','right'].forEach(side=>{
    const sg = side === 'left' ? armSign : -armSign;   // 往掌心彎的 z 方向
    const yIn = side === 'left' ? 1 : -1;              // 拇指往食指靠的 y 方向
    ['Index','Middle','Ring','Little'].forEach((F, i)=>{
      const k = curl * (0.85 + i * 0.15);
      const n1 = nbone(side+F+'Proximal'), n2 = nbone(side+F+'Intermediate'), n3 = nbone(side+F+'Distal');
      if(n1) n1.rotation.set(0, 0, sg * k * 0.55);
      if(n2) n2.rotation.set(0, 0, sg * k * 0.75);
      if(n3) n3.rotation.set(0, 0, sg * k * 0.45);
    });
    const t1 = nbone(side+'ThumbMetacarpal'), t2 = nbone(side+'ThumbProximal'), t3 = nbone(side+'ThumbDistal');
    if(t1) t1.rotation.set(-armSign * 0.30 * (curl + 0.3), yIn * 0.25, 0);
    if(t2) t2.rotation.set(-armSign * 0.20 * (curl + 0.3), 0, sg * 0.10);
    if(t3) t3.rotation.set(0, 0, sg * 0.25 * curl);
  });
}

/* 2026/12/20 腿部軸向：實測正規化骨架，大腿／小腿／腳的 X 軸與 Z 軸在 VRM 0.x（露露）和 VRM 1.0（白、黑）方向相反
 * （+X 在 1.0 把膝蓋往後帶、在 0.x 往前帶；+Z 在 1.0 把左膝往外、在 0.x 往內）。手臂的 armSign 不管腿，所以腿另外用 legSign。 */
const legSign = () => (vrm?.meta?.metaVersion === '1' ? 1 : -1);

/* 2026/12/21f 加融「讓支點在屁股」：原本躺著轉身是繞腳底（holder 原點）轉，屁股和頭會甩一大圈。
 * 躺姿時把 holder 的水平位置補回去，讓屁股（hips）的世界 (x, z) 不管 facing 多少都停在
 * facing = 0 時的位置。state.pos 仍是原本的腳底參考點，存檔、起身、走路都照舊。站、走、坐不動。 */
const _pvL = new THREE.Vector3(), _pvA = new THREE.Vector3(), _pvR = new THREE.Vector3();
const _pvE = new THREE.Euler(0, 0, 0, 'YXZ');
function applyLieHipPivot(){
  if(state.poseName === 'sit_bed') return;   // 2026/12/21g 坐床邊不套躺姿屁股支點
  if(!(state.poseName === 'lie' || Math.abs(state.tiltX) > 0.01)) return;
  const hips = vrm?.humanoid?.getRawBoneNode('hips');
  if(!hips) return;
  holder.updateMatrixWorld(true);
  hips.getWorldPosition(_pvL);
  holder.worldToLocal(_pvL);
  _pvA.copy(_pvL).applyEuler(_pvE.set(state.tiltX, 0, 0));
  _pvR.copy(_pvL).applyEuler(_pvE.set(state.tiltX, state.facing, 0));
  holder.position.x = state.pos.x + _pvA.x - _pvR.x;
  holder.position.z = state.pos.z + _pvA.z - _pvR.z;
}

/* 2026/12/21f 躺床貼床：在 holder 局部座標量身體（不含頭髮、臉）背部／臀部一帶最後面的點。
 * 躺下是 holder 繞 X 轉 -90°，局部 -Z（背後）變成朝下，所以世界高度 = holder.y + 局部 z。
 * 量不到時退回舊算法。 */
const BED_TOP = 0.235 + 0.15/2;   // 實際床墊頂面 0.31（world 床墊 rbox 中心 0.235、厚 0.15）
void BED_TOP_SPEC;
const _lieV = new THREE.Vector3(), _lieInv = new THREE.Matrix4();
// 2026/12/21i 排除頭髮、臉、手機、以及裙擺／外套／鞋等懸垂外衣，避免量到裙擺下緣害坐姿或躺姿整個飛起來
function _bedSkipMesh(o){
  const nm = String(o.name || '');
  if(/hair|face|eye|phone|smart|skirt|jacket|coat|dress|cape|shoes|boots|sandals/i.test(nm)) return true;
  if(o.material){
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    for(const m of ms){
      const mn = String(m?.name || '');
      if(/bottoms_01_cloth|tops_01_cloth|shoes_01_cloth|skirt|jacket|coat|dress|shoes|boots|sandals|hair|face|eye/i.test(mn)) return true;
    }
  }
  return false;
}
function lieBackMinZ(){
  if(!vrm?.scene) return null;
  const hips = vrm.humanoid?.getRawBoneNode('hips');
  vrm.scene.updateMatrixWorld(true);
  holder.updateMatrixWorld(true);
  _lieInv.copy(holder.matrixWorld).invert();
  let hy = 0.5;
  if(hips){ hips.getWorldPosition(_lieV).applyMatrix4(_lieInv); hy = _lieV.y; }
  let minZ = Infinity;
  vrm.scene.traverse(o => {
    if(!o.isMesh || !o.geometry?.attributes?.position) return;
    for(let q = o; q && q !== holder; q = q.parent) if(!q.visible) return;
    if(_bedSkipMesh(o)) return;
    if(o.isSkinnedMesh) o.skeleton?.update?.();
    const pos = o.geometry.attributes.position;
    for(let i = 0; i < pos.count; i++){
      _lieV.fromBufferAttribute(pos, i);
      if(o.isSkinnedMesh) o.applyBoneTransform(i, _lieV);
      _lieV.applyMatrix4(o.matrixWorld).applyMatrix4(_lieInv);
      if(_lieV.y < hy - 0.25 || _lieV.y > hy + 0.40) continue;   // 臀部到上背這一段
      if(Math.abs(_lieV.x) > 0.20) continue;                      // 身體中段，不含手臂外側
      if(_lieV.z < minZ) minZ = _lieV.z;
    }
  });
  return isFinite(minZ) ? minZ : null;
}
function lieLift(){
  const z = lieBackMinZ();
  return z == null ? BED.surf + 0.115 * (body().hipsY / B.hipsY) : (BED_TOP + 0.018) - z;   // 2026/12/21h 加融：躺高 1 指（+1.8 cm）
}

/* 2026/12/21g 坐床邊：在 holder 局部座標量屁股／大腿底面（身體中段、髖附近，不含小腿、腳、手、頭髮、裙擺）最低點。
 * 坐著 holder 沒有傾斜，局部 y 就是相對腳底參考面的高度。 */
function sitBedUnderMinY(){
  if(!vrm?.scene) return null;
  const hips = vrm.humanoid?.getRawBoneNode('hips');
  vrm.scene.updateMatrixWorld(true);
  holder.updateMatrixWorld(true);
  _lieInv.copy(holder.matrixWorld).invert();
  let hz = 0, hy = 0.7;
  if(hips){ hips.getWorldPosition(_lieV).applyMatrix4(_lieInv); hz = _lieV.z; hy = _lieV.y; }
  let minY = Infinity;
  vrm.scene.traverse(o => {
    if(!o.isMesh || !o.geometry?.attributes?.position) return;
    for(let q = o; q && q !== holder; q = q.parent) if(!q.visible) return;
    if(_bedSkipMesh(o)) return;
    if(o.isSkinnedMesh) o.skeleton?.update?.();
    const pos = o.geometry.attributes.position;
    for(let i = 0; i < pos.count; i++){
      _lieV.fromBufferAttribute(pos, i);
      if(o.isSkinnedMesh) o.applyBoneTransform(i, _lieV);
      _lieV.applyMatrix4(o.matrixWorld).applyMatrix4(_lieInv);
      if(_lieV.z < hz - 0.10 || _lieV.z > hz + 0.16) continue;   // 屁股到大腿中段
      if(Math.abs(_lieV.x) > 0.18) continue;                      // 身體中段，不含手
      if(_lieV.y > hy + 0.05) continue;
      if(_lieV.y < minY) minY = _lieV.y;
    }
  });
  return isFinite(minY) ? minY : null;
}

/* 2026/12/21g 床上接點：pose 是 lie 或 sit_bed；slot 沒給時躺＝中線（原本行為）、坐＝床尾。 */
const onBedPose = p => p === 'lie' || p === 'sit_bed';
function bedStandFor(pose, slot){
  const k = pose === 'lie' ? (slot === 'left' || slot === 'right' ? slot : 'foot') : (BED_POINTS.stand[slot] ? slot : 'foot');
  return BED_POINTS.stand[k];
}

function applyPose(name, opts = {}){
  const h = vrm?.humanoid;
  if(!h) return;
  const prev = state.poseName;
  const prevSlot = state.bedSlot;
  // 站起来时先挪出家具，不然她会站在床垫上/椅子上下不来
  // 2026/12/21g 從床上（躺／坐床邊）站起來：站到那個接點對應的床邊站位
  if(name === 'stand' && onBedPose(prev)){ const sp = bedStandFor(prev, prevSlot); state.pos.set(sp.x, 0, sp.z); }
  if(name === 'stand' && prev === 'lie' && !prevSlot) state.pos.set(BED.x, 0, BED.z + BED.l/2 + 0.34);
  if(name === 'stand' && (prev === 'sit' || prev === 'desk')) state.pos.set(CHAIR.x + 0.30, 0, CHAIR.z);
  state.poseName = name;
  if(!onBedPose(name)) state.bedSlot = null;
  // 先复位所有会动的骨头
  // 2026/12/14：加上骨盆、腳趾和全部手指，待機動作會動到它們，換姿勢時一起歸零
  ['hips','spine','chest','upperChest','neck','head',
   'leftShoulder','rightShoulder','leftUpperArm','rightUpperArm','leftLowerArm','rightLowerArm',
   'leftHand','rightHand','leftUpperLeg','rightUpperLeg','leftLowerLeg','rightLowerLeg',
   'leftFoot','rightFoot','leftToes','rightToes', ...FINGER_BONES]
    .forEach(b=>{ const n = nbone(b); if(n) n.rotation.set(0,0,0); });

  // 站姿的底子：手臂从 A 字放下来
  // VRM 1.0 的正規化骨架和 VRM 0.x 左右軸方向相反：同一組 z 轉角在 0.x 是把手放下，
  // 在 1.0 會把手往上抬。這個模型是 VRM 1.0，所以按版本翻轉正負號。
  const armSign = vrm?.meta?.metaVersion === '1' ? -1 : 1;
  /* 2026/12/14 放鬆版：手臂再垂一點、往前一點點；手肘不再打直（往前彎約 18°）；
   * 手腕微微往掌心彎；手指自然半彎、拇指往掌心收。原本是上臂 0.95、小臂只往側面 0.18。 */
  const set = (b, x, y, z) => { const n = nbone(b); if(n) n.rotation.set(x, y, z); };
  const armsDown = (drop = 1.05, elbow = 0.32)=>{
    set('leftUpperArm',  0, -0.10,  armSign * drop);
    set('rightUpperArm', 0,  0.10, -armSign * drop);
    set('leftLowerArm',  0, -elbow,  armSign * 0.10);
    set('rightLowerArm', 0,  elbow, -armSign * 0.10);
    set('leftHand',  0, -0.06,  armSign * 0.12);
    set('rightHand', 0,  0.06, -armSign * 0.12);
  };
  armsDown();
  relaxHands(armSign, 0.55);
  /* 2026/12/14 站姿放鬆（加融：手肘跟肩膀還是太硬／站姿肩膀放鬆／雙手自然下垂擺動）：
   * 只改站著；坐下、書桌前、躺著仍用上面的 armsDown() 原值。
   * 肩膀往下沉一點（左肩 z 負 = 往下，實測）；上臂從 1.05 放到 1.27（含肩膀下沉後離垂直約 15°）
   * （原本約 30°），手腕離大腿外側還有空隙；手肘往前彎 0.28，不鎖直。 */
  if(name === 'stand'){
    set('leftShoulder',  0, 0, -armSign * 0.045);   // 2026/12/20 原本照 VRM 1.0 寫死，VRM 0.x 肩膀會反向上抬
    set('rightShoulder', 0, 0,  armSign * 0.045);
    set('leftUpperArm',  0, -0.14,  armSign * 1.27);
    set('rightUpperArm', 0,  0.14, -armSign * 1.27);
    set('leftLowerArm',  0, -0.28,  armSign * 0.04);
    set('rightLowerArm', 0,  0.28, -armSign * 0.04);
  }
  // 站著膝蓋不鎖死：大腿、膝蓋、腳踝各一點點，腳掌還是平的
  const LS = legSign();
  ['left','right'].forEach(s=>{ set(s+'UpperLeg', LS * -0.03, 0, 0); set(s+'LowerLeg', LS * 0.06, 0, 0); set(s+'Foot', LS * -0.03, 0, 0); });

  state.lift = 0; state.tiltX = 0;
  state.walking = false;
  state.ik = null;
  if(name === 'sit'){ state.ik = 'lap'; relaxHands(armSign, 0.6); }   // 2026/12/14：只加手指放鬆；手臂位置維持原本（不觸發 lap IK，加融說姿勢不要自己改）

  if(name === 'sit' || name === 'desk'){
    state.pos.set(CHAIR.x, 0, CHAIR.z);
    // 大腿抬平、小腿垂下、脚踩地
    const THIGH = -1.75, KNEE = 1.70;   // 搜出来的：膝落在髋高、踝落在 0.263
    if(nbone('leftUpperLeg'))  nbone('leftUpperLeg').rotation.x  = LS * THIGH;
    if(nbone('rightUpperLeg')) nbone('rightUpperLeg').rotation.x = LS * THIGH;
    if(nbone('leftLowerLeg'))  nbone('leftLowerLeg').rotation.x  = LS * KNEE;
    if(nbone('rightLowerLeg')) nbone('rightLowerLeg').rotation.x = LS * KNEE;
    if(nbone('leftFoot'))  nbone('leftFoot').rotation.x  = LS * -0.1;
    if(nbone('rightFoot')) nbone('rightFoot').rotation.x = LS * -0.1;
    // 下沉量 = 座面 - 她的髋高。换人以后髋高变了，这里跟着变，
    // 否则新模型会坐在空气里或者陷进椅子
    // 2026/12/21k 加融「電腦桌椅子坐位高度也調整一下 現在坐到椅子裡面去了」：
    // 原本把髖骨對到椅面 0.410，露露屁股／大腿底面在髖骨下約 8 公分，整個坐進椅墊裡。
    // 改成跟坐床邊同一套只量身體（不含裙擺、外套、鞋）的底面，讓底面剛好貼在椅墊頂面 CHAIR.seat。
    state.lift = CHAIR.seat - body().hipsY;   // 量不到時的退回值
    vrm.update?.(0);   // 腿骨剛轉好，先同步到原始骨架再量底面
    { const u = sitBedUnderMinY(); if(u != null) state.lift = CHAIR.seat - u; }

    if(name === 'desk'){
      // 手放到桌面上这件事拧角度拧不出来（A-pose 是大臂朝外，
      // 绕 X 转只是自转），所以走两骨 IK，见 runIK()
      state.ik = 'desk';
      relaxHands(armSign, 0.35);   // 手放桌上，手指比較攤開
      if(nbone('spine')) nbone('spine').rotation.x = 0.08;
      state.ikDirty = true;
    }
  }

  // 坐下时尾巴会横着扫过椅子/桌面，往身后压一点
  if(state.tail){
    if(name === 'sit' || name === 'desk') state.tail.rotation.set(-0.8, 0, 1.2);
    else if(name === 'lie') state.tail.rotation.set(-0.3, 0, 0.5);
    else state.tail.rotation.set(0, 0, 0);
  }

  if(name === 'sit_bed'){
    // 2026/12/21g 坐床邊：坐在左／右／床尾接點，面向床外，屁股大腿底面貼床墊頂面 0.31
    const slot = ['left','right','foot'].includes(opts.slot) ? opts.slot : 'foot';
    const P = BED_POINTS.sit[slot];
    state.bedSlot = slot;
    state.pos.set(P.x, 0, P.z);
    state.facing = state.faceWant = P.facing;
    const LS2 = LS;
    // 2026/12/21j 配合坐高 0.346（+2 指）與之後晃腳預留離地空隙：大腿水平、小腿自然垂在床緣外
    const TH = 1.62, KN = 1.62, FT = 0.00;
    for(const sd of ['left','right']){
      set(sd+'UpperLeg', LS2 * -TH, 0, 0);
      set(sd+'LowerLeg', LS2 * KN, 0, 0);
      set(sd+'Foot', LS2 * FT, 0, 0);
    }
    state.lift = 0;
    vrm.update?.(0);   // 正規化腿骨剛轉好，先同步到原始骨架再量底面
    const u = sitBedUnderMinY();
    state.lift = u == null ? (BED_TOP + 0.036) - 0.33 : (BED_TOP + 0.036) - u;   // 2026/12/21h 加融：坐高 2 指（+3.6 cm）
  }

  if(name === 'lie'){
    // 躺下时脚底在 pos.z、头顶在 pos.z-B.h，所以把她整个人沿 z 居中到床心
    // 2026/12/21g 左／右躺點：opts.slot 指定；從坐床邊直接躺下沒指定時，左／右坐點對應同側躺點，床尾坐點回中線
    let slot = opts.slot;
    if(slot === undefined && prev === 'sit_bed') slot = (prevSlot === 'left' || prevSlot === 'right') ? prevSlot : 'center';
    if(slot === undefined && prev === 'lie') slot = prevSlot;
    if(!['left','right'].includes(slot)) slot = 'center';
    state.bedSlot = slot;
    const LP = BED_POINTS.lie[slot];
    state.pos.set(LP.x, 0, BED.z + CANON.h/2);
    if(prev === 'sit_bed') { state.facing = state.faceWant = 0; }
    // 躺下：整体绕 X 转 -90°，头朝 -z（床头那头）
    state.tiltX = -Math.PI/2;
    // 2026/12/21f 加融「讓人貼在床上不要浮空」：原本用舊模型髋骨比例算死高度，人浮在床墊上約 10 公分。
    // 改成量這個角色躺姿時背部／臀部（含穿著的衣服）最後面的表面，讓它剛好貼在實際床墊頂面 0.31。
    vrm.update?.(0);   // 2026/12/21g 從坐床邊直接躺下時，先把正規化骨頭同步到原始骨架再量背（不然量到上一個姿勢）
    state.lift = lieLift();
    if(nbone('leftUpperLeg'))  nbone('leftUpperLeg').rotation.z  =  LS * 0.10;
    if(nbone('rightUpperLeg')) nbone('rightUpperLeg').rotation.z = -LS * 0.10;
    // 2026/12/14 躺著放鬆：手臂貼著身體側邊、手肘微彎；一邊膝蓋微彎；腳尖自然往外倒；頭微微側
    armsDown(1.25, 0.18);
    relaxHands(armSign, 0.7);
    set('leftUpperLeg', LS * -0.06, 0, LS * 0.10); set('leftLowerLeg', LS * 0.12, 0, 0);
    set('leftFoot', LS * 0.35, 0.10, 0); set('rightFoot', LS * 0.30, -0.10, 0);
    set('neck', 0, 0.12, 0);
  }

  /* 动作层记着"这一帧给每根骨头加了多少"。姿势刚被整体重写，账本必须清空：
   * 不清的话下一帧会按旧账减一遍，把刚摆好的姿势减坏（腿僵在半空，还查不出来）。
   * 只清账、不动骨头——这一刻骨头就是它该有的样子。 */
  ANIM?.forget();
  ROM?.forget();
  PHONE_API?.onPose();   // 拿著手機換姿勢：新姿勢擺好後重新拿好
}

/* ---------- 互动 ---------- */
const ray = new THREE.Raycaster();
const planeY0 = new THREE.Plane(new THREE.Vector3(0,1,0), 0);
const ptr = new THREE.Vector2(-2,-2);
const hitPt = new THREE.Vector3();
let hovered = null;

function pickFurniture(){
  if(!FURN.length) return null;
  ray.setFromCamera(ptr, cam);
  const hits = ray.intersectObjects(FURN, true);
  if(!hits.length) return null;
  let o = hits[0].object;
  while(o && !FURN.includes(o)) o = o.parent;
  return o || null;
}

function pickInt(){
  if(!INTS.length) return null;
  ray.setFromCamera(ptr, cam);
  const hits = ray.intersectObjects(INTS.map(i => i.obj), true);
  if(!hits.length) return null;
  let o = hits[0].object;
  while(o && !o.userData.int) o = o.parent;
  return o ? o.userData.int : null;
}

/* 2026/12/15 w：可走範圍 = 房間 ∪ 陽台 ∪（拉門開著時）門口那條走道。
 * 終點在陽台：門開著、或人已經在陽台上才給去；門關著人在屋裡，就停在屋裡靠門那邊。人在陽台、門關著，就只能在陽台上走。 */
const isOutX = x => x < lx - 0.05;
/* 2026/12/15 y：開哪一片看她站在哪一邊：z 比門洞中線 FW.z 大 10 公分以上（桌子那邊）→ 前片；小 10 公分以上（床那邊）→ 後片；
 * 在中線 ±10 公分內 → 看她是從哪邊來的（最後一次離中線超過 10 公分時在哪邊），再不然看要去哪裡。屋裡、陽台上都一樣。 */
let lastSideZ = null;
function doorChooseSide(hintZ){
  const z = state.pos.z;
  if (z > FW.z + 0.10) return 'front';
  if (z < FW.z - 0.10) return 'back';
  if (lastSideZ !== null) return lastSideZ > FW.z ? 'front' : 'back';
  if (typeof hintZ === 'number' && Math.abs(hintZ - FW.z) > 0.02) return hintZ > FW.z ? 'front' : 'back';
  return 'front';
}
const DOOR_STANDS = { front: { in: { x: lx + 0.35, z: 0, face: -Math.PI / 2 }, out: { x: lxo - 0.35, z: 0, face: Math.PI / 2 } },
                      back:  { in: { x: lx + 0.35, z: 0, face: -Math.PI / 2 }, out: { x: lxo - 0.35, z: 0, face: Math.PI / 2 } } };
function doorStandFor(p){
  const zc = p === 'front' ? DOOR_ZC : (FW.z0 + (BACK_OPEN - PANEL_W / 2)) / 2;   // 各自全開時開口的中線
  /* 站位選離她近的那一側：已經站在門外那側（陽台，或正要從陽台進來）就站門外，不然站屋裡門前。
   * 回傳的是固定物件（toggle 會拿著它等她轉好），所以不要每次新建。 */
  const out = isOutX(state.pos.x) || (state.walking && isOutX(state.want.x));
  const st = out ? DOOR_STANDS[p].out : DOOR_STANDS[p].in;
  st.z = zc;
  return st;
}
function clampTarget(x, z){
  const outNow = isOutX(state.pos.x), wantOut = isOutX(x);
  if ((wantOut && (doorIsOpen() || outNow)) || (!wantOut && outNow && !doorIsOpen()))
    return [THREE.MathUtils.clamp(x, BALC_NAV.x0, BALC_NAV.x1), THREE.MathUtils.clamp(z, BALC_NAV.z0, BALC_NAV.z1)];
  return [THREE.MathUtils.clamp(x, -ROOM.w/2 + 0.35, ROOM.w/2 - 0.35), THREE.MathUtils.clamp(z, dz + 0.30, Z_FRONT - 0.15)];
}
function walkable(x, z){
  if (x >= -ROOM.w/2 + 0.34 && x <= ROOM.w/2 - 0.34 && z >= dz + 0.30 && z <= Z_FRONT - 0.18) return true;
  if (x >= BALC_NAV.x0 && x <= BALC_NAV.x1 && z >= BALC_NAV.z0 && z <= BALC_NAV.z1) return true;
  if (!doorIsOpen()) return false;
  const g = doorGap();   // 2026/12/15 y：門口走道跟著開的那一片的縫
  return z >= g[0] + 0.17 && z <= g[1] - 0.17 && x >= BALC_NAV.x1 - 0.02 && x <= -ROOM.w/2 + 0.36;
}
/* 直線會穿牆（屋裡 ↔ 陽台）就自動改走門口：屋裡門前 → 門外 → 終點（反過來也一樣）。 */
function routeDoor(){
  if (state._route) return;
  const po = isOutX(state.pos.x), wo = isOutX(state.want.x);
  if (po === wo) return;
  const gz = doorIsOpen() ? doorGapC() : DOOR_ZC;   // 2026/12/15 y：走開著的那道縫的中線
  const pin = new THREE.Vector3(lx + 0.35, 0, gz), pout = new THREE.Vector3(lxo - 0.35, 0, gz);
  const fin = state.want.clone();
  state.via = po ? [pin, fin] : [pout, fin];
  state.want.copy(po ? pout : pin);
  state._route = true;
}

function walkTo(x, z, path){
  state.pending = null; state.via = null; state._route = false;
  applyPose('stand');
  /* 2026/12/27 走路與坐下修正：path = [[x,z],...] 多點路徑，第一點當目前目標，其餘放 via；到中途點不停、直接接下一段 */
  if (Array.isArray(path) && path.length) {
    const pts = path.map(q => { const [ax, az] = clampTarget(q[0], q[1]); return new THREE.Vector3(ax, 0, az); });
    state.want.copy(pts[0]);
    state.via = pts.slice(1);
    state.walking = true;
    poke();
    return;
  }
  const [cx, cz] = clampTarget(x, z);
  state.want.set(cx, 0, cz);
  state.walking = true;
  poke();
}

function flashHint(text){
  hoverEl.textContent = text;
  hoverEl.classList.add('on');
  clearTimeout(flashHint._t);
  flashHint._t = setTimeout(() => { if(!hoveredInt) hoverEl.classList.remove('on'); }, 1100);
}

addEventListener('pointermove', e => {
  ptr.x = (e.clientX/innerWidth)*2 - 1;
  ptr.y = -(e.clientY/innerHeight)*2 + 1;
  poke();

  // 可互动物件优先：指到就亮，太远只提示，不隔空操作
  const it = pickInt();
  if(it){
    hoveredInt = it;
    const near = intDist(it) <= it.reach;
    hoverEl.textContent = near ? `${it.label} · E / 点击` : `${it.label} · 走近一点`;
    hoverEl.classList.add('on');
    document.body.style.cursor = near ? 'pointer' : 'default';
    if(glowOn !== it){
      if(glowOn) glow(glowOn.obj, false);
      glow(it.obj, true);
      glowOn = it;
    }
    return;
  }
  if(glowOn){ glow(glowOn.obj, false); glowOn = null; }
  hoveredInt = null;

  const f = pickFurniture();
  hovered = f;
  if(f){
    hoverEl.textContent = `${f.userData.name} · ${f.userData.hint}`;
    hoverEl.classList.add('on');
    document.body.style.cursor = 'pointer';
  } else {
    hoverEl.classList.remove('on');
    document.body.style.cursor = '';
  }
});

/* 2026/12/15 zc：畫布「點一下走過去」只認直接點在 3D 畫布上的那一下。
 * 按鈕、輸入框、面板上的觸碰一律不算；而且任何 UI 被碰之後 400 毫秒內，畫布上的點擊也不算（平板手指滑出按鈕邊緣會補一個 pointerdown）。 */
window.__uiPressAt = 0;
['pointerdown', 'touchstart', 'mousedown', 'click'].forEach(t => addEventListener(t, e => {
  if(e.target !== renderer.domElement) window.__uiPressAt = performance.now();
}, true));
addEventListener('pointerdown', e => {
  if(!vrm) return;
  if(e.target !== renderer.domElement) return;
  if(performance.now() - window.__uiPressAt < 400) return;
  // 触摸屏上第一下不会有 pointermove，这里必须自己更新指针，否则点哪都点不准
  ptr.x = (e.clientX/innerWidth)*2 - 1;
  ptr.y = -(e.clientY/innerHeight)*2 + 1;

  // ① 可互动物件：够近就动手，不够近就走过去（米塔也是这个规矩）
  const it = pickInt();
  if(it){
    if(intDist(it) <= it.reach){
      useInt(it);
    } else {
      const wp = new THREE.Vector3();
      it.obj.getWorldPosition(wp);
      const dx = state.pos.x - wp.x, dz = state.pos.z - wp.z;
      const len = Math.hypot(dx, dz) || 1;
      walkTo(wp.x + dx / len * 0.55, wp.z + dz / len * 0.55);
      flashHint(`${it.label} · 走近一点`);
    }
    return;
  }

  // ② 家具
  const f = pickFurniture();
  if(f){
    const u = f.userData;
    state.pending = { at: u.spot.clone(), face: u.face, action: u.action };
    state.want.copy(u.spot);
    state.faceWant = u.face;
    state.poseName = 'walking';
    state.lift = 0; state.tiltX = 0;
    applyPose('stand');
    state.walking = true;
    poke();
    return;
  }
  // ③ 地面
  ray.setFromCamera(ptr, cam);
  if(ray.ray.intersectPlane(planeY0, hitPt)){
    walkTo(hitPt.x, hitPt.z);
  }
});

/* ---------- 导入一个模型：先看清它，再收下 ----------------------------
 * 为什么不能像以前那样"拖进来就 load"：
 *   一个缺 hips 的模型照样渲染得出来，然后所有动作都从错误的地方起算——
 *   看起来像我们动作写错了，实际是模型不合格。所以**在收下之前**就说清楚。
 *
 * 三步：解析 → 判定 → 落盘。
 *   判定不过：把缺什么、会怎样列出来，不加载。
 *   没起服务（file:// 打开）：仍然能临时用，但明说"这次关掉就没了"。
 */
const escHtml = (t) => String(t == null ? '' : t)
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function inspectFile(f){
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('读不了这个文件'));
    fr.onload = () => {
      const ab = fr.result;
      loader.parse(ab, '', (gltf) => {
        const v = gltf.userData.vrm;
        let h = 0;
        try {
          const box = new THREE.Box3().setFromObject((v && v.scene) || gltf.scene);
          h = box.getSize(new THREE.Vector3()).y;
        } catch (e) { /* 量不出来交给 inspect 判 */ }
        resolve({ ab, sum: summarize(v, { height: h }) });
      }, () => reject(new Error('解析失败：可能不是完整的 VRM，或者文件损坏了')));
    };
    fr.readAsArrayBuffer(f);
  });
}

async function importModel(f){
  if(!/\.(vrm|glb)$/i.test(f.name)){ showPick('<b>只认 .vrm / .glb</b>'); return; }
  const baseName = f.name.replace(/\.(vrm|glb)$/i, '');

  tip.style.display = '';
  tip.innerHTML = `<div class="box">正在看 ${escHtml(baseName)}…<div class="sub">读骨骼、量身高</div></div>`;

  let got;
  try { got = await inspectFile(f); }
  catch (e) {
    showPick(`<b>${escHtml(baseName)}</b><div class="sub">${escHtml(e.message)}</div>`);
    return;
  }

  const verdict = inspect(got.sum);
  const facts = verdict.facts;
  if(!verdict.ok){
    /* 每条 fatal 都是一整句话（见 model-import.mjs 里的注释：
     * 只说"导入失败"等于什么都没说）。 */
    showPick(`<b>这个模型进不了房间</b>
      <div class="sub">${verdict.fatal.map(x => '· ' + escHtml(x)).join('<br>')}</div>
      <div class="sub">量到：高 ${facts.height.toFixed(2)} m · 骨 ${facts.bones} 根 · 材质 ${facts.materials}</div>`);
    return;
  }

  /* 落盘。名字冲突就自动加后缀——同一个模型拖两次是常事，
   * 直接报错会让人以为坏了。 */
  const base = slugify(baseName, 'model');
  const q = (slug) => new URLSearchParams({ name: slug, label: '3D', author: facts.author || '', license: '' });
  let saved = null, err = null;
  for(let i = 0; i < 5 && !saved; i++){
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    try{
      const r = await fetch('/api/model?' + q(slug), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: got.ab,
      });
      const j = await r.json().catch(() => ({}));
      if(r.ok && j.ok){ saved = j; break; }
      if(r.status === 409) continue;             // 重名，换一个再来
      err = j.error || ('HTTP ' + r.status);
      break;
    }catch(e){ err = '连不上本地服务'; break; }
  }

  if(saved){
    const warn = verdict.warn.length
      ? `<div class="sub" style="color:#ffd9a8">提醒：${verdict.warn.map(escHtml).join('；')}</div>` : '';
    tip.style.display = '';
    tip.innerHTML = `<div class="box">收下了：${escHtml(baseName)}<div class="sub">存在 ${escHtml(saved.src)}，下次打开还在</div>${warn}</div>`;
    setTimeout(() => { tip.style.display = 'none'; }, 2600);
    /* 用服务端的路径加载，不是 objectURL——这样刷新之后还是它。 */
    loadChar({ id: saved.id, characterId: saved.id, kind: 'vrm', label: '3D',
               name: baseName, file: saved.src });
    return;
  }

  /* 没存下来，但还能用。**必须明说**：否则他下次打开发现模型没了，
   * 会以为是"导入功能坏了"，实际是"没有服务端可写"。 */
  showPick(`<b>能看，但没存下来</b>
    <div class="sub">${escHtml(err || '本地服务没接上')}。要先 <code>node tools/serve.mjs</code> 打开这个页面，
    导入的模型才会留在 assets/vrm/ 里；现在这一次关掉页面就没了。</div>`);
  loadChar({ id: 'local', characterId: 'local', kind: 'vrm', label: '临时',
             name: baseName, file: URL.createObjectURL(f) });
}

// 拖文件
addEventListener('dragover', e=>{ e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e=>{ if(e.clientX<=0 || e.clientY<=0) document.body.classList.remove('drag'); });
addEventListener('drop', e=>{
  e.preventDefault(); document.body.classList.remove('drag');
  const f = e.dataTransfer.files?.[0];
  if(!f) return;
  if(!/\.(vrm|glb)$/i.test(f.name)){ showPick('<b>只认 .vrm / .glb</b>'); return; }
  importModel(f);
});
bindPick();

const FACE_MAP = [['happy','开心'],['angry','生气'],['sad','难过'],['relaxed','放松'],['surprised','惊讶']];
function buildFaceButtons(){
  const bar = document.getElementById('bar');
  bar.innerHTML = '';
  const has = vrm?.expressionManager?.expressionMap;
  if(has) FACE_MAP.forEach(([k,label])=>{
    if(!has[k]) return;
    const b = document.createElement('button');
    b.textContent = label;
    b.dataset.f = k;
    b.onclick = ()=>{
      state.expr = (state.expr === k) ? null : k;
      [...bar.querySelectorAll('[data-f]')].forEach(c=>c.classList.toggle('on', c.dataset.f === state.expr));
      poke();
    };
    bar.appendChild(b);
  });
  const sep = document.createElement('span'); sep.className = 'sep'; bar.appendChild(sep);
  if(state.props?.length){
    const pb = document.createElement('button');
    pb.textContent = '道具';
    pb.classList.toggle('on', !state.propsOff);
    pb.onclick = ()=>{
      state.propsOff = !state.propsOff;
      state.props.forEach(o=> o.visible = !state.propsOff);
      pb.classList.toggle('on', !state.propsOff);
      poke();
    };
    bar.appendChild(pb);
  }
  const sty = document.createElement('button');
  sty.title = '米塔 / 赛璐璐 / 柔光 —— 只换成像，不换模型';
  sty.textContent = STYLES[STYLE].label;
  sty.onclick = () => {
    const keys = Object.keys(STYLES);
    STYLE = keys[(keys.indexOf(STYLE) + 1) % keys.length];
    styleChar(vrm);
    sty.textContent = STYLES[STYLE].label;
    poke();
  };
  bar.appendChild(sty);
  const who = document.createElement('button');
  who.textContent = '换人';
  who.title = '换一个 VRM，房间和互动不用改';
  who.onclick = openWho;
  bar.appendChild(who);
  const st = document.createElement('button');
  st.textContent = '站起来';
  st.onclick = ()=>{ state.pending = null; applyPose('stand'); state.lift = 0; poke(); };
  bar.appendChild(st);
  poke();
}

/* ---------- 角色面板：注册表里的任何一个都能进来 ---------- */
let REG = null;

function openWho(){
  const box = document.getElementById('who');
  box.classList.add('on');
  const list = document.getElementById('whoList');
  list.innerHTML = '';
  const arr = REG?.characters || [];
  if(!arr.length){
    list.innerHTML = '<div class="whoRow"><b style="color:#a8947f">注册表是空的</b></div>';
  }
  arr.forEach(c => {
    const bodies = avatarsOf(c);
    const canRoom = bodies.some(m => !m.use || m.use.includes('room'));
    const row = document.createElement('div');
    row.className = 'whoRow' + (CHAR.characterId === c.id ? ' on' : '');

    // 每具身体一个小标签：能进房间的实心，进不了的划掉，当前在用的高亮
    const chips = bodies.map(m => {
      const ok  = !m.use || m.use.includes('room');
      const cur = CHAR.avatarId === m.id;
      const tipTxt = ok ? (m.use||[]).join(' / ') : '进不了房间';
      return `<span class="k${ok ? '' : ' no'}${cur ? ' cur' : ''}" title="${tipTxt}">${m.label || m.kind}</span>`;
    }).join('');

    /* 署名要跟"现在这具身体"走，不跟第一具走。
       同一角色的两套皮作者常常不同（原画 / 建模 / 3D 转制），写错就是侵权。 */
    const curBody = bodies.find(m => m.id === CHAR.avatarId);
    const roomBody = bodies.find(m => m.kind === 'vrm');
    const shown = curBody || roomBody || bodies[0] || {};
    const cr = shown.credit || {};
    row.innerHTML = '<span class="dot"></span><div>'
      + `<b>${c.name}</b><i>${cr.author || cr.art || c.author || '未知作者'}</i>`
      + (chips ? `<span class="chips">${chips}</span>` : '')
      + (!canRoom ? `<em>没有 3D 身体，进不了房间</em>` : '')
      + '</div>';

    row.onclick = () => {
      const m = pickAvatar(c, 'room');
      if(!m){
        showPick(`<b>${c.name} 没有能进房间的身体</b>
          <div class="sub">房间需要 VRM（3D 骨骼）。这个角色只有 Live2D 或立绘。</div>
          <div class="sub">给它在 <code>assets/characters.json</code> 里加一个 <code>kind: "vrm"</code> 的身体，就能进来了。</div>`);
        return;
      }
      box.classList.remove('on');
      if(window.__switchChar && ['shiromoji', 'kuromoji', 'milkylulu'].includes(c.id)) window.__switchChar(c.id, m.id);   // 2026/12/28a 面板換人也各自回到自己的位置姿勢
      else loadChar(asAvatar(c, m));
    };
    list.appendChild(row);
  });
  document.getElementById('whoFile').onchange = e => {
    const f = e.target.files?.[0];
    if(!f) return;
    box.classList.remove('on');
    importModel(f);
  };
  clearTimeout(dimT); document.getElementById('bar').classList.remove('dim');
}

document.getElementById('whoX').onclick = () => document.getElementById('who').classList.remove('on');

let dimT;
function poke(){
  const bar = document.getElementById('bar');
  if(!bar) return;
  bar.classList.remove('dim');
  clearTimeout(dimT);
  dimT = setTimeout(()=>bar.classList.add('dim'), 3200);
}

/* ============================================================
   五、每帧
   ============================================================ */
const clock = new THREE.Clock();


/* ============================================================
   五、互动内核
   ------------------------------------------------------------
   先把话说清楚：米塔是 Unity + IL2CPP 的商业游戏，没有开源、没有
   可调用的 SDK，也没有 Mod 接口能拿到它的移动/交互组件，所以
   "直接套用它游戏里的那套"这条路不存在（就算把资源抽出来用，
   也是侵权）。能搬过来的是它的**结构**，而它的结构非常朴素：
     ① 射线选取：指到才亮，指不到没有任何反馈
     ② 距离门槛：太远只提示"走近一点"，绝不隔空互动
     ③ 物件状态机：每个东西有自己的开/关和过渡动画
   它的"完善感"其实来自后面三样：动画、音效、内容量，不是系统复杂。
   下面这段就是这三层；以后加一件家具，写一行 interactable() 就行。
   ============================================================ */
const INTS = [];
let hoveredInt = null, glowOn = null;

function interactable(obj, label, opt = {}){
  const it = {
    obj, label,
    reach: opt.reach ?? 0.95,
    use: opt.use || (() => {}),
    on: opt.on ?? false,
  };
  obj.userData.int = it;
  INTS.push(it);
  return it;
}

/* 高亮只在"指到的那一刻"克隆材质，离开立刻还原。
   直接改共享材质的话，整间屋子会跟着一起发光 —— 这里最容易踩。 */
function glow(obj, on){
  obj.traverse(o => {
    if(!o.isMesh || !o.material || o.material.isArray) return;
    if(on){
      if(!o.userData._m){ o.userData._m = o.material; o.material = o.material.clone(); }
      if(o.material.emissive){
        o.material.emissive.setHex(0x5c3a1c);
        o.material.emissiveIntensity = 1;
      }
    } else if(o.userData._m){
      o.material.dispose?.();
      o.material = o.userData._m;
      delete o.userData._m;
    }
  });
}

/* 距离用包围盒中心算，不用 group 原点 —— 顶灯和窗帘的组原点都在 (0,0,0)，
   直接取原点会让"距离"变成到房间中心，看起来能互动其实隔着两米 */
const _box = new THREE.Box3(), _cen = new THREE.Vector3();
function intDist(it){
  _box.setFromObject(it.obj);
  _box.getCenter(_cen);
  return Math.hypot(_cen.x - state.pos.x, _cen.z - state.pos.z);
}

function nearestInt(){
  let best = null, bd = Infinity;
  for(const it of INTS){
    const d = intDist(it);
    if(d < bd){ bd = d; best = it; }
  }
  return { it: best, d: bd };
}

function useInt(it, by = 'him'){
  if(!it) return;
  it.on = !it.on;
  it.use(it.on);
  poke();
  // 世界变了，报一声。by 只区分"他按的"和"她自己按的"——
  // 她自己按的不该再报回给她，否则她会跟自己较劲（灭了又开、开了又灭）
  window.__worldChanged?.(by);
}

/* ---------- WASD：相机相对移动，她自己转身 ---------- */
const keys = new Set();
addEventListener('keydown', e => {
  // 在输入框里打字不该让她走起来
  if(e.target && e.target.closest && e.target.closest('input,textarea')) return;
  const k = e.key.toLowerCase();
  if(k === 'e'){
    const n = nearestInt();
    if(n.it && n.d <= n.it.reach) useInt(n.it);
    return;
  }
  if(['w','a','s','d','shift','arrowup','arrowdown','arrowleft','arrowright'].includes(k)) keys.add(k);
});
addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

const _dir = new THREE.Vector3(), _right = new THREE.Vector3();
/* 上一帧的位置：动作层要拿它算"这一帧真走了多远"（按键和 walkTo 两条路都算）。 */
const _prevPos = new THREE.Vector3();

function moveByKeys(dt){
  const f = ((keys.has('w') || keys.has('arrowup')) ? 1 : 0) - ((keys.has('s') || keys.has('arrowdown')) ? 1 : 0);
  const side = ((keys.has('d') || keys.has('arrowright')) ? 1 : 0) - ((keys.has('a') || keys.has('arrowleft')) ? 1 : 0);
  if(!f && !side) return false;
  if(state.poseName !== 'stand') applyPose('stand');     // 坐着躺着先站起来
  state.walking = false;
  state.pending = null;
  cam.getWorldDirection(_dir); _dir.y = 0; _dir.normalize();
  _right.set(-_dir.z, 0, _dir.x);                        // 屏幕右 = 视线右
  _dir.multiplyScalar(f).addScaledVector(_right, side);
  if(_dir.lengthSq() < 1e-6) return false;
  _dir.normalize();
  const spd = keys.has('shift') ? 1.25 : 0.80;           // 她 1.36 m，0.8 m/s 已经是小跑
  const px = state.pos.x, pz = state.pos.z;
  state.pos.addScaledVector(_dir, spd * dt);
  if (!walkable(px, pz)) {   // 本來就站在範圍外（例如快照放的）：照舊夾回房間
    state.pos.x = THREE.MathUtils.clamp(state.pos.x, -ROOM.w/2 + 0.34, ROOM.w/2 - 0.34);
    state.pos.z = THREE.MathUtils.clamp(state.pos.z, ZC - ROOM.d/2 + 0.30, Z_FRONT - 0.18);
  } else if (!walkable(state.pos.x, state.pos.z)) {   // 2026/12/15 w：撞牆就沿牆滑，門開著才走得出去
    if (walkable(state.pos.x, pz)) state.pos.z = pz;
    else if (walkable(px, state.pos.z)) state.pos.x = px;
    else { state.pos.x = px; state.pos.z = pz; }
  }
  state.faceWant = Math.atan2(_dir.x, _dir.z);
  return true;
}

/* ---------- 灯光/窗帘的过渡（不做 tween 库，一条插值就够） ---------- */
const C_ON = new THREE.Color(0xffd9a2), C_OFF = new THREE.Color(0x3a322c);
const C_OFF_PENDANT = new THREE.Color(0x15120f);   // 2026/12/14 頂燈關掉時燈泡的顏色，比共用的 C_OFF 更暗
const MON_ON = new THREE.Color(0xffffff), MON_OFF = new THREE.Color(0x0b0d10);   // 電腦螢幕開／關的顏色（乘在桌布上）
function doorTargetZ(p){
  const a = doorAmt(p);
  return p === 'front' ? SLIDE.closedZ - TRAVEL * a : BACK_CLOSED + (BACK_OPEN - BACK_CLOSED) * a;
}

function animateInts(dt){
  tickDaylight(dt);
  STRIP.tick(dt);   // 2026/12/16 l 燈條
  if(REF.wallClock){   // 2026/12/14 掛鐘的藏光和日月窗小燈：跟著窗外亮暗和三盞燈（值沒變就直接返回）
    const lamps = Math.min(1, (REF.lampLight ? REF.lampLight.intensity / 1.15 * 0.5 : 0)
      + (REF.pendantLight ? REF.pendantLight.intensity / PEND_I * 0.8 : 0)
      + (REF.floorLight ? REF.floorLight.intensity / 1.25 * 0.6 : 0));
    REF.wallClock.tick();   // 2026/12/15 秒針：每幀檢查步數，沒變就返回
    REF.wallClock.update(DAY.k, lamps);
  }
  const k = Math.min(1, dt * 6.5);
  if(REF.lampLight){
    REF.lampLight.intensity += ((REF.lampOn ? 1.15 : 0) - REF.lampLight.intensity) * k;
    if(REF.lampBulb) REF.lampBulb.material.color.lerp(REF.lampOn ? C_ON : C_OFF, k);
  }
  if(REF.pendantLight){
    REF.pendantLight.intensity += ((REF.pendantOn ? PEND_I * (REF.lampK || 1) : 0) - REF.pendantLight.intensity) * k;
    if(!REF.pendantOn && REF.pendantLight.intensity < 0.001) REF.pendantLight.intensity = 0;   // 2026/12/14 關燈後確實歸零；不動 visible，避免燈光數變了重編著色器
    REF.ceilUpdate?.(REF.pendantLight.intensity / PEND_I);   // 2026/12/15 u：吸頂燈罩面發光、開關夜光、搖桿
  }
  if(REF.cbA){   // 2026/12/16 m 窗簾盒夜燈：慢慢淡入淡出；關著時不更新陰影圖
    const kc = Math.min(1, dt * 2.5);
    REF.cbK += ((REF.cbOn ? 1 : 0) - REF.cbK) * kc;
    if(!REF.cbOn && REF.cbK < 0.002) REF.cbK = 0;
    const kk = REF.cbK * (REF.cbToneK[REF.cbTone] || 1);
    REF.cbA.intensity = REF.cbIA * kk; REF.cbB.intensity = REF.cbIB * kk;
    const su = REF.cbK > 0; if(su && !REF.cbA.shadow.autoUpdate) REF.cbA.shadow.needsUpdate = true; REF.cbA.shadow.autoUpdate = su;
  }
  if(REF.floorLight){
    REF.floorLight.intensity += ((REF.floorOn ? 1.25 : 0) - REF.floorLight.intensity) * k;
    if(REF.floorBulb) REF.floorBulb.material.color.lerp(REF.floorOn ? C_ON : C_OFF, k);
  }
  REF.monShow?.tick();   // 2026/12/15 g 螢幕幻燈片
  if(REF.monLight){
    REF.monLight.intensity += ((REF.monitorOn ? 2.0 : 0) - REF.monLight.intensity) * k;
    if(REF.monScreen) REF.monScreen.color.lerp(REF.monitorOn ? MON_ON : MON_OFF, k);
  }
  if(REF.doorPanel){   // 2026/12/15 w 拉門滑動；2026/12/15 y 兩片、半開／全開
    REF.doorMeshes = { front: REF.doorPanel, back: REF.doorFixed };
    const kk = Math.min(1, dt * 3.2);
    REF.doorPanel.position.z += (doorTargetZ('front') - REF.doorPanel.position.z) * kk;
    REF.doorFixed.position.z += (doorTargetZ('back') - REF.doorFixed.position.z) * kk;
  }
  {   // 2026/12/15 w 扶手藏光
    const tr = REF.railOn ? RAIL_I : 0;
    RG.uRail.value += (tr - RG.uRail.value) * k;
    if (!REF.railOn && RG.uRail.value < 1e-4) RG.uRail.value = 0;
    const tg = REF.railRgbOn ? RGB_I : 0;   // 2026/12/16 k：RGB 那一路，開關慢慢淡入淡出；換色也慢慢過渡
    RG.uRgb.value += (tg - RG.uRgb.value) * k;
    if (!REF.railRgbOn && RG.uRgb.value < 1e-4) RG.uRgb.value = 0;
    { const tc = RGB_COLORS[REF.railRgbColor] || RGB_COLORS.blue, c = RG.uRgbCol.value; c.r += (tc[0] - c.r) * k; c.g += (tc[1] - c.g) * k; c.b += (tc[2] - c.b) * k; }
    const railAny = REF.railOn || REF.railRgbOn;
    if (REF.railSw) REF.railSw.update(railAny, railAny ? 0 : (1 - 0.7 * DAY.k), 0.10 + 0.80 * DAY.k + 0.25 * Math.min(1, Math.max(RG.uRail.value / RAIL_I, RG.uRgb.value / RGB_I)), 0.25);   // 2026/12/16：同上   // 2026/12/15 zg 星光開關：蹺蹺板翹向、夜光、反射亮度
  }
  if(REF.curtains.length) REF.curtains.forEach(p => {
    const t = REF.curtainOpen ? p.z1 : p.z0;
    p.m.position.z += (t - p.m.position.z) * k;
    if (p.s1 != null) {   // 落地窗窗簾：開＝收攏、關＝展開（舊窗沒有 s1，不受影響）
      const ts = REF.curtainOpen ? p.s1 : p.s0;
      p.m.scale.x += (ts - p.m.scale.x) * k;
    }
  });
}

/* ---------- 登记：现在只有三件，够验证机制了 ---------- */
const pendantInt = interactable(REF.pendant, '顶灯', { reach: 1.7, on: true, use: on => REF.pendantOn = on });
/* 2026/12/15 u：開關頂燈時她走到牆上開關前面（門框旁），背對鏡頭面向牆。room-bridge 的 toggle 看到 stand 就走到這裡。 */
pendantInt.stand = { x: SWITCH.x, z: dz + SWITCH.stand, face: Math.PI };
interactable(REF.lampGroup,   '台灯', { reach: 1.05, on: true, use: on => REF.lampOn = on });
const curtainInt = interactable(REF.curtainGroup,'窗帘', { reach: 1.5, on: true, use: on => REF.curtainOpen = on });
/* 2026/12/16 h：窗簾組的原點在 (0,0,0)，toggle 以前拿原點算距離，站在窗簾旁（-2.17,-0.11）也以為離 2.17 m，就走到房間中心附近。
 * 改成：位置用兩片窗簾的包圍盒中心；固定站位在窗簾正前方（左牆內 0.35）、面向窗簾。已經在窗簾旁邊（離站位 1.0 內）就不動、不轉身。 */
curtainInt.center = () => { const b = new THREE.Box3().setFromObject(REF.curtainGroup); const c = b.getCenter(new THREE.Vector3()); return { x: c.x, z: c.z }; };
curtainInt.stand = { x: lx + 0.35, z: FW.z, face: -Math.PI / 2, near: 1.0 };
interactable(REF.floorGroup,  '落地灯', { reach: 1.15, on: true, use: on => REF.floorOn = on });
interactable(REF.monGroup,    '电脑屏幕', { reach: 1.2, on: true, use: on => REF.monitorOn = on });
/* 2026/12/15 w：陽台拉門（door:1）、扶手燈（lamp:4）。都要先走到門邊才按，不隔空開關。
 * 拉門的站位看她在哪：屋裡 → 門前面向門；陽台上 → 門外面向屋裡。開門時窗簾若關著，順手拉開（不然會穿過布走出去）。 */
if (REF.doorPanel) {
  const pullCurtain = () => { const c = INTS.find(i => i.label === '窗帘'); if (c && !c.on) { c.on = true; c.use(true); } };
  const doorInt = interactable(REF.doorPanel, '阳台门', { reach: 1.0, on: false, use: on => {   // 點門板：開＝自動選邊全開、關＝兩片都關
    if (on) { doorSet(doorChooseSide(), 'full'); pullCurtain(); } else { SDOOR.front = SDOOR.back = 'closed'; REF.doorOpen = false; }
    doorInt.on = doorIsOpen();
  } });
  /* 2026/12/15 y：room-bridge 的 toggle door:1 用這個。panel: front|back|auto，open: half|full，close: 兩片都關 */
  doorInt.door = {
    state: () => ({ front: SDOOR.front, back: SDOOR.back }),
    choose: hintZ => doorChooseSide(hintZ),
    openPanel: () => doorOpenPanel(),
    stand: p => doorStandFor(p),
    set(p, amt){
      if (amt === 'closed') { SDOOR.front = SDOOR.back = 'closed'; REF.doorOpen = false; }
      else { doorSet(p, amt); pullCurtain(); }
      doorInt.on = doorIsOpen();
    },
    settled(){ return ['front', 'back'].every(p => Math.abs(REF.doorMeshes[p].position.z - doorTargetZ(p)) < 0.02); },
  };
  Object.defineProperty(doorInt, 'stand', { enumerable: true, get(){
    const p = doorInt._plan || (doorIsOpen() ? doorOpenPanel() : doorChooseSide());
    return doorStandFor(p);
  } });
  const railInt = interactable(REF.railSwitch, '扶手灯', { reach: 0.9, on: false, use: on => REF.railOn = on });
  railInt.stand = { x: RSW_STAND.x, z: RSW_STAND.z, face: RSW_STAND.face };
  /* 2026/12/16 k：RGB 那一路。railInt.on／use 仍然只管原本的暖白燈；RGB 另外用 rgbCtl（toggle 帶 channel、set_balcony_rgb 用） */
  railInt.rgbCtl = {
    on: () => !!REF.railRgbOn, color: () => REF.railRgbColor, colors: () => Object.keys(RGB_COLORS), zh: c => RGB_ZH[c] || c,
    setOn: v => { REF.railRgbOn = !!v; window.__poke && window.__poke(); },
    setColor: c => { if (!RGB_COLORS[c]) return false; REF.railRgbColor = c; window.__poke && window.__poke(); return true; },
    /* 快照／重新載入：直接到位，不淡入 */
    restore: (v, c) => { if (c && RGB_COLORS[c]) { REF.railRgbColor = c; const k2 = RGB_COLORS[c]; RG.uRgbCol.value.setRGB(k2[0], k2[1], k2[2]); } REF.railRgbOn = !!v; RG.uRgb.value = v ? RGB_I : 0; },
  };
  window.__railRgb = railInt.rgbCtl;
}

/* 2026/12/16 m：窗簾盒夜燈 = lamp:5。跟地板燈條一樣用手機控制（加融：不用牆上開關）：
 * 沒有實體開關、沒有 stand；toggle／set_lamp_tone 要先拿著手機（room-bridge 檢查 it.phoneCtl），手機 App 底下有開關和三種燈色。
 * 物件只是個空的 Group（沒有網格，點不到、也不會被高亮）；reach 0，不會被當成「最近的東西」。 */
if (REF.cbA) {
  const cbObj = new THREE.Group(); cbObj.name = 'curtainBoxLightProxy'; cbObj.position.set(REF.cbA.position.x, REF.cbA.position.y, REF.cbA.position.z); scene.add(cbObj);
  const cbInt = interactable(cbObj, '窗簾盒燈', { reach: 0, on: false, use: on => { REF.cbOn = !!on; STRIP.ctl.redraw(); } });
  cbInt.phoneCtl = true;
  const API = {
    on: () => !!REF.cbOn, tone: () => REF.cbTone, tones: () => ['white', 'now', 'warm'],
    zh: t => ({ white: '白光', now: '現在的暖白', warm: '更黃的暖光' })[t] || t,
    setOn: v => { REF.cbOn = !!v; cbInt.on = !!v; STRIP.ctl.redraw(); window.__poke && window.__poke(); },
    setTone: t => { const ok = REF.cbSetTone(t); STRIP.ctl.redraw(); return ok; },
    restore: (v, t) => { if (t && REF.cbSetTone(t)) {} REF.cbOn = !!v; cbInt.on = !!v; REF.cbK = v ? 1 : 0; STRIP.ctl.redraw(); },
    text: () => '窗簾盒夜燈' + (REF.cbOn ? '開' : '關') + '（' + API.zh(REF.cbTone) + '）',
  };
  window.__curtainLight = API;
  STRIP.ctl.setExtra(() => ({ on: !!REF.cbOn, tone: REF.cbTone }));
}

/* 表现层接手：骨头从 nbone 取，姿势从 state 读。 */
const PERF_API = createPerf({ nbone, state, getArmSign: () => (vrm?.meta?.metaVersion === '1' ? -1 : 1) });
const PERF = PERF_API.PERF;
const perfGesture = PERF_API.gesture;
const perfOnSay = PERF_API.onSay;
const perfOnEmotion = PERF_API.onEmotion;
const perfTick = PERF_API.tick;
const ROM = createRomGuard({ THREE, nbone, getArmSign: () => (vrm?.meta?.metaVersion === '1' ? -1 : 1) });
PHONE_API = createPhone({ THREE, scene, state, holder, getVrm: () => vrm, nbone, solveArm,
  animApplied: () => ANIM?.raw?.applied || null,
  perfApplied: () => PERF_API.PERF.applied,
  perfStop: () => { PERF_API.clear(); PERF_API.PERF.g = null; } });
window.__PERF = PERF_API.debug;

/* 2026/12/15 zh 有變化才畫（ondemand=1）用的 */
let _drawTail = 3, _drawSig = '';
window.__requestRender = (n = 3) => { _drawTail = Math.max(_drawTail, n); };
{ const LM = THREE.DefaultLoadingManager, prevP = LM.onProgress, prevL = LM.onLoad;
  LM.onProgress = (...a) => { _drawTail = Math.max(_drawTail, 30); prevP && prevP(...a); };
  LM.onLoad = (...a) => { _drawTail = Math.max(_drawTail, 30); prevL && prevL(...a); }; }
function _viewSig(){
  const e = cam.matrixWorld.elements; let s = '';
  for (let i = 0; i < 16; i++) s += e[i].toFixed(3) + ',';
  s += cam.fov.toFixed(2) + '|' + state.pos.x.toFixed(3) + ',' + state.pos.z.toFixed(3) + ',' + state.facing.toFixed(3) + ',' + state.poseName + ',' + (state.phone ? 1 : 0) + (state.phoneRaised ? 1 : 0) + '|';
  for (const it of (window.__INTS || [])) s += it.on ? 1 : 0;
  s += (REF.railRgbOn ? 1 : 0) + REF.railRgbColor;
  s += '|' + STRIP.ctl.sig();   // 2026/12/16 l
  s += '|' + (REF.cbK || 0).toFixed(3) + REF.cbTone;   // 2026/12/16 m 窗簾盒夜燈
  try { s += '|' + (window.__CLOTHES ? window.__CLOTHES.describe() + JSON.stringify(window.__CLOTHES.colors()) : ''); } catch {}
  return s + '|' + DAY.k.toFixed(3) + '|' + (vrm ? 1 : 0) + '|' + scene.children.length;
}
function tick(){
  if (NO_RENDER) setTimeout(tick, 100); else requestAnimationFrame(tick);
  /* 2026/12/15 zh 走路改照真實時間：realDt 是真的過了多久（一次最多補 1 秒，長時間暫停回來不會暴衝），
   * 位移拆成每段最多 0.05 秒一步一步算，所以畫面再慢她也準時走到。
   * 其他動畫（彈簧骨、表情、步態）仍用夾在 0.05 的 dt，避免一次跳太大炸開。 */
  const realDt = Math.min(clock.getDelta(), 1.0);
  const dt = Math.min(realDt, .05);
  state.t += dt;

  /* 这一帧她实际挪了多远——不是按键的速度，是**真的位移**。
   * 走路有两条路（WASD 和 walkTo 走去看某个东西），只有量位移能把两条都算上。
   * 动作层拿它推进步态相位：走多快，腿摆多快。 */
  _prevPos.copy(state.pos);

  moveByKeys(dt);
  animateInts(dt);

  if(vrm){
    // 走位
    if (Math.abs(state.pos.z - FW.z) > 0.10) lastSideZ = state.pos.z;   // 2026/12/15 y
    for(let _rem = realDt, _n = 0; _rem > 1e-6 && _n < 40 && state.walking && state.poseName !== 'sit' && state.poseName !== 'desk' && state.poseName !== 'lie' && state.poseName !== 'sit_bed'; _n++){
      const sdt = Math.min(_rem, .05); _rem -= sdt;   // 2026/12/15 zh 分段
      routeDoor();   // 2026/12/15 w
      /* 2026/12/15 y：要穿過門口、但那片只開一半：先把她這邊那片推到全開，推好之前站在門前等 */
      let doorWait = false;
      if (isOutX(state.pos.x) !== isOutX(state.want.x)) {
        const p = doorOpenPanel();
        if (p && SDOOR[p] === 'half') { SDOOR[p] = 'full'; state.doorPushed = p; }
        if (p && REF.doorMeshes) { const m = REF.doorMeshes[p], tz = doorTargetZ(p); if (Math.abs(m.position.z - tz) > 0.03) doorWait = true; }
      }
      const d = state.want.clone().sub(state.pos);
      d.y = 0;
      let dist = d.length();
      /* 2026/12/27 走路與坐下修正：到了中途點（via 還有點）就在同一步換下一段目標，轉角不停、不掉速 */
      for (let _k = 0; _k < 8 && !doorWait && dist <= 0.015 && state.via && state.via.length; _k++) {
        state.want.copy(state.via.shift());
        d.copy(state.want).sub(state.pos); d.y = 0; dist = d.length();
      }
      if(doorWait){
        // 站著等門推到全開
      } else if(dist > 0.015){
        const sp = Math.min(dist, sdt * 0.95);
        state.pos.add(d.normalize().multiplyScalar(sp));
        state.faceWant = Math.atan2(d.x, d.z);
      } else if(state.via && state.via.length){
        state.want.copy(state.via.shift());
      } else if(state.pending){
        state._route = false;
        const p = state.pending; state.pending = null;
        state.pos.copy(p.at);
        applyPose(p.action);
        /* 2026/12/27 走路與坐下修正：坐下／坐桌前後轉成家具登記的面向（走路時 faceWant 被移動方向蓋掉） */
        if (typeof p.face === 'number' && (p.action === 'sit' || p.action === 'desk')) state.faceWant = p.face;
        state.walking = false;
      } else {
        state.walking = false; state._route = false;
      }
    }

    let df = state.faceWant - state.facing;
    while(df >  Math.PI) df -= Math.PI*2;
    while(df < -Math.PI) df += Math.PI*2;
    state.facing += df * Math.min(1, realDt*6);   // 2026/12/15 zh 轉身也照真實時間

    holder.position.set(state.pos.x, state.lift, state.pos.z);
    updateCharLights();
    herShadow.position.set(state.pos.x, 0.010, state.pos.z);
    herShadow.visible = state.poseName !== 'lie';
    holder.rotation.set(state.tiltX, state.facing, 0);
    applyLieHipPivot();

    /* 呼吸和待机搬去 anim/procedural.mjs 了：它和走路是同一套"每帧叠在姿势上"
     * 的偏移，分在两个文件里写同一根 chest，改一次要改两处，还容易一边把另一边覆盖掉。
     * 这里只剩"头往哪看"——那是感知，不是动作。 */
    ROM?.undo();   // 2026/12/20 還原上一幀 ROM 夾緊差額，讓 delta 動作層絕不飄移
    if(vrm.humanoid){
      // 躺下时不追鼠标（仰面朝天还转头很怪）
      const pitchSign = pitchSignOf();
      if(state.phone && state.phoneRaised !== false){
        // 看手機時頭不跟滑鼠：固定低頭（脖子那份在 phone.mjs 加）
        const head = nbone('head');
        if(head){
          head.rotation.y += (0 - head.rotation.y) * Math.min(1, dt*6);
          head.rotation.x += (PHONE.headX * pitchSign - head.rotation.x) * Math.min(1, dt*6);   // 2026/12/21e 露露（VRM 0.x）低頭是 -X
        }
      } else if(state.poseName !== 'lie'){
        const head = nbone('head');
        if(head){
          /* 她"看向某处"时优先用它（lookAt 端口设的，2.5 秒有效），
           * 否则跟鼠标。覆盖而不是叠加：她自己看的方向和鼠标恰好在那儿是两件事。 */
          /* 2026/12/21 視線追蹤開關（加融 2026/12/20 23:46）：預設關，頭平滑回到正前方。
           * 打開時從她的頭看向這一頁的鏡頭位置（觀看頁就是他畫面上的鏡頭）。
           * 舊寫法把螢幕點反投影，得到的是「鏡頭看出去的方向」，跟看向鏡頭剛好相反，
           * 站著面向鏡頭時被夾到 -0.55，頭一直歪一邊。滑鼠／lookAt 端口不再轉頭。 */
          let ty = 0, tx = 0;
          if(state.gaze){
            head.getWorldPosition(_gazeHead);
            const dx = cam.position.x - _gazeHead.x, dy = cam.position.y - _gazeHead.y, dz = cam.position.z - _gazeHead.z;
            let yaw = Math.atan2(dx, dz) - state.facing;
            yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
            const pitch = Math.atan2(dy, Math.hypot(dx, dz));
            ty = THREE.MathUtils.clamp(yaw * GAZE_SIGN, -.55, .55);
            tx = THREE.MathUtils.clamp(-pitch * pitchSign, -.30, .30);   // 2026/12/21e 露露（VRM 0.x）俯仰翻號
          }
          head.rotation.y += (ty - head.rotation.y) * Math.min(1, dt*6);
          head.rotation.x += (tx - head.rotation.x) * Math.min(1, dt*6);
        }
      }
    }

    /* 表现层：手势 / 待机 / 镜头。
     * 放在"呼吸和视线"之后：它只加偏移，先让身体各自归位再加，才对得上。 */
    perfTick(dt);

    /* 动作层：只写骨头，外加一个"整个人往下沉多少"。
     * 放在 perf 之后——两层都用"记差额、先减再加"，顺序固定才不互相拆台。
     * 速度用**这一帧真的挪了多远**算，不是按键状态：walkTo 那一路没有按键。 */
    const animSpeed = (state.poseName === 'stand' || state.poseName === 'walking')
      ? Math.min(2.6, realDt > 0 ? _prevPos.distanceTo(state.pos) / realDt : 0)
      : 0;
    const animOut = ANIM ? ANIM.update(dt, { speed: animSpeed, pose: state.poseName, t: state.t, hold: !!state.phone }) : null;
    /* 落脚那一下的下沉加在这里。不加的话，腿在动、人还是像被一根线吊着滑过去。 */
    holder.position.y = state.lift + (animOut?.bob || 0);
    PHONE_API?.tick();     // 拿著手機：右手 IK + 手腕轉向，要在 vrm.update 之前
    if(state.ikDirty){
      runIK();
      holder.updateMatrixWorld(true);
      state.ikDirty = false;
    }
    ROM?.apply();          // 2026/12/20 全關節可動角度（ROM）最終保護，在 vrm.update 之前統一夾緊

    const em = vrm.expressionManager;
    if(em){
      state.nextBlink -= dt;
      if(state.nextBlink <= 0){ state.blink = 1; state.nextBlink = 2 + Math.random()*3.5; }
      if(state.blink > 0){
        state.blink -= dt * 4.2;
        em.setValue('blink', Math.max(0, state.blink));
      }
      FACE_MAP.forEach(([k])=> em.setValue(k, state.expr === k ? 1 : 0));
      state.mouth += (state.mouthWant - state.mouth) * Math.min(1, dt*14);
      em.setValue('aa', state.mouth);
    }

    vrm.update?.(dt);
    window.__hairGuard?.();   // 2026/12/15 e：頭髮彈簧骨炸開時歸位

    /* 2026/12/15 zc：鏡頭是牆上那一台，固定不動；位置與方向只有鏡頭按鈕會改（見下面「牆上鏡頭」）。
     * 原本這裡每幀把鏡頭往她的位置拉（state.pos.x*0.26、z*0.10、lookAt x*0.20）和說話時推近 3%（PERF.camK），全部拿掉。
     * __camLock 只給測試腳本用（自己擺鏡頭時不讓這一行蓋掉）。 */
  }

  if(!window.__camLock) window.__camManualTick?.(dt);   // 牆上鏡頭（不管她載好沒都要擺好）
  if (NO_RENDER) return;                                   // 2026/12/15 zh 腦頁面不畫
  if (ON_DEMAND) {
    const sg = _viewSig();
    if (sg !== _drawSig || state.walking) { _drawSig = sg; _drawTail = Math.max(_drawTail, 24); }
    if (_drawTail <= 0) return;
    _drawTail--;
  }
  renderer.render(scene, cam);
  window.__frames = (window.__frames || 0) + 1;
}
STRIP.patchAll();   // 2026/12/16 l：第一次畫之前補好，不用重編
setInterval(() => STRIP.patchAll(), 2000);   // 後來才載入的（手機、窗外…）補上；已補過的直接跳過
window.__strip = STRIP.ctl;
tick();


/* ================= 2026/12/15 zc：牆上鏡頭（加融同意） =================
 * 一台「架在牆上」的鏡頭，就是開網頁時那一台，不會換成別的模式，也不跟著她動：
 *   - 位置：永遠在隱形軌道上（圓角長方形，一圈 4 面牆）。前面那一邊就是舊的預設鏡頭那條線 z = CAM_HOME.z × FIT（≈3.35，前緣外 1.75 公尺），
 *     左、右、後三邊往牆外推「同樣的距離」（前緣到鏡頭線的距離），所以四邊都離牆一樣遠，開頁畫面跟 zc 之前的預設一模一樣。
 *   - 鏡頭在某面牆外面時，那一面牆（只有牆，用 wallBox 蓋的那幾塊）會淡出到看不見（左牆＝落地窗那面除外，不淡出），其他東西（門片、窗框、衣櫃、陽台、家具）一律不動。
 *   - ← →：沿軌道橫移，一圈圈繞（循環）；看的方向永遠是水平朝房間中心（俯角維持預設）。
 *   - ＋ −：不是前進後退，是鏡頭變焦（FOV）：＋ 拉長焦（視角變窄）、− 變廣角，最廣到「從這個位置看得到整間房間的四個角」為止（最多 92° 水平），位置不動。
 *   - 沒有任何自動跟拍、說話推鏡、自動構圖；開頁之後鏡頭看的方向只有按鈕會改。
 *   - FIT（窄螢幕）只用在開頁時的初始取景，不會之後飄移。 */
{
  const ctl = document.createElement('div'); ctl.id = 'camctl';
  const dpad = document.createElement('div'); dpad.id = 'camdpad';
  const bar = document.createElement('div'); bar.id = 'cambar';
  const DPAD = [['lookUp', '▲', '鏡頭抬頭'], ['lookLeft', '◀', '鏡頭左轉'], ['lookRight', '▶', '鏡頭右轉'], ['lookDown', '▼', '鏡頭低頭']];
  const BTN = [['up', '↑', '鏡頭往上升'], ['down', '↓', '鏡頭往下降'], ['left', '←', '鏡頭往左'], ['right', '→', '鏡頭往右'], ['in', '＋', '鏡頭拉近（變焦）'], ['out', '−', '鏡頭拉遠（廣角）']];
  const held = { up: false, down: false, left: false, right: false, in: false, out: false, lookUp: false, lookDown: false, lookLeft: false, lookRight: false };
  let MARGIN = 1.75;                           // 軌道離牆面的距離（公尺）＝ 舊預設鏡頭線離前緣的距離（init 時用 FIT 算）
  const R_CORNER = 0.28;                       // 四個角倒圓半徑（2026/12/15 ze：加融要四邊走直線、只有角落稍微倒圓，原 0.9）
  const HOLD_MS = 220;                         // 超過這麼久才算「按住」，之前放開算點一下
  const TGT = new THREE.Vector3(CAM_HOME.t[0], CAM_HOME.t[1], CAM_HOME.t[2] + (ZC - ZC0));   // 2026/12/16：水平瞄準點跟房間中心一起往前（預設前面那邊的視線幾乎一樣）   // 看向房間中心（預設鏡頭的瞄點）
  const XW = ROOM.w / 2, ZBW = Z_FRONT - ROOM.d;
  const TMIN = Math.tan(6 * Math.PI / 180), TCAP = Math.tan(46 * Math.PI / 180);   // 水平視角：最窄 12°、最廣 92°
  const aspect = () => innerWidth / innerHeight;
  /* 2026/12/26–27：鏡頭朝向、垂直軌道、轉向與速度集中設定（後續調整控制系統可直接改這裡，保留 'center' 可切回舊朝向）
   * lookMode: 'railNormal' | 'center'；pitchDeg: 基準俯角（度，0＝水平，正俯負仰）
   * railTap / railSpeed: 藍軌左右點按（公尺）／長按速度（公尺/秒）
   * height: 預設高度（公尺）；heightMin/heightMax: 垂直紅軌範圍（地板 y=0、天花板底面 2.54／頂面 2.60，上下各超出約 0.20m）
   * heightTap / heightSpeed: 紅軌上下點按（公尺）／長按速度（公尺/秒）
   * yawMaxDeg/pitchMaxDeg: 相對軌道法線/基準俯角的最大轉角（度，±90°）；rotTapDeg/rotSpeedDegPerSec: 十字點按轉角（度）／長按轉速（度/秒）
   * zoomTap / zoomRatePerSec: 變焦點按對數步長（0.09 ≈ e^0.09）／長按對數速率（每秒 e^0.45 倍） */
  const CAM_CFG = {
    lookMode: 'railNormal',
    pitchDeg: 0,
    railTap: 0.20,
    railSpeed: 0.80,
    height: 1.34,
    heightMin: -0.20,
    heightMax: 2.74,
    heightTap: 0.10,
    heightSpeed: 0.50,
    yawMaxDeg: 90,
    pitchMaxDeg: 90,
    rotTapDeg: 5,
    rotSpeedDegPerSec: 30,
    zoomTap: 0.09,
    zoomRatePerSec: 0.45,
  };
  const MC = { on: true, ready: false, s: 0, ts: 0, h: CAM_CFG.height, th: CAM_CFG.height, yaw: 0, tyaw: 0, pitch: 0, tpitch: 0, z: 0, tz: 0, zoomed: false };
  let RAIL = null, FIT0 = 1, CAM_Y = CAM_CFG.height, PITCH = 0.2;

  /* 軌道：圓角長方形。順序：前面往右 → 右牆往後 → 後牆往左 → 左牆往前（s 增加 ＝ 鏡頭往畫面右邊走，→ 鍵） */
  function buildRail(){
    /* 2026/12/15 ze：加融 20:09 左邊那一段移到陽台欄杆外面：欄杆外緣 x = (左牆外面 lx−0.10) − 陽台深 − 扶手寬 0.066，再往外 0.12；右、後、前三邊不動。高度 1.34 在欄杆（約 1.08）上面 */
    const railOuterX = (-XW - 0.10) - BALC.depth - 0.066;
    const xl = railOuterX - 0.12 - 2 * STEP, xr = XW + MARGIN, zb = ZBW - MARGIN, zf = Z_FRONT + MARGIN, R = R_CORNER;
    const pts = [], norms = [], push = (x, z, nx, nz) => { pts.push([x, z]); norms.push([nx, nz]); };
    const line = (x0, z0, x1, z1) => { const d = Math.hypot(x1 - x0, z1 - z0) || 1, n = Math.max(1, Math.ceil(d / 0.04)), nx = (z1 - z0) / d, nz = -(x1 - x0) / d; for (let i = 0; i < n; i++) push(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, nx, nz); };
    const arc = (cx, cz, a0, a1) => { const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) * R / 0.03)); for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; push(cx + R * Math.cos(a), cz + R * Math.sin(a), -Math.cos(a), -Math.sin(a)); } };
    line(xl + R, zf, xr - R, zf);
    arc(xr - R, zf - R, Math.PI / 2, 0);
    line(xr, zf - R, xr, zb + R);
    arc(xr - R, zb + R, 0, -Math.PI / 2);
    line(xr - R, zb, xl + R, zb);
    arc(xl + R, zb + R, -Math.PI / 2, -Math.PI);
    line(xl, zb + R, xl, zf - R);
    arc(xl + R, zf - R, Math.PI, Math.PI / 2);
    const cum = [0]; for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const L = cum[pts.length];
    const segAt = s => {
      s = ((s % L) + L) % L;
      let lo = 0, hi = pts.length;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
      return [lo, (lo + 1) % pts.length, (s - cum[lo]) / ((cum[lo + 1] - cum[lo]) || 1)];
    };
    const at = s => { const [lo, hi, t] = segAt(s), a = pts[lo], b = pts[hi]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    const normalAt = s => {
      const [lo, hi, t] = segAt(s), a = norms[lo], b = norms[hi];
      const dx = a[0] + (b[0] - a[0]) * t, dz = a[1] + (b[1] - a[1]) * t, d = Math.hypot(dx, dz) || 1;
      return [dx / d, dz / d];
    };
    const nearest = (x, z) => { let bi = 0, bd = 1e9; for (let i = 0; i < pts.length; i++) { const d = (pts[i][0] - x) ** 2 + (pts[i][1] - z) ** 2; if (d < bd) { bd = d; bi = i; } } return cum[bi]; };
    return { xl, xr, zb, zf, R, L, at, normalAt, nearest };
  }
  const dirTo = (px, pz) => { const dx = TGT.x - px, dz = TGT.z - pz, n = Math.hypot(dx, dz) || 1; return [dx / n, dz / n]; };
  const lookDir = (px, pz, s) => CAM_CFG.lookMode === 'railNormal' ? RAIL.normalAt(s) : dirTo(px, pz);

  /* 預設視角＝舊預設鏡頭：垂直 38°（CAM_HOME.fov）。窄螢幕開頁時 FIT 退遠，這裡改成同比例變廣（位置不動、不漂移）。 */
  function defaultTan(){
    return Math.tan(CAM_HOME.fov / 2 * Math.PI / 180) * aspect() * (FIT / FIT0);
  }
  /* 這個位置最廣能廣到哪：房間四個角（離鏡頭前方 1 公尺以上的）都要在畫面內，再多留 25%；至少比預設再廣 12%；水平最多 92° */
  const corners = [[-XW, ZBW], [XW, ZBW], [-XW, Z_FRONT], [XW, Z_FRONT]];
  function widest(px, pz, dx, dz){
    let need = 0;
    for (const [cx, cz] of corners) {
      const rx = cx - px, rz = cz - pz, f = rx * dx + rz * dz;
      if (f < 1.0) continue;
      need = Math.max(need, Math.abs(-rx * dz + rz * dx) / f);
    }
    const vcap = Math.tan(37.5 * Math.PI / 180) * aspect();     // 垂直最多 75°
    return Math.min(TCAP, vcap, Math.max(defaultTan() * 1.12, need * 1.25));
  }

  /* 牆淡出：只處理 wallBox 蓋的牆。每塊牆各複製一份材質（開頭就設 transparent，之後不用重編著色器），
   * 鏡頭在那面牆平面外面 d 公尺 → 不透明度 = 1 − d/0.5，d ≥ 0.5 公尺就完全隱藏；牆本來就不投影，所以隱藏不會改光影。 */
  const WALLS = [];
  function initWalls(){
    scene.traverse(m => {
      if (!m.isMesh || !m.userData.wallSide) return;
      if (m.userData.wallSide === 'L') return;   // 2026/12/15 ze：加融 20:07 左牆（落地窗那面）不淡出、不隱藏，一直是實牆
      m.material = m.material.clone(); m.material.transparent = true; m.material.opacity = 1;
      STRIP.patch(m.material);   // 2026/12/16 l：複製出來的材質沒有補丁，補上燈條
      WALLS.push({ m, side: m.userData.wallSide, o: 1 });
    });
  }
  function fadeWalls(){
    const x = cam.position.x, z = cam.position.z;
    const beyond = { L: -XW - x, R: x - XW, B: ZBW - z, F: z - Z_FRONT };
    for (const w of WALLS) {
      const o = 1 - THREE.MathUtils.clamp(beyond[w.side] / 0.5, 0, 1);
      if (Math.abs(o - w.o) < 0.003) continue;
      w.o = o; w.m.material.opacity = o; w.m.visible = o > 0.02;
    }
  }
  function init(){
    FIT0 = FIT;
    CAM_Y = CAM_CFG.lookMode === 'center' ? CAM_CFG.height + (FIT0 - 1) * 0.32 : CAM_CFG.height;
    PITCH = CAM_CFG.lookMode === 'center'
      ? Math.atan2(CAM_Y - (CAM_HOME.t[1] + (FIT0 - 1) * 0.26), CAM_HOME.p[2] * FIT0 - CAM_HOME.t[2])   // 舊預設俯角（約 11°）
      : THREE.MathUtils.degToRad(CAM_CFG.pitchDeg);
    MARGIN = CAM_HOME.p[2] * FIT0 - Z_FRONT0;   // 2026/12/16：軌道離牆的距離維持延伸前的值，前牆往前推多少，前面那段軌道就往前多少
    RAIL = buildRail();
    initWalls();
    MC.s = MC.ts = -(RAIL.xl + RAIL.R);                      // 預設鏡頭的 x（她在房間中間時 0）投影到軌道上：前面那一邊的正中（軌道從前面左端圓角後開始量，x = s + xl + R）
    MC.h = MC.th = THREE.MathUtils.clamp(CAM_CFG.height, CAM_CFG.heightMin, CAM_CFG.heightMax);
    MC.z = MC.tz = Math.log(defaultTan());
    MC.ready = true; apply(true);
  }
  const _eu = new THREE.Euler(0, 0, 0, 'YXZ');
  let _lastFov = 0, _lastAsp = 0;
  function apply(snap){
    const [px, pz] = RAIL.at(MC.s), [dx, dz] = lookDir(px, pz, MC.s);
    const wmax = widest(px, pz, dx, dz);
    MC.tz = THREE.MathUtils.clamp(MC.tz, Math.log(TMIN), Math.log(wmax));
    MC.z = THREE.MathUtils.clamp(MC.z, Math.log(TMIN), Math.log(wmax));
    MC.th = THREE.MathUtils.clamp(MC.th, CAM_CFG.heightMin, CAM_CFG.heightMax);
    MC.h = THREE.MathUtils.clamp(MC.h, CAM_CFG.heightMin, CAM_CFG.heightMax);
    MC.tyaw = THREE.MathUtils.clamp(MC.tyaw, -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
    MC.yaw = THREE.MathUtils.clamp(MC.yaw, -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
    MC.tpitch = THREE.MathUtils.clamp(MC.tpitch, -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
    MC.pitch = THREE.MathUtils.clamp(MC.pitch, -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
    const y = CAM_CFG.lookMode === 'railNormal' ? MC.h : CAM_Y;
    const basePitchDeg = CAM_CFG.lookMode === 'railNormal' ? CAM_CFG.pitchDeg : THREE.MathUtils.radToDeg(PITCH);
    const totalPitchDeg = THREE.MathUtils.clamp(basePitchDeg + MC.pitch, -90, 90);
    const baseYaw = Math.atan2(-dx, -dz);
    cam.position.set(px, y, pz);
    // yaw: +右轉 / -左轉（相對軌道法線）；pitch: +低頭(俯) / -抬頭(仰)（疊加在 CAM_CFG.pitchDeg 上）；YXZ 避免 ±90° 萬向鎖
    _eu.set(THREE.MathUtils.degToRad(-totalPitchDeg), baseYaw - THREE.MathUtils.degToRad(MC.yaw), 0, 'YXZ');
    cam.quaternion.setFromEuler(_eu);
    const a = aspect(), fov = 2 * Math.atan(Math.exp(MC.z) / a) * 180 / Math.PI;
    if (Math.abs(fov - _lastFov) > 0.005 || Math.abs(a - _lastAsp) > 1e-4) { cam.fov = fov; cam.aspect = a; cam.updateProjectionMatrix(); _lastFov = fov; _lastAsp = a; }
    fadeWalls();
    MC.wmax = wmax; MC.pos = [px, pz];
  }
  function press(kind){
    held[kind] = true;
    ctl.classList.add('act');
    MC['_' + kind + 'T'] = performance.now(); MC['_' + kind + 'moved'] = false;
  }
  function release(kind){
    if (!held[kind]) return;
    held[kind] = false;
    if (!MC['_' + kind + 'moved']) {
      if (kind === 'right') MC.ts += CAM_CFG.railTap; if (kind === 'left') MC.ts -= CAM_CFG.railTap;
      if (kind === 'in') { MC.tz -= CAM_CFG.zoomTap; MC.zoomed = true; } if (kind === 'out') { MC.tz += CAM_CFG.zoomTap; MC.zoomed = true; }
      if (kind === 'up') MC.th = THREE.MathUtils.clamp(MC.th + CAM_CFG.heightTap, CAM_CFG.heightMin, CAM_CFG.heightMax);
      if (kind === 'down') MC.th = THREE.MathUtils.clamp(MC.th - CAM_CFG.heightTap, CAM_CFG.heightMin, CAM_CFG.heightMax);
      if (kind === 'lookRight') MC.tyaw = THREE.MathUtils.clamp(MC.tyaw + CAM_CFG.rotTapDeg, -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
      if (kind === 'lookLeft') MC.tyaw = THREE.MathUtils.clamp(MC.tyaw - CAM_CFG.rotTapDeg, -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
      if (kind === 'lookDown') MC.tpitch = THREE.MathUtils.clamp(MC.tpitch + CAM_CFG.rotTapDeg, -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
      if (kind === 'lookUp') MC.tpitch = THREE.MathUtils.clamp(MC.tpitch - CAM_CFG.rotTapDeg, -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
    }
    if (!Object.values(held).some(Boolean)) setTimeout(() => { if (!Object.values(held).some(Boolean)) ctl.classList.remove('act'); }, 1200);
  }
  function setRot(yaw, pitch, smooth = false){
    const yv = THREE.MathUtils.clamp(Number(yaw), -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
    const pv = THREE.MathUtils.clamp(Number(pitch), -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
    if (Number.isFinite(yv)) { MC.tyaw = yv; if (!smooth) MC.yaw = yv; }
    if (Number.isFinite(pv)) { MC.tpitch = pv; if (!smooth) MC.pitch = pv; }
    if (!smooth && MC.ready) apply();
    return { yaw: MC.yaw, pitch: MC.pitch };
  }
  const getRot = () => ({ yaw: MC.yaw, pitch: MC.pitch });
  function setHeight(h, smooth = false){
    const v = THREE.MathUtils.clamp(Number(h), CAM_CFG.heightMin, CAM_CFG.heightMax);
    if (!Number.isFinite(v)) return MC.h;
    MC.th = v;
    if (!smooth) { MC.h = v; if (MC.ready) apply(); }
    return MC.h;
  }
  const getHeight = () => MC.h;
  const releaseAll = () => Object.keys(held).forEach(release);

  /* 觸控：按鈕上的任何觸碰都不能傳到畫布（那邊「點一下走過去」），按住也不能長按選字、放大鏡、雙擊縮放 */
  const mountBtns = (box, list) => {
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick'].forEach(t => box.addEventListener(t, e => { e.stopPropagation(); }, { passive: false }));
    ['touchstart', 'touchmove'].forEach(t => box.addEventListener(t, e => { e.preventDefault(); }, { passive: false }));
    ['contextmenu', 'selectstart', 'dragstart', 'gesturestart'].forEach(t => box.addEventListener(t, e => e.preventDefault(), { passive: false }));
    list.forEach(([kind, label, title]) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.dataset.cam = kind;
      b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch {} b.classList.add('hold'); press(kind); });
      const up = () => { b.classList.remove('hold'); release(kind); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
      box.appendChild(b);
    });
  };
  mountBtns(dpad, DPAD); mountBtns(bar, BTN);
  ctl.appendChild(dpad); ctl.appendChild(bar);
  document.body.appendChild(ctl);
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  window.__camManual = MC;
  window.__camRail = { cfg: CAM_CFG, get: () => RAIL, press, release, setHeight, getHeight, setRot, getRot, margin: () => MARGIN, walls: () => WALLS.map(w => [w.side, +w.o.toFixed(2), w.m.visible]) };
  window.__camManualTick = dt => {
    if (!MC.ready) init();
    const now = performance.now();
    const hm = k => { if (held[k] && now - MC['_' + k + 'T'] > HOLD_MS) { MC['_' + k + 'moved'] = true; MC.zoomed = MC.zoomed || k === 'in' || k === 'out'; return true; } return false; };
    if (hm('right')) MC.ts += CAM_CFG.railSpeed * dt;
    if (hm('left')) MC.ts -= CAM_CFG.railSpeed * dt;
    if (hm('in')) MC.tz -= CAM_CFG.zoomRatePerSec * dt;
    if (hm('out')) MC.tz += CAM_CFG.zoomRatePerSec * dt;
    if (hm('up')) MC.th = THREE.MathUtils.clamp(MC.th + CAM_CFG.heightSpeed * dt, CAM_CFG.heightMin, CAM_CFG.heightMax);
    if (hm('down')) MC.th = THREE.MathUtils.clamp(MC.th - CAM_CFG.heightSpeed * dt, CAM_CFG.heightMin, CAM_CFG.heightMax);
    if (hm('lookRight')) MC.tyaw = THREE.MathUtils.clamp(MC.tyaw + CAM_CFG.rotSpeedDegPerSec * dt, -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
    if (hm('lookLeft')) MC.tyaw = THREE.MathUtils.clamp(MC.tyaw - CAM_CFG.rotSpeedDegPerSec * dt, -CAM_CFG.yawMaxDeg, CAM_CFG.yawMaxDeg);
    if (hm('lookDown')) MC.tpitch = THREE.MathUtils.clamp(MC.tpitch + CAM_CFG.rotSpeedDegPerSec * dt, -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
    if (hm('lookUp')) MC.tpitch = THREE.MathUtils.clamp(MC.tpitch - CAM_CFG.rotSpeedDegPerSec * dt, -CAM_CFG.pitchMaxDeg, CAM_CFG.pitchMaxDeg);
    if (!MC.zoomed && !held.in && !held.out) MC.tz = MC.z = Math.log(defaultTan());     // 沒動過變焦：視窗比例變了就照預設重算
    const k = Math.min(1, dt * 7);
    MC.s += (MC.ts - MC.s) * k; MC.z += (MC.tz - MC.z) * k; MC.h += (MC.th - MC.h) * k;
    MC.yaw += (MC.tyaw - MC.yaw) * k; MC.pitch += (MC.tpitch - MC.pitch) * k;
    if (Math.abs(MC.s) > RAIL.L * 4) { MC.s %= RAIL.L; MC.ts %= RAIL.L; }
    apply();
  };
}

function fitCamera(){
  FIT = fitFactor();
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
fitCamera();
addEventListener('resize', fitCamera);

/* 2026/12/28a 每個角色各自記住自己最後的位置、姿勢、面向（加融 00:19：「每個人物是每個人物自己的，跟線上遊戲一樣」）。
 * 格式 { 角色id: { x, z, facing, pose, furniture, bedSlot } }，由 fullState().charSpots 進存檔；快照套用時由 预览-66.html 放回。
 * 換人前先記目前角色，換好後新角色回到自己那格；沒記過的角色站到地毯中間（spec 的地毯中心 0.02, 0.55），不會卡進家具。 */
const SPOT_MEM = (window.__CHAR_SPOT_MEM ||= {});
const SPOT_HOME = { x: 0.02, z: 0.55, facing: 0, pose: 'stand', furniture: null, bedSlot: null };   // 地毯中間
const SPOT_POSES = ['stand', 'sit', 'desk', 'lie', 'sit_bed'];
const SPOT_FURN = { desk: 'desk', sit: 'chair', lie: 'bed', sit_bed: 'bed' };
function spotWho(id){
  id = id || (CHAR && (CHAR.characterId || CHAR.id)) || null;
  if(!id || id === 'local' || id === 'liora') return id ? 'shiromoji' : null;
  if(id === 'milkylulu_mint' || id === 'milkylulu_orange') return 'milkylulu';
  return id;
}
function spotClean(s){
  if(!s || typeof s !== 'object' || typeof s.x !== 'number' || typeof s.z !== 'number' || !isFinite(s.x) || !isFinite(s.z)) return null;
  const pose = SPOT_POSES.includes(s.pose) ? s.pose : 'stand';
  return { x: +s.x.toFixed(3), z: +s.z.toFixed(3), facing: typeof s.facing === 'number' && isFinite(s.facing) ? +s.facing.toFixed(4) : 0,
    pose, furniture: SPOT_FURN[pose] || null, bedSlot: (pose === 'lie' || pose === 'sit_bed') && typeof s.bedSlot === 'string' ? s.bedSlot : null };
}
function spotCapture(){
  const S = state;
  if(!S || !S.pos) return null;
  if(S.walking || S.pending || S.poseName === 'walking') return undefined;   // 走到一半不記，保留最後站穩的那格
  return spotClean({ x: S.pos.x, z: S.pos.z, facing: S.facing, pose: S.poseName, bedSlot: S.bedSlot });
}
function spotRemember(id){
  if(!window.__CHAR_SPOTS_LIVE) return;   // 開頁存檔還沒套好之前不記（那時的位置是開頁預設，不是誰最後的樣子）
  const who = spotWho(id); if(!who) return;
  const c = spotCapture(); if(c) SPOT_MEM[who] = c;
}
function spotApply(sp){
  const S = state;
  S.pending = null; S.walking = false; S.via = null;
  if(S.poseName !== 'stand') applyPose('stand');
  if(sp.pose !== 'stand') applyPose(sp.pose, sp.bedSlot ? { slot: sp.bedSlot } : {});
  const fu = (window.__FURN || []).find(f => f.userData && f.userData.action === sp.pose);
  if(sp.pose !== 'stand' && fu) S.faceWant = S.facing = fu.userData.face || 0;
  if(typeof sp.facing === 'number') S.faceWant = S.facing = sp.facing;
  S.pos.set(sp.x, 0, sp.z); S.want.copy(S.pos);
  window.__poke && window.__poke();
}
window.__CHAR_SPOTS = {
  all(){ spotRemember(); return JSON.parse(JSON.stringify(SPOT_MEM)); },
  put(m){   // 逐角色合併：這份沒帶到的角色沿用已記住的
    if(!m || typeof m !== 'object') return;
    for(const [k, v] of Object.entries(m)){ const c = spotClean(v); if(c) SPOT_MEM[spotWho(k)] = c; }
  },
  get: who => SPOT_MEM[spotWho(who)] ? { ...SPOT_MEM[spotWho(who)] } : null,
  remember: spotRemember,
  home: { ...SPOT_HOME },
};

/* 2026/12/16 p 遠端換人 switch_char：跟按換人面板那一列一樣，可指定 avatarModel id；位置保留 */
window.__switchChar = (id, avatarId, opts) => new Promise(resolve => {
  const go = reg => {
    REG = reg; window.__REG = reg;
    const arr = reg?.characters || [];
    const c = arr.find(x => x.id === id);
    if(!c) return resolve({ ok:false, reason:'no_such_character', message:'沒有這個角色：' + id + '（有：' + arr.map(x => x.id).join('、') + '）' });
    let m;
    if(avatarId){
      m = avatarsOf(c).find(x => x.id === avatarId);
      if(!m) return resolve({ ok:false, reason:'no_such_avatar', message: id + ' 沒有這具身體：' + avatarId + '（有：' + avatarsOf(c).map(x => x.id).join('、') + '）' });
      if(m.use && !m.use.includes('room')) return resolve({ ok:false, reason:'unsupported', message: avatarId + ' 進不了房間' });
    } else m = pickAvatar(c, 'room');
    if(!m) return resolve({ ok:false, reason:'unsupported', message: c.name + ' 沒有能進房間的身體' });
    const S = state, keep = { x: S.pos.x, z: S.pos.z, facing: S.facing, faceWant: S.faceWant };
    const fromWho = spotWho();
    spotRemember(fromWho);   // 2026/12/28a 先把目前角色最後的位置姿勢記進它自己那格
    const seq = window.__charLoadedSeq || 0;
    window.__charLoadErr = null;
    loadChar(asAvatar(c, m));
    const t0 = performance.now();
    const iv = setInterval(() => {
      if((window.__charLoadedSeq || 0) !== seq){
        clearInterval(iv);
        S.pos.set(keep.x, 0, keep.z); S.want.copy(S.pos); S.facing = keep.facing; S.faceWant = keep.faceWant;
        if(window.__charLoadErr) return resolve({ ok:false, reason:'load_failed', message:'載入失敗：' + window.__charLoadErr });
        /* 2026/12/28a 新角色回到自己最後的位置姿勢；沒記過就站到地毯中間。opts.keepSpot：快照套用時由快照自己擺，這裡不動 */
        let spot = 'keep';
        const toWho = spotWho();
        if(!(opts && opts.keepSpot) && window.__CHAR_SPOTS_LIVE && toWho !== fromWho){
          const mine = SPOT_MEM[toWho];
          try { spotApply(mine ? { ...mine } : { ...SPOT_HOME }); spot = mine ? 'own' : 'home'; }
          catch(e){ console.warn('[charSpots] 恢復位置失敗：' + e.message); }
        } else if(toWho === fromWho) spot = 'same';
        if(!(opts && opts.keepSpot)){ try { window.__saveRoomLocal && window.__saveRoomLocal(); } catch (e) {} }   // 2026/12/28b 換人當下立刻存一次，不等 4 秒定時；快照換人不存（快照還沒擺完）
        resolve({ ok:true, character: CHAR.characterId, avatar: CHAR.avatarId, file: CHAR.file, spot });
      } else if(performance.now() - t0 > 60000){ clearInterval(iv); resolve({ ok:false, reason:'timeout', message:'換人載入超過 60 秒' }); }
    }, 100);
  };
  if(REG) go(REG); else registry().then(go);
});

/* 启动 */
const q = new URLSearchParams(location.search);
if(q.has('vrm')){
  /* 2026/12/18a 房間只留黑白：直接載入時登記成該角色（不再是 local），舊網址的 liora.vrm 改載白 */
  const vq = /liora\.vrm(\?|$)/i.test(q.get('vrm')) ? 'assets/vrm/shiromoji.vrm' : q.get('vrm');
  const vid = /shiromoji\.vrm/i.test(vq) ? 'shiromoji' : (/kuromoji\.vrm/i.test(vq) ? 'kuromoji' : null);
  loadVRM(vq, vq.split('/').pop(), vid ? { id: vid, characterId: vid, avatarId: vid + '-vrm' } : undefined);
  registry().then(reg => { REG = reg; window.__REG = REG; });   // 2026/12/16：?vrm= 載入時也讀註冊表，換人面板才列得出角色
} else {
  registry().then(reg => {
    REG = reg;
    window.__REG = REG;          // 调试/自动化用：能直接看注册表结构
    const arr = reg?.characters || [];
    const want = q.get('char') || arr[0]?.id;
    const c = arr.find(x => x.id === want) || arr[0];
    if(!c){
      showPick(`<b>注册表里还没有角色</b>
        <div class="sub">在 <code>assets/characters.json</code> 里加一条，或者直接拖 .vrm 进来</div>`);
      return;
    }
    /* ?avatar= 可以指定用哪具身体（vrm / live2d / 具体 id）；
       不给就按场景挑：房间要 VRM。 */
    const askKind = q.get('avatar');
    const m = askKind
      ? (avatarsOf(c).find(x => x.id === askKind || x.kind === askKind) || pickAvatar(c, 'room'))
      : pickAvatar(c, 'room');
    if(!m){
      showPick(`<b>${c.name} 没有能进房间的身体</b>
        <div class="sub">房间需要 VRM（3D 骨骼）。这个角色只有 Live2D 或立绘。</div>
        <div class="sub">给它在 <code>assets/characters.json</code> 里加一个 <code>kind: "vrm"</code> 的身体，就能进来了。</div>`);
      return;
    }
    loadChar(asAvatar(c, m));
  });
}

window.__state = state;
/* 2026/12/27 天氣＋光線時段切換（加融同意；只給莉歐拉用指令切，沒有按鈕）：
 *   weather {"type":"snow"|"clear"}   天氣：snow 雪後窗外＋陽台積雪；clear 原本窗外、沒有積雪
 *   light {"time":"dawn"|"morning"|"day"|"dusk"|"evening"|"night"} 或 {"level":1..5}   固定光線時段
 *   env {"mode":"real"}   光線回到現實：只讓光線重新跟台灣時間，天氣不動（維持最後設定的天氣）
 * 之後要加下雨、起霧：在 WEATHERS 多加一筆（snow: 要不要顯示雪景），並在 outside.mjs 準備對應全景。
 * 選好的狀態放在 fullState().env = { weather, light }（light 為 'real' 或時段名），由 room-save 存，重新整理後照樣。
 * 網址 ?snow=0 仍可暫時看晴天（只影響這次開頁看到的，不改存的狀態）。 */
const WEATHERS = {
  snow:  { snow: true,  zh: '下雪（雪後窗外＋陽台積雪）' },
  clear: { snow: false, zh: '晴天（原本窗外、沒有積雪）' },
};
const LIGHT_TIMES = {   // 對應原本日光 1..5 段
  day:     { level: 1, zh: '白天' },
  morning: { level: 2, zh: '早上／傍晚前' },
  dawn:    { level: 3, zh: '清晨／黃昏' },
  dusk:    { level: 3, zh: '黃昏／清晨' },
  evening: { level: 4, zh: '晚上' },
  night:   { level: 5, zh: '深夜' },
};
const LEVEL_TIME = { 1: 'day', 2: 'morning', 3: 'dusk', 4: 'evening', 5: 'night' };
const ENV = { weather: 'snow', light: 'real', viewWeather: null };   // 沒有存檔時維持現在上線的樣子（雪景）；?snow=0 只改這次看到的
const QSNOW = new URLSearchParams(location.search).get('snow');
function shownWeather(){ return ENV.viewWeather || ENV.weather; }
function applyWeather(){
  const W = WEATHERS[shownWeather()] || WEATHERS.clear;
  if (DAY.outside && DAY.outside.setSnow) DAY.outside.setSnow(W.snow);
  for (const m of SNOW_MESHES) m.visible = W.snow;
  window.__requestRender && window.__requestRender(8);
}
function envState(){
  return { weather: ENV.weather, light: ENV.light, level: DAY.level, shown: shownWeather(), scheduleLevel: taipeiScheduleLevel(),
    weatherZh: (WEATHERS[ENV.weather] || {}).zh || ENV.weather,
    lightZh: ENV.light === 'real' ? '跟現實時間' : ((LIGHT_TIMES[ENV.light] || {}).zh || ENV.light) };
}
const ENV_API = {
  weathers: () => Object.keys(WEATHERS), times: () => Object.keys(LIGHT_TIMES),
  state: envState,
  setWeather(type){
    type = String(type || '').trim().toLowerCase();
    if (!WEATHERS[type]) return { ok: false, message: '天氣只能是 ' + Object.keys(WEATHERS).join('、') };
    ENV.weather = type; ENV.viewWeather = null; applyWeather();
    return { ok: true };
  },
  setLight(time, level){
    let name = null;
    if (level !== undefined && level !== null && level !== '') { const l = Math.round(Number(level)); if (l >= 1 && l <= 5) name = LEVEL_TIME[l]; }
    else if (time !== undefined && time !== null) {
      const t = String(time).trim().toLowerCase();
      if (LIGHT_TIMES[t]) name = t; else if (/^[1-5]$/.test(t)) name = LEVEL_TIME[+t];
      else if (t === 'real' || t === 'auto') return ENV_API.realLight();
    }
    if (!name) return { ok: false, message: '時段只能是 ' + Object.keys(LIGHT_TIMES).join('、') + '，或 level 1～5' };
    ENV.light = name; DAY_HOLD = true; DAY.level = LIGHT_TIMES[name].level;
    window.__requestRender && window.__requestRender(8);
    return { ok: true };
  },
  realLight(){
    ENV.light = 'real'; DAY_HOLD = false; lastSched = taipeiScheduleLevel(); DAY.level = lastSched;
    window.__requestRender && window.__requestRender(8);
    return { ok: true };
  },
  real(){ return ENV_API.realLight(); },   // 2026/12/27 更正：只讓光線回到跟現實時間，天氣不改
  /* 存檔套用：{ weather, light }；沒寫的不動 */
  apply(e){
    if (!e || typeof e !== 'object') return false;
    if (typeof e.light === 'string') { if (e.light === 'real') ENV_API.realLight(); else ENV_API.setLight(e.light); }
    if (typeof e.weather === 'string' && WEATHERS[e.weather]) { ENV.weather = e.weather; ENV.viewWeather = (QSNOW === '0') ? 'clear' : (QSNOW === '1' ? 'snow' : null); applyWeather(); }
    return true;
  },
};
if (QSNOW === '0') ENV.viewWeather = 'clear'; else if (QSNOW === '1') ENV.viewWeather = 'snow';
window.__ENV = ENV_API;
window.__setDaylight = setDaylight;          // 2026/12/14 窗外日光 1..5
window.__daylight = () => ({ level: DAY.level, k: +DAY.k.toFixed(3) });
window.__apply = applyPose;
window.__THREE = THREE;
window.__holder = holder;
window.__camera = cam;
window.__ik = runIK;
window.__INTS = INTS;
window.__REF = REF; window.__RG = RG;   // 2026/12/16 除錯：扶手燈藏光參數
window.__use = useInt;
window.__move = moveByKeys;
window.__anim = animateInts;
window.__near = nearestInt;
window.__keys = keys;
window.__STYLE = () => STYLE;
window.__setStyle = k => { STYLE = k; styleChar(vrm); };
window.__FURN = FURN;          // 动作桥要用：家具表里有 spot/face/action，几何只在这一侧

/* 2026/12/15 脫衣服／穿衣服（加融同意）：liora.vrm 的衣服是 Body 網格裡分開的材質
 * Tops_01_CLOTH、Bottoms_01_CLOTH、Shoes_01_CLOTH（內衣畫在 Body_00_SKIN 貼圖上）。
 * 把那幾個材質（含 MToon 產生的描邊材質「… (Outline)」）的 visible 關掉就等於脫掉；裡面的身體本來就有畫。
 * 2026/12/15 za：多一套「制服」（uniform.mjs）。outfit = 'default'（原本的 T 恤短褲）| 'uniform'（制服）。
 * 每一件都能單獨穿脫：top（上衣／襯衫）、bow（蝴蝶結，只有制服有）、bottom（下身：短褲／百褶裙）、
 * stockings（過膝襪，只有制服有）、shoes（鞋子，兩套共用模型原本那雙）。穿制服時原本的 T 恤和短褲整個藏起來。 */
{
  const SLOT_MAT = { top: 'Tops_01_CLOTH', bottom: 'Bottoms_01_CLOTH', shoes: 'Shoes_01_CLOTH' };
  const SLOTS = ['top', 'bow', 'bottom', 'stockings', 'shoes'];
  const worn = { top: true, bow: true, bottom: true, stockings: true, shoes: true };
  let outfit = 'default';
  const isUni = n => n === 'uniform' || n === 'uniform2' || n === 'uniform3';
  /* 2026/12/15 za2：三套制服（uniform、uniform2、uniform3）共用同一份網格和貼圖，各自記每一件的顏色（含鞋子）。
   * outfitColors = { uniform: {top,bow,bottom,stockings,shoes}, uniform2: {...}, uniform3: {...} }，值是 "#RRGGBB"，沒寫＝照片原色。 */
  const outfitColors = { uniform: {}, uniform2: {}, uniform3: {} };
  const COLOR_SLOTS = ['top', 'bow', 'bottom', 'stockings', 'shoes'];
  const UNI = createUniform({ THREE, ver: '20261217i' });
  const shoeBase = new Map();
  function tintShoes(hex){
    const v = window.__vrm; if (!v?.scene) return;
    v.scene.traverse(o => {
      if (!o.isMesh || !o.material) return;
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!m || String(m.name || '').replace(/ \(Outline\)$/, '') !== 'Shoes_01_CLOTH' || m.isOutline || !m.color) continue;
        if (!shoeBase.has(m)) shoeBase.set(m, m.color.clone());
        m.color.copy(shoeBase.get(m));
        if (/^#?[0-9a-fA-F]{6}$/.test(hex || '')) m.color.multiply(new THREE.Color(hex.startsWith('#') ? hex : '#' + hex));
      }
    });
  }
  function applyColors(){
    const c = isUni(outfit) ? outfitColors[outfit] : {};
    UNI.setColors(c);
    tintShoes(c.shoes);
  }
  function applyClothes(){
    const v = window.__vrm; if (!v?.scene) return false;
    const uni = isUni(outfit) && UNI.ready(v);
    if (isUni(outfit) && !uni) UNI.load(v).then(ok => { if (ok) applyClothes(); });
    applyColors();
    const vis = slot => slot === 'shoes' ? worn.shoes : (uni ? false : worn[slot]);
    let found = 0;
    const baseName = m => String(m?.name || '').replace(/ \(Outline\)$/, '');
    v.scene.traverse(o => {
      if (!o.isMesh || !o.material) return;
      const mats = (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean);
      const slots = new Set();
      let other = false;
      for (const m of mats) {
        const hit = Object.entries(SLOT_MAT).find(([, mn]) => mn === baseName(m));
        if (hit) slots.add(hit[0]); else other = true;
      }
      if (!slots.size) return;
      found += mats.length;
      /* 2026/12/15 e：這個 VRM 每件衣服本來就是自己一個網格（Body_2 下身、Body_3 鞋、Body_4 上衣），
       * 整個網格只含那件衣服＋它的描邊材質 → 直接藏整個網格（object.visible），不再靠材質 visible 去略過繪製群組。
       * 網格裡若混了別的材質（別的模型），才退回逐個材質藏。 */
      if (slots.size === 1 && !other) {
        const slot = [...slots][0];
        o.visible = vis(slot);
        for (const m of mats) m.visible = true;
      } else {
        for (const m of mats) {
          const hit = Object.entries(SLOT_MAT).find(([, mn]) => mn === baseName(m));
          if (hit) m.visible = vis(hit[0]);
        }
      }
    });
    UNI.show(v, uni, worn);
    window.__hairSettle?.();
    return found > 0;
  }
  /* 躺著的時候把裙擺彈簧骨壓穩；半秒看一次姿勢就夠（只在變的時候改設定） */
  setInterval(() => {
    const v = window.__vrm; if (!v || !UNI.ready(v)) return;
    UNI.setLie(v, isUni(outfit) && window.__state?.poseName === 'lie');
  }, 500);
  const ZH = { top: '上衣', bow: '蝴蝶結', bottom: '下身', stockings: '絲襪', shoes: '鞋子' };
  const OUTFITS = { default: '原本的T恤短褲', uniform: '制服', uniform2: '制服二號', uniform3: '制服三號' };
  window.__CLOTHES = {
    set(slot, on){
      const slots = slot === 'all' ? SLOTS : [slot];
      if (!slots.every(s => SLOTS.includes(s))) return { ok: false, message: 'slot 只能是 top、bow、bottom、stockings、shoes 或 all' };
      slots.forEach(s => worn[s] = !!on);
      const ok = applyClothes();
      return { ok, worn: { ...worn }, outfit };
    },
    /* 換整套：'default' | 'uniform'。換套不改各件穿脫的狀態。制服第一次要下載（約 0.8 MB），好了自己套上。 */
    setOutfit(name){
      if (!(name in OUTFITS)) return { ok: false, message: 'outfit 只能是 default、uniform、uniform2 或 uniform3' };
      outfit = name;
      const ok = applyClothes();
      return { ok, outfit, loading: isUni(name) && !UNI.ready(window.__vrm) };
    },
    /* 換色：color = "#RRGGBB"（也收 "RRGGBB"）；null／'reset'／'photo' ＝ 回照片原色；slot 'all'（只配 reset）＝整套四件＋鞋子都回原色 */
    setColor(name, slot, color){
      if (!isUni(name)) return { ok: false, message: 'outfit 只能是 uniform、uniform2 或 uniform3（原本的T恤短褲不能換色）' };
      const slots = slot === 'all' ? COLOR_SLOTS : [slot];
      if (!slots.every(x => COLOR_SLOTS.includes(x))) return { ok: false, message: 'slot 只能是 top、bow、bottom、stockings、shoes（reset 時可用 all）' };
      const reset = color == null || /^(reset|photo|default)$/i.test(String(color));
      if (!reset && !/^#?[0-9a-fA-F]{6}$/.test(String(color))) return { ok: false, message: 'color 要寫 #RRGGBB，例如 #2b3a67；要回原色寫 reset' };
      if (slot === 'all' && !reset) return { ok: false, message: "slot 'all' 只能用在 reset" };
      for (const x of slots) { if (reset) delete outfitColors[name][x]; else outfitColors[name][x] = '#' + String(color).replace('#', '').toLowerCase(); }
      applyColors();
      return { ok: true, outfit: name, colors: { ...outfitColors[name] } };
    },
    colors: () => JSON.parse(JSON.stringify(outfitColors)),
    defaultColors: () => ({ ...UNI.defaults(), shoes: null }),
    outfit: () => outfit,
    state: () => ({ ...worn }),
    apply: applyClothes,
    uniform: UNI,
    describe(){
      const has = isUni(outfit) ? SLOTS : ['top', 'bottom', 'shoes'];
      const off = has.filter(s => !worn[s]).map(s => ZH[s]);
      return '穿' + OUTFITS[outfit] + (off.length ? '，脫掉了' + off.join('、') : '');
    },
  };
}

/* 2026/12/15 e：頭髮彈簧骨防炸（脫衣服後看到頭髮亂飛、遮臉的那件事）。
 * 量到的事實：頭髮怎麼晃跟衣服穿不穿無關（同一段路穿著跟脫掉，頭髮每格位置一樣）；
 * 晃動是走路＋低頭看手機時彈簧骨的正常甩動，直播機器只有約 3 幀/秒，所以甩很久才停。
 * 這裡加兩層保險：① 穿脫衣服時把彈簧骨歸位（reset）；② 每 4 幀量一次髮梢離頭多遠，
 * 連續兩次超過 0.6（正常最大約 0.35）或出現非數字，就歸位一次。 */
{
  const inv = new THREE.Matrix4(), pv = new THREE.Vector3();
  let n = 0, strikes = 0, lastReset = 0;
  function hairSettle(){
    const m = window.__vrm?.springBoneManager;
    if (!m?.reset) return false;
    m.reset();
    lastReset = performance.now();
    strikes = 0;
    return true;
  }
  function hairGuard(){
    if (++n % 4) return;
    const v = window.__vrm, m = v?.springBoneManager, head = v?.humanoid?.getNormalizedBoneNode?.('head');
    if (!m || !head || performance.now() - lastReset < 1500) return;
    head.updateWorldMatrix(true, false);
    inv.copy(head.matrixWorld).invert();
    let mx = 0, bad = false;
    for (const j of m.joints) {
      if (!/Hair/.test(j.bone.name)) continue;
      pv.setFromMatrixPosition(j.bone.matrixWorld).applyMatrix4(inv);
      const d = Math.hypot(pv.x, pv.z);
      if (!Number.isFinite(d)) { bad = true; break; }
      if (d > mx) mx = d;
    }
    if (bad || mx > 0.6) { if (++strikes >= 2) hairSettle(); } else strikes = 0;
  }
  window.__hairSettle = hairSettle;
  window.__hairGuard = hairGuard;
}

window.__walk = walkTo;

/* 2026/12/15 座標資料（加融同意）：給 room-bridge 的座標走路、座標轉向、where_am_i 用。
 * 座標公尺：x 往畫面右邊、z 往鏡頭。可走範圍跟 walkTo 的夾限一樣。 */
{
  const WZ = ZC - ROOM.d / 2 + 0.33 / 2 + 0.03;          // 衣櫃中心 z（跟建衣櫃時一樣）
  const BLOCK = [
    { name: '床',   x0: BED.x - BED.w / 2, x1: BED.x + BED.w / 2, z0: BED.z - BED.l / 2, z1: BED.z + BED.l / 2 },
    { name: '書桌', x0: DESK.x - DESK.d / 2, x1: DESK.x + DESK.d / 2, z0: DESK.z - DESK.w / 2, z1: DESK.z + DESK.w / 2 },
    { name: '椅子', x0: CHAIR.x - 0.23, x1: CHAIR.x + 0.23, z0: CHAIR.z - 0.23, z1: CHAIR.z + 0.23 },
    { name: '衣櫃', x0: WARD.x - WARD.w/2 - 0.02, x1: WARD.x + WARD.w/2 + 0.02, z0: WZ - 0.18, z1: WZ + 0.18 },
    { name: '床頭扇形檯面', x0: lx, x1: lx + BEDSIDE.r, z0: dz, z1: dz + BEDSIDE.r },   // 2026/12/16 i
    { name: '落地燈', x0: -1.62 - SHIFT - 0.17, x1: -1.62 - SHIFT + 0.17, z0: 0.86 - 0.17, z1: 0.86 + 0.17 },
  ];
  const MARGIN = 0.17;   // 身體半徑，站在家具外這麼多
  /* 2026/12/27 走路與坐下修正：家具登記的站位（椅子旁、床邊…）本來就是要站的地方，就算落在「家具＋身體半徑」裡也不挪。
   * 點本身在家具實體裡面（不是站位）才挪，而且回報講清楚。 */
  const STANDS = FURN.map(f => f.userData && f.userData.spot).filter(Boolean).map(v => [v.x, v.z]);
  for (const k of Object.keys(BED_POINTS.stand)) { const v = BED_POINTS.stand[k]; STANDS.push([v.x, v.z]); }
  const nearStand = (x, z) => STANDS.some(q => Math.hypot(q[0] - x, q[1] - z) <= 0.06);
  const inside = (b, x, z, m) => x > b.x0 - m && x < b.x1 + m && z > b.z0 - m && z < b.z1 + m;
  const bounds = { x0: -ROOM.w / 2 + 0.35, x1: ROOM.w / 2 - 0.35, z0: ZC - ROOM.d / 2 + 0.30, z1: Z_FRONT - 0.15 };
  function adjust(x, z){
    const solid = BLOCK.find(b => inside(b, x, z, 0));
    if (!solid && nearStand(x, z)) return { x, z, moved: false, stand: true };
    if (solid && nearStand(x, z)) return { x, z, moved: false, stand: true };
    if (!solid) return { x, z, moved: false };   // 家具旁邊的空地板：直接走得到
    const hit = solid;
    // 從原點往外一圈圈找最近的可站點（每 2 公分一圈、每圈 48 個方向）
    for (let r = 0.02; r < 2.5; r += 0.02) {
      let best = null;
      for (let i = 0; i < 48; i++) {
        const a = i / 48 * Math.PI * 2, cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
        if (cx < bounds.x0 || cx > bounds.x1 || cz < bounds.z0 || cz > bounds.z1) continue;
        if (BLOCK.some(b => inside(b, cx, cz, MARGIN))) continue;
        best = { x: +cx.toFixed(2), z: +cz.toFixed(2) }; break;
      }
      if (best) return { ...best, moved: true, hit: hit.name };
    }
    return { x, z, moved: false };
  }
  const lampAt = REF.lampGroup ? REF.lampGroup.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(DESK.x, 0, DESK.z);
  window.__NAV = {
    bounds, adjust, blocks: BLOCK,
    /* 2026/12/15 w：陽台。bounds 還是房間；陽台另外給，clamp 會看門開沒開、她在哪 */
    bedStand: (pose, slot) => { const v = bedStandFor(pose, slot); return { x: v.x, z: v.z }; },   // 2026/12/27 床邊站位
    balcony: { x0: BALC_NAV.x0, x1: BALC_NAV.x1, z0: BALC_NAV.z0, z1: BALC_NAV.z1, door: { z0: BALC_NAV.c0, z1: BALC_NAV.c1 }, wallX: lx - 0.05, railX: xR, deckY, doorOpen: () => doorIsOpen(), panels: () => ({ front: SDOOR.front, back: SDOOR.back }), pushed: () => { const p = state.doorPushed; state.doorPushed = null; return p || null; } },
    clamp: (x, z) => clampTarget(x, z),
    rug: { x: 0.02, z: 0.55, r: 0.80 },
    get camera(){ return { x: cam.position.x, y: cam.position.y, z: cam.position.z }; },   // 2026/12/15 zc：牆上鏡頭的目前位置
    spots: (() => { const spots = {
      '地毯前面': { name: '地毯前面', x: 0.02, z: 1.22 },
      '地毯中間': { name: '地毯中間', x: 0.02, z: 0.55 },
      '房間中間': { name: '房間中間', x: 0.00, z: 0.00 },
      '床邊':     { name: '床邊', x: BED.x, z: BED.z + BED.l / 2 + 0.34 },
      '衣櫃前':   { name: '衣櫃前', x: WARD.x, z: WZ + 0.18 + 0.42 },
      '椅子旁':   { name: '椅子旁', x: CHAIR.x + 0.34, z: CHAIR.z },
      '開關前':   { name: '開關前', x: SWITCH.x, z: dz + SWITCH.stand },
      '前片門前': { name: '前片門前', x: lx + 0.35, z: DOOR_ZC },
      '後片門前': { name: '後片門前', x: lx + 0.35, z: (FW.z0 + (BACK_OPEN - PANEL_W / 2)) / 2 },
      '前片門外': { name: '前片門外', x: lxo - 0.35, z: DOOR_ZC },
      '後片門外': { name: '後片門外', x: lxo - 0.35, z: (FW.z0 + (BACK_OPEN - PANEL_W / 2)) / 2 },
      '陽台':     { name: '陽台', x: xRi + 0.30, z: DOOR_ZC },
      '扶手燈開關前': { name: '扶手燈開關前', x: RSW_STAND.x, z: RSW_STAND.z },
    };
      /* 2026/12/15 y：舊名字照樣能用，位置跟著自動選的那一片（前片或後片的縫中線） */
      const alias = (nm, out) => ({ get name(){ return nm; }, get x(){ return out ? lxo - 0.35 : lx + 0.35; },
        get z(){ const p = doorIsOpen() ? doorOpenPanel() : doorChooseSide(); return p === 'front' ? DOOR_ZC : (FW.z0 + (BACK_OPEN - PANEL_W / 2)) / 2; } });
      Object.defineProperty(spots, '陽台門前', { enumerable: true, value: alias('陽台門前', false) });
      Object.defineProperty(spots, '陽台門外', { enumerable: true, value: alias('陽台門外', true) });
      return spots; })(),

    items: () => ([
      { name: '床', x: BED.x, z: BED.z },
      { name: '書桌', x: DESK.x, z: DESK.z },
      { name: '椅子', x: CHAIR.x, z: CHAIR.z },
      { name: '衣櫃', x: WARD.x, z: WZ },
      { name: '落地燈', x: -1.62 - SHIFT, z: 0.86 },
      { name: '地毯中心', x: 0.02, z: 0.55 },
      { name: '門（後牆）', x: DOOR.x, z: ZC - ROOM.d / 2 },
      { name: '牆上開關（門旁）', x: SWITCH.x, z: ZC - ROOM.d / 2 },
      { name: '吸頂燈', x: 0, z: ZC0 },
      { name: '床頭扇形檯面（床邊手機位）', x: lx + BEDSIDE.groove.rc * Math.SQRT1_2, z: dz + BEDSIDE.groove.rc * Math.SQRT1_2 },
      { name: '手機架（桌上）', x: DESK.x + PHONE_STAND.z, z: DESK.z - PHONE_STAND.x },
      { name: '陽台拉門（前片' + ({ closed: '關', half: '半開', full: '全開' })[SDOOR.front] + '、後片' + ({ closed: '關', half: '半開', full: '全開' })[SDOOR.back] + '）', x: lx - WALL_T / 2, z: FW.z },
      { name: '扶手燈開關（拉門旁牆上）', x: lx, z: RSW.z },
      { name: '陽台欄杆', x: xR, z: DOOR_ZC },
    ]),
  };
}

/* 动作层：调试和探针用。返回现在用的是哪一版、相位到哪儿了——
 * "腿有没有动"这件事不该只靠眼睛看截图。 */
window.__ANIM = () => (ANIM ? { id: ANIM.id, label: ANIM.label, clips: ANIM.clips, ...(ANIM.state() || {}) } : null);
window.__ANIMS = () => ANIM_SET.ids();
window.__poke = poke;
window.__phone = PHONE_API.api;   // 測試／動作橋用：set(true|false)、holding()、measure()

/* 这一段（3D 那套）装完了。打勾时顺手带上"装成了什么样"的数字——
 * 冒烟测试除了看勾，还能核对数字；只打一个 true，等于只说"跑到了这儿"。 */
READY.mark('scene', { objects: scene.children.length, fov: cam.fov });
READY.mark('room', { furn: Object.keys(FURN).length, ref: Object.keys(REF).length });
READY.mark('interact', { items: INTS.length });
READY.mark('perf', { gestures: Object.keys(GEST).length });
}
