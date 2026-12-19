/* 静态站（GitHub Pages）没有 /api 服务：动作从 ntfy.sh 的主题进来。
 * 主题名和公钥写在这里是公开的，所以不靠"暗号"，靠签名：
 * 发送端用只存在发送方电脑里的私钥签名，这里只有公钥，只能验、不能签。
 * 签名不对、时间差超过 5 分钟、id 重复的，一律不理。
 *
 * 2026/12/15 zh 傳送與回報（加融 21:36 定案）：
 *   指令主題 已在付費帳號保留：everyone = read-only（誰都能讀、只有我們的帳號能發）。
 *   回報主題 已保留：everyone = write-only（誰都能寫、只有我們的 token 讀得到）。頁面做完動作就把狀態丟進來，
 *            帶回指令裡的亂數編號 n；發送端對不上編號的一律丟掉。
 *   看門狗：聽 ntfy 的 open／keepalive 事件；90 秒沒任何消息、或連線變 CLOSED，就帶 since=<最後一則的 id> 重連，
 *            斷線期間的指令不會漏；重連失敗會退避（2、4、8…最多 60 秒）。
 *   箱子的腦頁面會由啟動器注入 window.__NTFY_AUTH（只在箱子的無頭瀏覽器記憶體裡，線上檔案裡沒有任何 token），
 *   有它就用付費帳號連線與回報；沒有它（加融的頁面）就照常匿名讀指令、匿名寫回報。
 *
 * 两种消息：
 *   act      一次性动作。发送端带 Cache: no。
 *   snapshot 状态快照。ntfy 留 12 小时。页面打开时取一次 poll=1&since=12h，挑签名时间最新的一份，只交一次
 *            （交給頁面時會跟頁面自己 localStorage 存的比，誰新用誰）。
 * 测试用：网址加 ?topic=<20~64 位字母数字> 可改接测试主题；&report=<主題> 改回報主題。 */
const _Q = (typeof location !== 'undefined') ? new URLSearchParams(location.search) : new URLSearchParams('');
const _ok = t => t && /^[A-Za-z0-9_-]{20,64}$/.test(t) ? t : null;
const OVERRIDE = _ok(_Q.get('topic'));
const TOPIC = OVERRIDE || 'liora-ejbnz9badcewrbqjrsaxtla3jrf5oubd';
const REPORT_TOPIC = _ok(_Q.get('report')) || 'liora-rp-1o5ksmtr4dpcx6bq9ik3xyjzw8zt';
const PUB = {"kty":"EC","x":"moRCf1mPfPNdb1dMO2tuDfz1Aozuxm7kvPQdOIGhPB4","y":"RU0vdzBvx7XtRQPr3ws2ML7po8jLOhqw7F2WkOMhJDM","crv":"P-256"};
const LIVE_MS = 300000;               // 直播来的：时间差不超过 5 分钟
const CACHE_MS = 12 * 3600 * 1000;    // 快照：ntfy 留多久就认多久
const LISTEN = _Q.get('listen') !== '0';   // listen=0：看圖工具用，只取一次快照，不收指令、不回報
const STALE_MS = 90000;               // 看門狗：90 秒沒消息也沒 keepalive 就重連（ntfy keepalive 約 45 秒一次）
const auth = () => (typeof window !== 'undefined' && typeof window.__NTFY_AUTH === 'string' && window.__NTFY_AUTH) || null;
const authQ = () => { const a = auth(); return a ? 'auth=' + btoa('Bearer ' + a).replace(/=+$/, '') : ''; };

