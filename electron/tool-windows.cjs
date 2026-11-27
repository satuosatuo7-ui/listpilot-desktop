'use strict';
const { isOfficialUrl, webPreferences } = require('./policy.cjs');

function toolWindowRequest(url, frameName) {
  if (!isOfficialUrl(url)) return null;
  const parsed = new URL(url);
  let id;
  try { id = decodeURIComponent(parsed.hash.slice(1)); } catch { return null; }
  if (parsed.pathname !== '/desktop-window' || parsed.search || !/^\/[a-z0-9/_-]{0,120}$/.test(id)) return null;
  if (frameName !== `listpilot-tool-${encodeURIComponent(id)}`) return null;
  return { id, name: frameName };
}

function mainWindowOptions() {
  return {
    title: 'ListPilot AI', width: 1600, height: 900, minWidth: 960, minHeight: 640,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    // Native Windows controls remain; the official page supplies the gradient drag region.
    titleBarOverlay: { color: '#E9F0FE', symbolColor: '#263449', height: 40 },
  };
}

function toolWindowOptions() {
  return {
    title: 'ListPilot', width: 1100, height: 800, minWidth: 320, minHeight: 240,
    autoHideMenuBar: true, show: true, webPreferences: webPreferences(),
    // No parent ownership, always-on-top, preload, IPC or local execution bridge.
  };
}

module.exports = { toolWindowRequest, toolWindowOptions, mainWindowOptions };
