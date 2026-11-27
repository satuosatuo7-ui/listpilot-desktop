'use strict';
const { _electron: electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');

(async () => {
  const app = await electron.launch({
    executablePath: path.resolve('release/win-unpacked/ListPilot AI.exe'),
    timeout: 90000,
  });
  try {
    const page = await app.firstWindow();
    await page.waitForURL('https://linze.lovable.app/auth', { timeout: 90000 });
    await page.locator('input[type="email"]').waitFor({ timeout: 60000 });
    await page.locator('input[type="password"]').waitFor();
    if (await page.evaluate(() => typeof window.require !== 'undefined' || typeof window.process !== 'undefined')) {
      throw new Error('Renderer unexpectedly has Node access');
    }
    const preferences = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
    if (!preferences.sandbox || !preferences.contextIsolation || preferences.nodeIntegration) throw new Error('Unsafe renderer preferences');
    // Exercise real native windows without signing in or changing any business data.
    await app.context().route('https://linze.lovable.app/desktop-window*', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><html><head><title>独立窗口测试</title></head><body><div id="host"></div></body></html>',
    }));
    const opened = app.waitForEvent('window');
    await page.evaluate(() => {
      const input = document.createElement('input'); input.id = 'native-test-input'; input.value = '75';
      document.body.appendChild(input);
      window.testPopup = window.open('/desktop-window#/calculator', 'listpilot-tool-%2Fcalculator', 'popup,width=1100,height=800');
    });
    const child = await opened;
    await child.waitForURL('https://linze.lovable.app/desktop-window#/calculator', { timeout: 60000 });
    await child.waitForLoadState('domcontentloaded');
    await page.evaluate(() => {
      const input = document.getElementById('native-test-input');
      if (!window.testPopup || !input) throw new Error('Missing native tool');
      window.testPopup.document.body.appendChild(input);
    });
    await child.locator('#native-test-input').fill('88');
    const result = await app.evaluate(({ BrowserWindow }) => {
      const wins = BrowserWindow.getAllWindows();
      const tool = wins.find(win => win.webContents.getURL().includes('/desktop-window'));
      const owner = wins.find(win => !win.webContents.getURL().includes('/desktop-window'));
      if (!tool || !owner) throw new Error('Expected two native windows');
      tool.setBounds({ x: owner.getBounds().x + owner.getBounds().width + 50, y: 100, width: 640, height: 480 });
      const outside = tool.getBounds().x > owner.getBounds().x + owner.getBounds().width;
      tool.minimize(); const minimized = tool.isMinimized(); tool.restore(); tool.maximize(); const maximized = tool.isMaximized(); tool.unmaximize();
      const prefs = tool.webContents.getLastWebPreferences();
      return { outside, minimized, maximized, isolated: prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration,
        sharedSession: tool.webContents.session === owner.webContents.session };
    });
    if (!result.outside || !result.minimized || !result.maximized || !result.isolated || !result.sharedSession) throw new Error('Native window behavior failed');
    await page.evaluate(() => {
      const input = window.testPopup?.document.getElementById('native-test-input');
      if (!input) throw new Error('Missing retained input');
      document.body.appendChild(input); window.testPopup.close();
    });
    if (await page.locator('#native-test-input').inputValue() !== '88') throw new Error('Input not retained');
    await page.locator('#native-test-input').evaluate(el => el.remove());
    await fs.mkdir('test-results', { recursive: true });
    await page.screenshot({ path: 'test-results/windows-login.png' });
    await fs.writeFile('test-results/launch-check.txt', 'Windows packaged login and native child verified: outside owner bounds, minimize/maximize, shared isolated session, DOM input move/restore. Child host is test-intercepted; authenticated business flow and multi-monitor hardware not tested.\n');
    console.log('Packaged Windows login and renderer isolation verified.');
  } finally { await app.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
