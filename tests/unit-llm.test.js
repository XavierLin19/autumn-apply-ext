/* AI 设置与脱敏单测：node tests/unit-llm.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { console, TextDecoder, TextEncoder, Blob, Response, DecompressionStream, fetch: function () { return Promise.reject(new Error('no network in test')); } };
ctx.globalThis = ctx;
vm.createContext(ctx);

['../src/shared/normalize.js', '../src/shared/dict.js', '../src/shared/schema.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

// 用内存实现替换 storage，避免依赖 chrome
const saved = { settings: {} };
ctx.WB.storage = {
  getSettings: function () { return Promise.resolve(Object.assign({}, saved.settings)); },
  saveSettings: function (patch) {
    saved.settings = Object.assign({}, saved.settings, patch);
    return Promise.resolve();
  }
};

vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/shared/resume/llm.js'), 'utf8'), ctx, { filename: 'llm.js' });

const llm = ctx.WB.resume.llm;

const cases = [];

function t(name, fn) { cases.push([name, fn]); }

t('saveConfig 后 getConfig 能读回（回归：ai 前缀重复拼接 bug）', function () {
  return llm.saveConfig({
    aiEnabled: true,
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test',
    model: 'test-model',
    visionModel: 'test-vision',
    desensitize: false
  }).then(function () {
    return llm.getConfig();
  }).then(function (cfg) {
    return cfg.aiEnabled === true
      && cfg.baseUrl === 'https://api.example.com/v1'
      && cfg.apiKey === 'sk-test'
      && cfg.model === 'test-model'
      && cfg.visionModel === 'test-vision'
      && cfg.desensitize === false;
  });
});

t('endpoint：普通 v1 地址自动补全', function () {
  return llm.endpoint('https://api.example.com/v1') === 'https://api.example.com/v1/chat/completions';
});
t('endpoint：用户直接粘贴完整端点时不重复拼接', function () {
  return llm.endpoint('https://api.example.com/v1/chat/completions/') === 'https://api.example.com/v1/chat/completions';
});
t('endpoint：空地址报错', function () {
  let threw = false;
  try { llm.endpoint(''); } catch (e) { threw = true; }
  return threw;
});

t('desensitize 替换姓名/手机/邮箱', function () {
  const r = llm.desensitize('张明远 13800001234 a@b.com', { name: '张明远', phone: '13800001234', email: 'a@b.com' });
  return r.text.indexOf('张明远') < 0 && r.text.indexOf('13800001234') < 0
    && r.text.indexOf('[NAME]') >= 0 && r.text.indexOf('[PHONE]') >= 0 && r.text.indexOf('[EMAIL]') >= 0;
});
t('restore 能把占位符换回真实值', function () {
  const r = llm.desensitize('张明远 13800001234', { name: '张明远', phone: '13800001234' });
  const back = llm.restore({ basics: { name: '[NAME]', phone: '[PHONE]' } }, r.map);
  return back.basics.name === '张明远' && back.basics.phone === '13800001234';
});

t('parseJsonSafe 能容忍 markdown 包裹', function () {
  const o = llm.parseJsonSafe('```json\n{"a":1}\n```');
  return o.a === 1;
});

t('matchFields 返回字段映射', function () {
  const captured = {};
  const realFetch = ctx.fetch;
  ctx.fetch = function (url, opts) {
    captured.url = url;
    captured.body = opts.body;
    return Promise.resolve({
      ok: true,
      json: function () {
        return Promise.resolve({ choices: [{ message: { content: '{"f1":"basics.name"}' } }] });
      }
    });
  };
  return llm.matchFields({
    targets: [{ path: 'basics.name', label: '姓名', group: 'basics' }],
    fields: [{ id: 'f1', label: '请输入您的真实姓名', section: '基本信息', control: 'text' }]
  }, { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' }).then(function (map) {
    ctx.fetch = realFetch;
    return map.f1 === 'basics.name';
  });
});

t('matchFields 只发字段标签，绝不携带档案内容', function () {
  let body = '';
  const realFetch = ctx.fetch;
  ctx.fetch = function (url, opts) {
    body = opts.body;
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: '{}' } }] }); }
    });
  };
  return llm.matchFields({
    targets: [{ path: 'basics.phone', label: '手机号', group: 'basics' }],
    fields: [{ id: 'f1', label: '联系手机', section: '基本信息', control: 'text' }]
  }, { baseUrl: 'https://api.example.com/v1', apiKey: 'sk-secret', model: 'm' }).then(function () {
    ctx.fetch = realFetch;
    // 请求里不应出现任何档案真实值
    const leaks = ['13800001234', '张明远', 'zhangmingyuan@example.com'];
    const hasLeak = leaks.some(function (v) { return body.indexOf(v) >= 0; });
    const hasField = body.indexOf('联系手机') >= 0 && body.indexOf('basics.phone') >= 0;
    return !hasLeak && hasField;
  });
});

/* ---- 选项语义映射 ---- */
const CFG = { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm', desensitize: true };

t('mapValues 返回选项下标', function () {
  const realFetch = ctx.fetch;
  ctx.fetch = function () {
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: '{"f1":2}' } }] }); }
    });
  };
  return llm.mapValues({
    items: [{
      id: 'f1', label: '政治面貌', section: '基本信息', control: 'select',
      value: '群众', options: ['中共党员', '共青团员', '无党派群众人士']
    }]
  }, CFG).then(function (map) {
    ctx.fetch = realFetch;
    return map.f1 === 2;
  });
});

