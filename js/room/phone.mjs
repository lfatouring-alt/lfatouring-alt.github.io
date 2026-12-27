/* 手機：拿起來看 / 收回桌上的手機架（2026/12/14）
 * ============================================================
 * 只做「看手機」這一件事，四種狀態：站著、走路、坐著、躺著。
 * 一次指令拿起來，姿勢就固定；下一次指令才放下。只有看，沒有別的手勢。
 *
 * 怎麼擺手：不手調每個姿勢的角度，而是重用書桌那套兩骨 IK（solveArm）。
 *   目標點 = 右肩 + 身體座標裡的一個偏移（往中線、往上下、往前），
 *   手腕再轉到「螢幕朝她的眼睛、手機長邊朝上」。站、走、坐用同一組數；
 *   躺著時身體座標本身轉了 90 度，同一套算法就變成「手舉在胸口上方」。
 *
 * 跟每幀動作的分工：拿著手機時
 *   · procedural.mjs 不再給右上臂、右小臂、右手腕、右手指加偏移（ctx.hold）
 *   · perf.mjs 不演手勢
 *   · 頭不跟滑鼠，改成固定低頭；眼睛用 VRM lookAt 再往下一點
 * 收起來時把右手那幾根骨頭還原成拿起前的樣子，每幀動作接著照常加。
 *
 * 模型：assets/props/phone_512.glb（原點在背面中心、螢幕朝 +y、長邊沿 z）。
 * 手部座標的換算假設是 VRM 1.0（正規化骨架 T 字、臉朝 +z、右手指尖朝 -x、掌心朝 -y）。
 * 手機載不進來時：setPhone 回 ok:false，房間其他一切照舊。
 */
import { GLTFLoader } from '../../vendor/three/GLTFLoader.js';
import { PHONE_STAND, BEDSIDE } from './spec.mjs?v=20261227g';
import { clampWristQuat } from './anim/rom.mjs?v=20261227g';

export const PHONE = {
  url: 'assets/props/phone_512.glb',
  height: 0.143,                 // 世界高度（公尺）。原檔長 0.1476 → 縮放約 0.969。2026/12/15 從 0.095 放大 1.5 倍（加融：可以比手掌大一些）
  /* 手機中心相對右肩，世界公尺，身體座標：in = 往身體中線、up = 往頭頂、fwd = 往前（躺著時是往天花板）。
   * 站／走／坐：手肘彎 90 度多一點、手機在胸前、不貼臉。躺著：手舉在胸口上方。 */
  target:    { in: 0.05, up: -0.085, fwd: 0.26 },
  targetLie: { in: 0.09, up: 0.00,   fwd: 0.27 },
  /* 手肘往哪邊（身體座標 [左, 上, 前]）：站坐時往下、略往外往後；躺著時往外、往腳、往床 */
  pole:    [-0.3, -1.0, -0.25],
  poleLie: [-1.0, -0.4, -0.6],
  grip: { fwd: 0.048, palm: 0.012 },  // 手機背面中心離手腕：往指尖 4.8 公分、往掌心 1.2 公分
  eye:  { up: 0.06, fwd: 0.06 },      // 眼睛 ≈ 頭骨 + 往上 6 公分 + 往前 6 公分
  neckX: 0.17, headX: 0.26,           // 低頭：脖子約 10 度 + 頭約 15 度
  eyePitch: -10,                      // 眼睛再往下 10 度（VRM lookAt，單位是度）
  curl: 0.25, thumb: 0.6,             // 手指輕輕彎著托住手機
};

const FINGERS_R = [];
['Index','Middle','Ring','Little'].forEach(F => ['Proximal','Intermediate','Distal'].forEach(J => FINGERS_R.push('right'+F+J)));
['Metacarpal','Proximal','Distal'].forEach(J => FINGERS_R.push('rightThumb'+J));
export const HELD_BONES = ['rightUpperArm', 'rightLowerArm', 'rightHand', ...FINGERS_R];

