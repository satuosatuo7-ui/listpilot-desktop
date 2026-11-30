'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { cloudConfig, proxy, publicProxy, safeProxyStatus } = require('./schema.cjs');
const { encrypt } = require('./vault.cjs');
class FingerprintRepository {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(root, 'environments.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS environments (
        id TEXT PRIMARY KEY, slot INTEGER NOT NULL UNIQUE CHECK(slot BETWEEN 1 AND 10),
        config_json TEXT NOT NULL, proxy_json TEXT NOT NULL DEFAULT '{}', proxy_status_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_launched_at TEXT
      );`);
  }
  row(id) { return this.db.prepare('SELECT * FROM environments WHERE id=?').get(id); }
  require(id) { const row = this.row(id); if (!row) throw new Error('环境不存在'); return row; }
  config(row) { return cloudConfig(JSON.parse(row.config_json)); }
  list() { return this.db.prepare('SELECT * FROM environments ORDER BY slot').all().map(row => this.fromRow(row)); }
  fromRow(row) { return { ...this.config(row), proxy: publicProxy(row), proxyStatus: safeProxyStatus(JSON.parse(row.proxy_status_json || '{}')), lastLaunchedAt: row.last_launched_at || null }; }
  async sync(configs) {
    if (!Array.isArray(configs) || configs.length > 10) throw new Error('环境配置数量不正确');
    const rows = configs.map(cloudConfig);
    const ids = new Set(); for (const row of rows) { if (ids.has(row.id)) throw new Error('环境编号重复'); ids.add(row.id); }
    const now = new Date().toISOString();
    const insert = this.db.prepare('INSERT INTO environments(id,slot,config_json,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET slot=excluded.slot,config_json=excluded.config_json,updated_at=excluded.updated_at');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const config of rows) {
        const existing = this.db.prepare('SELECT id,slot FROM environments WHERE id=? OR slot=?').get(config.id, config.slot);
        if (existing && existing.id !== config.id) continue;
        insert.run(config.id, config.slot, JSON.stringify(config), now, now);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return this.list();
  }
  async update(configInput, proxyInput) {
    const config = cloudConfig(configInput), proxyValue = proxy(proxyInput), previous = this.require(config.id);
    if (previous.slot !== config.slot) throw new Error('环境位置不能修改');
    let oldProxy = {}; try { oldProxy = JSON.parse(previous.proxy_json || '{}'); } catch { /* replaced below */ }
    const stored = { name: proxyValue.name, protocol: proxyValue.protocol, host: proxyValue.host, port: proxyValue.port, username: proxyValue.username, note: proxyValue.note };
    if (proxyValue.password) stored.encryptedPassword = await encrypt(proxyValue.password);
    else if (proxyValue.host && oldProxy.encryptedPassword && oldProxy.host === proxyValue.host && oldProxy.port === proxyValue.port && oldProxy.protocol === proxyValue.protocol && oldProxy.username === proxyValue.username) stored.encryptedPassword = oldProxy.encryptedPassword;
    this.db.prepare('UPDATE environments SET config_json=?,proxy_json=?,proxy_status_json=?,updated_at=? WHERE id=?')
      .run(JSON.stringify(config), JSON.stringify(stored), JSON.stringify({ status: 'untested', message: '代理配置已更新，请重新检测' }), new Date().toISOString(), config.id);
    return this.fromRow(this.require(config.id));
  }
  async create(config, proxyValue) { return this.updateAfterCreate(config, proxyValue); }
  async updateAfterCreate(configInput, proxyInput) {
    const config = cloudConfig(configInput);
    if (this.row(config.id)) return this.update(config, proxyInput);
    this.db.prepare('INSERT INTO environments(id,slot,config_json,created_at,updated_at) VALUES(?,?,?,?,?)')
      .run(config.id, config.slot, JSON.stringify(config), new Date().toISOString(), new Date().toISOString());
    return this.update(config, proxyInput);
  }
  remove(id) { this.require(id); this.db.prepare('DELETE FROM environments WHERE id=?').run(id); }
  profilePath(id) { this.require(id); return path.join(this.root, 'profiles', id); }
  proxyFor(id) {
    const row = this.require(id); const value = JSON.parse(row.proxy_json || '{}');
    return { proxy: proxy(value), encryptedPassword: typeof value.encryptedPassword === 'string' ? value.encryptedPassword : '' };
  }
  saveProxyStatus(id, status) { this.require(id); this.db.prepare('UPDATE environments SET proxy_status_json=?,updated_at=? WHERE id=?').run(JSON.stringify(safeProxyStatus(status)), new Date().toISOString(), id); }
  launched(id) { this.db.prepare('UPDATE environments SET last_launched_at=?,updated_at=? WHERE id=?').run(new Date().toISOString(), new Date().toISOString(), id); }
  close() { this.db.close(); }
}
module.exports = { FingerprintRepository };
