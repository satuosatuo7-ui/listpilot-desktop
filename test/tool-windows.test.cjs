'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toolWindowRequest, toolWindowOptions, mainWindowOptions } = require('../electron/tool-windows.cjs');

test('main window opens at the requested wider default size', () => {
  const options = mainWindowOptions();
  assert.equal(options.width, 1600);
  assert.equal(options.height, 900);
  assert.equal(options.minWidth, 960);
  assert.equal(options.minHeight, 640);
  assert.equal(options.titleBarStyle, 'hidden');
  assert.equal(options.titleBarOverlay.height, 40);
  assert.equal(options.autoHideMenuBar, true);
});

test('only bounded named official tool hosts can create native windows', () => {
  assert.deepEqual(toolWindowRequest('https://linze.lovable.app/desktop-window#/orders', 'listpilot-tool-%2Forders'), { id: '/orders', name: 'listpilot-tool-%2Forders' });
  for (const url of ['https://evil.test/desktop-window#/orders', 'https://linze.lovable.app/auth#/orders', 'https://linze.lovable.app/desktop-window?token=secret#/orders', 'https://linze.lovable.app/desktop-window#/%', 'https://linze.lovable.app/desktop-window#/orders?secret=1', 'file:///desktop-window']) {
    assert.equal(toolWindowRequest(url, 'listpilot-tool-%2Forders'), null, url);
  }
  assert.equal(toolWindowRequest('https://linze.lovable.app/desktop-window#/orders', '_blank'), null);
});

test('native tools share persistent login but have no privileged system access', () => {
  const options = toolWindowOptions();
  assert.equal(options.minWidth, 320);
  assert.equal(options.minHeight, 240);
  assert.equal(options.webPreferences.partition, 'persist:listpilot-desktop');
  assert.equal(options.webPreferences.nodeIntegration, false);
  assert.equal(options.webPreferences.contextIsolation, true);
  assert.equal(options.webPreferences.sandbox, true);
  assert.equal(options.webPreferences.preload, undefined);
  assert.equal(options.parent, undefined);
  assert.equal(options.alwaysOnTop, undefined);
});
