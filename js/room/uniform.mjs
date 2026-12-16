/* 2026/12/15 制服（加融要的，照他給的兩張參考照）
 * 白色短袖襯衫（尖領、胸前門襟、短到下胸、下面空著不貼肚子）＋格紋大蝴蝶結＋低腰百褶格紋短裙＋黑色過膝襪（襪口勒出一點肉）。
 * 幾何是離線算好的（工具與自寫程式/uniform/build.py，照這個 VRM 的身體量出來），這裡只負責：
 *   讀 assets/room/uniform/uniform.json → 做成 SkinnedMesh 綁在身體同一副骨架上 → 照 slot 開關。
 * 材質一律從模型自己的 Tops_01_CLOTH（MToon）複製，畫風、描邊、換風格都跟原本的衣服一樣。
 * 襪口那圈肉是另外一圈網格（用身體的材質和貼圖），不改身體本身；內衣（畫在 Body_00_SKIN 上）完全不碰。
 * 裙擺綁在模型原本就有的 6 根 TopsUpperLeg 彈簧骨上：走路、轉身會晃，坐下會跟著大腿。 */
export function createUniform({ THREE, base = 'assets/room/uniform/', ver = '' }){
  const S = { colors: {}, data: null, base: null, MAT: null, vrm: null, loading: null, meshes: { top: [], bow: [], bottom: [], stockings: [] }, lie: null, springs: null };
  const q = ver ? '?v=' + ver : '';
  function bytes(s){ const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; }
  const baseName = m => String(m?.name || '').replace(/ \(Outline\)$/, '');
  function findParts(vrm){
    let body = null, topsSurf = null, topsOutl = null, bodySurf = null;
    vrm.scene.traverse(o => {
      if (!o.isMesh || !o.material) return;
      const mats = (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean);
      for (const m of mats) {
        const n = baseName(m);
        if (n === 'Body_00_SKIN') { if (o.isSkinnedMesh && !body) body = o; if (!m.isOutline && !bodySurf) bodySurf = m; }
        if (n === 'Tops_01_CLOTH') { if (m.isOutline) topsOutl = topsOutl || m; else topsSurf = topsSurf || m; }
      }
    });
    return { body, topsSurf, topsOutl, bodySurf };
  }
  const TC = {};
  function tex(file, { repeat = false, rep = null, srgb = true, flipY = false } = {}){
    const key = file + '|' + (rep ? rep.join('x') : repeat ? 'r' : 'c');
    if (TC[key]) return TC[key];
    const t = new THREE.TextureLoader().load(base + file + q);
    t.flipY = flipY; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 8;
    if (repeat || rep) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
    if (rep) t.repeat.set(rep[0], rep[1]);
    return (TC[key] = t);
  }
  /* 每種布各自的質感（2026/12/15 za2，加融嫌「布很硬」）：
   *   map 織物顏色（照參考照量的）、nrm ambientCG（CC0）織紋法線、mc 光澤（matcap：棉＝很淡的柔光、緞＝窄亮、絲襪＝寬而淡）、
   *   shade 陰影色（布的暗面是淡灰藍，不是畫風預設那種深紫灰）、toony 明暗交界軟度、rim 邊緣一圈細絨光、outline 只有襯衫留一條很淡的細邊。 */
  const CFG = {
    shirt:  { map: 'shirt.jpg',     nrm: 'n_poplin.jpg', rep: [16, 32], ns: 0.22, mc: 'mc_cloth.png', mcf: 0.045, shade: 0xb9b7c9, toony: 0.40, shift: 0.10, rim: [0.050, 0.050, 0.058], rimPow: 3.2, outline: true, outW: 0.00035, outC: 0xa3a0b2 },
    collar: { map: 'collar.jpg',    nrm: 'n_poplin.jpg', rep: [20, 5],  ns: 0.22, mc: 'mc_cloth.png', mcf: 0.045, shade: 0xb9b7c9, toony: 0.40, rim: [0.050, 0.050, 0.058], rimPow: 3.2, outline: true, outW: 0.00035, outC: 0xa3a0b2, clamp: true },
    plaid:  { map: 'plaid.jpg',     nrm: 'n_twill.jpg',  rep: [4, 4],   ns: 0.55, mc: null,           mcf: 0,     shade: 0x9b99ab, toony: 0.38, shift: -0.02, rim: [0.040, 0.040, 0.046], rimPow: 3.0, repeat: true },
    bow:    { map: 'bow.jpg',       nrm: 'n_poplin.jpg', rep: [6, 6],   ns: 0.35, mc: 'mc_satin.png', mcf: 0.12,  shade: 0xaeb0bd, toony: 0.40, rim: [0.060, 0.062, 0.070], rimPow: 3.0, repeat: true },
    stock:  { map: 'stockings.jpg', nrm: 'n_knit.jpg',   rep: [6, 10],  ns: 0.30, mc: 'mc_sheer.png', mcf: 0.085, shade: 0x2a2833, toony: 0.50, rim: [0.095, 0.095, 0.115], rimPow: 3.0, clamp: true },
  };
  async function load(vrm){
    if (!vrm?.scene) return false;
    if (S.vrm === vrm) return true;
    if (S.loading && S.loadingFor === vrm) return S.loading;
    S.loadingFor = vrm;
    S.loading = (async () => {
      const P = findParts(vrm);
      if (!P.body || !P.topsSurf) { console.warn('[uniform] 這個模型沒有莉歐拉的身體／上衣材質，制服不套用'); return false; }   // 2026/12/16 換人：別的模型不丟例外
      const data = await (await fetch(base + 'uniform.json' + q)).json();
      const MAT = {}; S.MAT = MAT; S.data = data; S.base = P.topsSurf.color.clone();
      const mk = (key) => {
        if (MAT[key]) return MAT[key];
        let surf, outl = null;
        if (key === 'skin') { surf = P.bodySurf.clone(); }
        else {
          const c = CFG[key];
          surf = P.topsSurf.clone();
          const map = tex(c.map, { repeat: !!c.repeat });
          surf.map = map; surf.shadeMultiplyTexture = map;
          surf.normalMap = tex(c.nrm, { rep: c.rep, srgb: false }); surf.normalScale.set(c.ns, c.ns);
          if (c.mc && surf.matcapFactor) { const m = tex(c.mc, { flipY: true }); m.wrapS = m.wrapT = THREE.ClampToEdgeWrapping; surf.matcapTexture = m; surf.matcapFactor.setRGB(c.mcf, c.mcf, c.mcf); }
          else if (surf.matcapFactor) { surf.matcapTexture = null; surf.matcapFactor.setRGB(0, 0, 0); }
          surf.shadeColorFactor?.setHex(c.shade); surf.shadingToonyFactor = c.toony; if (c.shift !== undefined) surf.shadingShiftFactor = c.shift;
          if (surf.parametricRimColorFactor) { surf.parametricRimColorFactor.setRGB(...c.rim); surf.parametricRimFresnelPowerFactor = c.rimPow; surf.parametricRimLiftFactor = 0.0; surf.rimLightingMixFactor = 0.8; }
          surf.userData.cloth = { shift: c.shift, toony: c.toony, shade: c.shade, rim: c.rim, rimPow: c.rimPow, outW: c.outW, outC: c.outC };
          if (c.outline && P.topsOutl) {
            outl = P.topsOutl.clone(); outl.map = map; outl.shadeMultiplyTexture = map; outl.name = 'Uniform_' + key + ' (Outline)';
            if (outl.outlineColorFactor) outl.outlineColorFactor.setHex(c.outC); outl.outlineWidthFactor = c.outW;
            outl.userData.cloth = surf.userData.cloth;
          }
        }
        surf.name = 'Uniform_' + key;
        surf.needsUpdate = true; if (outl) outl.needsUpdate = true;
        return (MAT[key] = { surf, outl });
      };
      const bones = P.body.skeleton.bones;
      const hipsI = Math.max(0, bones.findIndex(b => b.name === 'J_Bip_C_Hips'));
      const remap = data.joints.map(n => { const i = bones.findIndex(b => b.name === n); return i < 0 ? hipsI : i; });
      const meshes = { top: [], bow: [], bottom: [], stockings: [] };
      for (const [piece, list] of Object.entries(data.pieces)) {
        for (const d of list) {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bytes(d.pos)), 3));
          g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bytes(d.nrm)), 3));
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bytes(d.uv)), 2));
          const ji = new Uint16Array(bytes(d.ji)); for (let i = 0; i < ji.length; i++) ji[i] = remap[ji[i]];
          g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(ji, 4));
          g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(bytes(d.jw)), 4));
          if (d.col) { const c1 = new Float32Array(bytes(d.col)), c3 = new Float32Array(c1.length * 3); for (let i = 0; i < c1.length; i++) { c3[i*3] = c3[i*3+1] = c3[i*3+2] = c1[i]; } g.setAttribute('color', new THREE.BufferAttribute(c3, 3)); }   // 褶谷的暗（頂點色）
          const idx = new Uint32Array(bytes(d.idx));
          g.setIndex(new THREE.BufferAttribute(idx, 1));
          if (d.mpos) {   // 躺下用的形狀（前半片垂到大腿上）：直接換頂點陣列，不靠 morph（MToon 的 morph 在這裡沒生效）
            const p0 = g.attributes.position.array, n0 = g.attributes.normal.array;
            const dp = new Float32Array(bytes(d.mpos)), dn = new Float32Array(bytes(d.mnrm));
            const p1 = new Float32Array(p0.length), n1 = new Float32Array(n0.length);
            for (let i = 0; i < p0.length; i++) { p1[i] = p0[i] + dp[i]; n1[i] = n0[i] + dn[i]; }
            g.userData.shapes = { stand: [p0.slice(), n0.slice()], lie: [p1, n1] };
          }
          const M = mk(d.mat); if (d.col) { M.surf.vertexColors = true; M.surf.needsUpdate = true; }
          let mat = M.surf;
          if (d.outline && M.outl) { g.addGroup(0, idx.length, 0); g.addGroup(0, idx.length, 1); mat = [M.surf, M.outl]; }
          const mesh = new THREE.SkinnedMesh(g, mat);
          mesh.name = 'Uniform_' + d.name;
          mesh.position.copy(P.body.position); mesh.quaternion.copy(P.body.quaternion); mesh.scale.copy(P.body.scale);
          P.body.parent.add(mesh);
          mesh.bind(P.body.skeleton, P.body.bindMatrix);
          mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
          mesh.visible = false;
          (meshes[piece] = meshes[piece] || []).push(mesh);
        }
      }
      S.meshes = meshes; S.vrm = vrm; S.springs = null;
      applyColors();
      return true;
    })();
    try { return await S.loading; }
    catch (e) { console.warn('[uniform] 制服載入失敗：' + e.message); S.loading = null; S.loadingFor = null; return false; }
  }
  /* 換色（2026/12/15 za2）：一套制服的四件各自有「底色」；換色＝把這件的平均顏色換成指定的色，用乘法染，
   * 織紋、格紋、法線、光澤都留著，不是塗成一整塊。colors = { top, bow, bottom, stockings }，值是 "#RRGGBB" 或沒寫／null（＝照片原色）。
   * 做法：材質 color（亮面）和 shadeColor（暗面）都乘 tint = 目標線性色 ÷ 這張貼圖的平均線性色。 */
  const SLOT_KEYS = { top: ['shirt', 'collar'], bow: ['bow'], bottom: ['plaid'], stockings: ['stock'] };
  const hexOk = h => typeof h === 'string' && /^#?[0-9a-fA-F]{6}$/.test(h);
  function tintFor(key, hex){
    const base = S.data?.base_tint?.[key] ?? 1;
    if (!hexOk(hex)) return new THREE.Color(base, base, base);
    const t = new THREE.Color(hex.startsWith('#') ? hex : '#' + hex);          // sRGB 十六進位 → 線性
    const m = S.data?.mean?.[key] || [1, 1, 1];
    return new THREE.Color(t.r / Math.max(m[0], 1e-4), t.g / Math.max(m[1], 1e-4), t.b / Math.max(m[2], 1e-4));
  }
  function applyColors(){
    if (!S.MAT || !S.base) return false;
    for (const [slot, keys] of Object.entries(SLOT_KEYS)) for (const key of keys) {
      const M = S.MAT[key]; if (!M) continue;
      const tint = tintFor(key, S.colors[slot]);
      for (const m of [M.surf, M.outl]) {
        if (!m) continue;
        m.userData.cloth = m.userData.cloth || {}; m.userData.cloth.tint = tint;
        m.color.copy(S.base).multiply(tint);
        const c = CFG[key]; if (m.shadeColorFactor) m.shadeColorFactor.setHex(c.shade).multiply(tint);
        m.needsUpdate = true;
      }
    }
    return true;
  }
  function setColors(colors){ S.colors = { ...(colors || {}) }; return applyColors(); }
  /* 預設（照片）顏色：貼圖平均色乘預設染色，換成十六進位，給報告和「重設」用 */
  function defaults(){
    const out = {};
    for (const [slot, keys] of Object.entries(SLOT_KEYS)) {
      const key = keys[0]; const m = S.data?.mean?.[key]; if (!m) continue;
      const k = S.data?.base_tint?.[key] ?? 1;
      out[slot] = '#' + new THREE.Color(m[0] * k, m[1] * k, m[2] * k).getHexString();
    }
    return out;
  }

  /* on：現在穿制服；worn：{top, bow, bottom, stockings} 各自穿不穿 */
  function show(vrm, on, worn){
    if (S.vrm !== vrm) return false;
    for (const [piece, list] of Object.entries(S.meshes)) for (const m of list) m.visible = !!(on && worn[piece]);
    return true;
  }
  /* 躺下時裙擺要「垂下來蓋在大腿上」：給這 6 根彈簧骨一點重力、多一點阻尼（大腿有碰撞體擋著，不會穿進腿）；
   * 不給的話站姿那個 A 字形會整個翹在半空，從床尾看會看進裙子裡。起來就還原成模型原本的設定。 */
  function setLie(vrm, lying){
    const mgr = vrm?.springBoneManager; if (!mgr?.joints) return;
    if (!S.springs || S.springsFor !== vrm) {
      S.springs = []; S.springsFor = vrm;
      mgr.joints.forEach(j => { if (/TopsUpperLeg/.test(j.bone?.name || '')) S.springs.push({ j, s: { ...j.settings } }); });
    }
    if (S.lie === lying) return;
    S.lie = lying;
    for (const m of S.meshes.bottom || []) {
      const sh = m.geometry.userData.shapes; if (!sh) continue;
      const [pp, nn] = lying ? sh.lie : sh.stand;
      m.geometry.attributes.position.array.set(pp); m.geometry.attributes.normal.array.set(nn);
      m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.normal.needsUpdate = true;
    }
    for (const { j, s } of S.springs) {
      if (lying) { j.settings.stiffness = Math.max(0.9, s.stiffness * 1.8); j.settings.gravityPower = 0; j.settings.dragForce = Math.max(0.3, s.dragForce); }   // za2：比原本緊一點就好，讓裙擺躺著也有一點自己會晃的感覺
      else Object.assign(j.settings, s);
    }
  }
  return { load, show, setLie, setColors, defaults, ready: vrm => S.vrm === vrm && !!vrm, meshes: () => S.meshes };
}

