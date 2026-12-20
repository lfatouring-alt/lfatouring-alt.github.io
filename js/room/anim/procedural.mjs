/* 程序化动作（第一版）：不用动画资源，纯靠骨头转
 * ============================================================
 * 这一版解决的是最刺眼的那件事：**走路是平移，腿一动不动**。
 *
 * 做法（也是以后接 VRMA 时要对上的东西）：
 *   相位 phase 跟着**走过的距离**走，不跟时间。一个完整步态周期（左右各一步）
 *   走 STRIDE 米。走得慢，腿自然摆得慢；停下来，相位就不再前进。
 *   用时间驱动的话，人会一边滑一边原地蹬腿——程序化走路最常见的假。
 *
 * 左右的相位差半个周期（π）：
 *   左腿在前时右腿在后，左臂向后时右臂向前。少这一个 π，走起来像在跳。
 *
 * 只加偏移，不写绝对值（见 index.mjs 规矩①）。姿势该是什么样由 applyPose 决定，
 * 这里只在她已有的姿势上叠加"正在走"的那份。
 */

export const STRIDE = 1.15;     // 一个完整周期走的距离（米）。坐下/起身用不到，走路才用

/* 各段幅度。为什么这么小：她 1.36 m，腿本来就短；幅度一大就成了"高抬腿"。
 * 这几个数是照着真人慢走量的（大腿前后 ~28°、膝盖屈 ~45°、摆臂 ~15°）。 */
const A_THIGH = 0.50;           // 大腿前后摆（弧度）
const A_KNEE  = 0.78;           // 膝盖屈（只在一个方向弯）
const A_ARM   = 0.28;           // 上臂前后摆
const A_ELBOW = 0.20;           // 小臂跟一点
const BOB     = 0.017;          // 每步落地下沉（米）

const ZERO = [0, 0, 0];

/* 拿著手機時（ctx.hold）右手歸 phone.mjs 的 IK 管，這幾根不加偏移（記帳歸零） */
const HOLD_R = new Set(['rightUpperArm', 'rightLowerArm', 'rightHand',
  ...['Index', 'Middle', 'Ring', 'Little'].flatMap(F => ['Proximal', 'Intermediate', 'Distal'].map(J => 'right' + F + J)),
  'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal']);

