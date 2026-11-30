'use strict';
const MAX_ENVIRONMENTS = 10;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_PRIVACY = Object.freeze({ webrtc: 'default', canvas: 'default', webgl: 'default', thirdPartyFonts: 'allow', camera: 'ask', microphone: 'ask', geolocation: 'ask', notifications: 'ask', clipboard: 'ask' });
const EMPTY_PROXY = Object.freeze({ name: '', protocol: 'http', host: '', port: 8080, username: '', note: '' });
const STOPPED = Object.freeze({ status: 'stopped', lastLaunchedAt: null, dataBytes: 0, currentUrl: '', message: '尚未启动' });
const UNTESTED = Object.freeze({ status: 'untested', ip: '', country: '', latencyMs: null, lastCheckedAt: null, message: '尚未检测' });
function text(value, fallback, max) { return typeof value === 'string' ? value.trim().slice(0, max) : fallback; }
function choice(value, values, fallback) { return values.includes(value) ? value : fallback; }
function integer(value, fallback, min, max) { const n = Number(value); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; }
function validId(id) { return typeof id === 'string' && ID.test(id); }
function homepage(value) { const url = new URL(text(value, 'https://www.google.com/', 1000)); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('主页网址不安全'); return url.toString(); }
function privacy(input) {
  const value = input && typeof input === 'object' ? input : {};
  const permission = key => choice(value[key], ['ask', 'allow', 'deny'], 'ask');
  return {
    webrtc: choice(value.webrtc, ['default', 'proxy_only'], 'default'),
    canvas: choice(value.canvas, ['default', 'block_reads'], 'default'),
    webgl: choice(value.webgl, ['default', 'block_debug_info'], 'default'),
    thirdPartyFonts: choice(value.thirdPartyFonts, ['allow', 'block'], 'allow'),
    camera: permission('camera'), microphone: permission('microphone'), geolocation: permission('geolocation'),
    notifications: permission('notifications'), clipboard: permission('clipboard'),
  };
}
function cloudConfig(input) {
  if (!input || typeof input !== 'object' || !validId(input.id)) throw new Error('环境编号不正确');
  const slot = integer(input.slot, 0, 1, MAX_ENVIRONMENTS);
  if (!slot) throw new Error('环境位置必须在1到10之间');
  const name = text(input.name, '', 80); if (!name) throw new Error('环境名称不能为空');
  const scale = Number(input.scale ?? 1); if (!Number.isFinite(scale) || scale < .5 || scale > 2) throw new Error('缩放比例不正确');
  const language = text(input.language, 'en-GB', 20), locale = text(input.locale, language, 20);
  if (!/^[a-z]{2,3}(?:-[A-Z]{2})?$/i.test(language) || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/i.test(locale)) throw new Error('语言格式不正确');
  const timezone = text(input.timezone, 'Europe/London', 80);
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); } catch { throw new Error('时区不正确'); }
  return { id: input.id, slot, name, note: text(input.note, '', 500), language, timezone, locale,
    screenWidth: integer(input.screenWidth, 1280, 800, 7680), screenHeight: integer(input.screenHeight, 800, 600, 4320),
    scale: Math.round(scale * 100) / 100, homepage: homepage(input.homepage), uaMode: choice(input.uaMode, ['default', 'chromium'], 'chromium'), privacy: privacy(input.privacy) };
}
function proxy(input) {
  const value = input && typeof input === 'object' ? input : {};
  const host = text(value.host, '', 253);
  if (host && !/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:]+\])$/i.test(host)) throw new Error('代理地址不正确');
  const result = { name: text(value.name, '', 80), protocol: choice(value.protocol, ['http', 'https', 'socks5'], 'http'), host,
    port: integer(value.port, 8080, 1, 65535), username: text(value.username, '', 200), note: text(value.note, '', 500) };
  if (typeof value.password === 'string' && value.password.length <= 500) result.password = value.password;
  return result;
}
function safeProxyStatus(input) {
  const value = input && typeof input === 'object' ? input : {};
  return { status: choice(value.status, ['untested', 'testing', 'ok', 'error'], 'untested'), ip: text(value.ip, '', 80), country: text(value.country, '', 80),
    latencyMs: Number.isFinite(value.latencyMs) ? Math.max(0, Math.round(value.latencyMs)) : null,
    lastCheckedAt: typeof value.lastCheckedAt === 'string' ? value.lastCheckedAt : null, message: text(value.message, '尚未检测', 300) };
}
function safeRuntime(input) {
  const value = input && typeof input === 'object' ? input : {};
  return { status: choice(value.status, ['stopped', 'starting', 'running', 'error'], 'stopped'),
    lastLaunchedAt: typeof value.lastLaunchedAt === 'string' ? value.lastLaunchedAt : null,
    dataBytes: Number.isFinite(value.dataBytes) ? Math.max(0, value.dataBytes) : 0,
    currentUrl: text(value.currentUrl, '', 2000), message: text(value.message, '', 300) };
}
function publicProxy(row) {
  let value = {}; try { value = JSON.parse(row.proxy_json || '{}'); } catch { /* invalid local data stays unavailable */ }
  return { name: text(value.name, '', 80), protocol: choice(value.protocol, ['http', 'https', 'socks5'], 'http'), host: text(value.host, '', 253),
    port: integer(value.port, 8080, 1, 65535), username: text(value.username, '', 200), note: text(value.note, '', 500), hasPassword: Boolean(value.encryptedPassword) };
}
function backup(environment) {
  const config = cloudConfig(environment);
  const proxyValue = proxy(environment.proxy);
  delete proxyValue.password;
  return JSON.stringify({ kind: 'listpilot-fingerprint-config', version: 1, config, proxy: proxyValue }, null, 2);
}
function proxyRule(value) {
  if (!value.host) return '';
  const protocol = value.protocol === 'socks5' ? 'socks5' : value.protocol === 'https' ? 'https' : 'http';
  return `${protocol}://${value.host}:${value.port}`;
}
module.exports = { MAX_ENVIRONMENTS, DEFAULT_PRIVACY, EMPTY_PROXY, STOPPED, UNTESTED, validId, cloudConfig, proxy, privacy, safeProxyStatus, safeRuntime, publicProxy, backup, proxyRule };
