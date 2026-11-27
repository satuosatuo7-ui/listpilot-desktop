'use strict';
const { app, dialog } = require('electron');
const { updateFeed } = require('./config.cjs');

// Desktop executable updates come only from the configured GitHub Releases feed.
// The user confirms both download and restart; failures never block the website.
let updater;
let busy = false;

function feedReady() {
  return Boolean(app.isPackaged && updateFeed && /^[A-Za-z0-9-]{1,39}$/.test(updateFeed.owner) && /^[A-Za-z0-9._-]{1,100}$/.test(updateFeed.repo));
}

function getUpdater() {
  if (updater) return updater;
  ({ autoUpdater: updater } = require('electron-updater'));
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.setFeedURL({ provider: 'github', owner: updateFeed.owner, repo: updateFeed.repo, releaseType: 'release' });
  return updater;
}

async function checkForClientUpdate(parent, manual = false, downloadConfirmed = false) {
  if (!feedReady()) {
    if (manual) await dialog.showMessageBox(parent, { type: 'info', title: '检查更新', message: `当前版本：${app.getVersion()}`, detail: '此版本未配置自动更新，请下载新安装包覆盖安装。' });
    return;
  }
  if (busy) {
    if (manual) await dialog.showMessageBox(parent, { type: 'info', title: '检查更新', message: '更新检查或下载正在进行，请稍候。' });
    return;
  }
  busy = true;
  try {
    const u = getUpdater();
    const result = await u.checkForUpdates();
    const next = result?.updateInfo?.version;
    if (!result?.isUpdateAvailable || !next) {
      if (manual) await dialog.showMessageBox(parent, { type: 'info', title: '检查更新', message: `已是最新版本（${app.getVersion()}）` });
      return;
    }
    if (!downloadConfirmed) {
      const ask = await dialog.showMessageBox(parent, {
        type: 'info', title: '发现新版本', message: `发现新版本 ${next}，是否现在下载？`,
        detail: `当前版本：${app.getVersion()}。下载完成后会再询问是否重启安装，登录状态会保留。`,
        buttons: ['下载更新', '以后再说'], defaultId: 0, cancelId: 1,
      });
      if (ask.response !== 0) return;
    }
    parent.setProgressBar(2);
    const onProgress = (p) => { if (!parent.isDestroyed()) parent.setProgressBar(Math.min(1, (p.percent || 0) / 100)); };
    u.on('download-progress', onProgress);
    try { await u.downloadUpdate(); }
    finally {
      u.removeListener('download-progress', onProgress);
      if (!parent.isDestroyed()) parent.setProgressBar(-1);
    }
    const install = await dialog.showMessageBox(parent, {
      type: 'info', title: '更新已下载', message: `新版本 ${next} 已下载完成`,
      detail: '点击“立即重启”关闭软件并安装新版本；也可以稍后在菜单“检查更新”中安装。',
      buttons: ['立即重启', '稍后'], defaultId: 0, cancelId: 1,
    });
    if (install.response === 0) setImmediate(() => u.quitAndInstall(false, true));
  } catch {
    if (!parent.isDestroyed()) parent.setProgressBar(-1);
    if (manual && !parent.isDestroyed()) await dialog.showMessageBox(parent, { type: 'warning', title: '检查更新', message: '暂时无法检查更新，请检查网络后重试。' });
  } finally {
    busy = false;
  }
}

module.exports = { checkForClientUpdate, feedReady };