export function procedural() {
  return {
    id: 'procedural',
    label: '程序化（不用动画资源）',
    clips: ['idle', 'walk', 'sit', 'lie', 'desk'],

    mount(host = {}) {
      if (typeof host.bone !== 'function')
        throw new Error('程序化动作要 host.bone(name)——没有骨头就没法动');
      return { bone: host.bone, armSign: (typeof host.armSign === 'number' ? host.armSign : 1),
        legSign: (typeof host.legSign === 'number' ? host.legSign : 1),   // 2026/12/20 腿部 X/Z 軸：VRM 1.0 = +1、VRM 0.x = -1
        applied: new Map(), phase: 0, w: 0, t: 0, speed: 0,
        breath: 0, fidget: { next: 4 + Math.random() * 6, t: -1, side: 'left', amt: 0 } };
    },

    /* applyPose 重摆了姿势之后调：账本清空，但**不动骨头**——
     * 那时候骨头已经是绝对姿势，再按旧账减一遍会把它减坏。 */
    forget(inst) {
      inst.applied.clear();
    },

    update(dt, ctx, inst) {
      const speed = Math.max(0, Math.min(2.6, Number(ctx.speed) || 0));
      const pose = String(ctx.pose || 'stand');
      inst.t += dt;
      inst.speed = speed;

      /* 只有站着（或走着）才走。坐着/躺着的时候位置也会变（从椅子挪到床边），
       * 那是"换了个地方"，不是"走了两步"——腿不能跟着摆。 */
      const mayWalk = pose === 'stand' || pose === 'walking';
      const want = mayWalk && speed > 0.06 ? 1 : 0;
      inst.w += (want - inst.w) * Math.min(1, dt * 7);
      if (want === 0 && inst.w < 0.002) inst.w = 0;
      const w = inst.w;

      if (speed > 0.01) {
        inst.phase += (speed * dt) * (Math.PI * 2 / STRIDE);
        if (inst.phase >= Math.PI * 2) inst.phase -= Math.PI * 2;
      }

      const p = inst.phase, s = Math.sin(p), c = Math.cos(p);

      /* 先把这一帧要对每根骨头做的偏移算成一张表，最后统一写。
       * 为什么不能边算边写：同一根骨头被算两次的话，第二次会盖掉第一次的记账，
       * 下一帧"先减掉上一帧"就减错了，几十帧之后骨头会歪到一个再也回不来的角度。 */
      const d = new Map();
      const put = (name, dx = 0, dy = 0, dz = 0) => {
        const a = d.get(name) || [0, 0, 0];
        a[0] += dx; a[1] += dy; a[2] += dz;
        d.set(name, a);
      };

      const t = inst.t, S = inst.armSign, LS = inst.legSign;

      if (w > 0) {
        /* 腿：左腿相位，右腿反相。
         * 负的 x 是**抬腿向前**——这是坐姿搜出来的（applyPose 里 THIGH=-1.75 让大腿抬平）。 */
        put('leftUpperLeg',  LS * -s * A_THIGH * w);
        put('rightUpperLeg',  LS * s * A_THIGH * w);
        /* 膝盖只往一个方向弯（正 x）。什么时候弯：腿往前扫的那半个周期。
         * 用 cos 的符号挑出来，不是"一直弯"——一直弯就是蹲着走。 */
        put('leftLowerLeg',  LS * Math.max(0,  c) * A_KNEE * w);
        put('rightLowerLeg', LS * Math.max(0, -c) * A_KNEE * w);
        /* 脚踝反向补一点：不补的话脚尖一路朝下，像踮着脚。 */
        put('leftFoot',  LS * -Math.max(0,  c) * A_KNEE * 0.35 * w);
        put('rightFoot', LS * -Math.max(0, -c) * A_KNEE * 0.35 * w);

        /* 手：和同侧的腿反相。左腿在前时左手在后。 */
        put('leftUpperArm',   s * A_ARM * w);
        put('rightUpperArm', -s * A_ARM * w);
        put('leftLowerArm',  Math.max(0,  s) * A_ELBOW * w);
        put('rightLowerArm', Math.max(0, -s) * A_ELBOW * w);

        /* 上身：走起来会微微前倾、随步子扭一点。幅度小，但少了就像个木板。 */
        put('spine', 0.035 * w,  s * 0.045 * w, 0);
        put('chest', 0.015 * w, -s * 0.025 * w, 0);
      }

      /* ===== 待機的生命感（2026/12/14 莉歐拉加的：全身關節都要會動，不要僵） =====
       * 原則：
       *  · 每根骨頭用好幾個週期互不整除的正弦疊起來（n()），看起來不會「一圈一圈重播」。
       *  · 幅度都很小（大多 < 3°）。看得出在動但說不出哪裡在動，才像活人。
       *  · 在桌前時手臂是 IK 擺的（手要在桌面上），所以上臂、小臂不加偏移，
       *    只動手腕和手指，免得手離開桌面。
       *  · 站著時骨盆左右擺，大腿反向補回去，腳才會一直踩在原地。 */
      const n = (f, seed) => (Math.sin(t * f + seed) * 0.55
        + Math.sin(t * f * 1.73 + seed * 2.1) * 0.30
        + Math.sin(t * f * 2.91 + seed * 3.7) * 0.15);
      const idleW = 1 - w;
      const standing = mayWalk;
      const seated = pose === 'sit' || pose === 'desk';
      const armsIK = pose === 'desk';                 // 只有書桌前的手是 IK 放在桌上的，那時上臂小臂不加偏移
      const lying = pose === 'lie';

      /* 呼吸：速度自己會慢慢飄（每分鐘約 13～16 次），不是固定節拍器。走路時弱一點。 */
      inst.breath += dt * (1.45 + 0.15 * n(0.11, 1.3));
      const brRaw = Math.sin(inst.breath);
      const br = brRaw * (1 - w * 0.75);
      const inhale = Math.max(0, brRaw) * (1 - w * 0.75);
      const hasUpperChest = !!inst.bone('upperChest');
      put('chest', br * (hasUpperChest ? 0.010 : 0.015), 0, 0);
      if (hasUpperChest) put('upperChest', br * 0.008, 0, 0);
      put('spine', -br * 0.005, 0, 0);
      // 吸氣時肩膀微微抬起（左右號誌跟手臂一樣，VRM 1.0 / 0.x 方向相反）
      const shB = standing ? 0.005 : 0.018;          // 站著時吸氣肩膀只抬一點點，看起來才是放鬆的
      put('leftShoulder',  0, 0, -S * inhale * shB);
      put('rightShoulder', 0, 0,  S * inhale * shB);

      /* 頭頸：慢慢地看一看四周。頭本身被「看滑鼠/看某處」那段拿走了，所以這裡動脖子。 */
      const lookAmp = lying ? 1.3 : 1;
      put('neck', n(0.13, 0.4) * 0.035 * lookAmp, n(0.09, 2.2) * 0.09 * lookAmp, n(0.07, 5.1) * 0.03 * idleW);

      /* 站著：重心慢慢換腳（約 20～40 秒一輪），骨盆跟著傾、膝蓋一邊微彎。 */
      if (standing) {
        const ws = n(0.045, 0.7) * idleW;               // -1..1：正 = 重心往左腳
        put('hips', 0, n(0.06, 3.3) * 0.02 * idleW, ws * 0.028);
        put('leftUpperLeg',  0, 0, LS * -ws * 0.028);
        put('rightUpperLeg', 0, 0, LS * -ws * 0.028);
        put('spine', 0, -n(0.06, 3.3) * 0.012 * idleW, -ws * 0.016);
        put('chest', 0, 0, -ws * 0.010);
        // 沒承重那隻腳的膝蓋放鬆彎一點，大腿和腳踝各補一半，腳掌維持平貼地板
        const kL = Math.max(0, -ws) * 0.10, kR = Math.max(0, ws) * 0.10;
        put('leftUpperLeg',  LS * -kL * 0.5); put('leftLowerLeg',  LS * kL); put('leftFoot',  LS * -kL * 0.5);
        put('rightUpperLeg', LS * -kR * 0.5); put('rightLowerLeg', LS * kR); put('rightFoot', LS * -kR * 0.5);
        // 腳踝偶爾往外轉一點點、腳趾頭動一下
        put('leftFoot',  0,  n(0.05, 4.4) * 0.03 * idleW, 0);
        put('rightFoot', 0, -n(0.05, 6.1) * 0.03 * idleW, 0);
        put('leftToes',  LS * n(0.08, 1.9) * 0.05 * idleW);
        put('rightToes', LS * n(0.08, 7.3) * 0.05 * idleW);
      }

      /* 坐著：小腿輕輕晃、腳踝點一點、膝蓋稍微開合。坐墊上的骨盆不動。 */
      if (seated) {
        put('leftLowerLeg',  LS * n(0.10, 2.0) * 0.035);
        put('rightLowerLeg', LS * n(0.10, 5.5) * 0.035);
        put('leftFoot',  LS * n(0.17, 1.1) * 0.07, n(0.06, 3.0) * 0.04, 0);
        put('rightFoot', LS * n(0.17, 4.2) * 0.07, -n(0.06, 8.0) * 0.04, 0);
        put('leftUpperLeg',  0, 0,  LS * n(0.05, 2.7) * 0.02);
        put('rightUpperLeg', 0, 0, LS * -n(0.05, 2.7) * 0.02);
        put('leftToes',  LS * n(0.09, 0.3) * 0.06);
        put('rightToes', LS * n(0.09, 9.1) * 0.06);
      }

      /* 躺著：腳掌偶爾晃一下。 */
      if (lying) {
        put('leftFoot',  LS * n(0.07, 1.5) * 0.06);
        put('rightFoot', LS * n(0.07, 6.6) * 0.06);
      }

      /* 手臂：除了書桌前（IK），上臂和小臂都小小地動。 */
      if (!armsIK && standing) {
        /* 站著：雙手自然下垂，像鐘擺一樣前後輕晃（約 3～4°），左右週期、幅度、相位都不同，
         * 再疊一點呼吸和換重心的帶動。走路時用 idleW 淡出，交給上面的走路擺臂。
         * 手肘在原本的彎度上再多彎 1～5°，慢慢變，不會打直。 */
        const wsA = n(0.045, 0.7) * idleW;
        const swL = (Math.sin(t * 0.90 + 0.3) * 0.050 + Math.sin(t * 0.37 + 1.7) * 0.016 + br * 0.010 + wsA * 0.020) * idleW;
        const swR = (Math.sin(t * 0.78 + 2.4) * 0.042 + Math.sin(t * 0.31 + 0.6) * 0.016 + br * 0.008 - wsA * 0.015) * idleW;
        put('leftUpperArm',  swL);
        put('rightUpperArm', swR);
        const eL = 0.02 + 0.03 * (0.5 + 0.5 * Math.sin(t * 0.47 + 0.8));
        const eR = 0.02 + 0.03 * (0.5 + 0.5 * Math.sin(t * 0.41 + 2.9));
        put('leftLowerArm',  swL * 0.35, -eL * idleW, 0);
        put('rightLowerArm', swR * 0.35,  eR * idleW, 0);
      } else if (!armsIK) {
        const a = idleW * (lying ? 0.6 : seated ? 0.7 : 1);
        put('leftUpperArm',  n(0.08, 1.2) * 0.025 * a, 0, -S * inhale * 0.012 * a);
        put('rightUpperArm', n(0.08, 3.9) * 0.025 * a, 0,  S * inhale * 0.012 * a);
        put('leftLowerArm',  0, -Math.abs(n(0.07, 2.5)) * 0.06 * a, 0);
        put('rightLowerArm', 0,  Math.abs(n(0.07, 7.7)) * 0.06 * a, 0);
      }
      /* 手腕：一直都可以動（在桌上也只是很小地轉）。 */
      const wr = armsIK ? 0.5 : idleW;
      put('leftHand',  n(0.11, 0.9) * 0.05 * wr, n(0.09, 2.9) * 0.04 * wr, S * n(0.13, 4.7) * 0.05 * wr);
      put('rightHand', n(0.11, 5.3) * 0.05 * wr, n(0.09, 6.2) * 0.04 * wr, -S * n(0.13, 8.4) * 0.05 * wr);

      /* 手指：每根各自小小地彎、放；隔 6～14 秒其中一隻手會動一下手指（像無意識地捏一捏）。 */
      const fg = inst.fidget;
      fg.next -= dt;
      if (fg.next <= 0 && fg.t < 0) { fg.t = 0; fg.side = Math.random() < 0.5 ? 'left' : 'right'; fg.amt = 0.15 + Math.random() * 0.2; }
      let fEnv = 0;
      if (fg.t >= 0) {
        fg.t += dt;
        fEnv = Math.sin(Math.min(1, fg.t / 1.4) * Math.PI);
        if (fg.t >= 1.4) { fg.t = -1; fg.next = 6 + Math.random() * 8; }
      }
      const FINGERS = ['Index', 'Middle', 'Ring', 'Little'];
      for (const side of ['left', 'right']) {
        const sg = side === 'left' ? S : -S;           // 往掌心彎的方向
        const ev = fg.side === side ? fEnv * fg.amt : 0;
        FINGERS.forEach((F, i) => {
          const c = n(0.15 + i * 0.03, i * 1.7 + (side === 'left' ? 0 : 9)) * 0.05 + ev * (0.7 + i * 0.15);
          put(side + F + 'Proximal',     0, 0, sg * c);
          put(side + F + 'Intermediate', 0, 0, sg * c * 0.8);
          put(side + F + 'Distal',       0, 0, sg * c * 0.5);
        });
        put(side + 'ThumbProximal', -S * (n(0.12, side === 'left' ? 3.1 : 8.8) * 0.04 + ev * 0.3), 0, 0);
      }

      const held = ctx.hold ? HOLD_R : null;
      for (const [name, v0] of d) {
        const v = held && held.has(name) ? ZERO : v0;
        const b = inst.bone(name);
        if (!b) continue;
        const prev = inst.applied.get(name) || ZERO;
        b.rotation.x += v[0] - prev[0];
        b.rotation.y += v[1] - prev[1];
        b.rotation.z += v[2] - prev[2];
        inst.applied.set(name, v);
      }

      /* 落脚那一下整个人往下沉。走的时候身体不是平的，是每步"咚"一下；
       * 少了这个，腿在动，人还是像被一根线吊着滑过去。 */
      const bob = -Math.abs(Math.sin(p)) * BOB * w;
      return { bob };
    },

    state(inst) {
      return {
        phase: +inst.phase.toFixed(2),
        weight: +inst.w.toFixed(2),
        speed: +inst.speed.toFixed(2),
        bones: inst.applied.size,
      };
    },
  };
}
