/* 人體關節可動角度（ROM）統一保護表（2026/12/20）
 * ============================================================
 * 在每一幀所有動作層（姿勢、手勢、待機／走路、手機 IK、書桌 IK）都寫完骨頭之後、
 * vrm.update(dt) 之前統一夾緊一次，避免多層疊加把關節折過頭或反折。
 *
 * 座標依據：VRM 1.0 正規化骨架（+X 左、+Y 上、+Z 前，右手定則，靜止旋轉為 0）。
 *  · armSign = (metaVersion === '1' ? -1 : 1)
 *  · 手腕（leftHand / rightHand）與手肘（leftLowerArm / rightLowerArm）用
 *    四元數 Twist-Swing 分解夾緊，避免 IK 帶來的歐拉角耦合誤傷正常姿勢。
 *  · 其餘骨頭用各關節各軸的 [minX, maxX, minY, maxY, minZ, maxZ]（弧度）夾緊。
 *
 * 零飄移設計（給 perf / procedural 這類差額疊加層）：
 *  · 每幀開頭呼叫 undo()，把上一幀 ROM 夾緊所減掉的量先還原，
 *    讓 delta 層看到未夾緊的原始值，絕不會越疊越歪。
 *  · 換姿勢（applyPose 重寫全部骨頭）時呼叫 forget() 清帳。
 */

