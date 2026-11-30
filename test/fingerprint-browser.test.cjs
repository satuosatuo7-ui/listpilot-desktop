'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { MAX_ENVIRONMENTS, cloudConfig, backup, proxyRule } = require('../electron/fingerprint/schema.cjs');
const { ownerRoot, profilePath, runtimePath } = require('../electron/fingerprint/paths.cjs');
const { FingerprintRepository } = require('../electron/fingerprint/repository.cjs');
const { readRuntime, writeRuntime } = require('../electron/fingerprint/control.cjs');
const pkg = require('../package.json');
const { trustedSender } = require('../electron/fingerprint/ipc.cjs');
const { FingerprintAuth } = require('../electron/fingerprint/auth.cjs');
const { measure } = require('../electron/fingerprint/proxy.cjs');
const id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const config = n => ({ id: id(n), slot: n, name: `环境${String(n).padStart(3, '0')}`, note: '', language: 'en-GB', locale: 'en-GB', timezone: 'Europe/London', screenWidth: 1280, screenHeight: 800, scale: 1, homepage: 'https://example.com/', uaMode: 'chromium', privacy: {} });

test('ten slots are enforced and invalid identifiers are rejected', () => {
  assert.equal(MAX_ENVIRONMENTS, 10);
  assert.equal(cloudConfig(config(10)).name, '环境010');
  assert.throws(() => cloudConfig(config(11)), /1到10/);
  assert.throws(() => cloudConfig({ ...config(1), id: '../../etc/passwd' }), /编号/);
});

test('configuration backups redact passwords cookies history and current URL', () => {
  const result = backup({ ...config(1), proxy: { host: 'proxy.example.com', port: 8080, protocol: 'http', username: 'user', password: 'never-export' }, cookies: ['secret'], history: ['private'], runtime: { currentUrl: 'https://private.example' } });
  assert.equal(result.includes('never-export'), false);
  assert.equal(result.includes('cookies'), false);
  assert.equal(result.includes('history'), false);
  assert.equal(result.includes('private.example'), false);
  assert.equal(JSON.parse(result).proxy.host, 'proxy.example.com');
});

test('proxy rules support exactly the requested protocols', () => {
  assert.equal(proxyRule({ protocol: 'http', host: '127.0.0.1', port: 8080 }), 'http://127.0.0.1:8080');
  assert.equal(proxyRule({ protocol: 'https', host: 'proxy.example.com', port: 8443 }), 'https://proxy.example.com:8443');
  assert.equal(proxyRule({ protocol: 'socks5', host: '127.0.0.1', port: 1080 }), 'socks5://127.0.0.1:1080');
  assert.equal(proxyRule({ protocol: 'http', host: '', port: 8080 }), '');
});

test('owner and environment paths stay inside bounded local roots', () => {
  const root = ownerRoot('/tmp/userData', 'a'.repeat(40));
  assert.equal(root, path.join('/tmp/userData', 'browser-environments', 'a'.repeat(40)));
  assert.equal(profilePath(root, id(1)), path.resolve(root, 'profiles', id(1)));
  assert.equal(runtimePath(root, id(1)), path.resolve(root, 'profiles', id(1), 'runtime.json'));
  assert.throws(() => ownerRoot('/tmp/userData', '../../other'), /目录/);
  assert.throws(() => profilePath(root, '../other'), /编号/);
});

