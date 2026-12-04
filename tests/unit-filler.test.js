/* 填充器选项匹配单测（无需浏览器）：node tests/unit-filler.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {
  console,
  setTimeout,
  HTMLInputElement: { prototype: {} },
  HTMLTextAreaElement: { prototype: {} },
  HTMLSelectElement: { prototype: {} },
  Event: function (type, opts) { this.type = type; this.bubbles = !!(opts && opts.bubbles); }
};
ctx.globalThis = ctx;
vm.createContext(ctx);

['../src/shared/normalize.js', '../src/content/filler.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const WB = ctx.WB;
const matchOption = WB.filler.matchOption;

const cases = [
  ['选项文本精确命中', function () {
    return matchOption([{ text: '在职', value: '1' }, { text: '离职', value: '2' }], '在职') === 0;
  }],
  ['选项 value 精确命中', function () {
    return matchOption([{ text: '请选择', value: '' }, { text: '硕士', value: 'master' }], 'master') === 1;
  }],
  ['选项包含目标："本科(统招)" 命中 本科', function () {
    return matchOption([{ text: '本科(统招)', value: '3' }], '本科') === 0;
  }],
  ['目标包含选项："北京市" 命中 北京', function () {
    return matchOption([{ text: '北京', value: 'bj' }], '北京市') === 0;
  }],
  ['全角/空白归一化后命中', function () {
    return matchOption([{ text: 'ＧＰＡ ３.8', value: '' }], 'GPA 3.8') === 0;
  }],
  ['无命中返回 -1', function () {
    return matchOption([{ text: '在职' }], '退休') === -1;
  }],
  ['空值安全', function () {
    return matchOption([], 'x') === -1 && matchOption([{ text: 'a' }], '') === -1;
  }],
  ['精确优先于包含', function () {
    // "男" 应精确命中第 2 项，而不是被第 1 项（含"男"字）抢先
    return matchOption([{ text: '男友' }, { text: '男' }], '男') === 1;
  }],

  /* ---- 日期解析（日历面板驱动用） ---- */
  ['日期解析：YYYY-MM-DD', function () {
    const p = WB.filler.parseDateParts('2002-05-18');
    return p && p.y === 2002 && p.m === 5 && p.d === 18;
  }],
  ['日期解析：YYYY年M月D日', function () {
    const p = WB.filler.parseDateParts('2002年5月18日');
    return p && p.y === 2002 && p.m === 5 && p.d === 18;
  }],
  ['日期解析：YYYY-MM（无日）', function () {
    const p = WB.filler.parseDateParts('2024-09');
    return p && p.y === 2024 && p.m === 9 && p.d === 0;
  }],
  ['日期解析：非法值返回 null', function () {
    return WB.filler.parseDateParts('abc') === null && WB.filler.parseDateParts('2002-13-01') === null;
  }],

  /* ---- 回读验证（兼容 2002-05-18 与 2002年5月18日） ---- */
  ['日期回读：横杠格式', function () {
    return WB.filler.verifyDate('2002-05-18', { y: 2002, m: 5, d: 18 });
  }],
  ['日期回读：中文格式', function () {
    return WB.filler.verifyDate('2002年5月18日', { y: 2002, m: 5, d: 18 });
  }],
  ['日期回读：错误日期不通过', function () {
    return !WB.filler.verifyDate('2026-09-23', { y: 2002, m: 5, d: 18 });
  }],

  /* ---- 级联回读比对（"浙江省 / 杭州市" vs "浙江省杭州市"） ---- */
  ['级联回读：分隔符不影响比对', function () {
    return WB.filler.shownMatches('浙江省 / 杭州市', '浙江省杭州市');
  }],
  ['级联回读：不匹配返回 false', function () {
    return !WB.filler.shownMatches('江苏省 / 南京市', '浙江省杭州市');
  }],

  /* ---- 动态行展开行数保护 ---- */
  ['动态行展开：点击后行数不增加时立即退出（不空转到 10 次）', async function () {
    let clicks = 0;
    const btn = { tagName: 'BUTTON', textContent: '添加教育经历', click: function () { clicks += 1; } };
    const parent = { nodeType: 1, querySelectorAll: function () { return [btn]; }, parentElement: null };
    const anchorEl = { nodeType: 1, querySelectorAll: function () { return []; }, parentElement: parent };
    const fields = [{ sectionGroup: 'education', occurrence: 0, el: anchorEl }];
    const profile = { education: [{ school: 'A' }, { school: 'B' }, { school: 'C' }] };
    const res = await WB.filler.expandRows(fields, profile, {
      delayMs: 1,
      recount: function () { return 1; }
    });
    return clicks === 1 && res.added === 0;
  }],

  ['动态行展开：行数随点击增长时精确展开到档案条数', async function () {
    let rows = 1;
    const btn = { tagName: 'BUTTON', textContent: '添加', click: function () { rows += 1; } };
    const parent = { nodeType: 1, querySelectorAll: function () { return [btn]; }, parentElement: null };
    const anchorEl = { nodeType: 1, querySelectorAll: function () { return []; }, parentElement: parent };
    const fields = [{ sectionGroup: 'education', occurrence: 0, el: anchorEl }];
    const profile = { education: [{ school: 'A' }, { school: 'B' }, { school: 'C' }] };
    const res = await WB.filler.expandRows(fields, profile, {
      delayMs: 1,
      recount: function () { return rows; }
    });
    return rows === 3 && res.added === 2;
  }],

  /* ---- 读取当前页面手工选中的值（记值用） ---- */
  ['readCurrentValue：读取 select 选中文本并忽略占位项', function () {
    const sel = {
      tagName: 'SELECT',
      selectedIndex: 1,
      options: [{ textContent: '请选择', value: '' }, { textContent: '大学本科（统招）', value: 'ug' }]
    };
    const emptySel = {
      tagName: 'SELECT',
      selectedIndex: 0,
      options: [{ textContent: '请选择', value: '' }]
    };
    return WB.filler.readCurrentValue({ control: 'select', el: sel }) === '大学本科（统招）'
      && WB.filler.readCurrentValue({ control: 'select', el: emptySel }) === '';
  }],

  ['readCurrentValue：读取自定义下拉显示值并忽略占位提示', function () {
    const el1 = { tagName: 'INPUT', value: '无党派群众人士', getAttribute: function () { return ''; } };
    const el2 = { tagName: 'INPUT', value: '请选择政治面貌', getAttribute: function () { return ''; } };
    return WB.filler.readCurrentValue({ control: 'dropdown', el: el1 }) === '无党派群众人士'
      && WB.filler.readCurrentValue({ control: 'dropdown', el: el2 }) === '';
  }]
];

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
