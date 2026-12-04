/* 站点记忆单测：node tests/unit-storage.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// 用异步内存版 chrome.storage.local 顶替扩展 API（模拟真实异步时序以检验并发锁）
const bucket = {};
const ctx = {
  console,
  setTimeout,
  chrome: {
    storage: {
      local: {
        get: function (keys, cb) {
          const arr = Array.isArray(keys) ? keys : [keys];
          const out = {};
          arr.forEach(function (k) { if (bucket[k] !== undefined) out[k] = JSON.parse(JSON.stringify(bucket[k])); });
          setTimeout(function () { cb(out); }, 4);
        },
        set: function (obj, cb) {
          setTimeout(function () {
            Object.keys(obj).forEach(function (k) { bucket[k] = JSON.parse(JSON.stringify(obj[k])); });
            cb && cb();
          }, 4);
        },
        remove: function (key, cb) {
          setTimeout(function () {
            delete bucket[key];
            cb && cb();
          }, 4);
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

t('先记选项再 memorize 字段映射，不覆盖已有 option/optValue', function () {
  return storage.memorizeValue('a.com', 'fp4', '大学本科（统招）', '本科').then(function () {
    return storage.memorize('a.com', 'fp4', 'education.degree', 'education');
  }).then(function () {
    return storage.getMemory('a.com');
  }).then(function (mem) {
    return mem.fp4.path === 'education.degree'
      && mem.fp4.option === '大学本科（统招）'
      && mem.fp4.optValue === '本科';
  });
});

t('memorizeBatch 批量写入多个字段且保留已有属性', function () {
  return storage.memorizeValue('b.com', 'fpA', '中共党员', '党员').then(function () {
    return storage.memorizeBatch('b.com', [
      { fingerprint: 'fpA', path: 'basics.politicalStatus', sectionGroup: 'basics' },
      { fingerprint: 'fpB', path: 'basics.name', sectionGroup: 'basics' }
    ]);
  }).then(function () {
    return storage.getMemory('b.com');
  }).then(function (mem) {
    return mem.fpA.path === 'basics.politicalStatus'
      && mem.fpA.option === '中共党员'
      && mem.fpB.path === 'basics.name';
  });
});

t('同站并发 memorize 与 memorizeValue 不丢失任何一条写入', function () {
  return Promise.all([
    storage.memorize('race.com', 'fp1', 'basics.name', 'basics'),
    storage.memorize('race.com', 'fp2', 'basics.phone', 'basics'),
    storage.memorizeValue('race.com', 'fp1', '张明远', '张明远'),
    storage.memorize('race.com', 'fp3', 'basics.email', 'basics')
  ]).then(function () {
    return storage.getMemory('race.com');
  }).then(function (mem) {
    return mem.fp1 && mem.fp1.path === 'basics.name' && mem.fp1.option === '张明远'
      && mem.fp2 && mem.fp2.path === 'basics.phone'
      && mem.fp3 && mem.fp3.path === 'basics.email';
  });
});

t('importAll 导入旧版备份时自动补齐新增字段默认值', function () {
  return storage.importAll({
    active: 'old1',
    profiles: [{
      id: 'old1',
      label: '旧版档案',
      basics: { name: '李雷' },
      education: [{ school: '清华大学', degree: '硕士' }]
    }]
  }).then(function () {
    return storage.getProfile('old1');
  }).then(function (p) {
    return p.basics.name === '李雷'
      && p.basics.gradYear === ''
      && p.skills.cet4 === ''
      && p.education[0].school === '清华大学'
      && p.education[0].college === '';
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
