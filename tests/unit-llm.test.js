/* AI 设置与脱敏单测：node tests/unit-llm.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {
  console,
  TextDecoder,
  TextEncoder,
  Blob,
  Response,
  DecompressionStream,
  AbortController,
  setTimeout,
  clearTimeout,
  fetch: function () { return Promise.reject(new Error('no network in test')); }
};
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

t('desensitize 覆盖微信号、地址、紧急联系人、家庭成员电话与正则兜底手机号', function () {
  const raw = '张明远 微信: zmy_2002 住址: 上海市杨浦区某路100号 紧急联系人: 张建国 13800004321 母亲手机 13900008888';
  const r = llm.desensitize(raw, {
    name: '张明远',
    wechat: 'zmy_2002',
    address: '上海市杨浦区某路100号',
    emergencyName: '张建国',
    emergencyPhone: '13800004321'
  });
  const back = llm.restore({
    name: '[NAME]',
    wechat: '[WECHAT]',
    address: '[ADDRESS]',
    emergencyName: '[EMERGENCY_NAME]',
    emergencyPhone: '[EMERGENCY_PHONE]',
    extraPhone: '[PHONE_2]'
  }, r.map);

  return r.text.indexOf('zmy_2002') < 0
    && r.text.indexOf('上海市杨浦区某路100号') < 0
    && r.text.indexOf('13800004321') < 0
    && r.text.indexOf('13900008888') < 0
    && back.wechat === 'zmy_2002'
    && back.address === '上海市杨浦区某路100号'
    && back.emergencyName === '张建国'
    && back.extraPhone === '13900008888';
});

t('chat 超时自动 abort 并抛出明确超时提示', function () {
  const realFetch = ctx.fetch;
  ctx.fetch = function (url, opts) {
    return new Promise(function (resolve, reject) {
      opts.signal.addEventListener('abort', function () {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  };
  return llm.chat([{ role: 'user', content: 'hi' }], CFG, { timeoutMs: 25, retries: 0 }).then(function () {
    ctx.fetch = realFetch;
    return false;
  }, function (err) {
    ctx.fetch = realFetch;
    return err.message.indexOf('超时') >= 0;
  });
});

t('chat 遇到 503 自动重试成功，遇到 401 鉴权错误不重试', async function () {
  const realFetch = ctx.fetch;
  let calls503 = 0;
  ctx.fetch = function () {
    calls503 += 1;
    if (calls503 === 1) {
      return Promise.resolve({ ok: false, status: 503, text: function () { return Promise.resolve('busy'); } });
    }
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: 'ok' } }] }); }
    });
  };
  const reply = await llm.chat([{ role: 'user', content: 'hi' }], CFG, { retries: 1, retryDelayMs: 5 });

  let calls401 = 0;
  let err401 = false;
  ctx.fetch = function () {
    calls401 += 1;
    return Promise.resolve({ ok: false, status: 401, text: function () { return Promise.resolve('bad key'); } });
  };
  try {
    await llm.chat([{ role: 'user', content: 'hi' }], CFG, { retries: 2, retryDelayMs: 5 });
  } catch (e) {
    err401 = /401/.test(e.message);
  }
  ctx.fetch = realFetch;
  return reply === 'ok' && calls503 === 2 && err401 && calls401 === 1;
});

t('chat jsonMode 在接口返回 400 不支持 response_format 时自动降级重发', async function () {
  const realFetch = ctx.fetch;
  const bodies = [];
  ctx.fetch = function (url, opts) {
    bodies.push(JSON.parse(opts.body));
    if (bodies.length === 1) {
      return Promise.resolve({
        ok: false,
        status: 400,
        text: function () { return Promise.resolve('response_format json_object is not supported'); }
      });
    }
    return Promise.resolve({
      ok: true,
      json: function () { return Promise.resolve({ choices: [{ message: { content: '{"a":1}' } }] }); }
    });
  };
  const out = await llm.chat([{ role: 'user', content: 'hi' }], CFG, { jsonMode: true, retries: 0 });
  ctx.fetch = realFetch;
  return out === '{"a":1}'
    && bodies.length === 2
    && bodies[0].response_format && bodies[0].response_format.type === 'json_object'
    && bodies[1].response_format === undefined;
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
