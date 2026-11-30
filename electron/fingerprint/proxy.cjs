'use strict';
const { proxyRule } = require('./schema.cjs');
async function configure(session, proxy) {
  if (!proxy.host) return;
  const proxyRules = proxyRule(proxy);
  await session.setProxy({ proxyRules, proxyBypassRules: '<-loopback>' });
}
async function measure(session) {
  const started = Date.now();
  const response = await session.fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`出口 IP 查询失败（${response.status}）`);
  const payload = await response.json();
  const ip = typeof payload.ip === 'string' ? payload.ip : '';
  if (!/^[0-9a-f.:]+$/i.test(ip)) throw new Error('出口 IP 查询结果无效');
  const result = { status: 'ok', ip, country: '', latencyMs: Date.now() - started, lastCheckedAt: new Date().toISOString(), message: '连接成功' };
  try {
    const geo = await session.fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
    if (geo.ok) {
      const location = await geo.json();
      if (location && location.ip === ip && typeof location.country_name === 'string') result.country = location.country_name.slice(0, 80);
    }
  } catch { /* country is optional and never guessed */ }
  return result;
}
module.exports = { configure, measure };
