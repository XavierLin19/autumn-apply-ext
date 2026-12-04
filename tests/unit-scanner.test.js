/* 扫描器单测：可见性过滤、区块指纹隔离、Shadow DOM 穿透 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeNode(opts) {
  opts = opts || {};
  const attrs = Object.assign({}, opts.attrs || {});
  const node = {
    nodeType: 1,
    tagName: (opts.tagName || 'INPUT').toUpperCase(),
    type: opts.type || 'text',
    id: attrs.id || opts.id || '',
    disabled: !!opts.disabled,
    hidden: !!opts.hidden,
    readOnly: !!opts.readOnly,
    className: opts.className || '',
    style: Object.assign({}, opts.style || {}),
    textContent: opts.textContent || '',
    parentElement: opts.parentElement || null,
    parentNode: opts.parentNode || null,
    previousElementSibling: opts.previousElementSibling || null,
    shadowRoot: opts.shadowRoot || null,
    children: opts.children || [],
    _rect: opts.rect !== undefined ? opts.rect : { width: 120, height: 28 },
    _labelWrap: opts.labelWrap || null,
    _sectionTitle: opts.sectionTitle || '',
    _closest: opts._closest || null,
    getAttribute: function (k) { return attrs[k] !== undefined ? attrs[k] : null; },
    contains: function (other) { return opts._contains ? opts._contains(other) : false; },
    closest: function (sel) {
      if (node._closest) {
        const hit = node._closest(sel);
        if (hit) return hit;
      }
      if (sel === 'label') return node._labelWrap;
      return null;
    },
    getClientRects: function () {
      if (!node._rect || (node._rect.width === 0 && node._rect.height === 0)) return [];
      return [node._rect];
    },
    getBoundingClientRect: function () {
      return node._rect || { width: 0, height: 0 };
    },
    querySelectorAll: function (sel) {
      if (opts._queryAll) return opts._queryAll(sel);
      return [];
    },
    querySelector: function () { return null; }
  };
  return node;
}

const allDomNodes = [];
const ctx = {
  console,
  getComputedStyle: function (el) {
    return {
      display: (el.style && el.style.display) || 'block',
      visibility: (el.style && el.style.visibility) || 'visible'
    };
  },
  document: {
    querySelector: function () { return null; },
    getElementById: function () { return null; },
    body: null
  }
};
ctx.globalThis = ctx;
vm.createContext(ctx);

['../src/shared/normalize.js', '../src/shared/dict.js', '../src/shared/adapters.js', '../src/shared/matcher.js', '../src/content/scanner.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const WB = ctx.WB;
const scanner = WB.scanner;

const cases = [
  ['指纹包含区块前缀，区分不同区块同名字段', function () {
    const fpEdu = scanner.makeFingerprint('education', '开始时间', '', 'text');
    const fpInt = scanner.makeFingerprint('internships', '开始时间', '', 'text');
    const fpNone = scanner.makeFingerprint(null, '姓名', 'xm', 'text');
    return fpEdu === 'education|开始时间||text'
      && fpInt === 'internships|开始时间||text'
      && fpEdu !== fpInt
      && fpNone === '_|姓名|xm|text';
  }],

  ['isVisible：正常可见控件返回 true', function () {
    const el = makeNode({ tagName: 'INPUT', rect: { width: 100, height: 30 } });
    return scanner.isVisible(el) === true;
  }],

  ['isVisible：hidden / aria-hidden / 祖先 display:none 返回 false', function () {
    const elHidden = makeNode({ hidden: true });
    const elAria = makeNode({ attrs: { 'aria-hidden': 'true' } });
    const hiddenAncestor = makeNode({ tagName: 'DIV', style: { display: 'none' } });
    const elInHidden = makeNode({ parentElement: hiddenAncestor });
    const shadowHost = makeNode({ tagName: 'DIV', style: { visibility: 'hidden' } });
    const elInHiddenShadow = makeNode({ parentNode: { host: shadowHost } });
    return !scanner.isVisible(elHidden)
      && !scanner.isVisible(elAria)
      && !scanner.isVisible(elInHidden)
      && !scanner.isVisible(elInHiddenShadow);
  }],

  ['isVisible：0x0 文本框返回 false，但包裹在可见 label 里的 0x0 radio 返回 true', function () {
    const zeroText = makeNode({ tagName: 'INPUT', type: 'text', rect: { width: 0, height: 0 } });
    const visLabel = makeNode({ tagName: 'LABEL', rect: { width: 60, height: 24 }, textContent: '男' });
    const styledRadio = makeNode({ tagName: 'INPUT', type: 'radio', rect: { width: 0, height: 0 }, labelWrap: visLabel });
    return !scanner.isVisible(zeroText) && scanner.isVisible(styledRadio);
  }],

  ['scan 跳过隐藏控件，避免可见教育经历的 occurrence 被隐藏行顶偏', function () {
    const hiddenSec = makeNode({ tagName: 'DIV', style: { display: 'none' } });
    const hiddenSchool = makeNode({
      tagName: 'INPUT',
      parentElement: hiddenSec,
      attrs: { 'aria-label': '学校名称' }
    });
    const eduHeader1 = makeNode({ tagName: 'H3', textContent: '教育经历' });
    const eduBox1 = makeNode({
      tagName: 'DIV',
      _queryAll: function (sel) { return sel.indexOf('h1') >= 0 ? [eduHeader1] : []; }
    });
    const visSchool1 = makeNode({ tagName: 'INPUT', parentElement: eduBox1, attrs: { 'aria-label': '学校名称' } });
    const visSchool2 = makeNode({ tagName: 'INPUT', parentElement: eduBox1, attrs: { 'aria-label': '学校名称' } });

    allDomNodes.length = 0;
    allDomNodes.push(hiddenSchool, visSchool1, visSchool2);
    ctx.document.body = makeNode({
      tagName: 'BODY',
      _queryAll: function (sel) {
        if (sel.indexOf('input') >= 0) return allDomNodes;
        return [];
      }
    });

    const fields = scanner.scan();
    WB.matcher.matchAll(fields, {});
    return fields.length === 2
      && fields[0].occurrence === 0
      && fields[1].occurrence === 1
      && fields[0].fingerprint === 'education|学校名称||text';
  }],

  ['scan 支持纯 div[role=combobox] 自定义下拉并自动去重已包含 input 的容器', function () {
    const divDrop = makeNode({
      tagName: 'DIV',
      className: 'ant-select-selector',
      attrs: { role: 'combobox', 'aria-label': '最高学历' },
      textContent: '请选择学历'
    });
    const innerInp = makeNode({
      tagName: 'INPUT',
      type: 'text',
      attrs: { 'aria-label': '姓名' }
    });
    const wrappedDivDrop = makeNode({
      tagName: 'DIV',
      className: 'ant-select-selector',
      attrs: { role: 'combobox', 'aria-label': '姓名' },
      _contains: function (other) { return other === innerInp; }
    });

    ctx.document.body = makeNode({
      tagName: 'BODY',
      _queryAll: function (sel) {
        if (sel.indexOf('contenteditable') >= 0) return [innerInp];
        if (sel.indexOf('role="combobox"') >= 0) return [divDrop, wrappedDivDrop];
        return [];
      }
    });

    const fields = scanner.scan();
    return fields.length === 2
      && fields[0].el === innerInp
      && fields[1].el === divDrop
      && fields[1].control === 'dropdown';
  }],

  ['formItemLabel 从 Element / 北森 表单容器提取标签', function () {
    const labEl = makeNode({ tagName: 'DIV', className: 'phoenix-form-item-label', textContent: '毕业届别' });
    const box = makeNode({
      tagName: 'DIV',
      className: 'phoenix-form-item',
      _queryAll: function (sel) { return sel.indexOf('phoenix-form-item-label') >= 0 ? [labEl] : []; }
    });
    const ctrl = makeNode({
      tagName: 'DIV',
      attrs: { role: 'combobox' },
      _closest: function (sel) { return sel.indexOf('phoenix-form-item') >= 0 ? box : null; }
    });
    const beisen = WB.adapters.matchHost('campus.zhiye.com');
    return scanner.formItemLabel(ctrl, beisen) === '毕业届别';
  }]
];

let failed = 0;
cases.forEach(function (c) {
  let ok = false;
  try { ok = !!c[1](); } catch (e) { ok = false; console.log('  ERROR', e.message); }
  if (!ok) failed += 1;
  console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
});

console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