const RAD = Math.PI / 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function wrapPi(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/* 依側別與 armSign 產生單根骨頭的歐拉角上下限（弧度） */
export function buildRomTable(armSign = -1) {
  const S = armSign; // VRM 1.0: -1, VRM 0.x: +1
  // 依正負方向鏡射 Z 區間：當 sg = -1 時，[neg, pos] 代表負方向最多 |neg|、正方向最多 pos
  const mirrorZ = (towardBody, awayFromBody, sg) =>
    sg < 0 ? [-awayFromBody, towardBody] : [-towardBody, awayFromBody];

  const T = {
    hips:       [-0.60, 0.60, -0.60, 0.60, -0.45, 0.45],
    spine:      [-0.45, 0.70, -0.55, 0.55, -0.45, 0.45],
    chest:      [-0.40, 0.60, -0.55, 0.55, -0.40, 0.40],
    upperChest: [-0.30, 0.45, -0.45, 0.45, -0.35, 0.35],
    neck:       [-0.60, 0.70, -0.85, 0.85, -0.55, 0.55],
    head:       [-0.55, 0.60, -0.75, 0.75, -0.50, 0.50],

    // 肩膀：VRM 1.0 左肩 +Z 抬起（最高 ~26°）、-Z 下沉（最多 ~12°）
    leftShoulder:  [-0.30, 0.30, -0.35, 0.35, ...(S < 0 ? [-0.22, 0.45] : [-0.45, 0.22])],
    rightShoulder: [-0.30, 0.30, -0.35, 0.35, ...(S < 0 ? [-0.45, 0.22] : [-0.22, 0.45])],

    // 上臂：VRM 1.0 左上臂 -Z 放下（最多 -1.65 ≈ -95°）、+Z 抬高（+1.55 ≈ +89°）
    leftUpperArm:  [-2.40, 1.40, -1.60, 1.60, ...(S < 0 ? [-1.65, 1.55] : [-1.55, 1.65])],
    rightUpperArm: [-2.40, 1.40, -1.60, 1.60, ...(S < 0 ? [-1.55, 1.65] : [-1.65, 1.55])],

    // 下肢：大腿 -X 往前抬（坐姿 -1.75）、+X 往後伸；膝蓋嚴格 [0, 2.45]（0°～140° 往後彎，絕不往前反折）
    leftUpperLeg:  [-2.15, 0.70, -0.80, 0.80, -0.45, 1.15],
    rightUpperLeg: [-2.15, 0.70, -0.80, 0.80, -1.15, 0.45],
    leftLowerLeg:  [ 0.00, 2.45, -0.20, 0.20, -0.15, 0.15],
    rightLowerLeg: [ 0.00, 2.45, -0.20, 0.20, -0.15, 0.15],
    leftFoot:      [-0.55, 0.85, -0.45, 0.45, -0.45, 0.45],
    rightFoot:     [-0.55, 0.85, -0.45, 0.45, -0.45, 0.45],
    leftToes:      [-0.55, 0.65, -0.15, 0.15, -0.15, 0.15],
    rightToes:     [-0.55, 0.65, -0.15, 0.15, -0.15, 0.15],
  };

  // 手指：往掌心彎的方向 sg = (side === 'left' ? armSign : -armSign)
  // VRM 1.0 左手 sg = -1（負 Z 往掌心彎），右手 sg = +1（正 Z 往掌心彎），不允許往手背大角度反折
  for (const side of ['left', 'right']) {
    const sg = side === 'left' ? S : -S;
    const zProx = mirrorZ(0.15, 1.65, sg);
    const zInter = mirrorZ(0.05, 1.80, sg);
    const zDist = mirrorZ(0.05, 1.45, sg);
    for (const F of ['Index', 'Middle', 'Ring', 'Little']) {
      T[side + F + 'Proximal']     = [-0.15, 0.15, -0.35, 0.35, zProx[0],  zProx[1]];
      T[side + F + 'Intermediate'] = [-0.10, 0.10, -0.10, 0.10, zInter[0], zInter[1]];
      T[side + F + 'Distal']       = [-0.10, 0.10, -0.10, 0.10, zDist[0],  zDist[1]];
    }
    const zTProx = mirrorZ(0.25, 1.10, sg);
    const zTDist = mirrorZ(0.20, 1.40, sg);
    T[side + 'ThumbMetacarpal'] = [-0.90, 0.90, -0.75, 0.75, -0.75, 0.75];
    T[side + 'ThumbProximal']   = [-0.80, 0.80, -0.45, 0.45, zTProx[0], zTProx[1]];
    T[side + 'ThumbDistal']     = [-0.20, 0.20, -0.20, 0.20, zTDist[0], zTDist[1]];
  }
  /* 2026/12/20 腿部表是照 VRM 1.0 的軸寫的；VRM 0.x（露露）腿的 X 軸與 Z 軸相反（實測），
   * 所以姿勢把腿的 X/Z 翻號之後，腿的 X 範圍與大腿 Z 範圍也要跟著鏡射，不然坐姿大腿 +1.75 會被夾到 0.70、膝蓋 -1.70 會被夾到 0。 */
  if (S > 0) {
    for (const n of ['leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot', 'leftToes', 'rightToes']) {
      const L = T[n];
      [L[0], L[1]] = [-L[1], -L[0]];
    }
    for (const n of ['leftUpperLeg', 'rightUpperLeg']) {
      const L = T[n];
      [L[4], L[5]] = [-L[5], -L[4]];
    }
  }
  return T;
}

/* 四元數 Twist-Swing 夾緊手腕（相對於小臂的局部旋轉）
 *  · axis = 左手 (+1,0,0)、右手 (-1,0,0)
 *  · flexZ：往掌心彎（flexion）vs 往手背仰（extension）
 *  · devY ：往拇指側（radial，約 20°）vs 往小指側（ulnar，約 35°）
 */
export function clampWristQuat(THREE, q, side, armSign = -1, limits = {}) {
  const maxRadial = limits.maxRadial ?? 20 * RAD;
  const maxUlnar  = limits.maxUlnar  ?? 35 * RAD;
  const maxFlex   = limits.maxFlex   ?? 75 * RAD;
  const maxExt    = limits.maxExt    ?? 65 * RAD;
  const maxTwist  = limits.maxTwist  ?? 85 * RAD;

  const axX = side === 'left' ? 1 : -1;
  const pr = q.x * axX;
  const tw = new THREE.Quaternion(axX * pr, 0, 0, q.w);
  if (tw.lengthSq() < 1e-12) tw.identity();
  tw.normalize();
  const twist = wrapPi(2 * Math.atan2(tw.x * axX, tw.w));
  const cTwist = clamp(twist, -maxTwist, maxTwist);

  const sw = q.clone().multiply(tw.clone().invert());
  if (sw.w < 0) sw.set(-sw.x, -sw.y, -sw.z, -sw.w);
  const swAngle = 2 * Math.acos(Math.min(1, sw.w));
  if (swAngle < 1e-6 && Math.abs(cTwist - twist) < 1e-6) return { q: q.clone(), clamped: false };

  const s = Math.sin(swAngle / 2);
  let flexZ = s > 1e-6 ? (sw.z / s) * swAngle : 0;
  let devY  = s > 1e-6 ? (sw.y / s) * swAngle : 0;

  // VRM 1.0 (armSign = -1)：
  //  · 右手：+Z 往掌心彎（flexion）、-Z 往手背仰（extension）；+Y 往拇指側（radial）、-Y 往小指側（ulnar）
  //  · 左手：-Z 往掌心彎（flexion）、+Z 往手背仰（extension）；-Y 往拇指側（radial）、+Y 往小指側（ulnar）
  const sg = side === 'left' ? armSign : -armSign; // VRM 1.0: left=-1, right=+1
  const cFlexZ = sg > 0 ? clamp(flexZ, -maxExt, maxFlex)   : clamp(flexZ, -maxFlex, maxExt);
  const cDevY  = sg > 0 ? clamp(devY,  -maxUlnar, maxRadial) : clamp(devY,  -maxRadial, maxUlnar);

  const changed = Math.abs(cTwist - twist) > 1e-5 || Math.abs(cFlexZ - flexZ) > 1e-5 || Math.abs(cDevY - devY) > 1e-5;
  if (!changed) return { q: q.clone(), clamped: false };

  const twClamped = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(axX, 0, 0), cTwist);
  const newSwAngle = Math.hypot(cFlexZ, cDevY);
  const swClamped = newSwAngle > 1e-6
    ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, cDevY / newSwAngle, cFlexZ / newSwAngle), newSwAngle)
    : new THREE.Quaternion();
  return { q: swClamped.multiply(twClamped), clamped: true };
}

