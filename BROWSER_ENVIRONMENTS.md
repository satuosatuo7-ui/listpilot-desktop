# ListPilot AI 指纹浏览器（Windows 1.0.8）

## 文件结构

- `electron/fingerprint/ipc.cjs`：仅官网 `/fingerprint-browser` 主框架可用的受限操作入口。
- `preload.cjs`：固定方法白名单；不暴露原始 IPC、Node、文件系统或 shell。
- `auth.cjs`：通过官网验证当前账号令牌；令牌只在内存中使用，账号目录使用不可逆哈希。
- `repository.cjs`：每账号 SQLite 配置库；`node:sqlite` 无额外原生依赖。
- `vault.cjs`：Windows DPAPI（Electron safeStorage）代理密码加密；不支持时拒绝明文回退。
- `runtime.cjs` / `control.cjs`：独立子进程、真实心跳、重复启动防护、关闭与状态恢复。
- `worker.cjs`：每环境独立 Chromium 用户数据目录、1280×800 窗口、导航、上传下载、权限与隐私控制。
- `toolbar.*`：环境名、当前网址、返回、前进、刷新、主页、地址栏、隐私检测和关闭。
- `privacy.*`：本地 WebRTC、Canvas、WebGL、User-Agent、时区、语言、屏幕和权限检测，不上传结果。
- `build/uninstall-browser-data.nsh`：卸载时询问是否删除浏览器环境数据，默认保留；升级始终保留。

## 网站与云端结构

- 网站页面：`src/routes/_authenticated/fingerprint-browser.tsx` + `src/components/fingerprint-browser-page.tsx`。
- 配置规则：`src/lib/fingerprint-browser.ts`；桌面桥类型：`src/lib/fingerprint-desktop.ts`；页面通过 `store.ts` 调用云端函数。
- 云端函数：`src/lib/fingerprint-browser.functions.ts`；身份仅来自登录中间件。
- 桌面身份验证：`POST /api/public/fingerprint-browser/verify`，只验证调用者自己的令牌并返回该用户 ID 与过期时间，不返回其他账号资料。
- `fingerprint_browser_environments`：`user_id`、`slot`(1–10)、`name`、`note`、`language`、`timezone`、`locale`、屏幕宽高、`scale`、`homepage`、`ua_mode`、`privacy`。每用户 + slot 唯一，owner RLS 隔离。
- `fingerprint_browser_accounts`：每用户一条默认初始化标记，防止删除的环境被自动重建。
- `ensure_fingerprint_browser_defaults()`：仅 authenticated / service_role 可执行，在账号首次打开功能时创建环境001至环境010。

## 数据位置

`%APPDATA%/ListPilot AI/browser-environments/<账号哈希>/`

- `environments.sqlite`：环境配置、代理密文和代理检测结果。
- `profiles/<环境 UUID>/`：该环境独立 Chromium 数据、Cookie、LocalStorage、缓存与本地控制心跳。

云端仅保存基础环境配置。密码、Cookie、历史、完整浏览器目录和当前网址不上传。配置导出不含密码、Cookie、认证数据或浏览历史。云端同步是非破坏性合入：不会自动删除本地代理密文或正在运行的环境，只有用户明确确认删除后才分别删除云端配置和本地记录；本地数据是否删除由用户另行选择。

## 安全边界

普通网页和已有独立工具窗口没有本地桥接。管理接口验证精确官网来源、主框架、当前账号和令牌有效期；用户 ID 来自官网验证结果，不接受页面自报。每个环境最多一个工作进程，第一版最多10个环境。代理在首次导航前应用，失败不自动直连。

## 构建

在 Windows / GitHub Actions Node 22：

```sh
npm ci
npm test
npm run dist:win
npm run smoke:win
```

标签构建使用 `npm run release:win`，继续由 electron-updater 提供用户确认的软件内下载与重启安装。不得覆盖旧 Release。

## 已执行的真实测试

- 网页当前账号：默认10个环境读取成功；环境001改名保存、刷新读取成功，随后恢复原名；身份验证接口返回当前用户和有效期；无页面运行错误。
- 未登录身份验证：返回401，不能取得账号身份。
- Linux 沙箱真实进程：3个独立 Chromium 子进程同时运行、3个不同用户数据目录；结束管理进程后3个环境仍在运行；新管理进程准确恢复3个运行状态；关闭环境001后环境002/003继续运行。
- 该 Linux 测试因 root 容器使用专用 `no-sandbox` / `disable-gpu` 参数；正式 Windows 仍启用 sandbox。它不是 Windows DPAPI、安装器或网站登录持久性的替代验收。
- 自动规则：网页16项、桌面25项通过；包含10环境上限、脱敏备份、代理密码不随主机变更、代理会话选择、路径限制、账号验证、IPC来源和旧窗口安全策略。

## 验证边界

自动规则测试与 Windows packaged smoke 是不同层级。多环境登录恢复、跨环境 Cookie/LocalStorage 隔离、真实代理出口、DPAPI、卸载/重装保留数据必须在 Windows 验收报告中单独记录；未执行的项目不得写成已通过。
