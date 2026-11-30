'use strict';
const { _electron: electron } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'listpilot-fingerprint-smoke-'));
const root = path.join(testRoot, 'browser-environments', 'a'.repeat(40));
const ids = [1, 2, 3].map(n => crypto.randomUUID());
async function launch() { return electron.launch({ args: ['.'], cwd: path.resolve(__dirname, '..'), timeout: 90000 }); }
async function closeManager(app) {
  const child = app.process();
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 15000))]);
}
async function setup(app) {
  return app.evaluate(async (_electron, { root, ids }) => {
    const localRequire = process.getBuiltinModule('module').createRequire(`${process.cwd()}/package.json`);
    const { FingerprintRepository } = localRequire('./electron/fingerprint/repository.cjs');
    const { FingerprintSupervisor } = localRequire('./electron/fingerprint/runtime.cjs');
    const repository = new FingerprintRepository(root);
    const configs = ids.map((id, index) => ({ id, slot: index + 1, name: `测试环境${index + 1}`, note: '', language: 'en-GB', locale: 'en-GB', timezone: 'Europe/London', screenWidth: 1280, screenHeight: 800, scale: 1, homepage: 'https://example.com/', uaMode: 'chromium', privacy: {} }));
    await repository.sync(configs);
    const supervisor = new FingerprintSupervisor(root, repository);
    for (const id of ids) await supervisor.start(id);
    const result = supervisor.list().map(item => ({ id: item.id, status: item.runtime.status, profile: repository.profilePath(item.id) }));
    return result;
  }, { root, ids });
}
async function reopenAndCheck(app) {
  return app.evaluate(async (_electron, { root, ids }) => {
    const localRequire = process.getBuiltinModule('module').createRequire(`${process.cwd()}/package.json`);
    const { FingerprintRepository } = localRequire('./electron/fingerprint/repository.cjs');
    const { FingerprintSupervisor } = localRequire('./electron/fingerprint/runtime.cjs');
    const repository = new FingerprintRepository(root); const supervisor = new FingerprintSupervisor(root, repository);
    const before = supervisor.list().map(item => ({ id: item.id, status: item.runtime.status }));
    await supervisor.stop(ids[0]);
    const afterStop = supervisor.list().map(item => ({ id: item.id, status: item.runtime.status }));
    await supervisor.stopMany([ids[1], ids[2]]); repository.close();
    return { before, afterStop };
  }, { root, ids });
}
(async () => {
  let app;
  try {
    app = await launch(); const started = await setup(app);
    assert.equal(started.length, 3); assert.ok(started.every(item => item.status === 'running'));
    assert.equal(new Set(started.map(item => item.profile)).size, 3);
    await closeManager(app); app = null;
    app = await launch(); const result = await reopenAndCheck(app);
    assert.ok(result.before.every(item => item.status === 'running'), 'workers should survive manager restart');
    assert.equal(result.afterStop[0].status, 'stopped');
    assert.equal(result.afterStop[1].status, 'running'); assert.equal(result.afterStop[2].status, 'running');
    await closeManager(app); app = null;
    const report = { started, managerRestart: result, limitations: 'Linux real-process smoke uses the root-only test no-sandbox/disable-gpu flags; production Windows sandbox remains enabled. No Windows DPAPI, proxy egress, website login persistence, installer or uninstall acceptance claimed.' };
    await fs.promises.mkdir(path.resolve(__dirname, '..', 'test-results'), { recursive: true });
    await fs.promises.writeFile(path.resolve(__dirname, '..', 'test-results', 'fingerprint-runtime-smoke.json'), JSON.stringify(report, null, 2));
    console.log('Three isolated Chromium workers, independent stop and manager-restart status recovery verified.');
  } finally {
    if (app) await closeManager(app).catch(() => {});
    for (const id of ids) { try { const runtime = JSON.parse(fs.readFileSync(path.join(root, 'profiles', id, 'runtime.json'), 'utf8')); if (runtime.pid) process.kill(runtime.pid); } catch { /* already stopped */ } }
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