/* 四元數 Twist-Swing 夾緊手肘（leftLowerArm / rightLowerArm）
 *  · 前臂自轉（twist）±95°
 *  · 總彎曲角（swing）上限 145°（2.53 rad）
 *  · 禁止往後反折：VRM 1.0 左手肘 Y 只能負（<= +5°），右手肘 Y 只能正（>= -5°）
 */
export function clampElbowQuat(THREE, q, side) {
  const maxBend  = 145 * RAD;
  const maxHyper = 5 * RAD;
  const maxTwist = 95 * RAD;

  const axX = side === 'left' ? 1 : -1;
  const pr = q.x * axX;
  const tw = new THREE.Quaternion(axX * pr, 0, 0, q.w);
  if (tw.lengthSq() < 1e-12) tw.identity();
  tw.normalize();
  const twist = wrapPi(2 * Math.atan2(tw.x * axX, tw.w));
  const cTwist = clamp(twist, -maxTwist, maxTwist);

  const sw = q.clone().multiply(tw.clone().invert());
  if (sw.w < 0) sw.set(-sw.x, -sw.y, -sw.z, -sw.w);
  const swAngle = 2 * Math.acos(Math.min(1, sw.w));
  if (swAngle < 1e-6 && Math.abs(cTwist - twist) < 1e-6) return { q: q.clone(), clamped: false };

  const s = Math.sin(swAngle / 2);
  let swY = s > 1e-6 ? (sw.y / s) * swAngle : 0;
  let swZ = s > 1e-6 ? (sw.z / s) * swAngle : 0;

  let cSwY = side === 'left' ? clamp(swY, -maxBend, maxHyper) : clamp(swY, -maxHyper, maxBend);
  let cSwZ = swZ;
  const mag = Math.hypot(cSwY, cSwZ);
  if (mag > maxBend) {
    const k = maxBend / mag;
    cSwY *= k;
    cSwZ *= k;
  }

  const changed = Math.abs(cTwist - twist) > 1e-5 || Math.abs(cSwY - swY) > 1e-5 || Math.abs(cSwZ - swZ) > 1e-5;
  if (!changed) return { q: q.clone(), clamped: false };

  const twClamped = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(axX, 0, 0), cTwist);
  const newMag = Math.hypot(cSwY, cSwZ);
  const swClamped = newMag > 1e-6
    ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, cSwY / newMag, cSwZ / newMag), newMag)
    : new THREE.Quaternion();
  return { q: swClamped.multiply(twClamped), clamped: true };
}

/* 建立零飄移 ROM 保護器：每幀開頭 undo()、vrm.update 前 apply()、換姿勢時 forget() */
export function createRomGuard({ THREE, nbone, getArmSign }) {
  const saved = new Map(); // boneName -> [origRx, origRy, origRz]
  let cachedSign = null;
  let table = null;

  function ensureTable() {
    const s = getArmSign();
    if (s !== cachedSign || !table) {
      cachedSign = s;
      table = buildRomTable(s);
    }
    return { s, table };
  }

  function undo() {
    if (!saved.size) return;
    for (const [name, orig] of saved) {
      const b = nbone(name);
      if (b) b.rotation.set(orig[0], orig[1], orig[2]);
    }
    saved.clear();
  }

  function forget() {
    saved.clear();
  }

  function apply() {
    const { s, table: T } = ensureTable();
    let count = 0;

    // 1. 歐拉角表內的所有骨頭
    for (const name in T) {
      const b = nbone(name);
      if (!b) continue;
      const lim = T[name];
      const rx = b.rotation.x, ry = b.rotation.y, rz = b.rotation.z;
      const cx = clamp(rx, lim[0], lim[1]);
      const cy = clamp(ry, lim[2], lim[3]);
      const cz = clamp(rz, lim[4], lim[5]);
      if (cx !== rx || cy !== ry || cz !== rz) {
        saved.set(name, [rx, ry, rz]);
        b.rotation.set(cx, cy, cz);
        count++;
      }
    }

    // 2. 手肘（Twist-Swing）
    for (const side of ['left', 'right']) {
      const name = side + 'LowerArm';
      const b = nbone(name);
      if (!b) continue;
      const res = clampElbowQuat(THREE, b.quaternion, side);
      if (res.clamped) {
        saved.set(name, [b.rotation.x, b.rotation.y, b.rotation.z]);
        b.quaternion.copy(res.q);
        count++;
      }
    }

    // 3. 手腕（Twist-Swing）
    for (const side of ['left', 'right']) {
      const name = side + 'Hand';
      const b = nbone(name);
      if (!b) continue;
      const res = clampWristQuat(THREE, b.quaternion, side, s);
      if (res.clamped) {
        saved.set(name, [b.rotation.x, b.rotation.y, b.rotation.z]);
        b.quaternion.copy(res.q);
        count++;
      }
    }

    return count;
  }

  return { undo, apply, forget };
}