/* 2026/12/15 za 身體小修補（執行時，不改 liora.vrm 檔）：
 * 耳朵後方頭髮底下各有一個 3 點的小破洞（約 1 cm），補一個三角形把它封起來；朝外的方向照原本頂點法線。
 * 只動這兩個小洞，其他地方（包含內衣那一圈）完全不碰。 */
const EAR_HOLES = [
  [[0.089399, 1.468711, -0.036314], [0.08949, 1.475806, -0.045954], [0.090328, 1.47597, -0.036209]],
  [[-0.089399, 1.468711, -0.036314], [-0.090328, 1.47597, -0.036209], [-0.08949, 1.475806, -0.045954]],
];
export function fixBody(vrm, THREE){
  let body = null;
  vrm?.scene?.traverse(o => { if (o.isSkinnedMesh) { const m = Array.isArray(o.material) ? o.material[0] : o.material; if (m && /Body_00_SKIN/.test(m.name)) body = o; } });
  if (!body || body.userData.earHolesFixed) return 0;
  const g = body.geometry, pos = g.attributes.position, idx = g.index;
  if (!idx) return 0;
  const findV = (q) => { let b = -1, bd = 1e-8; for (let i = 0; i < pos.count; i++) { const d = (pos.getX(i)-q[0])**2 + (pos.getY(i)-q[1])**2 + (pos.getZ(i)-q[2])**2; if (d < bd) { bd = d; b = i; } } return b; };
  const add = [];
  for (const tri of EAR_HOLES) { const t = tri.map(findV); if (t.every(i => i >= 0)) add.push(...t); }
  if (!add.length) return 0;
  const old = idx.array, n = old.length;
  const arr = new old.constructor(n + add.length);
  arr.set(old); arr.set(add, n);
  g.setIndex(new THREE.BufferAttribute(arr, 1));
  if (g.groups.length) g.addGroup(n, add.length, g.groups[0].materialIndex ?? 0);
  body.userData.earHolesFixed = add.length / 3;
  return add.length / 3;
}

