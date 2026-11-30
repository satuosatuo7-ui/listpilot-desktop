'use strict';
const { app, ipcMain } = require('electron');
const { FingerprintAuth } = require('./auth.cjs');
const { FingerprintRepository } = require('./repository.cjs');
const { FingerprintSupervisor } = require('./runtime.cjs');
const { ownerRoot } = require('./paths.cjs');
const { validId } = require('./schema.cjs');
const { officialOrigin } = require('../config.cjs');
function trustedSender(event) {
  try {
    const url = new URL(event.sender.getURL());
    return event.senderFrame && event.senderFrame === event.sender.mainFrame && url.origin === officialOrigin && url.pathname === '/fingerprint-browser';
  } catch { return false; }
}
function idOf(payload) { if (!payload || !validId(payload.id)) throw new Error('环境编号不正确'); return payload.id; }
function idsOf(payload) {
  if (!payload || !Array.isArray(payload.ids) || payload.ids.length > 10 || payload.ids.some(id => !validId(id))) throw new Error('环境编号列表不正确');
  return payload.ids;
}
function registerFingerprintIpc() {
  require('node:fs').mkdirSync(require('node:path').join(app.getPath('userData'), 'browser-environments'), { recursive: true, mode: 0o700 });
  const auth = new FingerprintAuth(); const contexts = new Map();
  const contextFor = contents => {
    const ownerId = auth.owner(contents);
    let context = contexts.get(contents.id);
    if (context && context.ownerId === ownerId) return context;
    if (context) { context.repository.close(); contexts.delete(contents.id); }
    const root = ownerRoot(app.getPath('userData'), auth.ownerHash(ownerId));
    const repository = new FingerprintRepository(root);
    context = { ownerId, repository, supervisor: new FingerprintSupervisor(root, repository) };
    contexts.set(contents.id, context); return context;
  };
  const broadcast = () => {
    for (const [id] of contexts) {
      const { webContents } = require('electron');
      const contents = webContents.fromId(id);
      if (!contents || contents.isDestroyed()) { const context = contexts.get(id); context?.repository.close(); contexts.delete(id); continue; }
      try { const url = new URL(contents.getURL()); if (url.origin === officialOrigin && url.pathname === '/fingerprint-browser') contents.send('listpilot-fingerprint-changed'); } catch { /* no cross-origin events */ }
    }
  };
  ipcMain.handle('listpilot-fingerprint', async (event, request) => {
    if (!trustedSender(event)) throw new Error('当前页面无权管理本机浏览器');
    if (!request || typeof request.action !== 'string') throw new Error('浏览器操作无效');
    const payload = request.payload || {};
    if (request.action === 'authenticate') return auth.authenticate(event.sender, payload.token);
    if (request.action === 'deauthenticate') { auth.clear(event.sender); return { ok: true }; }
    const { repository, supervisor } = contextFor(event.sender);
    let result;
    switch (request.action) {
      case 'list': return supervisor.list();
      case 'sync': result = await repository.sync(payload.configs); return supervisor.list();
      case 'create': result = await repository.create(payload.config, payload.proxy); break;
      case 'update': result = await repository.update(payload.config, payload.proxy); break;
      case 'remove': result = await supervisor.remove(idOf(payload), payload.deleteData === true); break;
      case 'start': result = await supervisor.start(idOf(payload)); break;
      case 'stop': result = await supervisor.stop(idOf(payload)); break;
      case 'startMany': result = await supervisor.startMany(idsOf(payload)); break;
      case 'stopMany': result = await supervisor.stopMany(idsOf(payload)); break;
      case 'testProxy': result = await supervisor.testProxy(idOf(payload)); break;
      case 'export': return supervisor.export(idOf(payload));
      case 'import': result = await supervisor.import(payload.payload); break;
      case 'dataSize': return supervisor.dataSize(idOf(payload));
      default: throw new Error('不支持的浏览器操作');
    }
    broadcast(); return result;
  });
  const timer = setInterval(broadcast, 3000); timer.unref();
  app.on('before-quit', () => { clearInterval(timer); for (const context of contexts.values()) context.repository.close(); contexts.clear(); });
}
module.exports = { registerFingerprintIpc, trustedSender };
