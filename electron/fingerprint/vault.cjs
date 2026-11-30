'use strict';
const { safeStorage } = require('electron');
async function available() {
  return process.platform === 'win32' && await safeStorage.isAsyncEncryptionAvailable();
}
async function encrypt(value) {
  if (!value) return '';
  if (!await available()) throw new Error('Windows 安全存储不可用，代理密码未保存');
  return (await safeStorage.encryptStringAsync(value)).toString('base64');
}
async function decrypt(value) {
  if (!value) return '';
  if (!await available()) throw new Error('Windows 安全存储不可用，无法读取代理密码');
  return safeStorage.decryptStringAsync(Buffer.from(value, 'base64'));
}
module.exports = { encrypt, decrypt, available };