test('SQLite persists isolated per-owner configuration and sync preserves proxy metadata', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'listpilot-repository-'));
  const repository = new FingerprintRepository(root);
  try {
    await repository.sync(Array.from({ length: 10 }, (_, index) => config(index + 1)));
    assert.equal(repository.list().length, 10);
    await repository.update(config(1), { protocol: 'socks5', host: '127.0.0.1', port: 1080, username: 'test' });
    await repository.sync([{ ...config(1), name: '修改后的环境' }]);
    const updated = repository.list()[0];
    assert.equal(updated.name, '修改后的环境');
    assert.equal(updated.proxy.host, '127.0.0.1');
    assert.equal(updated.proxy.hasPassword, false);
    assert.equal(repository.list().length, 10, 'cloud sync never deletes local proxy metadata or strands running workers');
    const current = repository.row(id(1));
    const storedProxy = JSON.parse(current.proxy_json); storedProxy.encryptedPassword = 'dpapi-ciphertext';
    repository.db.prepare('UPDATE environments SET proxy_json=? WHERE id=?').run(JSON.stringify(storedProxy), id(1));
    await repository.update(config(1), { protocol: 'socks5', host: '127.0.0.1', port: 1080, username: 'test' });
    assert.equal(repository.list()[0].proxy.hasPassword, true, 'unchanged proxy identity retains the encrypted secret');
    await repository.update(config(1), { protocol: 'socks5', host: 'different.proxy', port: 1080, username: 'test' });
    assert.equal(repository.list()[0].proxy.hasPassword, false, 'a different proxy never receives the old password');
    await assert.rejects(repository.updateAfterCreate({ ...config(1), id: crypto.randomUUID() }, {}), /UNIQUE|constraint/i);
  } finally { repository.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('proxy measurement uses the selected environment session for IP and optional geography', async () => {
  const calls = [];
  const selectedSession = { fetch: async url => {
    calls.push(url);
    if (url.includes('ipify')) return new Response(JSON.stringify({ ip: '203.0.113.10' }));
    return new Response(JSON.stringify({ ip: '203.0.113.10', country_name: 'Testland' }));
  } };
  const result = await measure(selectedSession);
  assert.equal(result.status, 'ok'); assert.equal(result.ip, '203.0.113.10'); assert.equal(result.country, 'Testland');
  assert.deepEqual(calls.map(url => new URL(url).hostname), ['api.ipify.org', 'ipapi.co']);
});

test('runtime heartbeat is local data and rejects mismatched environment identifiers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'listpilot-runtime-'));
  try {
    writeRuntime(root, id(1), { token: 'local-only', status: 'running', currentUrl: 'https://example.com', dataBytes: 123 });
    const runtime = readRuntime(root, id(1));
    assert.equal(runtime.status, 'running');
    assert.equal(runtime.pid, process.pid);
    assert.equal(runtime.dataBytes, 123);
    assert.equal(readRuntime(root, id(2)), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('only the exact official fingerprint manager main frame may invoke local IPC', () => {
  const mainFrame = {};
  const sender = { getURL: () => 'https://linze.lovable.app/fingerprint-browser', mainFrame };
  assert.equal(trustedSender({ sender, senderFrame: mainFrame }), true);
  assert.equal(trustedSender({ sender, senderFrame: {} }), false);
  for (const url of ['https://linze.lovable.app/products', 'https://evil.test/fingerprint-browser', 'http://linze.lovable.app/fingerprint-browser']) {
    assert.equal(trustedSender({ sender: { ...sender, getURL: () => url }, senderFrame: mainFrame }), false);
  }
});

test('local ownership comes only from the verified official response and expires', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://linze.lovable.app/api/public/fingerprint-browser/verify');
    assert.match(init.headers.Authorization, /^Bearer /);
    return new Response(JSON.stringify({ userId: '11111111-1111-4111-8111-111111111111', expiresAt: new Date(Date.now() + 60000).toISOString() }), { status: 200 });
  };
  try {
    const auth = new FingerprintAuth(); const contents = { id: 7, once: () => {}, on: () => {} };
    await auth.authenticate(contents, 'a.b.c');
    assert.equal(auth.owner(contents), '11111111-1111-4111-8111-111111111111');
    assert.equal(auth.ownerHash(auth.owner(contents)).length, 40);
    auth.clear(contents); assert.throws(() => auth.owner(contents), /过期/);
  } finally { global.fetch = originalFetch; }
});

test('Windows package includes opt-in browser data deletion and defaults to retention', () => {
  assert.equal(pkg.version, '1.0.8');
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.equal(pkg.build.nsis.include, 'build/uninstall-browser-data.nsh');
  const script = fs.readFileSync(path.join(__dirname, '..', 'build', 'uninstall-browser-data.nsh'), 'utf8');
  assert.match(script, /\/SD IDNO/);
  assert.match(script, /\$\{isUpdated\}/);
});
