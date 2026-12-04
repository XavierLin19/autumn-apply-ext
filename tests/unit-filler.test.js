/* 填充器选项匹配单测（无需浏览器）：node tests/unit-filler.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {
  console,
  setTimeout,
  window: {},
  HTMLInputElement: { prototype: {} },
  HTMLTextAreaElement: { prototype: {} },
  HTMLSelectElement: { prototype: {} },
  Event: function (type, opts) { this.type = type; this.bubbles = !!(opts && opts.bubbles); },
  MouseEvent: function (type, opts) { this.type = type; this.bubbles = !!(opts && opts.bubbles); },
  KeyboardEvent: function (type, opts) { this.type = type; this.key = opts && opts.key; }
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

  /* ---- 日历面板表头与月份识别 ---- */
  ['parseCalendarHeaderText：兼容中文、英文月份与纯年份年月面板', function () {
    const cn = WB.filler.parseCalendarHeaderText('2026年 9月', false);
    const en1 = WB.filler.parseCalendarHeaderText('May 2026', false);
    const en2 = WB.filler.parseCalendarHeaderText('2024 Sep', false);
    const iso = WB.filler.parseCalendarHeaderText('2025-06', false);
    const yrOut = WB.filler.parseCalendarHeaderText('2026年', false);
    const yrIn = WB.filler.parseCalendarHeaderText('2026年', true);
    return cn && cn.mode === 'day' && cn.y === 2026 && cn.m === 9
      && en1 && en1.mode === 'day' && en1.y === 2026 && en1.m === 5
      && en2 && en2.mode === 'day' && en2.y === 2024 && en2.m === 9
      && iso && iso.mode === 'day' && iso.y === 2025 && iso.m === 6
      && yrOut === null
      && yrIn && yrIn.mode === 'month' && yrIn.y === 2026;
  }],

  ['matchMonthText：兼容 9月 / 九月 / Sep / September', function () {
    return WB.filler.matchMonthText('9月', 9)
      && WB.filler.matchMonthText('09月', 9)
      && WB.filler.matchMonthText('九月', 9)
      && WB.filler.matchMonthText('Sep', 9)
      && WB.filler.matchMonthText('September', 9)
      && !WB.filler.matchMonthText('十月', 9);
  }],

  /* ---- 搜索型 / 虚拟滚动自定义下拉 ---- */
  ['fillCustomDropdown：首轮未命中时向搜索框输入关键词筛选后再点选', async function () {
    let keyword = '';
    let shown = '请选择学校';
    const searchInp = {
      nodeType: 1, tagName: 'INPUT', type: 'text', disabled: false, readOnly: false,
      value: '', offsetWidth: 120, offsetHeight: 28,
      getClientRects: function () { return [{ width: 120, height: 28 }]; },
      dispatchEvent: function (ev) { if (ev.type === 'input') keyword = searchInp.value; }
    };
    function makeOpt(txt) {
      return {
        nodeType: 1, tagName: 'LI', textContent: txt, offsetWidth: 120, offsetHeight: 24, children: [],
        getClientRects: function () { return [{ width: 120, height: 24 }]; },
        closest: function () { return null; },
        contains: function (o) { return o === this; },
        dispatchEvent: function (ev) { if (ev.type === 'click') shown = txt; }
      };
    }
    const panel = {
      nodeType: 1, tagName: 'DIV', offsetWidth: 200, offsetHeight: 200,
      getClientRects: function () { return [{ width: 200, height: 200 }]; },
      contains: function () { return false; },
      querySelectorAll: function (sel) {
        if (sel === 'input') return [searchInp];
        if (keyword === '同济大学') return [makeOpt('同济大学')];
        return [makeOpt('北京大学'), makeOpt('清华大学')];
      }
    };
    const trigger = {
      nodeType: 1, tagName: 'DIV', readOnly: false, offsetWidth: 160, offsetHeight: 32,
      getClientRects: function () { return [{ width: 160, height: 32 }]; },
      getAttribute: function () { return ''; },
      contains: function () { return false; },
      querySelectorAll: function () { return []; },
      dispatchEvent: function () {},
      focus: function () {},
      get textContent() { return shown; }
    };
    ctx.document = {
      body: trigger,
      querySelectorAll: function (sel) {
        if (sel.indexOf('listbox') >= 0) return [panel];
        return [];
      },
      dispatchEvent: function () {}
    };

    const ok = await WB.filler.fillCustomDropdown(trigger, '同济大学', { delayMs: 1, searchDelayMs: 1 });
    return ok && keyword === '同济大学' && shown === '同济大学';
  }],

  ['findAddButton：优先匹配平台 Adapter 的添加按钮选择器', function () {
    const adapterBtn = { nodeType: 1, tagName: 'SPAN', textContent: '再加一段' };
    const parent = {
      nodeType: 1,
      parentElement: null,
      querySelectorAll: function (sel) {
        if (sel.indexOf('phoenix-add-btn') >= 0) return [adapterBtn];
        return [];
      }
    };
    const anchor = { nodeType: 1, parentElement: parent, querySelectorAll: function () { return []; } };
    const hit = WB.filler.findAddButton(anchor, { addButtonSelectors: ['.phoenix-add-btn'] });
    return hit === adapterBtn;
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
