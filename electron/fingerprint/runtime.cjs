'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, session } = require('electron');
const { profilePath, removePath } = require('./paths.cjs');
const { readRuntime, alive, command } = require('./control.cjs');
const { safeRuntime, backup, cloudConfig, proxy } = require('./schema.cjs');
const { configure, measure } = require('./proxy.cjs');
const { decrypt } = require('./vault.cjs');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
class FingerprintSupervisor {
  constructor(root, repository) {
    this.root = root; this.repository = repository; this.challenges = new Map();
    app.on('login', (event, _contents, _request, authInfo, callback) => {
      if (!authInfo.isProxy) return;
      const credentials = this.challenges.get(`${authInfo.host}:${authInfo.port}`);
      if (!credentials) return;
      event.preventDefault(); callback(credentials.username, credentials.password);
    });
  }
  runtime(environment) {
    const current = readRuntime(this.root, environment.id);
    if (current && alive(current.pid) && Date.now() - current.updatedAt < 8000) return safeRuntime(current);
    if (current && ['running', 'starting'].includes(current.status)) return safeRuntime({ ...current, status: 'error', message: '浏览器可能已异常退出，请重新启动' });
    let storedBytes = 0;
    try { storedBytes = JSON.parse(fs.readFileSync(path.join(profilePath(this.root, environment.id), 'data-size.json'), 'utf8')).bytes || 0; } catch { /* not calculated yet */ }
    return safeRuntime({ status: 'stopped', lastLaunchedAt: environment.lastLaunchedAt, dataBytes: current?.dataBytes || storedBytes, message: '已关闭' });
  }
  list() { return this.repository.list().map(environment => ({ ...environment, runtime: this.runtime(environment) })); }
  one(id) { const environment = this.list().find(item => item.id === id); if (!environment) throw new Error('环境不存在'); return environment; }
  async start(id) {
    const environment = this.one(id);
    if (environment.runtime.status === 'running' || environment.runtime.status === 'starting') {
      try { await command(this.root, id, 'focus'); } catch { /* stale worker is replaced below */ }
      if (this.one(id).runtime.status === 'running') return this.one(id);
    }
    const profile = profilePath(this.root, id); fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
    const args = app.isPackaged ? ['--fingerprint-worker'] : [app.getAppPath(), '--fingerprint-worker'];
    if (process.env.LISTPILOT_FINGERPRINT_TEST === '1' && process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox', '--disable-gpu');
    const child = spawn(process.execPath, args, {
      detached: true, stdio: process.env.LISTPILOT_FINGERPRINT_DEBUG === '1' ? 'inherit' : 'ignore', windowsHide: false,
      env: { ...process.env, LISTPILOT_FINGERPRINT_ROOT: this.root, LISTPILOT_FINGERPRINT_ID: id, ...(process.env.LISTPILOT_FINGERPRINT_TEST === '1' ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}) },
    });
    child.unref(); this.repository.launched(id);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      await pause(250);
      const workerState = readRuntime(this.root, id);
      if (workerState?.pid === child.pid && Date.now() - workerState.updatedAt < 8000) {
        const current = this.one(id);
        if (current.runtime.status === 'running') return current;
        if (current.runtime.status === 'error') throw new Error(current.runtime.message || '浏览器启动失败');
      }
    }
    throw new Error('浏览器启动尚未完成，请稍后刷新状态');
  }
  async stop(id) {
    this.one(id);
    const runtime = readRuntime(this.root, id);
    if (runtime && alive(runtime.pid) && runtime.status === 'stopped') {
      const closingDeadline = Date.now() + 6000;
      while (Date.now() < closingDeadline && alive(runtime.pid)) await pause(200);
      if (alive(runtime.pid)) throw new Error('浏览器仍在写入本地数据，请稍后重试');
      return this.one(id);
    }
    if (runtime && alive(runtime.pid) && Date.now() - runtime.updatedAt > 10000 && ['running', 'starting'].includes(runtime.status)) throw new Error('浏览器当前无响应，请先在其窗口中关闭后再操作');
    if (!runtime || !alive(runtime.pid) || !['running', 'starting'].includes(runtime.status)) return this.one(id);
    try { await command(this.root, id, 'close', 3000); } catch { /* verified process fallback below */ }
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && alive(runtime.pid)) await pause(200);
    const current = readRuntime(this.root, id);
    if (alive(runtime.pid) && current?.token === runtime.token) process.kill(runtime.pid);
    await pause(300);
    return this.one(id);
  }
  async startMany(ids) { for (const id of [...new Set(ids)].slice(0, 10)) await this.start(id); return this.list(); }
  async stopMany(ids) { for (const id of [...new Set(ids)].slice(0, 10)) await this.stop(id); return this.list(); }
  async testProxy(id) {
    const environment = this.one(id); const stored = this.repository.proxyFor(id);
    if (!stored.proxy.host) throw new Error('请先保存代理服务器地址');
    const password = await decrypt(stored.encryptedPassword);
    const key = `${stored.proxy.host}:${stored.proxy.port}`;
    this.challenges.set(key, { username: stored.proxy.username, password });
    try {
      let result;
      if (environment.runtime.status === 'running') result = await command(this.root, id, 'testProxy', 30000);
      else {
        const targetSession = session.fromPath(profilePath(this.root, id));
        await configure(targetSession, stored.proxy);
        result = await measure(targetSession);
      }
      this.repository.saveProxyStatus(id, result); return this.one(id);
    } catch (error) {
      const result = { status: 'error', ip: '', country: '', latencyMs: null, lastCheckedAt: new Date().toISOString(), message: error.message || '代理连接失败' };
      this.repository.saveProxyStatus(id, result); this.one(id).proxyStatus = result;
      return this.one(id);
    } finally { this.challenges.delete(key); password && this.challenges.delete(key); }
  }
  async remove(id, deleteData) {
    await this.stop(id); this.repository.remove(id);
    if (deleteData) { const target = removePath(this.root, id); fs.rmSync(target, { recursive: true, force: true }); }
    return { ok: true };
  }
  export(id) { return backup(this.one(id)); }
  async import(payload) {
    if (typeof payload !== 'string' || payload.length > 1024 * 1024) throw new Error('配置文件无效');
    const value = JSON.parse(payload);
    if (value?.kind !== 'listpilot-fingerprint-config' || value.version !== 1) throw new Error('不是受支持的环境配置备份');
    const config = cloudConfig(value.config); const proxyValue = proxy(value.proxy);
    delete proxyValue.password;
    await this.repository.updateAfterCreate(config, proxyValue); return this.one(config.id);
  }
  async dataSize(id) {
    const root = profilePath(this.root, id); let total = 0;
    async function walk(directory) {
      let entries = []; try { entries = await fs.promises.readdir(directory, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const target = path.join(directory, entry.name); const stat = await fs.promises.lstat(target);
        if (stat.isSymbolicLink()) continue; if (stat.isDirectory()) await walk(target); else total += stat.size;
      }
    }
    await walk(root);
    const sizePath = path.join(root, 'data-size.json');
    await fs.promises.writeFile(sizePath, JSON.stringify({ bytes: total }), { mode: 0o600 });
    return total;
  }
}
module.exports = { FingerprintSupervisor };
