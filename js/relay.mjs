/* 静态站（GitHub Pages）没有 /api 服务：动作从 ntfy.sh 的公开主题进来。
 * 主题名和公钥写在这里是公开的，所以不靠"暗号"，靠签名：
 * 发送端用只存在发送方电脑里的私钥签名，这里只有公钥，只能验、不能签。
 * 签名不对、时间差超过 5 分钟、id 重复的，一律不理。
 *
 * 两种消息：
 *   act      一次性动作。发送端带 Cache: no，ntfy 不留存，页面没开就收不到。
 *   snapshot 状态快照（灯、窗帘、姿势、手机……的最终样子）。发送端不带 Cache: no，ntfy 留 12 小时。
 *            页面打开时另外取一次 poll=1&since=12h，验签后挑签名时间最新的那一份，只交一次；
 *            直播连线本身不带 since，所以断线重连不会重新取旧消息。
 * 测试用：网址加 ?topic=<20~64 位字母数字> 可改接测试主题（结果主题 = 它加 -r）。
 * 改了主题也没用：没有私钥签不出有效的消息。 */
const _Q = (typeof location !== 'undefined') ? new URLSearchParams(location.search) : new URLSearchParams('');
const _T = _Q.get('topic');
const OVERRIDE = _T && /^[A-Za-z0-9_-]{20,64}$/.test(_T) ? _T : null;
const TOPIC = OVERRIDE || 'liora-ejbnz9badcewrbqjrsaxtla3jrf5oubd';
const RESULT_TOPIC = OVERRIDE ? OVERRIDE + '-r' : 'liora-tnhpmphbpuoxr6oresg9xyfrz8aibmbl';
const PUB = {"kty":"EC","x":"moRCf1mPfPNdb1dMO2tuDfz1Aozuxm7kvPQdOIGhPB4","y":"RU0vdzBvx7XtRQPr3ws2ML7po8jLOhqw7F2WkOMhJDM","crv":"P-256"};
const LIVE_MS = 300000;               // 直播来的：时间差不超过 5 分钟
const CACHE_MS = 12 * 3600 * 1000;    // 快照：ntfy 留多久就认多久

export function startRelay() {
  const stats = { opens: 0, backlogFetches: 0, snapshots: 0, rejected: 0 };
  if (typeof window !== 'undefined') window.__RELAY_STATS = stats;
  let src = null, lastSnapT = 0;
  const es = {
    onmessage: null,            // 形状和 EventSource 一样，页面原来的处理函数直接接
    onsnapshot: null,           // (m, from) from = 'backlog' | 'live'
    close() { if (src) src.close(); },
    reopen() { connect(); },    // 测试用：关掉再用同一个网址（不带 since）重连
  };
  const keyP = crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const seen = new Set();

  /* 验签：返回 { m, p }；签名不对、读不懂的返回 null */
  async function check(raw) {
    try {
      const { p, s } = JSON.parse(raw);                           // p = 被签名的原文，s = base64 签名
      const sig = Uint8Array.from(atob(s), c => c.charCodeAt(0));
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await keyP, sig, new TextEncoder().encode(p));
      if (!ok) return null;
      const m = JSON.parse(p);
      if (!m || typeof m.id !== 'string' || typeof m.t !== 'number') return null;
      return { m, p };
    } catch { return null; }
  }

  function deliverSnapshot(m, from) {
    if (m.t <= lastSnapT) return;                                 // 不退回比已经套用的更旧的快照
    lastSnapT = m.t;
    stats.snapshots++;
    if (es.onsnapshot) es.onsnapshot(m, from);
  }

  function connect() {
    if (src) src.close();
    src = new EventSource('https://ntfy.sh/' + TOPIC + '/sse');   // 不带 since：重连不会重新拿旧消息
    stats.opens++;
    src.onmessage = async ev => {
      try {
        const o = JSON.parse(ev.data);
        if (o.event !== 'message') return;
        const c = await check(o.message);
        if (!c) { stats.rejected++; return; }
        const { m, p } = c;
        if (seen.has(m.id) || Math.abs(Date.now() - m.t) > LIVE_MS) return;
        seen.add(m.id);
        if (m.type === 'snapshot') deliverSnapshot(m, 'live');
        else if (es.onmessage) es.onmessage({ data: p });
      } catch { /* 读不懂的当没看见 */ }
    };
  }

  /* 开页面时取一次 ntfy 留着的快照：只收 snapshot、签名对、时间在 12 小时内，挑签名时间最新的一份。 */
  async function backlog() {
    stats.backlogFetches++;
    try {
      const r = await fetch('https://ntfy.sh/' + TOPIC + '/json?poll=1&since=12h', { cache: 'no-store' });
      if (!r.ok) return;
      let best = null;
      for (const line of (await r.text()).split('\n')) {
        try {
          const o = JSON.parse(line);
          if (o.event !== 'message') continue;
          const c = await check(o.message);
          if (!c) { stats.rejected++; continue; }
          const { m } = c, age = Date.now() - m.t;
          if (m.type !== 'snapshot' || seen.has(m.id) || age > CACHE_MS || age < -LIVE_MS) continue;
          if (!best || m.t > best.t) best = m;
        } catch { /* 这一行读不懂就跳过 */ }
      }
      if (best) { seen.add(best.id); deliverSnapshot(best, 'backlog'); }
    } catch { /* 取不到就当没有：页面照默认开 */ }
  }

  connect();
  backlog();
  return es;
}

/* 结果回报（选用）：失败不影响动作。主题是公开的，所以只放动作结果，不放别的。 */
export function relayResult(id, result) {
  return fetch('https://ntfy.sh/' + RESULT_TOPIC, { method: 'POST', body: JSON.stringify({ id, result }).slice(0, 3800) }).catch(() => {});
}
