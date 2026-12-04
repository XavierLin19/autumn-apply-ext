/* 统一测试与 manifest 校验入口：node tests/run-all.js */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'manifest.json');

console.log('=== 校验 manifest.json ===');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

function assertFile(rel) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) throw new Error('manifest 引用文件不存在：' + rel);
}

if (manifest.manifest_version !== 3) throw new Error('manifest_version 必须为 3');
Object.values(manifest.icons || {}).forEach(assertFile);
Object.values((manifest.action && manifest.action.default_icon) || {}).forEach(assertFile);
if (manifest.options_page) assertFile(manifest.options_page);
if (manifest.action && manifest.action.default_popup) assertFile(manifest.action.default_popup);
if (manifest.background && manifest.background.service_worker) assertFile(manifest.background.service_worker);
(manifest.content_scripts || []).forEach(function (cs) {
  (cs.js || []).forEach(assertFile);
});
if (Array.isArray(manifest.host_permissions) && manifest.host_permissions.indexOf('<all_urls>') >= 0) {
  throw new Error('host_permissions 不应包含全局 <all_urls>');
}
console.log('pass  manifest.json 结构、图标、引用文件与最小权限校验通过');

const testFiles = fs.readdirSync(__dirname)
  .filter(function (f) { return /^unit-.*\.test\.js$/.test(f); })
  .sort();

for (const file of testFiles) {
  console.log('\n=== ' + file + ' ===');
  execFileSync(process.execPath, [path.join(__dirname, file)], { stdio: 'inherit' });
}

console.log('\n全部 ' + testFiles.length + ' 套单元测试与 manifest 校验通过！');
