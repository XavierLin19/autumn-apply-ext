/* 内容脚本编排单测：待确认跳过、并发/合并站点记忆、单填确认、手动改绑与记值 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const bucket = {};
let scannedNodes = [];
const listeners = [];

function makeControl(opts) {
  opts = opts || {};
  const attrs = Object.assign({}, opts.attrs || {});
  const el = {
    nodeType: 1,
    tagName: (opts.tagName || 'INPUT').toUpperCase(),
    type: opts.type || 'text',
    id: attrs.id || '',
    value: opts.value || '',
    disabled: false,
    hidden: false,
    readOnly: false,
    style: {},
    options: opts.options || [],
    selectedIndex: opts.selectedIndex !== undefined ? opts.selectedIndex : -1,
    parentElement: opts.parentElement || null,
    parentNode: null,
    previousElementSibling: null,
    children: [],
    getAttribute: function (k) { return attrs[k] !== undefined ? attrs[k] : null; },
    setAttribute: function (k, v) { attrs[k] = v; },
    removeAttribute: function (k) { delete attrs[k]; },
    closest: function () { return null; },
    getClientRects: function () { return [{ width: 100, height: 24 }]; },
    getBoundingClientRect: function () { return { width: 100, height: 24 }; },
    querySelectorAll: function () { return []; },
    querySelector: function () { return null; },
    dispatchEvent: function () {}
  };
  return el;
}

const ctx = {
  console,
  setTimeout,
  location: { host: 'jobs.example.com', href: 'https://jobs.example.com/apply' },
  HTMLInputElement: { prototype: {} },
  HTMLTextAreaElement: { prototype: {} },
  HTMLSelectElement: { prototype: {} },
  Event: function (type, opts) { this.type = type; this.bubbles = !!(opts && opts.bubbles); },
  getComputedStyle: function () { return { display: 'block', visibility: 'visible' }; },
  document: {
    body: {
      querySelectorAll: function (sel) {
        if (sel.indexOf('input') >= 0) return scannedNodes;
        return [];
      }
    },
    querySelectorAll: function () { return []; },
    querySelector: function () { return null; },
    getElementById: function () { return null; }
  },
  chrome: {
    storage: {
      local: {
        get: function (keys, cb) {
          const arr = Array.isArray(keys) ? keys : [keys];
          const out = {};
          arr.forEach(function (k) { if (bucket[k] !== undefined) out[k] = JSON.parse(JSON.stringify(bucket[k])); });
          setTimeout(function () { cb(out); }, 2);
        },
        set: function (obj, cb) {
          setTimeout(function () {
            Object.keys(obj).forEach(function (k) { bucket[k] = JSON.parse(JSON.stringify(obj[k])); });
            cb && cb();
          }, 2);
        },
        remove: function (key, cb) {
          setTimeout(function () { delete bucket[key]; cb && cb(); }, 2);
        }
      }
    },
    runtime: {
      onMessage: { addListener: function (fn) { listeners.push(fn); } },
      sendMessage: function (msg, cb) { cb && cb({ ok: false }); }
    }
  }
};
ctx.globalThis = ctx;
vm.createContext(ctx);

[
  '../src/shared/normalize.js',
  '../src/shared/dict.js',
  '../src/shared/schema.js',
  '../src/shared/storage.js',
  '../src/shared/matcher.js',
  '../src/content/scanner.js',
  '../src/content/filler.js',
  '../src/content/overlay.js',
  '../src/content/index.js'
].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const WB = ctx.WB;

function sendMsg(msg) {
  return new Promise(function (resolve) {
    WB.content.handle(msg, resolve);
  });
}

function resetBucket() {
  Object.keys(bucket).forEach(function (k) { delete bucket[k]; });
}

const cases = [];
function t(name, fn) { cases.push([name, fn]); }

t('doFill 默认跳过待确认（confirm）与未识别字段，只自动填 auto 字段', async function () {
  resetBucket();
  await WB.storage.saveProfile(WB.DEMO_PROFILE);

  const basicsBox = {
    nodeType: 1,
    tagName: 'DIV',
    style: {},
    parentElement: null,
    querySelectorAll: function (sel) {
      return sel.indexOf('h1') >= 0 ? [{ nodeType: 1, tagName: 'H2', textContent: '基本信息' }] : [];
    }
  };
  // 姓名在基本信息区 -> auto (14/14 = 1.0)
  const elAuto = makeControl({ parentElement: basicsBox, attrs: { 'aria-label': '姓名' } });
  // 姓名无区块 -> confirm (10/14 ≈ 0.71)
  const elConfirm = makeControl({ attrs: { 'aria-label': '姓名' } });
  // 无关字段 -> ignore
  const elIgnore = makeControl({ attrs: { 'aria-label': '鞋码' } });

  scannedNodes = [elAuto, elConfirm, elIgnore];

  await sendMsg({ type: 'WB_SCAN' });
  const fillRes = await sendMsg({ type: 'WB_FILL', options: { force: false } });
  const results = fillRes.payload.results;

  const rAuto = results.find(function (r) { return r.id === 'f0'; });
  const rConfirm = results.find(function (r) { return r.id === 'f1'; });
  const rIgnore = results.find(function (r) { return r.id === 'f2'; });

  return fillRes.ok
    && rAuto.ok && elAuto.value === WB.DEMO_PROFILE.basics.name
    && !rConfirm.ok && rConfirm.skipped && rConfirm.pending && elConfirm.value === ''
    && !rIgnore.ok && rIgnore.skipped && !rIgnore.pending && elIgnore.value === '';
});

t('doFill 保存映射记忆时不覆盖已记住的 option/optValue', async function () {
  resetBucket();
  await WB.storage.saveProfile(WB.DEMO_PROFILE);
  const fpDegree = WB.scanner.makeFingerprint('_', '最高学历', '', 'select');
  await WB.storage.memorizeValue('jobs.example.com', fpDegree, '硕士研究生(统招)', '硕士');

  const elSelect = makeControl({
    tagName: 'SELECT',
    attrs: { 'aria-label': '最高学历' },
    options: [
      { textContent: '请选择', value: '' },
      { textContent: '硕士研究生(统招)', value: 'master' }
    ],
    selectedIndex: 0
  });
  // 让该字段在当前页以 confirm 走 WB_FILL_ONE 或以 basics/auto 填充
  const eduBox = {
    nodeType: 1, tagName: 'DIV', style: {}, parentElement: null,
    querySelectorAll: function (sel) {
      return sel.indexOf('h1') >= 0 ? [{ nodeType: 1, tagName: 'H2', textContent: '教育经历' }] : [];
    }
  };
  elSelect.parentElement = eduBox;
  const fpEduDegree = WB.scanner.makeFingerprint('education', '最高学历', '', 'select');
  await WB.storage.memorizeValue('jobs.example.com', fpEduDegree, '硕士研究生(统招)', '硕士');

  scannedNodes = [elSelect];
  await sendMsg({ type: 'WB_SCAN' });
  await sendMsg({ type: 'WB_FILL', options: { force: false } });

  const mem = await WB.storage.getMemory('jobs.example.com');
  return elSelect.value === 'master'
    && mem[fpEduDegree].path === 'education.degree'
    && mem[fpEduDegree].option === '硕士研究生(统招)'
    && mem[fpEduDegree].optValue === '硕士';
});

t('WB_FILL_ONE 填充待确认字段后写入站点记忆并升级为 auto', async function () {
  resetBucket();
  await WB.storage.saveProfile(WB.DEMO_PROFILE);

  const elConfirm = makeControl({ attrs: { 'aria-label': '姓名' } });
  scannedNodes = [elConfirm];

  await sendMsg({ type: 'WB_SCAN' });
  const oneRes = await sendMsg({ type: 'WB_FILL_ONE', id: 'f0' });
  const mem = await WB.storage.getMemory('jobs.example.com');
  const fp = WB.scanner.makeFingerprint('_', '姓名', '', 'text');

  return oneRes.ok
    && oneRes.result.ok
    && elConfirm.value === WB.DEMO_PROFILE.basics.name
    && oneRes.fields[0].status === 'auto'
    && mem[fp] && mem[fp].path === 'basics.name';
});

t('WB_REMAP 手动改绑未识别字段并记住到站点记忆', async function () {
  resetBucket();
  await WB.storage.saveProfile(WB.DEMO_PROFILE);

  const elCustom = makeControl({ attrs: { 'aria-label': '奇怪别名字段' } });
  scannedNodes = [elCustom];

  const scanRes = await sendMsg({ type: 'WB_SCAN' });
  const beforeStatus = scanRes.fields[0].status;
  const remapRes = await sendMsg({ type: 'WB_REMAP', id: 'f0', path: 'basics.wechat' });
  const mem = await WB.storage.getMemory('jobs.example.com');
  const fp = WB.scanner.makeFingerprint('_', '奇怪别名字段', '', 'text');

  return beforeStatus === 'ignore'
    && remapRes.ok
    && remapRes.fields[0].path === 'basics.wechat'
    && remapRes.fields[0].status === 'auto'
    && mem[fp] && mem[fp].path === 'basics.wechat';
});

t('WB_LEARN_VALUE 记住用户手动选择的选项后，后续自动填充直接命中', async function () {
  resetBucket();
  await WB.storage.saveProfile(WB.DEMO_PROFILE);

  // 档案里的政治面貌是"共青团员"，网页选项写成了完全不同文本"团员(28岁以下)"
  const basicsBox = {
    nodeType: 1, tagName: 'DIV', style: {}, parentElement: null,
    querySelectorAll: function (sel) {
      return sel.indexOf('h1') >= 0 ? [{ nodeType: 1, tagName: 'H2', textContent: '基本信息' }] : [];
    }
  };
  const elPol = makeControl({
    tagName: 'SELECT',
    parentElement: basicsBox,
    attrs: { 'aria-label': '政治面貌' },
    options: [
      { textContent: '请选择', value: '' },
      { textContent: '团员(28岁以下)', value: 'league_28' }
    ],
    selectedIndex: 0
  });
  scannedNodes = [elPol];

  await sendMsg({ type: 'WB_SCAN' });
  const firstFill = await sendMsg({ type: 'WB_FILL', options: { force: false } });
  const failedFirst = !firstFill.payload.results[0].ok;

  // 用户在网页手动选好第 1 项，点「记值」
  elPol.selectedIndex = 1;
  elPol.value = 'league_28';
  const learnRes = await sendMsg({ type: 'WB_LEARN_VALUE', id: 'f0' });

  // 重置页面选项后再次自动填充
  elPol.selectedIndex = 0;
  elPol.value = '';
  await sendMsg({ type: 'WB_SCAN' });
  const secondFill = await sendMsg({ type: 'WB_FILL', options: { force: false } });

  return failedFirst
    && learnRes.ok
    && secondFill.payload.results[0].ok
    && elPol.value === 'league_28';
});

t('WB_UNDO 一键撤销恢复填充前文本与下拉值并清理高亮标记', async function () {
  resetBucket();
  await WB.storage.saveProfile(WB.DEMO_PROFILE);

  const basicsBox = {
    nodeType: 1, tagName: 'DIV', style: {}, parentElement: null,
    querySelectorAll: function (sel) {
      return sel.indexOf('h1') >= 0 ? [{ nodeType: 1, tagName: 'H2', textContent: '基本信息' }] : [];
    }
  };
  const elName = makeControl({ parentElement: basicsBox, attrs: { 'aria-label': '姓名' }, value: '旧名字' });
  const elPol = makeControl({
    tagName: 'SELECT',
    parentElement: basicsBox,
    attrs: { 'aria-label': '政治面貌' },
    options: [
      { textContent: '请选择', value: '' },
      { textContent: '共青团员', value: 'league' }
    ],
    selectedIndex: 0,
    value: ''
  });
  scannedNodes = [elName, elPol];

  await sendMsg({ type: 'WB_SCAN' });
  await sendMsg({ type: 'WB_FILL', options: { force: false } });
  const filledOk = elName.value === WB.DEMO_PROFILE.basics.name && elPol.value === 'league';

  const undoRes = await sendMsg({ type: 'WB_UNDO' });
  return filledOk
    && undoRes.ok && undoRes.restored === 2
    && elName.value === '旧名字'
    && elPol.value === '' && elPol.selectedIndex === 0;
});

t('overlay.clear 保留元素原有 outline 且能清理 Shadow DOM 内标色', function () {
  const shadowNode = makeControl({ attrs: { 'aria-label': 'Shadow输入框' } });
  shadowNode.style = { outline: '1px dashed #999', outlineOffset: '2px', transition: '' };
  WB.overlay.mark(shadowNode, 'ok');
  const markedOutline = shadowNode.style.outline;
  WB.overlay.clear();
  return markedOutline.indexOf('#0F6E56') >= 0
    && shadowNode.style.outline === '1px dashed #999'
    && shadowNode.style.outlineOffset === '2px'
    && shadowNode.getAttribute('data-wb-mark') === null;
});

let failed = 0;
(async function () {
  for (const c of cases) {
    let ok = false;
    try { ok = !!(await c[1]()); } catch (e) { ok = false; console.log('  ERROR', e.message); }
    if (!ok) failed += 1;
    console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
  }
  console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})();
