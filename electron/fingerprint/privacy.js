'use strict';
const results = document.getElementById('results');
const card = (title, value) => { const section = document.createElement('section'); const heading = document.createElement('h2'); heading.textContent = title; const pre = document.createElement('pre'); pre.textContent = value; section.append(heading, pre); return section; };
async function webrtc() {
  return new Promise(resolve => {
    const found = new Set();
    try {
      const peer = new RTCPeerConnection({ iceServers: [] }); peer.createDataChannel('privacy-check');
      peer.onicecandidate = event => { if (event.candidate?.candidate) found.add(event.candidate.candidate); };
      peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') { peer.close(); resolve(found.size ? [...found].join('\n') : '未发现公开候选地址'); } };
      void peer.createOffer().then(offer => peer.setLocalDescription(offer));
      setTimeout(() => { peer.close(); resolve(found.size ? [...found].join('\n') : '未发现候选地址（可能被隐私设置限制）'); }, 4000);
    } catch (error) { resolve(`不可用：${error.message}`); }
  });
}
async function run() {
  results.replaceChildren();
  let canvas = '不可用', webgl = '不可用';
  try { const c = document.createElement('canvas'); c.width = 240; c.height = 60; const ctx = c.getContext('2d'); ctx.textBaseline = 'top'; ctx.font = '16px Arial'; ctx.fillStyle = '#246'; ctx.fillRect(0, 0, 240, 60); ctx.fillStyle = '#fff'; ctx.fillText('ListPilot 隐私检测', 4, 4); const data = c.toDataURL(); let hash = 0; for (let i = 0; i < data.length; i++) hash = ((hash << 5) - hash + data.charCodeAt(i)) | 0; canvas = `可读取；本地样本哈希：${hash}`; } catch (error) { canvas = `读取被限制：${error.message}`; }
  try { const gl = document.createElement('canvas').getContext('webgl'); if (!gl) webgl = 'WebGL 不可用'; else { const extension = gl.getExtension('WEBGL_debug_renderer_info'); webgl = `供应商：${gl.getParameter(gl.VENDOR)}\n渲染器：${gl.getParameter(gl.RENDERER)}\n版本：${gl.getParameter(gl.VERSION)}`; if (extension) webgl += `\n调试供应商：${gl.getParameter(extension.UNMASKED_VENDOR_WEBGL)}\n调试渲染器：${gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)}`; } } catch (error) { webgl = `信息被限制：${error.message}`; }
  const permissions = [];
  for (const name of ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read']) { try { const result = await navigator.permissions.query({ name }); permissions.push(`${name}: ${result.state}`); } catch { permissions.push(`${name}: 不支持查询`); } }
  results.append(
    card('User-Agent', navigator.userAgent),
    card('语言与地区', `navigator.language: ${navigator.language}\nnavigator.languages: ${navigator.languages.join(', ')}\nIntl locale: ${Intl.DateTimeFormat().resolvedOptions().locale}`),
    card('时区', `${Intl.DateTimeFormat().resolvedOptions().timeZone}\n当前时间：${new Date().toString()}`),
    card('屏幕与缩放', `screen: ${screen.width} × ${screen.height}\navailable: ${screen.availWidth} × ${screen.availHeight}\nviewport: ${innerWidth} × ${innerHeight}\ndevicePixelRatio: ${devicePixelRatio}`),
    card('Canvas 信息', canvas), card('WebGL 信息', webgl), card('网站权限', permissions.join('\n')), card('WebRTC 候选信息', await webrtc()),
  );
}
document.getElementById('run').addEventListener('click', () => void run()); void run();