export function createPhone({ THREE, scene, state, holder, getVrm, nbone, solveArm, animApplied, perfApplied, perfStop }) {
  const armSignOf = () => (getVrm()?.meta?.metaVersion === '1' ? -1 : 1);   // VRM 1.0 和 0.x 左右轉向相反
  const pitchSignOf = () => (getVrm()?.meta?.metaVersion === '1' ? 1 : -1);   // 2026/12/21e 低頭方向：VRM 1.0 +X 低頭、0.x -X 低頭
  let obj = null, k = 1, ready = false;
  /* 2026/12/15 手機螢幕（加融同意）：一張圖貼在螢幕面上，自己發光（MeshBasicMaterial，跟電腦螢幕一樣），
   * 前面一盞小聚光燈往螢幕正前方照；開關慢慢過渡。圖片載不進來就什麼都不加，手機跟原本一樣。 */
  const screen = { on: true, k: 1, mat: null, light: null, ready: false };
  const SCREEN_ON = new THREE.Color(0xffffff), SCREEN_OFF = new THREE.Color(0x0b0d10);   // 跟電腦螢幕同一組開關顏色
  const SCREEN_LIGHT = 0.6;   // 小聚光燈開著時的亮度（電腦螢幕是 2.0，手機小很多）
  let base = null, headBase = null, neckOn = false;
  let up = false;   // 2026/12/15 e：手機現在是舉起來看（true）還是放低垂在身側（false）；只在 state.phone 時有意義
  const V = () => new THREE.Vector3();
  const wp = b => { const p = V(); b.getWorldPosition(p); return p; };

  new GLTFLoader().load(PHONE.url, g => {
    obj = g.scene; obj.name = 'phone';
    obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    addScreen();
    const len = new THREE.Box3().setFromObject(obj).getSize(V()).z;
    k = PHONE.height / (len > 0.001 ? len : 0.1476);
    ready = true;
    if (state.phone) toHand(); else if (parkSpot === 'bedside') parkBedside(); else park();
  }, undefined, e => console.warn('[phone] 手機載不進來（其他照常）：' + (e?.message || e)));

  /* 手機螢幕：模型原本螢幕上有四塊彩色的小方塊（桌布圖示），蓋上一片貼圖平面。
   * 手機座標：螢幕朝 +y、長邊沿 z（+z 是手機頂端）。平面正面朝 +z，所以先轉成朝 +y。
   * 顯示玻璃在 z∈[-0.0719, 0.0720]、x∈[-0.0340, 0.0339]，方塊最高到 y=0.0103；平面放在 y=0.01045，比方塊高一點點。 */
  function addScreen(){
    new THREE.TextureLoader().load('assets/room/phone-screen.jpg?v=20261227g', tex => {
      try {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        const mat = new THREE.MeshBasicMaterial({ map: tex, color: SCREEN_ON.clone(), toneMapped: true });
        const geo = new THREE.PlaneGeometry(0.0652, 0.1400);
        geo.rotateX(-Math.PI / 2);   // 正面從 +z 轉到 +y；平面的 +y（圖的上方）轉到 -z，所以下面把 V 翻過來
        const uv = geo.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
        const plane = new THREE.Mesh(geo, mat);
        plane.position.set(-0.00006, 0.01045, 0.00005);
        plane.name = 'phoneScreen';
        obj.add(plane);
        screen.uv0 = Float32Array.from(geo.attributes.uv.array);
        setHeldScreenFlip(!!state.phone && state.phoneRaised !== false);
        obj.traverse(o => { if (o.isMesh && o.material && /tile_/.test(o.material.name || '')) o.visible = false; });
        const light = new THREE.SpotLight(0x9cc4ee, SCREEN_LIGHT, 0.45, 0.8, 0.85, 2);
        light.position.set(0, 0.0135, 0); obj.add(light);
        light.target.position.set(0, 0.30, 0); obj.add(light.target);   // 往螢幕正前方（+y）照
        screen.mat = mat; screen.light = light; screen.ready = true;
        applyScreen(true);
      } catch (e) { console.warn('[phone] 手機螢幕加不上（其他照常）：' + (e?.message || e)); }
    }, undefined, () => console.warn('[phone] 手機螢幕圖載不進來（手機照原本的樣子）'));
  }

  /* 2026/12/27 手持時把螢幕圖相對機身轉 180°（U、V 都翻），機身翻正後畫面仍是正的。停放時還原。 */
  function setHeldScreenFlip(on) {
    const plane = obj && obj.getObjectByName('phoneScreen');
    if (!plane || !screen.uv0) return;
    const uv = plane.geometry.attributes.uv;
    const src = screen.uv0;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, on ? 1 - src[i * 2] : src[i * 2], on ? 1 - src[i * 2 + 1] : src[i * 2 + 1]);
    }
    uv.needsUpdate = true;
  }

  function setScreen(on){
    if (typeof on !== 'boolean') return { ok: false, reason: 'bad_arg' };
    screen.on = on;
    return { ok: true, ready: screen.ready, on };
  }
  function applyScreen(force){
    if (!screen.ready) return;
    const want = screen.on ? 1 : 0;
    if (!force && Math.abs(screen.k - want) < 1e-4) return;
    screen.k = force ? want : screen.k + (want - screen.k) * 0.12;
    if (Math.abs(screen.k - want) < 1e-3) screen.k = want;
    screen.mat.color.copy(SCREEN_OFF).lerp(SCREEN_ON, screen.k);
    screen.light.intensity = SCREEN_LIGHT * screen.k;
  }
  function tickScreen(){ applyScreen(false); }
  /* 2026/12/16 l：App 畫面（燈條 App）暫時蓋在螢幕上，ms 毫秒後換回桌布；換貼圖不用重編著色器。 */
  let wallTex = null, appTimer = 0;
  function showApp(tex, ms){
    if (!screen.ready || !tex) return false;
    if (!wallTex) wallTex = screen.mat.map;
    screen.mat.map = tex; screen.on = true;
    clearTimeout(appTimer);
    appTimer = setTimeout(() => { if (screen.mat && wallTex) screen.mat.map = wallTex; window.__poke && window.__poke(); }, ms || 12000);
    return true;
  }

  /* 收在手機架上：直立、照架子後仰 tilt、螢幕朝椅子，底邊落在底座上、背面靠著背板。
   * 數字對著 world.mjs 裡架子的尺寸算：背板底部前緣在架子座標 (0, 0.0068, 0.0016)。 */
  function park() {
    if (!obj) return;
    const stand = scene.getObjectByName('phoneStand');
    if (!stand) { obj.visible = false; return; }
    obj.visible = true;
    const t = PHONE_STAND.tilt;
    const up = new THREE.Vector3(0, Math.cos(t), Math.sin(t));    // 背板往上的方向
    const nrm = new THREE.Vector3(0, Math.sin(t), -Math.cos(t));  // 螢幕朝向（朝椅子、微微朝上）
    stand.add(obj);
    obj.scale.setScalar(k);
    obj.rotation.set(t - Math.PI / 2, 0, 0);
    setHeldScreenFlip(false);
    obj.position.set(0, 0.0068, 0.0016).addScaledVector(nrm, 0.0006).addScaledVector(up, PHONE.height / 2);
  }

  /* 拿在右手：背面貼掌心，長邊順著手指，螢幕朝掌心那面的外側（-y） */
  /* 2026/12/16 i 收在床頭扇形檯面的手機槽：直立、往牆角後仰 phoneTilt、背面朝牆角，底邊落在槽底。 */
  let parkSpot = 'desk';
  function parkBedside() {
    const spot = scene.getObjectByName('bedsidePhoneSpot');
    if (!spot) { parkSpot = 'desk'; return park(); }
    obj.visible = true;
    const t = BEDSIDE.phoneTilt;
    spot.add(obj);
    obj.scale.setScalar(k);
    obj.rotation.set(t - Math.PI / 2, 0, 0);   // 長邊 +z 朝上再往 -z（牆角）倒 t；螢幕 +y 朝房間
    setHeldScreenFlip(false);
    const half = 0.0099 * k / 2;                   // 手機厚度一半
    obj.position.set(0, (PHONE.height / 2) * Math.cos(t) + half * Math.sin(t) + 0.0004, half * Math.cos(t) - 0.001);
  }

  function toHand() {
    const hand = nbone('rightHand');
    if (!obj || !hand) return;
    obj.visible = true;
    hand.add(obj);
    const s = hand.getWorldScale(V()).x || 1;
    obj.scale.setScalar(k / s);
    obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(-1, 0, 0)));
    obj.position.set(-PHONE.grip.fwd / s, -PHONE.grip.palm / s, 0);
    /* 2026/12/20 露露（VRM 0.x）：實測右手正規化骨在 T 字時相對身體轉了 180°（繞 Y），手指方向是手骨 +X（VRM 1.0 是 -X），
     * 手骨 Y（掌心方向）相同。所以手機在手裡要再繞手骨 Y 轉 180°，位置的 X 也翻號，長邊才順著手指、背面貼掌心。 */
    if (armSignOf() > 0) {
      obj.quaternion.premultiply(new THREE.Quaternion(0, 1, 0, 0));
      obj.position.x = -obj.position.x;
    }
    /* 2026/12/27 舉起來看時（躺床舉著、phone_up、look_phone）機身上下顛倒：
     * 模型 -z 才是後鏡頭所在的頂端，舉起來時卻是 +z 朝上。
     * 只在舉起來時繞螢幕法線（本地 Y）轉 180°。垂在身側 phone_down 原本鏡頭在上，不翻。
     * 位置不動，停放不走這裡。 */
    const flip = state.phoneRaised !== false;
    if (flip) obj.quaternion.multiply(new THREE.Quaternion(0, 1, 0, 0));
    setHeldScreenFlip(flip);
  }

  /* 右手那幾根骨頭「扣掉每幀偏移」之後的樣子 = 姿勢本來的樣子 */
  function baseOf(name) {
    const b = nbone(name); if (!b) return null;
    const a = animApplied()?.get(name) || [0, 0, 0], p = perfApplied()?.get(name) || [0, 0, 0];
    return [b.rotation.x - a[0] - p[0], b.rotation.y - a[1] - p[1], b.rotation.z - a[2] - p[2]];
  }
  function snapshot() {
    base = {};
    const A = animApplied();
    for (const n of HELD_BONES) {
      const v = baseOf(n); if (!v) continue;
      base[n] = v;
      nbone(n).rotation.set(v[0], v[1], v[2]);
      A?.delete(n);
    }
    const hd = nbone('head'); headBase = hd ? hd.rotation.clone() : null;
  }
  function grip() {
    const armSign = armSignOf(), sg = -armSign;
    ['Index','Middle','Ring','Little'].forEach((F, i) => {
      const c = PHONE.curl * (0.85 + i * 0.15);
      nbone('right'+F+'Proximal')?.rotation.set(0, 0, sg * c * 0.55);
      nbone('right'+F+'Intermediate')?.rotation.set(0, 0, sg * c * 0.75);
      nbone('right'+F+'Distal')?.rotation.set(0, 0, sg * c * 0.45);
    });
    const c = PHONE.thumb;
    nbone('rightThumbMetacarpal')?.rotation.set(-armSign * 0.30 * (c + 0.3), -0.25, 0);
    nbone('rightThumbProximal')?.rotation.set(-armSign * 0.20 * (c + 0.3), 0, sg * 0.10);
    nbone('rightThumbDistal')?.rotation.set(0, 0, sg * 0.25 * c);
  }
  function neck(on) {
    const n = nbone('neck'); if (!n || on === neckOn) return;
    /* 2026/12/21e 露露（VRM 0.x）正規化脖子／頭 X 軸方向和 VRM 1.0 相反：實測 +X 是仰頭，所以 0.x 翻號才是低頭 */
    const ps = pitchSignOf();
    n.rotation.x += (on ? PHONE.neckX : -PHONE.neckX) * ps;
    neckOn = on;
  }
  function eyes(on) {
    const la = getVrm()?.lookAt; if (!la) return;
    la.yaw = 0; la.pitch = on ? PHONE.eyePitch * pitchSignOf() : 0;   // 2026/12/21e 露露 lookAt 實測 +pitch 往下看、-pitch 往上看，0.x 翻號
  }

  /* 每幀（動作層之後、vrm.update 之前）：解右手 IK、把手腕轉到螢幕朝眼睛 */
  let last = null;
  function tick() {
    if (!state.phone || state.phoneRaised === false || !getVrm()?.humanoid) return;
    const up = nbone('rightUpperArm'), hand = nbone('rightHand'), head = nbone('head');
    if (!up || !hand || !head) return;
    holder.updateMatrixWorld(true);
    const m = holder.matrixWorld;
    const L = new THREE.Vector3(1, 0, 0).transformDirection(m);   // 她的左（右手的「往中線」）
    const U = new THREE.Vector3(0, 1, 0).transformDirection(m);
    const F = new THREE.Vector3(0, 0, 1).transformDirection(m);
    const lie = state.poseName === 'lie';
    const T = lie ? PHONE.targetLie : PHONE.target, P = lie ? PHONE.poleLie : PHONE.pole;
    const S = wp(up);
    const pc = S.clone().addScaledVector(L, T.in).addScaledVector(U, T.up).addScaledVector(F, T.fwd);
    const eye = wp(head).addScaledVector(U, PHONE.eye.up).addScaledVector(F, PHONE.eye.fwd);
    const toEye = eye.clone().sub(pc).normalize();
    const top = U.clone().addScaledVector(toEye, -U.dot(toEye)).normalize();   // 手機長邊朝上（扣掉朝眼睛的分量）
    const X = top.clone().negate(), Y = toEye.clone().negate(), Z = X.clone().cross(Y);
    const halfT = 0.0103 * k / 2;
    const wrist = pc.clone().addScaledVector(X, PHONE.grip.fwd).addScaledVector(Y, PHONE.grip.palm + halfT);
    const pole = V().addScaledVector(L, P[0]).addScaledVector(U, P[1]).addScaledVector(F, P[2]);
    solveArm('right', wrist, pole);
    const qw = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
    const pq = new THREE.Quaternion(); hand.parent.getWorldQuaternion(pq);
    const qRel = pq.invert().multiply(qw);
    // 2026/12/20 露露（VRM 0.x）：手骨 +X 才是手指方向，手腕目標再繞手骨 Y 轉 180°（局部右乘）
    if (armSignOf() > 0) qRel.multiply(new THREE.Quaternion(0, 1, 0, 0));
    const RAD = Math.PI / 180;
    const wristRes = clampWristQuat(THREE, qRel, 'right', armSignOf(), {
      maxRadial: 18 * RAD, maxUlnar: 32 * RAD, maxFlex: 70 * RAD, maxExt: 36 * RAD, maxTwist: 85 * RAD,
    });
    hand.quaternion.copy(wristRes.q);
    hand.updateMatrixWorld(true);
    last = { pc, eye, wrist, toEye };
  }

  function setPhone(on) {
    on = !!on;
    if (on === !!state.phone) return { ok: true, same: true };
    if (on) {
      if (!ready) return { ok: false, reason: 'no_phone', message: '手機還沒準備好' };
      perfStop();
      snapshot();
      state.phone = true;
      up = state.phoneRaised !== false;
      grip(); neck(up); eyes(up); toHand();
    } else {
      state.phone = false;
      if (base) for (const n in base) nbone(n)?.rotation.set(base[n][0], base[n][1], base[n][2]);
      const A = animApplied(); for (const n of HELD_BONES) A?.delete(n);
      const hd = nbone('head'); if (hd && headBase) hd.rotation.copy(headBase);
      neck(false); eyes(false); up = false; parkSpot = 'desk'; park();
      if (state.ik === 'desk') state.ikDirty = true;   // 書桌前：手放回桌面那套 IK 重算一次
    }
    return { ok: true };
  }

  /* applyPose 換姿勢會把骨頭全部歸零；拿著手機時接著重新拿好（新的姿勢就是新的「拿起前」） */
  function onPose() {
    neckOn = false;
    if (!state.phone) return;
    snapshot(); grip(); up = state.phoneRaised !== false; neck(up); eyes(up);
  }

  /* 2026/12/15 e：拿著手機的兩種站姿。raised=true 舉起來看（原本的 look_phone 姿勢）；
   * raised=false 手臂放鬆垂在身側、手機鬆鬆握著、頭不看它（沒有伸手動畫，直接切）。
   * 沒拿著手機時呼叫 = 先拿起來再用那個姿勢。走路時保持目前設定的姿勢（拿著時手臂本來就不擺）。 */
  function setRaised(r) {
    r = !!r;
    state.phoneRaised = r;
    if (!state.phone) return setPhone(true);
    if (r === up) return { ok: true, same: true };
    if (r) {
      up = true; neck(true); eyes(true);
    } else {
      up = false; last = null;
      if (base) for (const n of HELD_BONES) if (base[n]) nbone(n)?.rotation.set(base[n][0], base[n][1], base[n][2]);
      const A = animApplied(); for (const n of HELD_BONES) A?.delete(n);
      grip(); neck(false); eyes(false);
    }
    toHand();   // 舉起來／垂下時重擺手持方向：只有舉起來才翻正機身
    return { ok: true };
  }

  /* 測試用：量手肘角度、手機離眼睛多遠、螢幕有沒有朝眼睛 */
  function measure() {
    const r2 = x => +x.toFixed(3);
    const up = nbone('rightUpperArm'), lo = nbone('rightLowerArm'), hd = nbone('rightHand');
    const o = { holding: !!state.phone, pose: state.poseName, ready };
    if (up && lo && hd) {
      const S = wp(up), E = wp(lo), H = wp(hd);
      o.elbowDeg = +(S.clone().sub(E).angleTo(H.clone().sub(E)) * 180 / Math.PI).toFixed(1);
      if (last) o.wristErr = r2(H.distanceTo(last.wrist));
    }
    if (obj) {
      const p = wp(obj); o.phone = p.toArray().map(r2); o.parent = obj.parent?.name || '';
      if (last && state.phone) {
        const n = new THREE.Vector3(0, 1, 0).transformDirection(obj.matrixWorld);
        const c = p.clone().addScaledVector(n, 0.0103 * k / 2);
        o.eyeDist = r2(c.distanceTo(last.eye));
        o.screenToEye = r2(n.dot(last.eye.clone().sub(c).normalize()));
        o.target = last.pc.toArray().map(r2);
      }
    }
    o.base = {};
    for (const n of ['rightUpperArm', 'rightLowerArm', 'rightHand', 'rightIndexProximal']) o.base[n] = baseOf(n)?.map(x => +x.toFixed(4));
    return o;
  }

  const tickAll = (...a) => { tickScreen(); return tick(...a); };
  return {
    tick: tickAll, onPose,
    api: { parkAt: (where) => { parkSpot = where === 'bedside' ? 'bedside' : 'desk'; if (!state.phone) { if (parkSpot === 'bedside') parkBedside(); else park(); } return parkSpot; },
      parkedAt: () => (state.phone ? null : parkSpot),
      set: setPhone, setRaised, raised: () => (state.phone ? up : null), holding: () => !!state.phone, ready: () => ready, measure, scale: () => k, obj: () => obj,
      setScreen, screenOn: () => screen.on, screenReady: () => screen.ready, showApp },
  };
}
