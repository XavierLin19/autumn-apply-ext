/* 填充执行：把档案值写进各类控件，并让框架认账 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  /* ---------- 取值 ---------- */

  function resolveValue(profile, path, occurrence) {
    if (!profile || !path) return '';
    var parts = String(path).split('.');
    if (parts.length !== 2) return '';
    var group = parts[0];
    var leaf = parts[1];
    if (group === 'basics' || group === 'skills') {
      return (profile[group] || {})[leaf] || '';
    }
    var arr = profile[group] || [];
    var item = arr[occurrence || 0];
    if (!item) return '';
    return item[leaf] || '';
  }

  /* ---------- 各类控件写入 ---------- */

  // React / Vue 受控组件的关键：调用原型上的原生 setter 再派发事件
  function setNativeValue(el, value) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  /**
   * 选项匹配（纯函数，可单测）。items: [{text, value}]，返回命中的下标，无命中返回 -1。
   * 匹配顺序：文本/值精确 → 包含（选项含目标 或 目标含选项）。
   * "北京市" 选中 "北京"、"本科" 选中 "本科(统招)" 都靠包含轮兜住。
   */
  function matchOption(items, value) {
    var want = WB.normalize(value);
    if (!want) return -1;
    var i, t, v;
    for (i = 0; i < items.length; i++) {
      t = WB.normalize(items[i].text || '');
      v = WB.normalize(items[i].value || '');
      if ((t && t === want) || (v && v === want)) return i;
    }
    for (i = 0; i < items.length; i++) {
      t = WB.normalize(items[i].text || '');
      v = WB.normalize(items[i].value || '');
      if (!t && !v) continue;
      if (t && t.indexOf(want) >= 0) return i;
      if (want.length >= 2 && ((v && v.indexOf(want) >= 0) || (t && want.indexOf(t) >= 0))) return i;
    }
    return -1;
  }

  function setNativeSelect(el, value) {
    var items = Array.prototype.slice.call(el.options || []).map(function (o) {
      return { text: o.textContent || '', value: o.value || '' };
    });
    var idx = matchOption(items, value);
    if (idx < 0) return false;
    var opt = el.options[idx];
    var desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (desc && desc.set) desc.set.call(el, opt.value);
    else el.value = opt.value;
    // 受控组件回弹兜底：prototype setter 被框架拦截时直接改 selectedIndex
    if (el.value !== opt.value) el.selectedIndex = idx;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return el.value === opt.value; // 写后验证：没写进去就不算成功
  }

  /* ---------- 自定义下拉（div/readonly input + 浮层点选） ---------- */

  function fireMouse(el, type) {
    var ev;
    try {
      ev = new MouseEvent(type, { bubbles: true, cancelable: true, view: window });
    } catch (e) {
      ev = document.createEvent('MouseEvents');
      ev.initEvent(type, true, true);
    }
    el.dispatchEvent(ev);
  }

  function visible(el) {
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  // 浮层/候选项候选特征：覆盖 ant-design、element-ui、iview、uView、select2 及通用写法
  var PANEL_SEL = '[role="listbox"],[role="menu"],[role="list"],.ant-select-dropdown,.el-select-dropdown,.el-picker-panel,.ivu-select-dropdown,.u-select-dropdown,.select2-dropdown,.dropdown-menu,[class*="dropdown"],[class*="select-menu"],[class*="picker-panel"],[class*="options"]';
  var OPTION_SEL = '[role="option"],[role="menuitem"],li,.ant-select-item,.el-select-dropdown__item,.el-cascader-node,.ivu-select-item,.u-select-item,.select2-results__option,[class*="option"],[class*="menu-item"],[class*="list-item"]';

  // 当前可见弹层列表
  function findVisiblePanels(trigger) {
    return Array.prototype.slice.call(document.querySelectorAll(PANEL_SEL)).filter(function (p) {
      return visible(p) && !p.contains(trigger) && !trigger.contains(p);
    });
  }

  // 当前可见弹层里的候选项（只留最内层节点，避免 li>span 双重计数）
  function collectPanelOptions(trigger) {
    var panels = findVisiblePanels(trigger);
    var scopes = panels.length ? panels : [document]; // 无特征浮层的兜底：全局找可见候选项
    var items = [];
    scopes.forEach(function (scope) {
      Array.prototype.slice.call(scope.querySelectorAll(OPTION_SEL)).forEach(function (it) {
        if (!visible(it)) return;
        if (trigger.contains(it)) return;
        if (panels.length === 0 && it.closest && it.closest('select')) return; // 原生 select 的 option 不是浮层
        var t = WB.cleanText(it.textContent || '');
        if (!t || t.length > 40) return;
        if (/^(请选择|请输入|select)/i.test(t)) return;
        items.push({ el: it, text: t });
      });
    });
    return items.filter(function (a) {
      return !items.some(function (b) { return b !== a && b.el.contains(a.el); });
    });
  }

  function closePanel() {
    try {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
    } catch (e) { /* 老浏览器忽略 */ }
  }

  function readShown(el) {
    return WB.cleanText(el.value || el.textContent || el.getAttribute('title') || '');
  }

  // 回读比对：忽略"浙江省 / 杭州市"这类分隔符差异
  function shownMatches(shown, want) {
    var s = WB.normalize(shown).replace(/[\/|,，、\s>＞>-]+/g, '');
    var w = WB.normalize(want).replace(/[\/|,，、\s>＞>-]+/g, '');
    return !!s && !!w && (s.indexOf(w) >= 0 || w.indexOf(s) >= 0);
  }

  /* ---------- 日期面板（日历点选） ---------- */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // "2002-05-18" / "2002年5月18日" / "2002.5" / "2002/05" → {y,m,d}
  function parseDateParts(value) {
    var m = String(value || '').trim().match(/^(\d{4})\s*[年\-/.]\s*(\d{1,2})(?:\s*[月\-/.]\s*(\d{1,2}))?/);
    if (!m) return null;
    var p = { y: +m[1], m: +m[2], d: m[3] ? +m[3] : 0 };
    if (p.y < 1900 || p.y > 2100 || p.m < 1 || p.m > 12 || p.d > 31) return null;
    return p;
  }

  // 回读验证：提取所有数字段比对（兼容 "2002-05-18" 与 "2002年5月18日"）
  function verifyDate(shown, p) {
    var nums = (String(shown || '').match(/\d+/g) || []).map(Number);
    if (nums.indexOf(p.y) < 0) return false;
    if (p.d) return nums.indexOf(p.d) >= 0;
    return nums.indexOf(p.m) >= 0;
  }

  function fireKey(el, type, key) {
    try {
      el.dispatchEvent(new KeyboardEvent(type, { key: key, keyCode: key === 'Enter' ? 13 : 27, which: key === 'Enter' ? 13 : 27, bubbles: true, cancelable: true }));
    } catch (e) { /* 老浏览器忽略 */ }
  }

  // 只键入不 blur：blur 会把日期面板关掉
  function typeInto(el, text) {
    var d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (d && d.set) d.set.call(el, text);
    else el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  var EN_MONTHS = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
    apr: 4, april: 4, may: 5, jun: 6, june: 6,
    jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
  };
  var CN_MONTHS = {
    '一月': 1, '二月': 2, '三月': 3, '四月': 4, '五月': 5, '六月': 6,
    '七月': 7, '八月': 8, '九月': 9, '十月': 10, '十一月': 11, '十二月': 12
  };
  var PICKER_PANEL_SEL = '[class*="picker"],[class*="calendar"],[class*="date"],[class*="panel"],[class*="dropdown"],[role="dialog"]';

  // 解析日历面板表头：支持 "2026年 9月"、"May 2026"、"2026-05"、"2026 May"，及年月面板的纯年份 "2026年"
  function parseCalendarHeaderText(text, inPickerPanel) {
    var t = WB.cleanText(text || '');
    if (!t || t.length > 28) return null;

    var m = t.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月$/);
    if (m) return { mode: 'day', y: +m[1], m: +m[2] };

    m = t.match(/^(\d{4})\s*[-/.]\s*(\d{1,2})$/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return { mode: 'day', y: +m[1], m: +m[2] };

    m = t.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
    if (m && EN_MONTHS[m[1].toLowerCase()]) {
      return { mode: 'day', y: +m[2], m: EN_MONTHS[m[1].toLowerCase()] };
    }

    m = t.match(/^(\d{4})\s+([A-Za-z]+)\.?$/);
    if (m && EN_MONTHS[m[2].toLowerCase()]) {
      return { mode: 'day', y: +m[1], m: EN_MONTHS[m[2].toLowerCase()] };
    }

    if (inPickerPanel) {
      m = t.match(/^(\d{4})\s*年?$/);
      if (m && +m[1] >= 1900 && +m[1] <= 2100) return { mode: 'month', y: +m[1], m: 0 };
    }
    return null;
  }

  function matchMonthText(text, monthNum) {
    var t = WB.cleanText(text || '');
    if (!t || t.length > 14) return false;
    var m = t.match(/^0?(\d{1,2})\s*月?$/);
    if (m && +m[1] === monthNum) return true;
    if (CN_MONTHS[t] === monthNum) return true;
    var key = t.replace(/\.$/, '').toLowerCase();
    return EN_MONTHS[key] === monthNum;
  }

  // 查找所有可见日历面板表头（兼容双面板 RangePicker 与年月面板）
  function findCalendarHeaders() {
    var dayHeaders = [];
    var monthHeaders = [];
    var cands = document.querySelectorAll('span,div,th,td,button');
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      if (!visible(el) || el.children.length > 2) continue;
      var inPanel = !!(el.closest && el.closest(PICKER_PANEL_SEL));
      var parsed = parseCalendarHeaderText(el.textContent || '', inPanel);
      if (!parsed) continue;
      var item = { el: el, mode: parsed.mode, y: parsed.y, m: parsed.m };
      if (parsed.mode === 'day') dayHeaders.push(item);
      else monthHeaders.push(item);
    }
    return dayHeaders.length ? dayHeaders : monthHeaders;
  }

  function findCalendarHeader() {
    return findCalendarHeaders()[0] || null;
  }

  // 点月份格（年月选择器 MonthPicker）
  function pickMonth(container, m) {
    var cands = container.querySelectorAll('td,span,div,a,li');
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i];
      if (!visible(c) || c.children.length > 1) continue;
      var cls = (typeof c.className === 'string' ? c.className : (c.className && c.className.baseVal) || '');
      if (/disabled/i.test(cls)) continue;
      if (matchMonthText(c.textContent || '', m)) return c;
    }
    return null;
  }

  // 前后翻页按钮：class 含 prev/next/super 或文本 « ‹ › »
  function findCalendarArrows(headerEl) {
    var container = headerEl.closest(PICKER_PANEL_SEL) || document.body;
    var cands = container.querySelectorAll('span,i,a,button,div');
    var r = { prevM: null, nextM: null, prevY: null, nextY: null };
    Array.prototype.slice.call(cands).forEach(function (c) {
      if (!visible(c)) return;
      var cls = (typeof c.className === 'string' ? c.className : (c.className && c.className.baseVal) || '');
      var t = WB.cleanText(c.textContent || '');
      var isYear = /super|d-arrow|year|double/i.test(cls) || t === '«' || t === '»';
      var dir = /prev/i.test(cls) || t === '«' || t === '‹' || t === '<' ? 'prev'
        : /next/i.test(cls) || t === '»' || t === '›' || t === '>' ? 'next' : '';
      if (!dir || t.length > 3) return;
      var key = dir + (isYear ? 'Y' : 'M');
      if (!r[key]) r[key] = c;
    });
    return r;
  }

  // 点日期格：优先当前月（非置灰）的单元格
  function pickDay(container, d) {
    var cands = container.querySelectorAll('td,span,div,a,li');
    var best = null;
    Array.prototype.slice.call(cands).forEach(function (c) {
      if (!visible(c) || c.children.length > 1) return;
      var t = WB.cleanText(c.textContent || '');
      if (t !== String(d)) return;
      var cls = (typeof c.className === 'string' ? c.className : (c.className && c.className.baseVal) || '');
      if (/disabled/i.test(cls)) return;
      var stray = /other|prev-month|next-month|last|outside|out-of/i.test(cls);
      if (!best || (best.stray && !stray)) best = { el: c, stray: stray };
    });
    return best && best.el;
  }

  // 已打开面板后的日历驱动：键入优先（多数 picker 支持），失败走翻页+点格（含年月面板与双面板）
  async function driveCalendar(el, value) {
    var parts = parseDateParts(value);
    if (!parts) return false;

    // 路径一：键入 + Enter（element/ant 的可输入 picker）
    if (!el.readOnly) {
      var isMonthField = !parts.d || /month|年月/i.test((el.getAttribute && el.getAttribute('placeholder')) || '');
      var fmt = parts.y + '-' + pad2(parts.m) + (!isMonthField && parts.d ? '-' + pad2(parts.d) : '');
      typeInto(el, fmt);
      fireKey(el, 'keydown', 'Enter');
      fireKey(el, 'keyup', 'Enter');
      await sleep(150);
      if (verifyDate(readShown(el), parts)) {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      if (!findCalendarHeader()) { // Enter 把面板关了，重开
        fireMouse(el, 'mousedown'); fireMouse(el, 'mouseup'); fireMouse(el, 'click');
        await sleep(200);
      }
    }

    var headers = findCalendarHeaders();
    if (!headers.length) return false;

    // 路径二 A：纯年月面板（只显示年份表头 + 12 个月）
    if (headers[0].mode === 'month') {
      var yGuard = 0;
      while (yGuard++ < 40) {
        headers = findCalendarHeaders();
        var yh = headers[0];
        if (!yh) return false;
        if (yh.y === parts.y) break;
        var yArrows = findCalendarArrows(yh.el);
        var yBtn = parts.y > yh.y ? (yArrows.nextY || yArrows.nextM) : (yArrows.prevY || yArrows.prevM);
        if (!yBtn) return false;
        fireMouse(yBtn, 'mousedown'); fireMouse(yBtn, 'mouseup'); fireMouse(yBtn, 'click');
        await sleep(90);
        var yh2 = findCalendarHeader();
        if (yh2 && yh2.y === yh.y) return false;
      }
      var mContainer = (headers[0] && headers[0].el.closest && headers[0].el.closest(PICKER_PANEL_SEL)) || document.body;
      var monthEl = pickMonth(mContainer, parts.m);
      if (!monthEl) return false;
      fireMouse(monthEl, 'mouseover'); fireMouse(monthEl, 'mousedown'); fireMouse(monthEl, 'mouseup'); fireMouse(monthEl, 'click');
      await sleep(100);
      var mOk = verifyDate(readShown(el), parts);
      if (mOk) el.dispatchEvent(new Event('change', { bubbles: true }));
      else closePanel();
      return mOk;
    }

    // 路径二 B：常规日历面板（兼容双面板 RangePicker）
    function matchHeader(hs) {
      for (var i = 0; i < hs.length; i++) {
        if (hs[i].y === parts.y && hs[i].m === parts.m) return hs[i];
      }
      return null;
    }

    var guard = 0;
    var hit = null;
    while (guard++ < 80) {
      headers = findCalendarHeaders();
      if (!headers.length) return false;
      hit = matchHeader(headers);
      if (hit) break;
      var h = headers[0];
      var diff = (parts.y - h.y) * 12 + (parts.m - h.m);
      var arrows = findCalendarArrows(h.el);
      var btn = Math.abs(diff) >= 12 ? (diff > 0 ? arrows.nextY : arrows.prevY) : (diff > 0 ? arrows.nextM : arrows.prevM);
      if (!btn) return false;
      fireMouse(btn, 'mousedown'); fireMouse(btn, 'mouseup'); fireMouse(btn, 'click');
      await sleep(90);
      var h2 = findCalendarHeader();
      if (h2 && h2.y === h.y && h2.m === h.m) return false; // 点了没反应，防死循环
    }

    var targetDay = parts.d || 1;
    var dayContainer = (hit && hit.el.closest && hit.el.closest(PICKER_PANEL_SEL)) || document.body;
    var dayEl = pickDay(dayContainer, targetDay);
    if (!dayEl) return false;
    fireMouse(dayEl, 'mouseover');
    fireMouse(dayEl, 'mousedown');
    fireMouse(dayEl, 'mouseup');
    fireMouse(dayEl, 'click');
    await sleep(100);

    var ok = verifyDate(readShown(el), parts);
    if (ok) el.dispatchEvent(new Event('change', { bubbles: true }));
    else closePanel();
    return ok;
  }

  // 在触发器或浮层中寻找可输入筛选的搜索框（用于虚拟滚动 / 全国高校类长下拉）
  function findSearchInput(trigger, panels) {
    if (trigger && trigger.tagName === 'INPUT' && !trigger.readOnly && !trigger.disabled) return trigger;
    var scopes = [trigger].concat(panels || []);
    for (var i = 0; i < scopes.length; i++) {
      var sc = scopes[i];
      if (!sc || !sc.querySelectorAll) continue;
      var ins = sc.querySelectorAll('input');
      for (var j = 0; j < ins.length; j++) {
        var inp = ins[j];
        var tp = (inp.type || 'text').toLowerCase();
        if (tp === 'hidden' || tp === 'checkbox' || tp === 'radio') continue;
        if (inp.disabled || inp.readOnly || !visible(inp)) continue;
        return inp;
      }
    }
    return null;
  }

  /**
   * 自定义下拉统一入口（含搜索筛选/级联/日历）：模拟真人"点开→(输入搜索)→点选"，写后读回验证。
   * 级联（省/市/县）：逐级点击，每轮排除已点过的节点，直到回读匹配。
   * 失败绝不直接写 value —— 那是框架状态错乱、保存报错的根源。
   */
  async function fillCustomDropdown(el, value, opts) {
    opts = opts || {};
    var delayMs = typeof opts.delayMs === 'number' ? opts.delayMs : 80;
    var searchDelayMs = typeof opts.searchDelayMs === 'number' ? opts.searchDelayMs : 220;

    el.focus && el.focus();
    fireMouse(el, 'mousedown');
    fireMouse(el, 'mouseup');
    fireMouse(el, 'click');

    var panelOpts = [];
    for (var i = 0; i < 8; i++) {
      await sleep(delayMs);
      panelOpts = collectPanelOptions(el);
      if (panelOpts.length || findCalendarHeader()) break;
    }

    if (!panelOpts.length && !findCalendarHeader()) {
      var searchOnly = findSearchInput(el, findVisiblePanels(el));
      if (searchOnly) {
        typeInto(searchOnly, value);
        await sleep(searchDelayMs);
        panelOpts = collectPanelOptions(el);
      }
    }

    if (!panelOpts.length && !findCalendarHeader()) {
      // 浮层没出现：若是可编辑输入（自动补全型），退回键入路径并验证
      if (el.tagName === 'INPUT' && !el.readOnly) {
        setNativeValue(el, value);
        await sleep(delayMs);
        return shownMatches(readShown(el), value);
      }
      return false;
    }

    // 日期面板：支持中文/英文月头、年月面板与双面板
    if (findCalendarHeader()) return driveCalendar(el, value);

    // 普通下拉 or 级联：逐级点选，首轮未命中时尝试搜索框筛选（虚拟滚动列表）
    var clicked = [];
    var searched = false;
    for (var round = 0; round < 4; round++) {
      var avail = panelOpts.filter(function (o) { return clicked.indexOf(o.el) < 0; });
      if (!avail.length) break;
      var idx = matchOption(avail.map(function (o) { return { text: o.text, value: '' }; }), value);
      if (idx < 0 && !searched) {
        var searchEl = findSearchInput(el, findVisiblePanels(el));
        if (searchEl) {
          searched = true;
          typeInto(searchEl, value);
          try { searchEl.dispatchEvent(new Event('compositionend', { bubbles: true })); } catch (e) {}
          await sleep(searchDelayMs);
          panelOpts = collectPanelOptions(el);
          avail = panelOpts.filter(function (o) { return clicked.indexOf(o.el) < 0; });
          idx = matchOption(avail.map(function (o) { return { text: o.text, value: '' }; }), value);
        }
      }
      if (idx < 0) break;
      var target = avail[idx].el;
      clicked.push(target);
      fireMouse(target, 'mouseover');
      fireMouse(target, 'mousedown');
      fireMouse(target, 'mouseup');
      fireMouse(target, 'click');
      await sleep(Math.max(delayMs, 20));

      if (shownMatches(readShown(el), value)) {
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      panelOpts = collectPanelOptions(el); // 级联下一列出现
      if (!panelOpts.length) break;
    }
    closePanel();
    return false;
  }

  /* ---------- 选项清单读取 / 按文本回填（AI 语义映射用） ---------- */

  /**
   * 读取一个选项型控件当前的全部备选项文本。
   * - select：直接读 <option>
   * - dropdown：点开浮层读候选项后收起（浮层是全局的，读完必须关，避免影响后续字段）
   * - radio：同 name 分组的各选项标签
   */
  async function readOptions(field) {
    var el = field.el;
    if (!el) return [];
    var tag = (el.tagName || '').toLowerCase();

    if (tag === 'select') {
      return Array.prototype.slice.call(el.options || [])
        .map(function (o) { return WB.cleanText(o.textContent || o.value || ''); })
        .filter(Boolean);
    }

    if (field.control === 'dropdown') {
      el.focus && el.focus();
      fireMouse(el, 'mousedown');
      fireMouse(el, 'mouseup');
      fireMouse(el, 'click');
      var opts = [];
      for (var i = 0; i < 6; i++) {
        await sleep(80);
        opts = collectPanelOptions(el);
        if (opts.length) break;
      }
      closePanel();
      return opts.map(function (o) { return o.text; }).filter(Boolean);
    }

    var name = el.getAttribute && el.getAttribute('name');
    if (name) {
      var group = Array.prototype.slice.call(document.querySelectorAll('input[name="' + name.replace(/"/g, '\\"') + '"]'));
      return group.map(function (r) {
        var lab = r.closest ? (r.closest('label') || {}).textContent : '';
        return WB.cleanText(lab || r.value || '');
      }).filter(Boolean);
    }
    return [];
  }

  /**
   * 按选项文本回填（AI 已选出具体选项后走这条）。
   * 复用现有"点选 + 回读验证"链路：把选项文本当目标值传进去，必然精确命中。
   */
  async function applyOptionByText(field, text) {
    if (!field || !text) return false;
    var el = field.el;
    if (field.control === 'select') return setNativeSelect(el, text);
    if (field.control === 'dropdown') return await fillCustomDropdown(el, text);
    if (field.control === 'radio' || field.control === 'checkbox') return clickChoice(field, text);
    return false;
  }

  /**
   * 读取用户当前在网页里手动选好/填好的值（用于「记值」功能）。
   * 占位提示语（"请选择..."）视为空值。
   */
  function readCurrentValue(field) {
    if (!field || !field.el) return '';
    var el = field.el;
    var tag = (el.tagName || '').toLowerCase();

    if (field.control === 'select' || tag === 'select') {
      var idx = typeof el.selectedIndex === 'number' ? el.selectedIndex : -1;
      var opt = idx >= 0 && el.options ? el.options[idx] : null;
      if (!opt) return '';
      var t = WB.cleanText(opt.textContent || '');
      if (!t || /^(请选择|请输入|select)/i.test(t)) return '';
      if (!opt.value && /^(请选择|请输入|select|--)/i.test(t)) return '';
      return t;
    }

    if (field.control === 'radio') {
      var name = el.getAttribute && el.getAttribute('name');
      var group = name && typeof document !== 'undefined' && document.querySelectorAll
        ? Array.prototype.slice.call(document.querySelectorAll('input[name="' + name.replace(/"/g, '\\"') + '"]'))
        : [el];
      for (var i = 0; i < group.length; i++) {
        if (group[i].checked) {
          var lab = group[i].closest ? group[i].closest('label') : null;
          return WB.cleanText((lab && lab.textContent) || group[i].value || '');
        }
      }
      return '';
    }

    if (field.control === 'checkbox') {
      if (!el.checked) return '';
      var cbLab = el.closest ? el.closest('label') : null;
      return WB.cleanText((cbLab && cbLab.textContent) || el.value || '');
    }

    if (field.control === 'dropdown') {
      var shown = readShown(el);
      return /^(请选择|请输入|select)/i.test(shown) ? '' : shown;
    }

    if (field.control === 'contenteditable') {
      return WB.cleanText(el.textContent || '');
    }

    return WB.cleanText(el.value || '');
  }

  function clickChoice(field, value) {
    var el = field.el;
    var name = el.getAttribute && el.getAttribute('name');
    var group = [];
    if (name) {
      group = Array.prototype.slice.call(document.querySelectorAll('input[name="' + name.replace(/"/g, '\\"') + '"]'));
    }
    if (!group.length) group = [el];

    var want = WB.normalize(value);
    var target = null;
    for (var i = 0; i < group.length; i++) {
      var cand = group[i];
      var txt = WB.normalize((cand.value || '') + ' ' + (cand.closest ? (cand.closest('label') || {}).textContent || '' : ''));
      if (WB.hitLevel(txt, want) > 0) { target = cand; break; }
    }
    if (!target && el.type === 'checkbox') target = el;
    if (!target) return false;

    var shouldBeChecked = el.type === 'checkbox' ? !!value : true;
    if (target.checked === shouldBeChecked) return true;
    target.click();
    return true;
  }

  function setContentEditable(el, value) {
    el.focus();
    var sel = window.getSelection();
    var range = document.createRange();
    range.selectNodeContents(el);
    if (sel) { sel.removeAllRanges(); sel.addRange(range); }
    var ok = false;
    try {
      ok = document.execCommand('insertText', false, value);
    } catch (e) { ok = false; }
    if (!ok) {
      el.innerHTML = String(value).replace(/</g, '&lt;');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }

  // 日期控件：按 input 的实际类型补齐格式
  function toDateValue(value, el) {
    var v = String(value || '').trim();
    if (!v) return '';
    var type = (el.type || 'text').toLowerCase();
    if (type === 'month') return /^\d{4}-\d{2}$/.test(v) ? v : v.slice(0, 7);
    if (type === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
      if (/^\d{4}-\d{2}$/.test(v)) return v + '-01';
      if (/^\d{4}$/.test(v)) return v + '-01-01';
    }
    return v;
  }

  /* ---------- 单字段填充 ---------- */

  async function fillOne(field, profile, opts) {
    opts = opts || {};
    var id = field.id;

    if (!field.match || !field.match.path) {
      return { id: id, ok: false, skipped: true, reason: '未识别' };
    }

    var value = resolveValue(profile, field.match.path, field.occurrence);
    if (!value) {
      return { id: id, ok: false, skipped: true, reason: '档案中无此值' };
    }

    // 该站这个字段上次记住过具体选项文本（AI 选中或手工确认），且档案值没变 → 直接用，不再猜
    var isOptionType = field.control === 'select' || field.control === 'dropdown' || field.control === 'radio';
    if (isOptionType && opts.rememberedOption && opts.rememberedFor === String(value)) {
      value = opts.rememberedOption;
    }

    var el = field.el;
    try {
      switch (field.control) {
        case 'file':
          return { id: id, ok: false, skipped: true, reason: '文件上传需手动操作' };
        case 'select': {
          var okSel = setNativeSelect(el, value);
          return okSel
            ? { id: id, ok: true, reason: '已选择', value: value }
            : { id: id, ok: false, reason: '选项未匹配，可手动选后点「记值」', value: value };
        }
        case 'dropdown': {
          // 自定义下拉：只走点选流程，绝不直接写 value（会导致框架状态错乱、保存报错）
          var okDd = await fillCustomDropdown(el, value);
          return okDd
            ? { id: id, ok: true, reason: '已选择', value: value }
            : { id: id, ok: false, reason: '未能选中，请手动选择后点「记值」', value: value };
        }
        case 'radio':
        case 'checkbox': {
          var okRc = clickChoice(field, value);
          return okRc
            ? { id: id, ok: true, reason: '已选中', value: value }
            : { id: id, ok: false, reason: '选项未匹配，可手动选后点「记值」', value: value };
        }
        case 'contenteditable':
          setContentEditable(el, value);
          return { id: id, ok: true, reason: '已写入', value: value };
        case 'date':
          setNativeValue(el, toDateValue(value, el));
          return { id: id, ok: true, reason: '已写入', value: value };
        default:
          setNativeValue(el, value);
          return { id: id, ok: true, reason: '已写入', value: value };
      }
    } catch (err) {
      return { id: id, ok: false, reason: '写入失败：' + (err && err.message ? err.message : '未知错误') };
    }
  }

  /* ---------- 动态重复行 ---------- */

  // 表单里该区块已有多少行
  function countRows(fields, group) {
    var max = -1;
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].sectionGroup === group) {
        if (fields[i].occurrence > max) max = fields[i].occurrence;
      }
    }
    return max + 1;
  }

  function isAddButton(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'input') return (el.type || '').toLowerCase() === 'button' && /添加|新增|增加/.test(el.value || '');
    if (tag !== 'button' && tag !== 'a' && tag !== 'span' && tag !== 'div') return false;
    var t = WB.cleanText(el.textContent || '');
    if (!t || t.length > 12) return false;
    if (/附件|简历|文件|照片|证书|作品/.test(t)) return false;
    return /添加|新增|增加|^\+$/.test(t);
  }

  // 从某个字段往上找最近的"添加"按钮（优先使用平台 Adapter 选择器）
  function findAddButton(fieldEl, adapter) {
    var node = fieldEl;
    var adapterSel = adapter && adapter.addButtonSelectors && adapter.addButtonSelectors.length
      ? adapter.addButtonSelectors.join(',') : '';
    for (var level = 0; level < 6 && node && node.nodeType === 1; level++) {
      if (adapterSel && node.querySelectorAll) {
        var acands = node.querySelectorAll(adapterSel);
        for (var a = 0; a < acands.length; a++) {
          var at = WB.cleanText(acands[a].textContent || '');
          if (!/附件|简历|文件|照片|证书|作品/.test(at)) return acands[a];
        }
      }
      var cands = node.querySelectorAll('button, a, span, div, input[type="button"]');
      for (var i = 0; i < cands.length; i++) {
        if (isAddButton(cands[i])) return cands[i];
      }
      node = node.parentElement;
    }
    return null;
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  /**
   * 展开动态行：档案里该分组有 N 条，表单里只有 M 行时，点 (N-M) 次"添加"
   * 双重保护：最多点 10 次 + 每次点击后重算行数，行数不再变化时立即退出
   */
  async function expandRows(fields, profile, opts) {
    opts = opts || {};
    if (opts.expandRows === false) return { added: 0 };

    var delayMs = typeof opts.delayMs === 'number' ? opts.delayMs : 150;
    var recount = typeof opts.recount === 'function' ? opts.recount : (
      WB.scanner && WB.matcher ? function (group) {
        var scanned = WB.matcher.matchAll(WB.scanner.scan(), {});
        return countRows(scanned, group);
      } : null
    );

    var groups = ['education', 'campus', 'internships', 'projects', 'awards', 'family'];
    var added = 0;

    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      var need = (profile[group] || []).length;
      if (!need) continue;

      var have = countRows(fields, group);
      if (have >= need) continue;

      // 找该区块里最后一个字段作为定位锚点
      var anchor = null;
      for (var i = fields.length - 1; i >= 0; i--) {
        if (fields[i].sectionGroup === group) { anchor = fields[i].el; break; }
      }
      if (!anchor) continue;

      var btn = findAddButton(anchor, opts.adapter);
      if (!btn) continue;

      var guard = 0;
      while (have < need && guard < 10) {
        btn.click();
        await sleep(delayMs);
        guard += 1;
        if (recount) {
          var next = recount(group);
          if (next <= have) break;
          added += (next - have);
          have = next;
        } else {
          added += 1;
          have += 1;
        }
      }
    }
    return { added: added };
  }

  /* ---------- 一键撤销快照 / 恢复 ---------- */

  function captureSnapshot(fields) {
    return (fields || []).map(function (f) {
      var el = f && f.el;
      var ctrl = f && f.control;
      if (!el) return { id: f && f.id, control: ctrl, el: null, canRestore: false };

      if (ctrl === 'file') {
        return { id: f.id, control: ctrl, el: el, canRestore: false };
      }
      if (ctrl === 'select') {
        return {
          id: f.id, control: ctrl, el: el,
          selectedIndex: typeof el.selectedIndex === 'number' ? el.selectedIndex : -1,
          value: el.value || '',
          canRestore: true
        };
      }
      if (ctrl === 'radio') {
        var name = el.getAttribute && el.getAttribute('name');
        var group = name && typeof document !== 'undefined' && document.querySelectorAll
          ? Array.prototype.slice.call(document.querySelectorAll('input[name="' + name.replace(/"/g, '\\"') + '"]'))
          : [el];
        var checkedEl = null;
        for (var i = 0; i < group.length; i++) {
          if (group[i].checked) { checkedEl = group[i]; break; }
        }
        return { id: f.id, control: ctrl, el: el, group: group, checkedEl: checkedEl, canRestore: true };
      }
      if (ctrl === 'checkbox') {
        return { id: f.id, control: ctrl, el: el, checked: !!el.checked, canRestore: true };
      }
      if (ctrl === 'contenteditable') {
        return { id: f.id, control: ctrl, el: el, innerHTML: el.innerHTML || '', canRestore: true };
      }
      if (ctrl === 'dropdown') {
        if (el.tagName === 'INPUT' && !el.readOnly) {
          return { id: f.id, control: ctrl, el: el, value: el.value || '', canRestore: true };
        }
        return { id: f.id, control: ctrl, el: el, canRestore: false };
      }
      return { id: f.id, control: ctrl, el: el, value: el.value || '', canRestore: true };
    });
  }

  function restoreSnapshot(snapshot) {
    var restored = 0;
    var skipped = 0;
    (snapshot || []).forEach(function (item) {
      if (!item || !item.el || !item.canRestore) { skipped += 1; return; }
      var el = item.el;
      try {
        if (item.control === 'select') {
          var desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
          if (desc && desc.set) desc.set.call(el, item.value);
          else el.value = item.value;
          if (typeof item.selectedIndex === 'number') el.selectedIndex = item.selectedIndex;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true }));
          restored += 1;
          return;
        }
        if (item.control === 'radio') {
          if (item.checkedEl) {
            if (!item.checkedEl.checked) {
              if (item.checkedEl.click) item.checkedEl.click();
              else item.checkedEl.checked = true;
            }
          } else {
            (item.group || [el]).forEach(function (r) { r.checked = false; });
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
          restored += 1;
          return;
        }
        if (item.control === 'checkbox') {
          if (!!el.checked !== !!item.checked) {
            if (el.click) el.click();
            else {
              el.checked = !!item.checked;
              el.dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
          restored += 1;
          return;
        }
        if (item.control === 'contenteditable') {
          el.innerHTML = item.innerHTML;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          restored += 1;
          return;
        }
        setNativeValue(el, item.value);
        restored += 1;
      } catch (e) {
        skipped += 1;
      }
    });
    return { restored: restored, skipped: skipped };
  }

  WB.filler = {
    resolveValue: resolveValue,
    setNativeValue: setNativeValue,
    matchOption: matchOption,
    setNativeSelect: setNativeSelect,
    fillCustomDropdown: fillCustomDropdown,
    readOptions: readOptions,
    applyOptionByText: applyOptionByText,
    readCurrentValue: readCurrentValue,
    captureSnapshot: captureSnapshot,
    restoreSnapshot: restoreSnapshot,
    parseDateParts: parseDateParts,
    parseCalendarHeaderText: parseCalendarHeaderText,
    matchMonthText: matchMonthText,
    findSearchInput: findSearchInput,
    verifyDate: verifyDate,
    shownMatches: shownMatches,
    fillOne: fillOne,
    countRows: countRows,
    findAddButton: findAddButton,
    expandRows: expandRows,
    sleep: sleep
  };
})(globalThis);
