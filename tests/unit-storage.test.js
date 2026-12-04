/* 站点记忆单测：node tests/unit-storage.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// 用内存版 chrome.storage.local 顶替扩展 API
const bucket = {};
const ctx = {
  console,
  chrome: {
    storage: {
      local: {
        get: function (keys, cb) {
          const arr = Array.isArray(keys) ? keys : [keys];
          const out = {};
          arr.forEach(function (k) { if (bucket[k] !== undefined) out[k] = bucket[k]; });
          cb(out);
        },
        set: function (obj, cb) {
          Object.keys(obj).forEach(function (k) { bucket[k] = obj[k]; });
          cb && cb();
        },
        remove: function (key, cb) {
          delete bucket[key];
          cb && cb();
        }
      }
    }
  }
};
ctx.globalThis = ctx;
vm.createContext(ctx);

['../src/shared/normalize.js', '../src/shared/dict.js', '../src/shared/schema.js', '../src/shared/storage.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const storage = ctx.WB.storage;
const cases = [];

function t(name, fn) { cases.push([name, fn]); }

t('记住选项文本后能读回', function () {
  return storage.memorizeValue('a.com', 'fp1', '无党派群众人士', '群众').then(function () {
    return storage.rememberedOption('a.com', 'fp1', '群众');
  }).then(function (opt) { return opt === '无党派群众人士'; });
});

t('档案值变了则旧记忆作废（防止用过期的选项）', function () {
  return storage.memorizeValue('a.com', 'fp2', '共青团员', '群众').then(function () {
    return storage.rememberedOption('a.com', 'fp2', '中共党员');
  }).then(function (opt) { return opt === ''; });
});

t('没有记忆时返回空串', function () {
  return storage.rememberedOption('a.com', 'nope', 'x').then(function (opt) { return opt === ''; });
});

t('记忆值不影响原有字段映射记忆', function () {
  return storage.memorize('a.com', 'fp3', 'basics.nation', 'basics').then(function () {
    return storage.memorizeValue('a.com', 'fp3', '汉族', '汉族');
  }).then(function () {
    return storage.getMemory('a.com');
  }).then(function (mem) {
    return mem.fp3.path === 'basics.nation' && mem.fp3.option === '汉族';
  });
});

let failed = 0;
(async function () {
  for (const c of cases) {
    let ok = false;
    try { ok = await c[1](); } catch (e) { ok = false; console.log('  ERROR', e.message); }
    if (!ok) failed += 1;
    console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
  }
  console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})();
