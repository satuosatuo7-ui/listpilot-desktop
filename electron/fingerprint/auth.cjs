'use strict';
const crypto = require('node:crypto');
const { officialOrigin } = require('../config.cjs');
class FingerprintAuth {
  constructor() { this.sessions = new Map(); this.wired = new Set(); }
  ownerHash(ownerId) { return crypto.createHash('sha256').update(ownerId).digest('hex').slice(0, 40); }
  async authenticate(contents, token) {
    if (typeof token !== 'string' || token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new Error('登录信息无效');
    const response = await fetch(`${officialOrigin}/api/public/fingerprint-browser/verify`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error(response.status === 401 ? '登录已失效，请重新登录' : '登录验证暂时不可用');
    const result = await response.json();
    if (!result || typeof result.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(result.userId) || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error('登录验证结果无效');
    const expiresAt = Date.parse(result.expiresAt);
    if (expiresAt <= Date.now()) throw new Error('登录已失效，请重新登录');
    this.sessions.set(contents.id, { ownerId: result.userId, expiresAt });
    if (!this.wired.has(contents.id)) {
      this.wired.add(contents.id);
      contents.on('did-start-navigation', event => { if (event.isMainFrame && !event.url.includes('/fingerprint-browser')) this.clear(contents); });
      contents.once('destroyed', () => { this.sessions.delete(contents.id); this.wired.delete(contents.id); });
    }
    return { userId: result.userId, expiresAt: new Date(expiresAt).toISOString() };
  }
  owner(contents) {
    const session = this.sessions.get(contents.id);
    if (!session || session.expiresAt <= Date.now()) { this.sessions.delete(contents.id); throw new Error('登录验证已过期，请刷新页面'); }
    return session.ownerId;
  }
  clear(contents) { this.sessions.delete(contents.id); }
}
module.exports = { FingerprintAuth };