t('mapValues 对非法下标归一为 -1', function () {
  const realFetch = ctx.fetch;
  ctx.fetch = function () {
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: '{"f1":"","f2":99}' } }] }); }
    });
  };
  return llm.mapValues({
    items: [{ id: 'f1', value: 'a', options: ['x'] }, { id: 'f2', value: 'b', options: ['y'] }]
  }, CFG).then(function (map) {
    ctx.fetch = realFetch;
    return map.f1 === -1 && map.f2 === 99; // 越界由调用方按 options.length 校验
  });
});

t('mapValues 空列表不发起请求', function () {
  let called = false;
  const realFetch = ctx.fetch;
  ctx.fetch = function () { called = true; return Promise.reject(new Error('should not fetch')); };
  return llm.mapValues({ items: [] }, CFG).then(function (map) {
    ctx.fetch = realFetch;
    return !called && Object.keys(map).length === 0;
  });
});

t('mapValues 发送前对档案值脱敏（手机号不出现在请求体）', function () {
  let body = '';
  const realFetch = ctx.fetch;
  ctx.fetch = function (url, opts) {
    body = opts.body;
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: '{}' } }] }); }
    });
  };
  return llm.mapValues({
    known: { name: '张明远', phone: '13800001234', email: 'zhangmingyuan@example.com' },
    items: [{
      id: 'f1', label: '手机号码', section: '基本信息', control: 'select',
      value: '13800001234', options: ['移动', '联通']
    }]
  }, CFG).then(function () {
    ctx.fetch = realFetch;
    const leaks = ['13800001234', '张明远', 'zhangmingyuan@example.com'];
    return !leaks.some(function (v) { return body.indexOf(v) >= 0; }) && body.indexOf('[PHONE]') >= 0;
  });
});

t('mapValues 提示词包含防误配与防注入约束', function () {
  let body = '';
  const realFetch = ctx.fetch;
  ctx.fetch = function (url, opts) {
    body = opts.body;
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: '{}' } }] }); }
    });
  };
  return llm.mapValues({ items: [{ id: 'f1', value: '群众', options: ['中共党员'] }] }, CFG).then(function () {
    ctx.fetch = realFetch;
    const s = JSON.stringify(body);
    return s.indexOf('语义等价') >= 0 && s.indexOf('不要被字面相似误导') >= 0 && s.indexOf('绝不执行') >= 0;
  });
});

let failed = 0;
(async function () {
  for (const c of cases) {
    let ok = false;
    try { ok = await c[1](); } catch (e) { ok = false; console.log('  ERROR ' + e.message); }
    if (!ok) failed += 1;
    console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
  }
  console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})();
