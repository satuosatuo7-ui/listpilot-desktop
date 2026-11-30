'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { runtimePath } = require('./paths.cjs');
function pipeName(root, id) {
  const hash = crypto.createHash('sha256').update(`${root}:${id}`).digest('hex').slice(0, 40);
  return process.platform === 'win32' ? `\\\\.\\pipe\\listpilot-fingerprint-${hash}` : path.join('/tmp', `listpilot-fingerprint-${hash}.sock`);
}
function readRuntime(root, id) {
  try {
    const value = JSON.parse(fs.readFileSync(runtimePath(root, id), 'utf8'));
    if (value.id !== id || typeof value.token !== 'string' || !Number.isInteger(value.pid) || !Number.isFinite(value.updatedAt)) return null;
    return value;
  } catch { return null; }
}
function writeRuntime(root, id, value) {
  const target = runtimePath(root, id); fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ ...value, id, pid: process.pid, updatedAt: Date.now() }), { mode: 0o600 });
  fs.renameSync(temporary, target);
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function command(root, id, action, timeout = 4000) {
  const runtime = readRuntime(root, id);
  if (!runtime || !alive(runtime.pid)) return Promise.reject(new Error('浏览器进程未运行'));
  return new Promise((resolve, reject) => {
    const net = require('node:net');
    const client = net.createConnection(pipeName(root, id));
    let buffer = '';
    const timer = setTimeout(() => { client.destroy(); reject(new Error('浏览器响应超时')); }, timeout);
    client.on('connect', () => client.end(JSON.stringify({ token: runtime.token, action }) + '\n'));
    client.on('data', chunk => { buffer += chunk.toString('utf8'); });
    client.on('end', () => {
      clearTimeout(timer);
      try { const result = JSON.parse(buffer); if (!result.ok) throw new Error(result.error || '浏览器操作失败'); resolve(result.result); }
      catch (error) { reject(error); }
    });
    client.on('error', error => { clearTimeout(timer); reject(error); });
  });
}
module.exports = { pipeName, readRuntime, writeRuntime, alive, command };
