'use strict';
const path = require('node:path');
const { validId } = require('./schema.cjs');
function ownerRoot(userData, ownerHash) {
  if (!/^[a-f0-9]{40}$/.test(ownerHash)) throw new Error('本机账号目录不正确');
  return path.join(userData, 'browser-environments', ownerHash);
}
function profilePath(root, id) {
  if (!validId(id)) throw new Error('环境编号不正确');
  const base = path.resolve(root, 'profiles');
  const result = path.resolve(base, id);
  if (!result.startsWith(base + path.sep)) throw new Error('环境目录不安全');
  return result;
}
function runtimePath(root, id) { return path.join(profilePath(root, id), 'runtime.json'); }
function removePath(root, id) { return profilePath(root, id); }
module.exports = { ownerRoot, profilePath, runtimePath, removePath };