/* 2026/12/15 za 頭髮碰撞體貼身一點（執行時改形狀，不改檔）：
 * 原本腰（Spine）那顆球 r 0.114，背後浮出身體 3.5 cm；上胸那顆球 r 0.095，前面比胸口（衣服）少 3.9 cm，頭髮會陷進胸口。
 * 換成橫放的膠囊，照身體掃描的截面量：腰 y0.96 前 0.106 / 後 −0.063 / 半寬 0.12；胸 y1.18 前 0.129 / 後 −0.082。
 * 大腿兩顆（裙子彈簧用）只改半徑：0.0772 → 0.072×k，上段貼大腿根，中段仍留約 1 cm 餘裕，不讓裙擺擺進腿裡。 */
export function tuneColliders(vrm, on = true){
  const m = vrm?.springBoneManager; if (!m) return null;
  const byBone = {}; for (const c of m.colliders) (byBone[c.parent?.name] ||= []).push(c);
  const capCtor = [...m.colliders].find(c => c.shape?.type === 'capsule')?.shape.constructor;
  if (!capCtor) return null;
  const V = (a) => { const v = [...m.colliders][0].shape.offset.clone(); v.set(a[0], a[1], a[2]); return v; };
  // 注意：three-vrm 的碰撞半徑不跟著場景縮放（位置會縮、半徑不會），模型被縮到 CANON 高度後，原本所有碰撞體等於胖了 1/k 倍。
  const any = [...m.colliders][0]; any.updateWorldMatrix(true, false);
  const e = any.matrixWorld.elements, k = Math.hypot(e[0], e[1], e[2]) || 1;
  const plan = [
    { bone: 'J_Bip_C_Spine', offset: [0.036, 0, 0.005], tail: [-0.036, 0, 0.005], radius: 0.084 * k },
    { bone: 'J_Bip_C_UpperChest', offset: [0.04, 0.002, 0.019], tail: [-0.04, 0.002, 0.019], radius: 0.105 * k },
    { bone: 'J_Bip_L_UpperLeg', keep: true, radius: 0.072 * k },
    { bone: 'J_Bip_R_UpperLeg', keep: true, radius: 0.072 * k },
  ];
  const out = [];
  for (const p of plan) {
    const c = (byBone[p.bone] || []).find(c => p.keep ? (c.shape?.type === 'capsule') : (c.shape?.type === 'sphere' || c.userData.origShape));
    if (!c) continue;
    if (!c.userData.origShape) c.userData.origShape = c.shape;
    const o = c.userData.origShape;
    c.shape = !on ? o : p.keep ? new capCtor({ offset: o.offset.clone(), tail: o.tail.clone(), radius: p.radius })
                               : new capCtor({ offset: V(p.offset), tail: V(p.tail), radius: p.radius });
    out.push({ bone: p.bone, k: +k.toFixed(4), before: { type: o.type, radius: o.radius, offset: o.offset.toArray() }, after: on ? { type: 'capsule', ...p, radius: +p.radius.toFixed(4) } : 'restored' });
  }
  m.reset?.();
  return out;
}
