/* 房间 → 动作注册表的桥
 * ------------------------------------------------------------
 * 这个文件只做一件事：把屋子里"已经有的东西"登记成 6 个枚举动作。
 * 它证明了拍定的那条分工：
 *   大脑递过来的是 `use_furniture(furn:bed)`，**不是**"走到 (0.4, 2.1)"。
 *   坐标、朝向、走多久、够不够得着，全部在这一层算完。
 *
 * 用法（房间页末尾）：
 *   import { attachRoom } from './js/brain/room-bridge.mjs';
 *   window.__BRAIN = attachRoom(window);
 *
 * 加一件新家具 = 在 furniture() 的 kind 表里加一行；接口不变。
 */

const KIND_BY_NAME = {
  '床': 'bed', '椅子': 'chair', '桌子': 'desk', '衣柜': 'wardrobe',
  '顶灯': 'lamp', '台灯': 'lamp', '落地灯': 'lamp', '窗帘': 'curtain',
  '窗簾盒燈': 'lamp',   // 2026/12/16 m 窗簾盒夜燈 = lamp:5（手機控制，沒有牆上開關）
  '扶手灯': 'lamp', '阳台门': 'door',   // 2026/12/15 w 陽台：扶手燈 = lamp:4，拉門 = door:1
};

export function attachRoom(win, { registry } = {}) {
  const { __state: state, __THREE: THREE, __apply: applyPose, __walk: walkTo,
          __FURN: FURN, __INTS: INTS, __near: nearestInt, __use: useInt } = win;
  const R = registry || win.__REGISTRY;
  if (!R) throw new Error('attachRoom 需要一个 registry（createRegistry()）');
  if (!state || !FURN || !INTS) throw new Error('房间没准备好：缺少 __state / __FURN / __INTS');

  async function bedPose(name, slot, signal = null) {
    /* 2026/12/27 走路與坐下修正：不在床上、而且離這個接點的床邊站位超過 0.45 公尺時，先走過去再坐／躺（原本直接放到床上）。
     * 已經在床上（躺或坐床邊）照舊直接換接點。 */
    const zh = { left: '左邊', right: '右邊', foot: '床尾', center: '中間' };
    const notes = [];
    const onBed = state.poseName === 'lie' || state.poseName === 'sit_bed';
    const st = NAV && NAV.bedStand ? NAV.bedStand(name, slot) : null;
    if (!onBed && st) {
      const far = Math.hypot(st.x - state.pos.x, st.z - state.pos.z);
      if (far > 0.45) {
        if (state.poseName === 'sit' || state.poseName === 'desk') { applyPose('stand'); notes.push('先站起來'); }
        const from = [state.pos.x, state.pos.z];
        state.pending = null;
        walkTo(st.x, st.z);
        await await_(() => !state.walking, 19000, signal);
        notes.push('先從 (' + f2(from[0]) + ', ' + f2(from[1]) + ') 走到床邊站位 (' + f2(st.x) + ', ' + f2(st.z) + ')');
      }
    }
    state.pending = null; state.walking = false;
    applyPose(name, slot !== undefined ? { slot } : {});
    win.__poke?.();
    return { ok: true, effect: (notes.length ? notes.join('；') + '，再' : '') + (name === 'lie' ? '躺到床上' : '坐在床邊') + (state.bedSlot ? '（' + (zh[state.bedSlot] || state.bedSlot) + '）' : '') };
  }

  /* ---- 屋子自己的账：实体、位置、可达性，都不外传 ---- */
  function entities() {
    const out = [], counters = {};
    for (const f of FURN) {
      const u = f.userData || {};
      const kind = KIND_BY_NAME[u.name];
      if (!kind) continue;                 // 没登记种类的家具不进动作空间（宁可少，不可猜）
      // id 形状必须是 `${kind}:${n}` —— 校验层靠冒号前那段认种类，不靠猜
      out.push({ id: `${kind}:${counters[kind] = (counters[kind] || 0) + 1}`, kind, label: u.name, action: u.action,
                 spot: u.spot.clone(), face: u.face ?? 0 });
    }
    /* 衣柜里的件也是"这屋里有的东西"：id 形状 outfit:<id>，
     * 但只有 change_clothes 认它；go_to / look_at 的 kinds 不含 outfit，进不来。 */
    if (win.__WARDROBE?.entities) out.push(...win.__WARDROBE.entities());
    for (const it of INTS) {
      const kind = KIND_BY_NAME[it.label];
      if (!kind) continue;
      const p = new THREE.Vector3(); it.obj.getWorldPosition(p);
      if (it.center) { const c = it.center(); p.set(c.x, p.y, c.z); }   // 2026/12/16 h：窗簾組原點在 (0,0,0)，改用包圍盒中心
      // 中文名过不了 slug，用"种类+序号"做稳定 id（顶灯/台灯/落地灯 都是 lamp，不加序号会撞）
      out.push({ id: `${kind}:${counters[kind] = (counters[kind] || 0) + 1}`, kind, label: it.label, int: it, at: p });
    }
    return out;
  }
  /* 只写种类不写序号时（chair），若这一类只有一件，就是它。
     这不是猜：屋子知道有几把椅子，只有一把的时候没有歧义。有两件以上仍然判失败。 */
  const byId = id => {
    const list = entities();
    const hit = list.find(e => e.id === id);
    if (hit) return hit;
    if (!String(id).includes(':')) {
      const same = list.filter(e => e.kind === id);
      if (same.length === 1) return same[0];
    }
    return null;
  };

  /* 停下来：脚站定，目标点收回。
   * 为什么必须收回 want —— tick 每帧朝 want 走，只把 walking 设 false 不够：
   * 鼠标一点家具 poke 一下就把 walking 又置回 true，她会自己接着走。
   * 停下是"停在这里"，不是"暂停一下继续"。 */
  function haltHere() {
    state.want.copy(state.pos);
    state.via = null;   // 2026/12/27 多點路徑：停下時把剩下的中途點也清掉
    state.pending = null;
    state.walking = false;
    state.poseName = 'stand';
    applyPose('stand');
    win.__poke?.();
  }

  /* 等一个条件成立；中途被叫停就立刻站定。
   * 这个函数是"她走路"唯一会长时间挂着的地方，所以打断只需要盯这一个地方。
   * 注意 reject 带的是 {code:'stopped', effect}——不是 cannot_reach，两者的含义差得远：
   * cannot_reach 是"这个屋子到不了"，stopped 是"他喊了一声，我停了"。 */
  function await_(fn, ms = 8000, signal = null) {
    return new Promise((res, rej) => {
      const t0 = performance.now();
      const step = () => {
        if (signal?.aborted) {
          haltHere();
          return rej(Object.assign(new Error('停下了'), { code: 'stopped', effect: '走到一半停下来了' }));
        }
        if (fn()) return res(true);
        if (performance.now() - t0 > ms) return rej(Object.assign(new Error('无法到达'), { code: 'cannot_reach' }));
        requestAnimationFrame(step);
      };
      step();
    });
  }

  const distTo = e => Math.hypot(e.spot.x - state.pos.x, e.spot.z - state.pos.z);


  /* ================= 2026/12/15 座標走路、座標轉向、where_am_i（加融同意） =================
   * 座標：公尺，房間座標。x 往畫面右邊（+x 是書桌那邊），z 往鏡頭（+z 靠近鏡頭、前面），-z 是後牆。
   * 面向 facing：0° = 面向鏡頭（+z）；從上面看順時針為正：+90° 面向 +x（畫面右邊）、
   *   ±180° 背對鏡頭（-z）、-90° 面向 -x（畫面左邊）。
   * 走路：沿用 walkTo（直線走、一般走路動畫、不瞬移）。原本的 go_to 也沒有避障，所以座標走路也是直線；
   *   只保證「終點」不會在家具裡：在家具裡就挪到最近的家具外，並在回覆裡說清楚。 */
  const NAV = win.__NAV || null;
  const num = v => (typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN));
  const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
  const deg = r => { let d = r * 180 / Math.PI; d = ((d + 180) % 360 + 360) % 360 - 180; return d; };
  function facingWord(d){
    const a = Math.abs(d);
    const side = d > 0 ? '畫面右邊' : '畫面左邊';
    if (a <= 22.5) return '面向鏡頭';
    if (a <= 67.5) return '斜斜面向鏡頭、身體轉向' + side;
    if (a <= 112.5) return '側身，面向' + side;
    if (a <= 157.5) return '背對鏡頭四分之三，身體轉向' + side;
    return '背對鏡頭';
  }
  const faceDesc = () => { const d = deg(state.facing); return { d, word: facingWord(d) }; };

  /* 2026/12/15 y：陽台拉門。兩片都能滑，一次只開一片；half 開一半（縫約 36 公分）、full 全開（縫約 72 公分）。
   * 先決定開哪一片（panel，沒寫或 auto 就看她站在門洞中線哪一邊），走到那一片的門前站位、面向門，再推。 */
  const PN = { front: '前片', back: '後片' };
  const AM = { closed: '關著', half: '開一半', full: '全開' };
  async function doorToggle(it, args, signal){
    const D = it.door;
    const wantState = args.state;
    const close = wantState === 'off' || (wantState === undefined && args.open === undefined && !!D.openPanel());
    let p = null, amt = null;
    if (!close) {
      amt = args.open || 'full';
      p = (args.panel && args.panel !== 'auto') ? args.panel : null;
      if (!p) { const op = D.openPanel(); p = (op && (!args.panel || args.panel === 'auto') && args.open) ? op : D.choose(); }
      it._plan = p;
    } else {
      it._plan = D.openPanel() || null;
    }
    try {
      if (it.stand) {
        const st = it.stand;
        const ds = Math.hypot(st.x - state.pos.x, st.z - state.pos.z);
        if (state.poseName !== 'stand') applyPose('stand');
        if (ds > 0.12) { walkTo(st.x, st.z); await await_(() => !state.walking, 19000, signal); }
        state.faceWant = st.face; win.__poke?.();
        await await_(() => Math.abs(Math.atan2(Math.sin(state.facing - st.face), Math.cos(state.facing - st.face))) < 0.3, 4000, signal).catch(e => { if (e && e.code === 'stopped') throw e; });   // 沒轉好也照樣推門
      }
      const before = D.state();
      if (close) {
        const op = D.openPanel();
        D.set(null, 'closed');
        await await_(() => D.settled(), 6000, signal);
        return { ok: true, effect: op ? ('把陽台拉門' + PN[op] + '關上了') : '陽台拉門本來就關著' };
      }
      D.set(p, amt);
      await await_(() => D.settled(), 6000, signal);
      const other = p === 'front' ? 'back' : 'front';
      const extra = before[other] !== 'closed' ? ('（' + PN[other] + '先關上了）') : '';
      const same = before[p] === amt;
      return { ok: true, effect: (same ? ('陽台拉門' + PN[p] + '本來就' + AM[amt]) : ('把陽台拉門' + PN[p] + (amt === 'half' ? '開一半' : '全開了'))) + extra };
    } finally { it._plan = null; }
  }

  /* 2026/12/27 走路與坐下修正：go_to {"path":[{"x":..,"z":..}, ...]} 多點連續走，轉角不停。
   * 每個點照單點 go_to 同一套規則夾範圍、判斷家具；被挪的點在回報裡講清楚。最後一點是終點。 */
  async function goToPath(args, signal){
    if (!NAV) return { ok: false, reason: 'unsupported', message: '這頁沒有座標資料' };
    let raw = args.path;
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = null; } }
    if (!Array.isArray(raw) || !raw.length) return { ok: false, reason: 'bad_arg', message: 'path 要是一串點，例如 [{"x":0,"z":1},{"x":1,"z":0.5}]' };
    if (raw.length > 12) return { ok: false, reason: 'bad_arg', message: 'path 最多 12 個點' };
    const notes = [], pts = [];
    for (let i = 0; i < raw.length; i++) {
      const q = raw[i] || {};
      const x0 = Math.round(num(Array.isArray(q) ? q[0] : q.x) * 100) / 100, z0 = Math.round(num(Array.isArray(q) ? q[1] : q.z) * 100) / 100;
      if (!Number.isFinite(x0) || !Number.isFinite(z0)) return { ok: false, reason: 'bad_arg', message: 'path 第 ' + (i + 1) + ' 個點的 x、z 要是數字（公尺）' };
      const cl = NAV.clamp ? NAV.clamp(x0, z0) : [x0, z0];
      const cx = Math.round(cl[0] * 100) / 100, cz = Math.round(cl[1] * 100) / 100;
      if (cx !== x0 || cz !== z0) notes.push('第 ' + (i + 1) + ' 個點 (' + f2(x0) + ', ' + f2(z0) + ') 在可走範圍外，改到邊界');
      const adj = NAV.adjust(cx, cz);
      if (adj.moved) notes.push('第 ' + (i + 1) + ' 個點 (' + f2(x0) + ', ' + f2(z0) + ') 在' + adj.hit + '裡面，改成' + adj.hit + '旁邊的 (' + f2(adj.x) + ', ' + f2(adj.z) + ')');
      pts.push([adj.x, adj.z]);
    }
    if (state.poseName === 'sit' || state.poseName === 'desk' || state.poseName === 'lie' || state.poseName === 'sit_bed') { applyPose('stand'); notes.push('先站起來'); }
    const from = [state.pos.x, state.pos.z];
    let len = 0, px = state.pos.x, pz = state.pos.z;
    for (const q of pts) { len += Math.hypot(q[0] - px, q[1] - pz); px = q[0]; pz = q[1]; }
    if (len >= 0.015) {
      walkTo(pts[0][0], pts[0][1], pts);
      await await_(() => !state.walking, Math.min(60000, 19000 + Math.ceil(len * 1500)), signal);
    }
    const fd = faceDesc();
    return { ok: true, effect: '從 (' + f2(from[0]) + ', ' + f2(from[1]) + ') 沿 ' + pts.length + ' 個點連續走到 (' + f2(state.pos.x) + ', ' + f2(state.pos.z) + ')'
      + (notes.length ? '；' + notes.join('；') : '') + '；現在' + fd.word + '（' + Math.round(fd.d) + '°）' };
  }

  async function goToPoint(args, signal){
    if (!NAV) return { ok: false, reason: 'unsupported', message: '這頁沒有座標資料' };
    let x, z, label = '';
    if (args.spot !== undefined) {
      const sp = NAV.spots[String(args.spot)];
      if (!sp) return { ok: false, reason: 'no_such_spot', message: '沒有這個地點。可以用：' + Object.values(NAV.spots).map(s => s.name).join('、') };
      x = sp.x; z = sp.z; label = sp.name;
    } else {
      x = num(args.x); z = num(args.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: 'bad_arg', message: 'x 和 z 要是數字（公尺）' };
    }
    x = Math.round(x * 100) / 100; z = Math.round(z * 100) / 100;
    const notes = [];
    /* 2026/12/15 w：有陽台時用 NAV.clamp（看門開沒開、她在不在陽台） */
    const cl = NAV.clamp ? NAV.clamp(x, z) : [Math.min(NAV.bounds.x1, Math.max(NAV.bounds.x0, x)), Math.min(NAV.bounds.z1, Math.max(NAV.bounds.z0, z))];
    const cx = Math.round(cl[0] * 100) / 100, cz = Math.round(cl[1] * 100) / 100;
    if (NAV.balcony && x < NAV.balcony.wallX && cx >= NAV.balcony.wallX) notes.push('陽台拉門關著，要先 toggle door:1 開門');
    else if (cx !== x || cz !== z) notes.push('原本的點在可走範圍外，改到邊界');
    const adj = NAV.adjust(cx, cz);
    if (adj.moved) notes.push('原本要去的 (' + f2(x) + ', ' + f2(z) + ') 在' + adj.hit + '裡面，所以改站到' + adj.hit + '旁邊的 (' + f2(adj.x) + ', ' + f2(adj.z) + ')');
    if (state.poseName === 'sit' || state.poseName === 'desk' || state.poseName === 'lie' || state.poseName === 'sit_bed') { applyPose('stand'); notes.push('先站起來'); }
    const from = [state.pos.x, state.pos.z];
    const dist = Math.hypot(adj.x - state.pos.x, adj.z - state.pos.z);
    if (dist >= 0.015) {
      walkTo(adj.x, adj.z);
      await await_(() => !state.walking, 19000, signal);   // 無頭測試畫面很慢（每格最多算 0.05 秒），走遠一點會超過 8 秒
    }
    if (NAV.balcony && NAV.balcony.pushed) { let pp = NAV.balcony.pushed(); if (NAV.balcony.panels && !Object.values(NAV.balcony.panels()).includes('full')) pp = null; if (pp) notes.push('門口只開一半，先把' + (pp === 'front' ? '前片' : '後片') + '推到全開再走過去'); }   // 2026/12/15 y
    const fd = faceDesc();
    return { ok: true, effect: '從 (' + f2(from[0]) + ', ' + f2(from[1]) + ') 走到' + (label ? label : '') + ' (' + f2(state.pos.x) + ', ' + f2(state.pos.z) + ')'
      + (notes.length ? '；' + notes.join('；') : '') + '；現在' + fd.word + '（' + Math.round(fd.d) + '°）' };
  }

  function lookPoint(args){
    let want, what;
    if (args.facing_deg !== undefined) {
      const d = num(args.facing_deg);
      if (!Number.isFinite(d)) return { ok: false, reason: 'bad_arg', message: 'facing_deg 要是數字（度）' };
      want = d * Math.PI / 180; what = '';
    } else {
      const x = num(args.x), z = num(args.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: 'bad_arg', message: 'x 和 z 要是數字（公尺）' };
      if (Math.hypot(x - state.pos.x, z - state.pos.z) < 0.02) return { ok: false, reason: 'bad_arg', message: '那個點就在腳下，轉不了' };
      want = Math.atan2(x - state.pos.x, z - state.pos.z); what = '朝 (' + f2(x) + ', ' + f2(z) + ') ';
    }
    state.faceWant = want;
    win.__poke?.();
    const d = deg(want);
    return { ok: true, effect: '轉身' + what + '，面向 ' + Math.round(d) + '°：' + facingWord(d) };
  }

  const POSE_ZH_NAV = { stand: '站著', walking: '走路中', sit: '坐在椅子上', desk: '坐在桌前', lie: '躺在床上' };
  function whereAmI(){
    if (!NAV) return { ok: false, reason: 'unsupported' };
    const px = state.pos.x, pz = state.pos.z, fd = faceDesc();
    const cam = NAV.camera;
    const lines = [];
    lines.push('我在 (' + f2(px) + ', ' + f2(pz) + ')，' + (POSE_ZH_NAV[state.poseName] || state.poseName)
      + '，面向 ' + Math.round(fd.d) + '°（' + fd.word + '）'
      + (win.__phone?.holding?.() ? (win.__phone.raised?.() === false ? '，手機拿在手上、手放低垂在身側' : '，手上拿著手機舉起來看') : '，沒拿手機')
      + (win.__CLOTHES ? '，' + win.__CLOTHES.describe() : '') + (win.__LAYERS?.describe?.() || ''));
    lines.push('座標：x 往畫面右邊、z 往鏡頭；面向 0° 面向鏡頭，+90° 面向畫面右邊，±180° 背對鏡頭，-90° 面向畫面左邊。');
    lines.push('離預設鏡頭 ' + f2(Math.hypot(cam.x - px, cam.z - pz)) + ' 公尺（鏡頭在 (' + f2(cam.x) + ', ' + f2(cam.z) + ')）。');
    for (const it of NAV.items()) {
      const dx = it.x - px, dz = it.z - pz, d = Math.hypot(dx, dz);
      const parts = [];
      if (Math.abs(dx) >= 0.05) parts.push((dx > 0 ? '畫面右邊 ' : '畫面左邊 ') + f2(Math.abs(dx)) + ' 公尺');
      if (Math.abs(dz) >= 0.05) parts.push((dz > 0 ? '靠近鏡頭那邊 ' : '遠離鏡頭那邊 ') + f2(Math.abs(dz)) + ' 公尺');
      lines.push(it.name + '：在 (' + f2(it.x) + ', ' + f2(it.z) + ')，離我 ' + f2(d) + ' 公尺' + (parts.length ? '，' + parts.join('、') : '，就在我這裡'));
    }
    // 腳下是什麼
    const rug = NAV.rug;
    lines.push(Math.hypot(px - rug.x, pz - rug.z) <= rug.r ? '腳下是地毯。' : '腳下是地板（不在地毯上）。');
    lines.push('地點：' + Object.values(NAV.spots).map(s => s.name + ' (' + f2(s.x) + ', ' + f2(s.z) + ')').join('、'));
    return { ok: true, effect: lines.join('\n') };
  }

  /* ---- 六个动作。参数里没有一个是"怎么动"，全是"对谁、做什么" ---- */
  const railText = it => '原燈' + (it.on ? '開' : '關') + '、RGB' + (it.rgbCtl.on() ? '開' : '關') + '（' + it.rgbCtl.zh(it.rgbCtl.color()) + '）';   // 2026/12/16 k

  function fwControl(power, style, switchOnly = false){
    const O = win.__REF && win.__REF.outside, FW = O && O.fireworks, P = win.__phone;
    if (!FW || !FW.setOn) return { ok: false, reason: 'unsupported', by: 'room', message: '煙火還沒準備好' };
    if (!P || !P.holding || !P.holding()) return { ok: false, reason: 'need_phone', by: 'room', message: '要先拿著手機（look_phone）才能用 App 開關煙火' };
    power = power ?? undefined; style = style ?? undefined;
    if (power !== undefined && power !== 'on' && power !== 'off') return { ok: false, reason: 'bad_enum', by: 'her', message: 'power 只能是 on 或 off' };
    if (style !== undefined && !['實拍', '粒子', 'real', 'particle'].includes(style)) return { ok: false, reason: 'bad_enum', by: 'her', message: '煙火款式只能是實拍或粒子' };
    if (P.raised && P.raised() === false) P.setRaised(true);
    const styleOnly = switchOnly || (power === undefined && style !== undefined);
    const fail = r => ({ ok: false, reason: r.reason || 'failed', by: 'room', message: r.message || '煙火還沒準備好' });
    let r;
    if (power === 'off') {
      r = FW.setOn(false);
      if (r && r.ok === false) return fail(r);
    }
    if (switchOnly || style !== undefined) {
      r = FW.setStyle(style);
      if (r && r.ok === false) return fail(r);
    }
    if (!styleOnly && power !== 'off') {
      r = FW.setOn(power !== undefined ? power === 'on' : !FW.on());
      if (r && r.ok === false) return fail(r);
    }
    try { P.showApp && P.showApp(FW.appTexture(), 12000); } catch {}
    return { ok: true, effect: '用手機 App 調好：' + (styleOnly ? '換成' + FW.style() + '煙火' + FW.dayText() : FW.text()) };
  }

  const defs = [
    {
      name: 'go_to',
      description: '走到某件家具旁边',
      intent: '走过去',
      schema: { target: { type: 'entity', kinds: ['bed', 'chair', 'desk', 'wardrobe', 'lamp', 'curtain', 'door'], required: false } },
      run: async (w, args, { signal } = {}) => {
        const { target } = args;
        /* 2026/12/15 座標走路：go_to {x, z} 或 {spot} */
        if (!target && args.path !== undefined) return goToPath(args, signal);   // 2026/12/27 多點連續走
        if (!target && (args.x !== undefined || args.z !== undefined || args.spot !== undefined)) {
          return goToPoint(args, signal);
        }
        if (!target) return { ok: false, reason: 'missing_arg', message: 'go_to 要給 target（家具）或 x、z（公尺）' };
        const e = byId(target);
        if (!e) return { ok: false, reason: 'no_such_thing' };
        // 开关类（灯/窗帘）没有"站位"，但也不等于"已经到了"：
        // 站在两米外说"我过去了"是假话（第一次真跑就是这样，她嘴上说过去了，人没动）
        if (e.at) {
          const d = Math.hypot(e.at.x - state.pos.x, e.at.z - state.pos.z);
          if (d <= 0.62) return { ok: true, effect: '本来就在那儿' };
          const dx = state.pos.x - e.at.x, dz = state.pos.z - e.at.z;
          const len = Math.hypot(dx, dz) || 1;
          walkTo(e.at.x + dx / len * 0.55, e.at.z + dz / len * 0.55);
          await await_(() => !state.walking, 8000, signal);
          return { ok: true, effect: '到了' };
        }
        if (distTo(e) < 0.28) return { ok: true, effect: '本来就在那儿' };
        walkTo(e.spot.x, e.spot.z);
        await await_(() => !state.walking, 8000, signal);
        return { ok: true, effect: '到了' };
      },
    },
    {
      name: 'use_furniture',
      description: '走到并躺上/坐下（床、椅子、桌前）。衣柜上坐不了，对它只会走过去站着看',
      intent: '坐下或躺下',
      schema: { target: { type: 'entity', kinds: ['bed', 'chair', 'desk', 'wardrobe'] } },
      run: async (w, { target }, { signal } = {}) => {
        const e = byId(target);
        if (!e) return { ok: false, reason: 'no_such_thing' };
        const want = e.action || 'stand';
        /* want==='stand' 的是"只能走过去看"的东西（衣柜）。
         * 原来这里回 `already_stand`——她说了"我上去"，回执是 already_stand，ok 还是 true。
         * 那句话就成了假的，她还以为上去了。现在实话实说：上不去。 */
        if (state.poseName === want) {
          return {
            ok: true,
            effect: want === 'stand' ? '已经在旁边站着（这件东西坐不上去）'
              : `本来就${({ lie: '躺着', sit: '坐着', desk: '坐在桌前' })[want] || '那样'}`,
          };
        }

        // 和鼠标点家具走的是同一条路（state.pending → tick 到位后执行），不另开一套
        state.pending = { at: e.spot.clone(), face: e.face, action: want };
        state.want.copy(e.spot);
        state.faceWant = e.face;
        state.poseName = 'walking';
        state.lift = 0; state.tiltX = 0;
        applyPose('stand');
        state.walking = true;
        win.__poke?.();

        await await_(() => !state.walking && state.poseName === want, 8000, signal);
        /* 回执要写成她能读的"发生了什么"，不是姿势码（sit/lie）。
         * 这是她能读到的"我做到了"；写成码，她只会照着历史继续猜。 */
        const DONE = { sit: '坐下了', lie: '躺下了', desk: '在桌前坐下了', stand: '站着了' };
        return { ok: true, effect: DONE[want] || '做好了' };
      },
    },
    {
      name: 'toggle',
      description: '把灯、窗帘、阳台拉门打开或关掉（太远会先走过去）',
      intent: '去开关一下',
      // 只说"切换"是不够的：她开口说"开灯"，执行成"关灯"，话和事就反了。
      // 所以给一个显式的目标状态；不写才退化成切换。
      schema: {
        target: { type: 'entity', kinds: ['lamp', 'curtain', 'door'] },
        state: { type: 'enum', values: ['on', 'off'], required: false },
        open: { type: 'enum', values: ['half', 'full'], required: false },    // 2026/12/15 y 陽台拉門：開一半／全開
        panel: { type: 'enum', values: ['front', 'back', 'auto'], required: false },   // 2026/12/15 y 陽台拉門：前片／後片／看她站哪邊
        channel: { type: 'enum', values: ['white', 'rgb', 'both'], required: false },  // 2026/12/16 k 陽台燈（lamp:4）：white 原本暖白燈、rgb 彩色那一路、both 兩路；不寫＝照舊只控原本的燈
      },
      // 参数不能叫 state：这个函数里 state 是屋子的状态对象，同名就会把 state.pos 变成 "on".pos
      run: async (w, args, { signal } = {}) => {
        const { target, state: wantState } = args;
        const e = byId(target);
        if (!e || !e.int) return { ok: false, reason: 'not_switchable' };
        const it = e.int;
        if (it.door) return doorToggle(it, args, signal);   // 2026/12/15 y：陽台拉門兩片、半開／全開
        if (it.phoneCtl) {   // 2026/12/16 m 窗簾盒夜燈（lamp:5）：用手機 App 開關，不走路；沒拿手機回 need_phone，拿著但放低就先舉起來
          const P = win.__phone, C = win.__curtainLight;
          if (!C) return { ok: false, reason: 'unsupported', by: 'room', message: '窗簾盒夜燈還沒準備好' };
          if (!P || !P.holding || !P.holding()) return { ok: false, reason: 'need_phone', by: 'room', message: '要先拿著手機（look_phone）才能用 App 開關窗簾盒夜燈' };
          if (P.raised && P.raised() === false) P.setRaised(true);
          C.setOn(wantState ? wantState === 'on' : !C.on());
          try { P.showApp && win.__strip && P.showApp(win.__strip.appTexture(), 12000); } catch {}
          return { ok: true, effect: '用手機 App 調好：' + C.text() };
        }
        if (it.stand) {                              // 2026/12/15 u：有固定站位（頂燈 → 門旁牆上開關前面）：走到那裡、面向牆，再按
          const ds = Math.hypot(it.stand.x - state.pos.x, it.stand.z - state.pos.z);
          if (!(it.stand.near && ds <= it.stand.near)) {   // 2026/12/16 h：窗簾——已經在旁邊就不走也不轉身
          if (ds > 0.12) { walkTo(it.stand.x, it.stand.z); await await_(() => !state.walking, 12000, signal); }
          state.faceWant = it.stand.face; win.__poke?.();
          await await_(() => Math.abs(Math.atan2(Math.sin(state.facing - it.stand.face), Math.cos(state.facing - it.stand.face))) < 0.3, 2500, signal);
          }
        } else {
        const d = Math.hypot(e.at.x - state.pos.x, e.at.z - state.pos.z);
        if (d > it.reach) {                          // 够不着 → 屋子自己走过去，大脑不管距离
          const dx = state.pos.x - e.at.x, dz = state.pos.z - e.at.z;
          const len = Math.hypot(dx, dz) || 1;
          walkTo(e.at.x + dx / len * 0.55, e.at.z + dz / len * 0.55);
          await await_(() => !state.walking, 8000, signal);
        }
        }
        if (args.channel && it.rgbCtl) {   // 2026/12/16 k：陽台燈兩路（走位在上面已經做完）
          const C = it.rgbCtl, ch = args.channel, wantOn = wantState ? wantState === 'on' : undefined;
          const doW = ch === 'white' || ch === 'both', doR = ch === 'rgb' || ch === 'both';
          if (doW) { const w2 = wantOn === undefined ? !it.on : wantOn; if (it.on !== w2) useInt(it, 'her'); }
          if (doR) C.setOn(wantOn === undefined ? !C.on() : wantOn);
          return { ok: true, effect: '陽台燈：' + railText(it) };
        }
        if (wantState) {
          const want = wantState === 'on';
          if (it.on !== want) useInt(it, 'her');   // 'her'：感知要知道这是她自己按的，别再报给她
          return { ok: true, effect: `把${it.label}${want ? '打开了' : '关掉了'}` };
        }
        const was = it.on;
        useInt(it, 'her');
        return { ok: true, effect: `把${it.label}${was ? '关掉了' : '打开了'}` };
      },
    },
    {
      /* 2026/12/16 k 陽台燈 RGB 換色：要人在陽台燈開關旁邊，太遠就回報先走過去。只換顏色，不改開關。 */
      name: 'set_balcony_rgb',
      description: '換陽台燈 RGB 那一路的顏色（紅橙黃綠青藍紫，固定色不呼吸）。要站在陽台燈開關旁邊。',
      intent: '換陽台燈顏色',
      schema: { color: { type: 'enum', values: ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple'] } },
      run: (w, { color }) => {
        const it = (win.__INTS || []).find(i => i.label === '扶手灯');
        if (!it || !it.rgbCtl) return { ok: false, reason: 'unsupported', by: 'room', message: '陽台燈 RGB 還沒準備好' };
        const d = Math.hypot(it.stand.x - state.pos.x, it.stand.z - state.pos.z);
        if (d > 0.8) return { ok: false, reason: 'too_far', by: 'room', message: '離陽台燈開關太遠（' + d.toFixed(2) + '），要先走到開關旁邊（用 toggle lamp:4 會自己走過去）才能換色' };
        it.rgbCtl.setColor(color);
        return { ok: true, effect: '陽台燈 RGB 換成' + it.rgbCtl.zh(color) + '：' + railText(it) };
      },
    },
    {
      /* 2026/12/16 l 地板燈條：用手機 App 調。要先拿著手機（look_phone，手機 held），沒拿回 need_phone；拿著但放低就先舉起來看。
       * 有給的才改：power 開關、color 九色、mode 模式、bright 亮度 1～5。App 畫面會在她手機螢幕上顯示 12 秒。 */
      name: 'set_strip',
      description: '用手機 App 調地板一圈的燈條：開關、顏色（紅橙黃綠青藍紫粉暖白）、模式（單色固定／單色呼吸／多色循環呼吸）、亮度 1～5。要先拿著手機。',
      intent: '調燈條',
      schema: {
        power: { type: 'enum', values: ['on', 'off'], required: false },
        color: { type: 'enum', values: ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink', 'warm'], required: false },
        mode: { type: 'enum', values: ['solid', 'breathe', 'cycle'], required: false },
        bright: { type: 'int', min: 1, max: 5, required: false },
      },
      run: (w, { power, color, mode, bright }) => {
        const S = win.__strip, P = win.__phone;
        if (!S) return { ok: false, reason: 'unsupported', by: 'room', message: '燈條還沒準備好' };
        if (!P || !P.holding || !P.holding()) return { ok: false, reason: 'need_phone', by: 'room', message: '要先拿著手機（look_phone）才能用 App 調燈條' };
        if (power === undefined && color === undefined && mode === undefined && bright === undefined) return { ok: false, reason: 'missing_arg', by: 'her', message: '要給 power、color、mode、bright 其中至少一個' };
        if (P.raised && P.raised() === false) P.setRaised(true);
        const a = {};
        if (power !== undefined) a.on = power === 'on';
        if (color !== undefined) a.color = color;
        if (mode !== undefined) a.mode = mode;
        if (bright !== undefined) a.bright = bright;
        S.set(a);
        try { P.showApp && P.showApp(S.appTexture(), 12000); } catch {}
        return { ok: true, effect: '用手機 App 調好燈條：' + S.text() };
      },
    },
    {
      /* 2026/12/30 窗外遠山腳煙火：用手機 App 開關和換款，做法跟地板燈條 set_strip 一樣。要先拿著手機（look_phone，手機 held），沒拿回 need_phone；拿著但放低就先舉起來看。
       * power on：一直放（無限循環），直到關；off：關。style：實拍（預設）或粒子。只給 style 不改開關；兩個都不給就切換開關。
       * 只在夜裡看得到；白天打開會保持開啟，天黑才出現。不寫進存檔。App 畫面會在她手機螢幕上顯示 12 秒。 */
      name: 'set_fireworks',
      description: '用手機 App 開關窗外遠山腳的煙火並換款：power on 開（一直放到關掉為止）、off 關；style 實拍（real）或粒子（particle），預設實拍。要先拿著手機。煙火只在夜裡看得到。',
      intent: '放煙火',
      schema: {
        power: { type: 'enum', values: ['on', 'off'], required: false },
        style: { type: 'enum', values: ['實拍', '粒子', 'real', 'particle'], required: false },
      },
      run: (w, { power, style } = {}) => fwControl(power, style, false),
    },
    {
      name: 'switch_fireworks_style',
      description: '用手機 App 換窗外煙火款式：style 實拍（real）或粒子（particle）；不給就換到另一款。不改開關，要先拿著手機。',
      intent: '換煙火款式',
      schema: {
        style: { type: 'enum', values: ['實拍', '粒子', 'real', 'particle'], required: false },
      },
      run: (w, { style } = {}) => fwControl(undefined, style, true),
    },
    {
      /* 2026/12/21g 床五點接點：lie {"slot":"left|right"}（不給＝中線，原本行為）；sit_bed {"slot":"left|right|foot"}（不給＝床尾）。
       * 已經在床上（躺或坐床邊）就直接換，不先下床；站著就直接放到接點上（跟 idle_pose 躺下一樣）。 */
      name: 'lie',
      description: '躺到床上，可選左邊或右邊（slot: left / right；不給就躺中間）',
      intent: '躺下',
      schema: { slot: { type: 'enum', values: ['left', 'right', 'center'], required: false } },
      run: (w, args = {}, { signal } = {}) => bedPose('lie', args.slot, signal),
    },
    {
      name: 'sit_bed',
      description: '坐在床邊，可選左邊、右邊或床尾（slot: left / right / foot；不給就坐床尾）',
      intent: '坐床邊',
      schema: { slot: { type: 'enum', values: ['left', 'right', 'foot'], required: false } },
      run: (w, args = {}, { signal } = {}) => bedPose('sit_bed', args.slot, signal),
    },
    {
      name: 'stand_up',
      description: '站起来（从床上、椅子上、桌前）',
      intent: '站起来',
      run: () => {
        if (state.poseName === 'stand') return { ok: true, effect: '本来就站着' };
        state.pending = null;
        applyPose('stand');
        return { ok: true, effect: '站起来了' };
      },
    },
    {
      name: 'look_at',
      description: '转头看某个方向或某件东西（身体不动）',
      intent: '看一眼',
      schema: { target: { type: 'entity', kinds: ['bed', 'chair', 'desk', 'wardrobe', 'lamp', 'curtain', 'door'], required: false } },
      run: (w, args) => {
        const { target } = args;
        /* 2026/12/15 座標轉向：look_at {x, z} 或 {facing_deg} */
        if (!target && (args.x !== undefined || args.z !== undefined || args.facing_deg !== undefined)) return lookPoint(args);
        if (!target) return { ok: false, reason: 'missing_arg', message: 'look_at 要給 target、x 和 z、或 facing_deg' };
        const e = byId(target);
        if (!e) return { ok: false, reason: 'no_such_thing' };
        const p = e.at || e.spot;
        state.faceWant = Math.atan2(p.x - state.pos.x, p.z - state.pos.z);
        return { ok: true, effect: '看过去了' };
      },
    },
    {
      name: 'where_am_i',
      description: '看看自己在哪裡：座標、面向、姿勢、有沒有拿手機、和家具與鏡頭的相對位置（只讀，不動）',
      intent: '確認自己的位置',
      run: () => whereAmI(),
    },
    {
      name: 'idle_pose',
      description: '换个站/坐的姿势，不说话',
      intent: '换个姿势',
      schema: { pose: { type: 'enum', values: ['stand', 'sit', 'lie'], required: false } },
      run: (w, { pose }) => {
        const p = pose || 'stand';
        if (state.poseName === p) return { ok: true, effect: '姿势没变' };
        applyPose(p);
        return { ok: true, effect: ({ stand: '换成站着了', sit: '换成坐下了', lie: '换成躺着了' })[p] || '换了姿势' };
      },
    },
    {
      /* 表情走显示后端端口（js/brain/avatar.mjs），不走屋子。
       * 这条动作存在的理由：她能表达的东西不该只有"走过去、坐下、开关灯"。
       * 后端不会做表情时，回执要如实说"这具身体没有表情"，而不是装成功。
       * 页面没有接端口时（比如 67 还没接），这里回 unsupported，大脑照常往下走。 */
      name: 'set_emotion',
      description: '换个表情（开心/生气/难过/放松/惊讶）',
      intent: '换个表情',
      schema: { emotion: { type: 'enum', values: ['happy', 'angry', 'sad', 'relaxed', 'surprised'] } },
      run: (w, { emotion }) => {
        const av = win.__AVATAR;
        const ZH = { happy: '开心', angry: '生气', sad: '难过', relaxed: '放松', surprised: '惊讶' };
        if (!av) return { ok: false, reason: 'no_backend', by: 'room', message: '这具身体没有表情' };
        const r = av.setEmotion(emotion);
        if (!r.ok) return { ok: false, reason: r.reason || 'unsupported', by: 'room', message: r.message || '这个身体不会做表情' };
        return { ok: true, effect: `表情换成了${ZH[emotion] || emotion}` };
      },
    },
    {
      /* 换装：她只说"换 outfit:scarf-red"，挂点、尺寸、贴图全在这边。
       * 衣柜是可选的：没有 assets/wardrobe 的屋子不注册这两个动作，
       * 不是"有动作但一定失败"。 */
      name: 'change_clothes',
      description: '换上一件穿戴（发型、上衣、下装、鞋、饰品），只能从这屋里有的里面挑',
      intent: '换一件穿戴',
      schema: { item: { type: 'entity', kinds: ['outfit'] } },
      run: (w, { item }) => {
        const W = win.__WARDROBE;
        if (!W) return { ok: false, reason: 'no_wardrobe', by: 'room', message: '这屋里没有衣柜' };
        const id = String(item).replace(/^outfit:/, '');
        const m = W.get(id);
        if (!m) return { ok: false, reason: 'no_such_item', by: 'her', message: `衣柜里没有「${id}」` };
        const r = W.equip(id);
        if (!r.ok) return { ok: false, reason: r.reason, by: 'room', message: r.message };
        const ap = W.applyTo(win.__AVATAR);
        if (!ap.ok) {
          // 穿不上就退回去：衣柜说穿着、人身上没有，是最坏的一种不一致
          W.unequip(id);
          return { ok: false, reason: ap.reason || 'unsupported', by: 'room', message: ap.message || '这具身体换不了这件' };
        }
        return { ok: true, effect: `换上了${m.name}` };
      },
    },
    {
      name: 'take_off',
      description: '把身上某一件穿戴摘下来（发型、上衣、下装、鞋、饰品）',
      intent: '摘下一件穿戴',
      schema: { slot: { type: 'enum', values: ['hair', 'top', 'bottom', 'shoes', 'accessory'] } },
      run: (w, { slot }) => {
        const W = win.__WARDROBE;
        if (!W) return { ok: false, reason: 'no_wardrobe', by: 'room', message: '这屋里没有衣柜' };
        const had = W.equipped(slot).length > 0;
        W.unequip(slot);
        const ap = W.applyTo(win.__AVATAR);
        if (!ap.ok) return { ok: false, reason: ap.reason || 'unsupported', by: 'room', message: ap.message || '这具身体换不了' };
        const ZH = { hair: '发型', top: '上衣', bottom: '下装', shoes: '鞋', accessory: '饰品' };
        return { ok: true, effect: had ? `把${ZH[slot] || slot}摘下来了` : `本来就没穿戴${ZH[slot] || slot}` };
      },
    },
    {
      /* 看手機（2026/12/14）：站、走、坐、躺都能拿。拿起來姿勢就固定，要再下一次 put_phone_away 才放下。
       * 擺手、收回手機架全在 js/room/phone.mjs，這裡只問「要不要拿」。 */
      name: 'look_phone',
      description: '拿起手機看（站著、走路、坐著、躺著都可以；會一直看，直到收起來）',
      intent: '看手機',
      run: () => {
        const P = win.__phone;
        if (!P || !P.ready()) return { ok: false, reason: 'no_phone', by: 'room', message: '手機還沒準備好' };
        if (P.holding()) {
          if (P.raised && P.raised() === false) { P.setRaised(true); return { ok: true, effect: '把手機舉起來看' }; }   // 2026/12/15 e：低垂時 look_phone = 舉起來
          return { ok: true, effect: '本來就在看手機' };
        }
        const r = P.set(true);
        return r.ok ? { ok: true, effect: '拿起手機在看' } : { ok: false, reason: r.reason || 'no_phone', by: 'room', message: r.message || '拿不起手機' };
      },
    },
    {
      name: 'put_phone_away',
      description: '把手機收起來（放回桌上的手機架）',
      intent: '收起手機',
      run: (w, args = {}) => {
        const P = win.__phone;
        const sp = args && args.spot !== undefined ? String(args.spot) : '';
        const bedside = ['bedside', '床邊', '床头', '床頭', '扇形檯面', '檯面'].includes(sp);
        if (sp && !bedside && !['desk', '桌上', '手機架'].includes(sp)) return { ok: false, reason: 'no_such_spot', by: 'room', message: '沒有這個放手機的地方。可以用：bedside（床邊扇形檯面）、desk（桌上手機架）' };
        if (bedside) {
          /* 2026/12/16 i：放到床頭左邊牆角的扇形檯面。要在床上（躺著）或床頭左側 1.0 內，不能隔空放。 */
          const S = win.__state, N = win.__NAV;
          const shelf = N && N.items ? N.items().find(i => i.name.startsWith('床頭扇形檯面')) : null;
          const onBed = S.poseName === 'lie';
          const d = shelf ? Math.hypot(S.pos.x - shelf.x, S.pos.z - shelf.z) : 99;
          if (!onBed && d > 1.0) return { ok: false, reason: 'too_far', by: 'room', message: '離床頭左邊的扇形檯面太遠（' + d.toFixed(2) + '），要先走到床邊或躺到床上才能把手機放上去' };
          if (!P || !P.holding()) {
            if (P && P.parkedAt && P.parkedAt() === 'bedside') return { ok: true, effect: '手機本來就放在床邊扇形檯面上' };
            return { ok: true, effect: '手上本來就沒拿手機' };
          }
          P.set(false);
          if (P.parkAt) P.parkAt('bedside');
          return { ok: true, effect: '把手機放到床邊的扇形檯面上了' };
        }
        if (!P || !P.holding()) return { ok: true, effect: '手上本來就沒拿手機' };
        P.set(false);
        return { ok: true, effect: '把手機收回手機架了' };
      },
    },
    {
      /* 2026/12/17d 分層檢查：layer {"part":"Sweater","on":false}／{"part":"Sweater"} 切換／{"all":true} 全穿／{"all":false} 只剩素體（頭髮也拿掉） */
      name: 'layer',
      description: '開關新身體的某一層（頭髮、內衣上下、寬褲、毛衣、毛衣項鍊）',
      intent: '開關身上某一層',
      schema: { part: { type: 'text', required: false }, on: { type: 'bool', required: false }, all: { type: 'bool', required: false }, default: { type: 'bool', required: false } },
      run: (w, { part, on, all, 'default': reset }) => {
        const L = win.__LAYERS;
        if (!L) return { ok: false, reason: 'no_layers', by: 'room', message: '身體還沒載好' };
        const r = L.set(part, on, all, reset);
        if (!r.ok) return { ok: false, reason: 'bad_part', by: 'room', message: r.message };
        return { ok: true, effect: '調整了身上的層' + L.describe() };
      },
    },
    {
      /* 2026/12/17l 身體滑桿（加融：「原始檔怎麼設定就按照那樣做」）：body {"key":"Breast_Big","value":0.5}／{"key":"Breast_Big","reset":true} 單一鍵回原本／{"reset":true} 全部回原本／{"list":true} 列出滑桿。
         值會夾在原檔滑桿的最小～最大；每個角色各自記住，換人、重新整理不會自己變。 */
      name: 'body',
      description: '調整身體形狀滑桿（照買來原檔的形態鍵與範圍；衣服原本有同名鍵的會跟著）',
      intent: '調整身材',
      schema: { key: { type: 'text', required: false }, value: { type: 'num', required: false }, reset: { type: 'bool', required: false }, list: { type: 'bool', required: false }, mesh: { type: 'text', required: false } },
      run: (w, { key, value, reset, list, mesh }) => {
        const Bd = win.__BODY;
        if (!Bd) return { ok: false, reason: 'no_body', by: 'room', message: '身體還沒載好' };
        /* 2026/12/18c 衣服自己的形態鍵：body {"mesh":"Bikini_bottom","key":"Key 1","value":0.3659}／加 "reset":true 回原檔值／{"mesh":"Bikini_bottom","list":true} 列出 */
        if (mesh && list) return { ok: true, effect: '衣服鍵（' + mesh + '）：' + Bd.clothList(mesh).map(s => s.key + '(原' + s.def + ')=' + s.value).join(' ') };
        if (mesh) key = mesh + '/' + (key || '');
        if (list) return { ok: true, effect: '身體滑桿（' + Bd.who() + '）：' + Bd.list().map(s => s.key + '[' + s.min + '～' + s.max + ']=' + s.value).join(' ') };
        const r = Bd.set(key, value, reset);
        if (!r.ok) return { ok: false, reason: 'bad_key', by: 'room', message: r.message };
        return { ok: true, effect: '調整了身體滑桿' + Bd.describe() };
      },
    },
  ];

  R.registerAll(defs);

  /* ---- 窗口：这次允许做哪几件 ----
   * 屋子比任何提示词都清楚她现在的状态，所以窗口由屋子开，不由大脑猜。
   * 三条规矩，都是踩过的：
   *   ① 正在走：只给 look_at。给了别的她会一边走一边接新指令，状态机打架。
   *   ② 站着时不给 stand_up —— 一个"已经站着还说站起来"的动作，模型偶尔会选它，纯噪声。
   *   ③ 躺着/坐着时把 stand_up 放进来，因为起身是真实需要；
   *      但 use_furniture 仍然保留（人从椅子上直接走到床上躺下，不需要先"站起来"这一步）。 */
  const POSE_ZH = { stand: '站着', sit: '坐着', lie: '躺着', walking: '走着' };
  function windowFor() {
    /* 表情任何姿态都能换，走路时也能——它不碰身体的位置和骨骼姿势。
     * 只给"这个后端真的会做"的：没接显示端口时连 set_emotion 都不列，
     * 列了她就会选，选了又做不成，白白多一条失败。 */
    const emo = win.__AVATAR && win.__AVATAR.can && win.__AVATAR.can('emotion') ? ['set_emotion'] : [];
    // 手機：拿著時只給收起來，沒拿時只給拿起來；走路時也能拿（不碰走位）
    const ph = win.__phone?.ready?.() ? [win.__phone.holding() ? 'put_phone_away' : 'look_phone'] : [];
    if (state.walking) return { names: ['look_at', ...emo, ...ph], note: '你正在走过去，先走完再说' };
    const names = ['go_to', 'use_furniture', 'toggle', 'look_at', 'idle_pose', ...emo, ...ph];
    /* 别人加进来的活动（喝茶/看窗外/伸懒腰）只在没走路时放开。
     * 它们也是普通动作，走同一张表；这里只是把窗口算进去。 */
    if (win.__ACTIVITIES?.names) names.push(...win.__ACTIVITIES.names());
    /* 衣柜有东西、身体又真会换，才把换装放进窗口。
     * 列一个一定做不成的动作，等于骗她选。 */
    if (win.__WARDROBE?.ids?.().length && win.__AVATAR?.can?.('outfit')) names.push('change_clothes', 'take_off');
    if (state.poseName !== 'stand') names.push('stand_up');
    return {
      names,
      note: state.poseName === 'stand' ? '' : `你现在${POSE_ZH[state.poseName] || '待着'}`,
    };
  }

  /* ---- 对外只暴露四样：她能被要求做什么、这次允许做什么、现在在哪、屋子在看什么 ---- */
  const api = {
    registry: R,
    entities: () => entities().map(({ id, kind, label }) => ({ id, kind, label })),
    describe: () => R.describeAll(),
    call: (name, args, opt) => R.call(name, args, { world: null, ...opt }),
    windowFor,
    where: () => ({ pose: state.poseName, walking: state.walking, x: +state.pos.x.toFixed(2), z: +state.pos.z.toFixed(2) }),
    near: () => { const n = nearestInt(); return n.it ? { label: n.it.label, d: +n.d.toFixed(2), reach: n.it.reach } : null; },
  };
  return api;
}
