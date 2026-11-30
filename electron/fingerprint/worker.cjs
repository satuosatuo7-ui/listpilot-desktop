'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { app, BaseWindow, WebContentsView, ipcMain, session, dialog, shell } = require('electron');
const { FingerprintRepository } = require('./repository.cjs');
const { profilePath } = require('./paths.cjs');
const { validId } = require('./schema.cjs');
const { pipeName, readRuntime, writeRuntime } = require('./control.cjs');
const { configure, measure } = require('./proxy.cjs');
const { decrypt } = require('./vault.cjs');
function isFingerprintWorker(args) { return args.includes('--fingerprint-worker'); }
function privacySource(privacy) {
  return `(() => { const blocked = name => { throw new DOMException(name + ' 已被当前环境的隐私设置阻止', 'SecurityError'); };
    ${privacy.canvas === 'block_reads' ? `for (const name of ['toDataURL','toBlob']) if (HTMLCanvasElement.prototype[name]) HTMLCanvasElement.prototype[name] = function(){ blocked(name); }; if (globalThis.CanvasRenderingContext2D?.prototype?.getImageData) CanvasRenderingContext2D.prototype.getImageData = function(){ blocked('getImageData'); };` : ''}
    ${privacy.webgl === 'block_debug_info' ? `for (const type of [globalThis.WebGLRenderingContext,globalThis.WebGL2RenderingContext]) { if (!type) continue; const original=type.prototype.getParameter; type.prototype.getParameter=function(name){ const extension=this.getExtension('WEBGL_debug_renderer_info'); if (extension && (name===extension.UNMASKED_VENDOR_WEBGL||name===extension.UNMASKED_RENDERER_WEBGL)) blocked('WebGL调试信息'); return original.call(this,name); }; }` : ''}
  })();`;
}
function navigationUrl(value) {
  let raw = String(value || '').trim(); if (!raw) throw new Error('请输入网址');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`;
  const url = new URL(raw); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('只支持安全的网页地址');
  return url.toString();
}
async function startFingerprintWorker() {
  const root = process.env.LISTPILOT_FINGERPRINT_ROOT || '', id = process.env.LISTPILOT_FINGERPRINT_ID || '';
  if (!validId(id) || !/^[a-f0-9]{40}$/.test(path.basename(root)) || path.basename(path.dirname(root)) !== 'browser-environments') {
    dialog.showErrorBox('ListPilot 指纹浏览器', '浏览器环境启动参数无效'); app.quit(); return;
  }
  const profile = profilePath(root, id); fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  const debugStage = stage => { if (process.env.LISTPILOT_FINGERPRINT_DEBUG === '1') fs.writeFileSync(path.join(profile, 'worker-stage.txt'), stage); };
  debugStage('profile-ready');
  app.setName('ListPilot指纹浏览器'); app.setAppUserModelId('app.listpilot.desktop.fingerprint'); app.setPath('userData', profile);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  if (!(process.env.LISTPILOT_FINGERPRINT_TEST === '1' && process.platform === 'linux' && process.getuid?.() === 0)) app.enableSandbox();
  const repository = new FingerprintRepository(root); const row = repository.require(id); const environment = repository.fromRow(row);
  const storedProxy = repository.proxyFor(id); const proxyPassword = await decrypt(storedProxy.encryptedPassword);
  app.commandLine.appendSwitch('lang', environment.language);
  if (environment.privacy.webrtc === 'proxy_only') app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
  app.on('login', (event, _contents, _request, authInfo, callback) => {
    if (!authInfo.isProxy || authInfo.host !== storedProxy.proxy.host || authInfo.port !== storedProxy.proxy.port) return;
    event.preventDefault(); callback(storedProxy.proxy.username, proxyPassword);
  });
  debugStage('before-app-ready');
  await app.whenReady();
  debugStage('app-ready');
  const browserSession = session.defaultSession;
  await configure(browserSession, storedProxy.proxy);
  browserSession.webRequest.onBeforeSendHeaders((details, callback) => {
    details.requestHeaders['Accept-Language'] = environment.language;
    if (environment.uaMode === 'chromium') {
      const key = Object.keys(details.requestHeaders).find(name => name.toLowerCase() === 'user-agent');
      if (key) details.requestHeaders[key] = details.requestHeaders[key].replace(/\s+Electron\/\S+/g, '').replace(/\s+ListPilot\S*/g, '');
    }
    callback({ requestHeaders: details.requestHeaders });
  });
  if (environment.privacy.thirdPartyFonts === 'block') browserSession.webRequest.onBeforeRequest((details, callback) => {
    try { if (details.resourceType === 'font' && details.documentURL && new URL(details.documentURL).origin !== new URL(details.url).origin) return callback({ cancel: true }); } catch { /* unknown origins stay default */ }
    callback({});
  });
  const permissionChoice = (permission, details) => {
    const privacy = environment.privacy;
    if (permission === 'media') {
      const types = details.mediaTypes || ['video', 'audio']; const choices = types.map(type => type === 'video' ? privacy.camera : privacy.microphone);
      if (choices.includes('deny')) return 'deny'; if (choices.every(choice => choice === 'allow')) return 'allow'; return 'ask';
    }
    if (permission === 'geolocation') return privacy.geolocation;
    if (permission === 'notifications') return privacy.notifications;
    if (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write') return privacy.clipboard;
    return 'deny';
  };
  browserSession.setPermissionCheckHandler((_contents, permission, _origin, details) => permissionChoice(permission, details || {}) !== 'deny');
  browserSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const choice = permissionChoice(permission, details || {});
    if (choice !== 'ask') { callback(choice === 'allow'); return; }
    void dialog.showMessageBox({ type: 'question', title: '网站权限请求', message: `网站请求使用：${permission}`, detail: '只允许你信任的网站使用此权限。', buttons: ['允许一次', '拒绝'], defaultId: 1, cancelId: 1 }).then(result => callback(result.response === 0)).catch(() => callback(false));
  });
  browserSession.setDevicePermissionHandler(() => false);
  browserSession.on('will-download', (_event, item) => { item.setSaveDialogOptions({ title: '保存下载文件', defaultPath: item.getFilename() }); });

  const base = new BaseWindow({ title: `${environment.name} · ListPilot`, width: 1280, height: 800, minWidth: 640, minHeight: 480, show: true, backgroundColor: '#E9F0FE' });
  const toolbar = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, preload: path.join(__dirname, 'toolbar-preload.cjs'), session: session.fromPartition('listpilot-toolbar') } });
  const content = new WebContentsView({ webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, navigateOnDragDrop: false, session: browserSession } });
  base.contentView.addChildView(toolbar); base.contentView.addChildView(content);
  const layout = () => { const bounds = base.getContentBounds(); toolbar.setBounds({ x: 0, y: 0, width: bounds.width, height: 48 }); content.setBounds({ x: 0, y: 48, width: bounds.width, height: Math.max(0, bounds.height - 48) }); };
  base.on('resize', layout); layout();
  debugStage('views-created');
  await toolbar.webContents.loadFile(path.join(__dirname, 'toolbar.html'));
  debugStage('toolbar-loaded');
  const token = crypto.randomBytes(32).toString('hex'); let closing = false; let currentUrl = environment.homepage;
  const previous = readRuntime(root, id); let dataBytes = previous?.dataBytes || 0;
  const launchedAt = new Date().toISOString();
  const heartbeat = status => { try { writeRuntime(root, id, { token, status, currentUrl, lastLaunchedAt: launchedAt, dataBytes, message: status === 'running' ? '正在运行' : '正在关闭' }); } catch { /* runtime UI remains unavailable if disk is full */ } };
  const state = () => ({ name: environment.name, url: currentUrl.startsWith('file:') ? '隐私检测' : currentUrl, canBack: content.webContents.navigationHistory.canGoBack(), canForward: content.webContents.navigationHistory.canGoForward(), loading: content.webContents.isLoading() });
  const publish = () => { if (!toolbar.webContents.isDestroyed()) toolbar.webContents.send('fingerprint-toolbar-state', state()); heartbeat(closing ? 'stopped' : 'running'); };
  const load = value => { currentUrl = navigationUrl(value); return content.webContents.loadURL(currentUrl).catch(() => publish()); };
  const actions = {
    navigate: value => load(value), back: () => content.webContents.navigationHistory.goBack(), forward: () => content.webContents.navigationHistory.goForward(),
    reload: () => content.webContents.reload(), home: () => load(environment.homepage),
    privacy: () => { currentUrl = `file://${path.join(__dirname, 'privacy.html')}`; return content.webContents.loadFile(path.join(__dirname, 'privacy.html')); },
    close: () => base.close(), focus: () => { if (base.isMinimized()) base.restore(); base.show(); base.focus(); },
  };
  ipcMain.handle('fingerprint-toolbar', async (event, request) => {
    if (event.sender !== toolbar.webContents || !request || typeof request.action !== 'string') throw new Error('工具栏请求无效');
    if (request.action === 'navigate') return actions.navigate(request.url);
    if (!Object.hasOwn(actions, request.action)) throw new Error('工具栏操作不支持');
    return actions[request.action]();
  });
  for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading']) content.webContents.on(event, () => { currentUrl = content.webContents.getURL() || currentUrl; publish(); });
  content.webContents.on('page-title-updated', event => event.preventDefault());
  content.webContents.on('will-navigate', (event, url) => { if (!['http:', 'https:'].includes(new URL(url).protocol)) event.preventDefault(); });
  const popupPolicy = ({ url }) => {
    try { if (!['http:', 'https:'].includes(new URL(url).protocol)) return { action: 'deny' }; } catch { return { action: 'deny' }; }
    return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { session: browserSession, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false } } };
  };
  content.webContents.setWindowOpenHandler(popupPolicy);
  content.webContents.on('will-attach-webview', event => event.preventDefault());
  content.webContents.on('render-process-gone', async () => { const result = await dialog.showMessageBox({ type: 'warning', title: environment.name, message: '网页渲染异常，是否重新加载？', buttons: ['重新加载', '关闭环境'], defaultId: 0 }); if (result.response === 0) content.webContents.reload(); else base.close(); });
  const installContentPolicies = async contents => {
    try {
      const debuggerSession = contents.debugger; debuggerSession.attach('1.3');
      await debuggerSession.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: privacySource(environment.privacy) });
      await debuggerSession.sendCommand('Emulation.setTimezoneOverride', { timezoneId: environment.timezone });
      await debuggerSession.sendCommand('Emulation.setLocaleOverride', { locale: environment.locale });
      await debuggerSession.sendCommand('Emulation.setDeviceMetricsOverride', { width: environment.screenWidth, height: environment.screenHeight, deviceScaleFactor: environment.scale, mobile: false });
      if (environment.uaMode === 'chromium') await debuggerSession.sendCommand('Emulation.setUserAgentOverride', { userAgent: contents.getUserAgent().replace(/\s+Electron\/\S+/g, ''), acceptLanguage: environment.language });
      contents.setZoomFactor(environment.scale);
      return true;
    } catch { return false; }
  };
  content.webContents.on('did-create-window', child => {
    child.webContents.setWindowOpenHandler(popupPolicy);
    child.webContents.on('will-navigate', (event, url) => { if (!['http:', 'https:'].includes(new URL(url).protocol)) event.preventDefault(); });
    void installContentPolicies(child.webContents);
  });
  const policiesReady = await Promise.race([installContentPolicies(content.webContents), new Promise(resolve => setTimeout(() => resolve(false), 5000))]);
  if (!policiesReady && (environment.privacy.canvas !== 'default' || environment.privacy.webgl !== 'default')) throw new Error('当前系统无法完成隐私设置初始化');
  debugStage('policies-installed');
  const control = require('node:net').createServer(socket => {
    let buffer = '';
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8'); if (buffer.length > 16384) { socket.destroy(); return; } if (!buffer.includes('\n')) return;
      void (async () => {
        try {
          const request = JSON.parse(buffer.trim()); if (request.token !== token) throw new Error('本机控制验证失败');
          if (request.action === 'testProxy') {
            try { const result = await measure(browserSession); repository.saveProxyStatus(id, result); socket.end(JSON.stringify({ ok: true, result })); }
            catch (error) { const result = { status: 'error', ip: '', country: '', latencyMs: null, lastCheckedAt: new Date().toISOString(), message: error.message || '代理连接失败' }; repository.saveProxyStatus(id, result); socket.end(JSON.stringify({ ok: true, result })); }
            return;
          }
          if (!Object.hasOwn(actions, request.action)) throw new Error('本机控制操作不支持');
          const result = await actions[request.action](); socket.end(JSON.stringify({ ok: true, result: result || null }));
        } catch (error) { socket.end(JSON.stringify({ ok: false, error: error.message || '本机控制失败' })); }
      })();
    });
  });
  if (process.platform !== 'win32') { try { fs.rmSync(pipeName(root, id), { force: true }); } catch { /* stale socket */ } }
  control.listen(pipeName(root, id));
  const timer = setInterval(publish, 2000);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return; cleaned = true; closing = true; clearInterval(timer); control.close(); heartbeat('stopped');
    try { browserSession.flushStorageData(); void browserSession.cookies.flushStore(); } catch { /* retain on-disk data */ }
  };
  base.once('closed', () => { cleanup(); repository.close(); app.quit(); });
  app.on('window-all-closed', () => { if (!closing) base.close(); });
  app.on('before-quit', cleanup);
  publish(); await load(environment.homepage);
}
module.exports = { isFingerprintWorker, startFingerprintWorker, navigationUrl };
