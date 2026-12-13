/* 静态站（GitHub Pages）没有 /api 服务：动作从 ntfy.sh 的公开主题进来。
 * 主题名和公钥写在这里是公开的，所以不靠"暗号"，靠签名：
 * 发送端用只存在发送方电脑里的私钥签名，这里只有公钥，只能验、不能签。
 * 签名不对、时间差超过 5 分钟、id 重复的，一律不理。 */
const TOPIC = 'liora-ejbnz9badcewrbqjrsaxtla3jrf5oubd';
const RESULT_TOPIC = 'liora-tnhpmphbpuoxr6oresg9xyfrz8aibmbl';
const PUB = {"kty":"EC","x":"moRCf1mPfPNdb1dMO2tuDfz1Aozuxm7kvPQdOIGhPB4","y":"RU0vdzBvx7XtRQPr3ws2ML7po8jLOhqw7F2WkOMhJDM","crv":"P-256"};

export function startRelay() {
  const es = { onmessage: null, close() { src.close(); } };   // 形状和 EventSource 一样，页面原来的处理函数直接接
  const keyP = crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const seen = new Set();
  const src = new EventSource('https://ntfy.sh/' + TOPIC + '/sse');
  src.onmessage = async ev => {
    try {
      const o = JSON.parse(ev.data);
      if (o.event !== 'message') return;
      const { p, s } = JSON.parse(o.message);                       // p = 被签名的原文，s = base64 签名
      const sig = Uint8Array.from(atob(s), c => c.charCodeAt(0));
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await keyP, sig, new TextEncoder().encode(p));
      const m = JSON.parse(p);
      if (!ok || seen.has(m.id) || Math.abs(Date.now() - m.t) > 300000) return;
      seen.add(m.id);
      if (es.onmessage) es.onmessage({ data: p });
    } catch { /* 读不懂的当没看见 */ }
  };
  return es;
}

/* 结果回报（选用）：失败不影响动作。主题是公开的，所以只放动作结果，不放别的。 */
export function relayResult(id, result) {
  return fetch('https://ntfy.sh/' + RESULT_TOPIC, { method: 'POST', body: JSON.stringify({ id, result }).slice(0, 3800) }).catch(() => {});
}