export function startRelay() {
  const stats = { opens: 0, backlogFetches: 0, snapshots: 0, rejected: 0, reconnects: 0, errors: 0, lastSeen: 0, lastId: null, readyState: null };
  if (typeof window !== 'undefined') window.__RELAY_STATS = stats;
  let src = null, lastSnapT = 0, backoff = 0, retryTimer = null, firstOpen = true;
  const es = {
    onmessage: null,            // 形状和 EventSource 一样，页面原来的处理函数直接接
    onsnapshot: null,           // (m|null, from) from = 'backlog' | 'live'；backlog 沒有快照時給 null
    get readyState() { return src ? src.readyState : 2; },
    close() { if (src) src.close(); },
    reopen() { connect(); },
  };
  const keyP = crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const seen = new Set();

  async function check(raw) {
    try {
      const { p, s } = JSON.parse(raw);
      const sig = Uint8Array.from(atob(s), c => c.charCodeAt(0));
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await keyP, sig, new TextEncoder().encode(p));
      if (!ok) return null;
      const m = JSON.parse(p);
      if (!m || typeof m.id !== 'string' || typeof m.t !== 'number') return null;
      return { m, p };
    } catch { return null; }
  }

  function deliverSnapshot(m, from) {
    if (m) { if (m.t <= lastSnapT) return; lastSnapT = m.t; stats.snapshots++; }
    if (es.onsnapshot) es.onsnapshot(m, from);
  }

  function connect() {
    clearTimeout(retryTimer); retryTimer = null;
    if (src) { src.onerror = null; src.close(); }
    const qs = [];
    if (!firstOpen) qs.push('since=' + Math.floor((stats.lastMsgT || stats.lastSeen || Date.now()) / 1000 - 5));   // 重連：從最後一則（或最後一次聽到）之前 5 秒補起，重複的靠 seen 擋掉
    const a = authQ(); if (a) qs.push(a);
    src = new EventSource('https://ntfy.sh/' + TOPIC + '/sse' + (qs.length ? '?' + qs.join('&') : ''));
    stats.opens++; stats.lastSeen = Date.now();
    const alive = ev => { stats.lastSeen = Date.now(); backoff = 0; firstOpen = false; };
    src.addEventListener('open', alive);
    src.addEventListener('keepalive', alive);
    src.onerror = () => {
      stats.errors++;
      if (src && src.readyState === 2) scheduleReconnect();       // 被拒（429／5xx）時瀏覽器不會自己重連
    };
    src.onmessage = async ev => {
      alive();
      try {
        const o = JSON.parse(ev.data);
        if (o.id) stats.lastId = o.id;
        if (o.time) stats.lastMsgT = o.time * 1000;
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
  function scheduleReconnect() {
    if (retryTimer) return;
    backoff = Math.min(60000, backoff ? backoff * 2 : 2000);
    stats.reconnects++;
    retryTimer = setTimeout(connect, backoff);
  }
  function watchdog() {
    stats.readyState = src ? src.readyState : null;
    if (!src || src.readyState === 2) return scheduleReconnect();
    if (Date.now() - stats.lastSeen > STALE_MS) { stats.reconnects++; firstOpen = false; connect(); }
  }
  if (LISTEN) setInterval(watchdog, 15000);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') watchdog(); });

  async function backlog() {
    stats.backlogFetches++;
    let best = null;
    try {
      const a = auth();
      const r = await fetch('https://ntfy.sh/' + TOPIC + '/json?poll=1&since=12h', { cache: 'no-store', headers: a ? { Authorization: 'Bearer ' + a } : {} });
      if (r.ok) for (const line of (await r.text()).split('\n')) {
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
    } catch { /* 取不到就当没有 */ }
    if (best) seen.add(best.id);
    deliverSnapshot(best, 'backlog');   // 沒有也交一次 null，讓頁面改用自己 localStorage 存的
  }

  if (LISTEN) connect();
  backlog();
  return es;
}

/* 2026/12/19 永久存檔：讀網站上的 room-save.json（箱子用私鑰簽名的最後狀態，不會過期）。
 * 驗簽方式跟 ntfy 訊息一樣；不檢查時間（存檔本來就可能是很多天前的）。讀不到、驗不過就回 null。 */
async function verifySaved(raw) {
  try {
    const { p, s } = JSON.parse(raw);
    const key = await crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Uint8Array.from(atob(s), c => c.charCodeAt(0)), new TextEncoder().encode(p));
    if (!ok) return null;
    const m = JSON.parse(p);
    return m && typeof m.t === 'number' ? { m } : null;
  } catch { return null; }
}
export async function fetchSavedState() {
  try {
    const r = await fetch('room-save.json?nocache=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return null;
    const c = await verifySaved(await r.text());
    if (!c || c.m.type !== 'snapshot' || !c.m.state) return null;
    return c.m;
  } catch { return null; }
}

/* 2026/12/15 zh 回報：POST 到回報主題（只寫得進去、讀不出來）。失敗不影響動作。 */
export function relayReport(obj) {
  if (!LISTEN) return Promise.resolve();
  const a = auth();
  return fetch('https://ntfy.sh/' + REPORT_TOPIC, { method: 'POST', headers: a ? { Authorization: 'Bearer ' + a } : {}, body: JSON.stringify(obj).slice(0, 3900) })
    .then(r => { if (typeof window !== 'undefined') window.__LAST_REPORT = { status: r.status, at: Date.now() }; })
    .catch(() => {});
}
