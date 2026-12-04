/* 候选控件扫描：采集线索、识别区块、穿透 Shadow DOM */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  var SKIP_TYPES = ['hidden', 'submit', 'button', 'reset', 'image'];
  var SELECTOR = 'input, textarea, select, [contenteditable="true"]';
  var CUSTOM_DROPDOWN_SEL = '[role="combobox"], [aria-haspopup="listbox"], .ant-select-selector, .el-select__wrapper, .el-cascader, .ivu-select-selection, .select2-selection, .next-select, .mtd-select';
  var FORM_ITEM_SEL = '.ant-form-item, .el-form-item, .ivu-form-item, .next-form-item, .mtd-form-item, .t-form__item, .form-item, .form-group';
  var FORM_LABEL_SEL = '.ant-form-item-label, .el-form-item__label, .ivu-form-item-label, .next-form-item-label, .mtd-form-item-label, .t-form__label, label';

  // 常见 UI 库的下拉类 class 特征（ant/element/iview/uView/select2/Moka/北森/飞书 等）
  var DROPDOWN_CLASS = /(ant-select|ant-picker|el-select|el-date-editor|el-cascader|ivu-select|u-select|select2|selectpicker|next-select|mtd-select|sd-Select|phoenix-select|atsx-select|combobox|cascader|treeselect|autosuggest)/i;

  /**
   * 自定义下拉识别：外观是输入框或纯 div/button、交互靠点选的控件。
   * 这类控件直接写 value 框架状态不会更新，必须走"点开浮层→点选项"流程。
   * 信号：role/aria-haspopup、UI 库 class、"请选择"占位符（中文表单强信号）
   */
  function looksLikeDropdown(el) {
    var role = (el.getAttribute && el.getAttribute('role')) || '';
    var hint = (el.getAttribute && el.getAttribute('aria-haspopup')) || '';
    if (role === 'combobox' || role === 'listbox') return true;
    if (hint === 'listbox' || hint === 'menu' || hint === 'true') return true;
    var cls = '';
    if (el.className && typeof el.className === 'string') cls = el.className;
    else if (el.className && el.className.baseVal !== undefined) cls = el.className.baseVal;
    var tag = (el.tagName || '').toLowerCase();
    var ro = el.readOnly === true;
    var ph = (el.getAttribute && el.getAttribute('placeholder')) || '';
    if (tag !== 'input') {
      if (DROPDOWN_CLASS.test(cls)) return true;
      var txt = WB.cleanText(el.textContent || '');
      if (txt && txt.length <= 24 && /^\s*请选择/.test(txt)) return true;
      return false;
    }
    if (ro && (DROPDOWN_CLASS.test(cls) || /^\s*请选择/.test(ph))) return true;
    // 非只读但占位符是"请选择"：几乎都是选择器而非自由输入
    if (!ro && /^\s*请选择/.test(ph)) return true;
    return false;
  }

  function controlType(el) {
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea') return 'textarea';
    if (tag === 'select') return 'select';
    if (tag === 'input') {
      var t = (el.type || 'text').toLowerCase();
      if (t === 'radio') return 'radio';
      if (t === 'checkbox') return 'checkbox';
      if (t === 'file') return 'file';
      if (t === 'date' || t === 'month' || t === 'datetime-local') return 'date';
      if (looksLikeDropdown(el)) return 'dropdown';
      return 'text';
    }
    if (el.isContentEditable) return 'contenteditable';
    if (looksLikeDropdown(el)) return 'dropdown';
    return 'text';
  }

  function textOf(node) {
    return node ? WB.cleanText(node.textContent || '') : '';
  }

  // 标题类元素的候选选择器。老式网申（ASP.NET 等）常用 b/span/div 而非 h1-h6
  var HEAD_SEL = 'h1,h2,h3,h4,h5,h6,legend,th,caption,.section-title,.form-title,.panel-title,[class*="title"],b,strong';

  function mergeSel(base, extraList) {
    if (!extraList || !extraList.length) return base;
    return base + ',' + extraList.join(',');
  }

  // 向上找区块标题：fieldset>legend、section 的标题子元素、前一个标题兄弟
  function findSectionText(el, adapter) {
    var headSel = mergeSel(HEAD_SEL, adapter && adapter.sectionSelectors);
    var node = el;
    var fallback = '';
    for (var level = 0; level < 8 && node && node.nodeType === 1; level++) {
      // fieldset / legend
      if (node.tagName === 'FIELDSET') {
        var lg = node.querySelector('legend');
        if (lg) return textOf(lg);
      }
      // 容器内的第一个标题元素
      var heads = node.querySelectorAll ? node.querySelectorAll(headSel) : [];
      for (var i = 0; i < heads.length; i++) {
        var t = textOf(heads[i]);
        if (t && t.length <= 30 && WB.groupOfSectionText(t)) return t;
        if (t && t.length <= 30 && !fallback) fallback = t;
      }
      // 前一个兄弟若是标题
      var prev = node.previousElementSibling;
      if (prev && (HEAD_TEST_RE.test(prev.tagName) || /title|head/i.test(prev.className || ''))) {
        var pt = textOf(prev);
        if (pt) { if (WB.groupOfSectionText(pt)) return pt; if (!fallback) fallback = pt; }
      }
      node = node.parentElement;
    }
    return fallback;
  }

  var HEAD_TEST_RE = /^(H1|H2|H3|H4|H5|H6|B|STRONG|CAPTION)$/;

  /**
   * 邻近文本线索。
   * 关键认知：老式网申（table 布局）里，左侧单元格或紧邻兄弟就是"标签"，
   * 页面往往根本没有 <label> 元素。这类短文本必须按 label 权重计，
   * 否则像"姓名"这种最普通的字段都会因为权重不足而识别失败。
   */
  function neighborCue(el) {
    var parts = [];
    var td = el.closest ? el.closest('td,th') : null;
    if (td) {
      var prev = td.previousElementSibling;
      while (prev && prev.tagName !== 'TD' && prev.tagName !== 'TH') prev = prev.previousElementSibling;
      if (prev) parts.push(textOf(prev));
    }
    var sib = el.previousElementSibling;
    if (sib && !/^(INPUT|SELECT|TEXTAREA|LABEL)$/.test(sib.tagName)) parts.push(textOf(sib));

    var joined = parts.filter(Boolean).join(' ');
    if (!joined) return null;
    // 短文本 = 标签；长文本（整段说明）才按邻近文本降权
    return { text: joined, kind: joined.length <= 20 ? 'label' : 'neighbor' };
  }

  // UI 框架表单项标签（Ant Design / Element / Moka / 北森等常见 div+label 结构）
  function formItemLabel(el, adapter) {
    if (!el || !el.closest) return '';
    var itemSel = mergeSel(FORM_ITEM_SEL, adapter && adapter.formItemSelectors);
    var box = el.closest(itemSel);
    if (!box || !box.querySelectorAll) return '';
    var labelSel = mergeSel(FORM_LABEL_SEL, adapter && adapter.labelSelectors);
    var labs = box.querySelectorAll(labelSel);
    for (var i = 0; i < labs.length; i++) {
      var lab = labs[i];
      if (lab === el) continue;
      if (lab.contains && lab.contains(el)) continue;
      var t = textOf(lab);
      if (t && t.length <= 30) return t;
    }
    return '';
  }

  function labelText(el, adapter) {
    var out = [];
    if (el.id) {
      var lab = document.querySelector('label[for="' + el.id.replace(/"/g, '\\"') + '"]');
      if (lab) out.push(textOf(lab));
    }
    if (el.getAttribute) {
      var lb = el.getAttribute('aria-labelledby');
      if (lb) {
        lb.split(/\s+/).forEach(function (id) {
          var n = document.getElementById(id);
          if (n) out.push(textOf(n));
        });
      }
      var al = el.getAttribute('aria-label');
      if (al) out.push(al);
    }
    var wrapped = el.closest ? el.closest('label') : null;
    if (wrapped) out.push(textOf(wrapped));
    var fi = formItemLabel(el, adapter);
    if (fi) out.push(fi);
    var ph = el.getAttribute ? el.getAttribute('placeholder') : '';
    if (ph) out.push(ph);
    // 去重后拼接
    var seen = {};
    return out.filter(function (t) {
      if (!t || seen[t]) return false;
      seen[t] = 1;
      return true;
    }).join(' ');
  }

  function buildField(el, index, adapter) {
    var control = controlType(el);
    var label = WB.clip(labelText(el, adapter), 60);
    var sectionText = WB.clip(findSectionText(el, adapter), 30);
    var sectionGroup = WB.groupOfSectionText(sectionText);

    var attrs = [];
    if (el.getAttribute) {
      ['name', 'id', 'title', 'autocomplete'].forEach(function (a) {
        var v = el.getAttribute(a);
        if (v) attrs.push(v);
      });
    }

    var nc = neighborCue(el);
    var cues = [];
    if (label) cues.push({ text: label, kind: 'label' });
    if (nc && nc.text) cues.push(nc);
    if (attrs.length) cues.push({ text: attrs.join(' '), kind: 'attrs' });

    var fingerprint = makeFingerprint(
      sectionGroup,
      label || (nc && nc.text) || '',
      (el.getAttribute && el.getAttribute('name')) || '',
      control
    );

    return {
      id: 'f' + index,
      el: el,
      control: control,
      label: label || (nc && nc.text) || (attrs[0] || ''),
      cues: cues,
      sectionText: sectionText,
      sectionGroup: sectionGroup,
      fingerprint: fingerprint,
      occurrence: 0,
      match: null
    };
  }

  function makeFingerprint(sectionGroup, label, name, control) {
    return [
      sectionGroup || '_',
      WB.normalize(label || ''),
      WB.normalize(name || ''),
      control || 'text'
    ].join('|');
  }

  function hasBox(node) {
    if (!node || typeof node.getClientRects !== 'function') return true;
    var rects = node.getClientRects();
    if (!rects || !rects.length) return false;
    if (typeof node.getBoundingClientRect === 'function') {
      var r = node.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    }
    return true;
  }

  // 过滤不可见/折叠标签页里的隐藏控件，避免污染统计或顶偏 occurrence 序号
  function isVisible(el) {
    if (!el || el.hidden === true) return false;
    var cur = el;
    for (var depth = 0; depth < 32 && cur && cur.nodeType === 1; depth++) {
      if (cur.hidden === true) return false;
      if (cur.getAttribute && cur.getAttribute('aria-hidden') === 'true') return false;
      if (cur.style && (cur.style.display === 'none' || cur.style.visibility === 'hidden' || cur.style.visibility === 'collapse')) {
        return false;
      }
      if (typeof root.getComputedStyle === 'function') {
        try {
          var cs = root.getComputedStyle(cur);
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse')) return false;
        } catch (e) { /* 忽略非真实 DOM 节点 */ }
      }
      cur = cur.parentElement || (cur.parentNode && cur.parentNode.host) || null;
    }
    if (!hasBox(el)) {
      // 常见 UI 库会把原生 radio/checkbox 缩到 0x0，点击区域在包裹它的可见 label 上
      var isChoice = el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox');
      var wrapLabel = isChoice && el.closest ? el.closest('label') : null;
      if (wrapLabel && hasBox(wrapLabel)) return true;
      return false;
    }
    return true;
  }

  function collect(rootNode, out, adapter, seen) {
    seen = seen || [];
    var nodes = rootNode.querySelectorAll(SELECTOR);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.disabled) continue;
      if (!isVisible(el)) continue;
      if (el.tagName === 'INPUT' && SKIP_TYPES.indexOf((el.type || '').toLowerCase()) >= 0) continue;
      seen.push(el);
      out.push(buildField(el, out.length, adapter));
    }

    // 第二轮：扫描纯 div/button 触发的自定义下拉（排除已包含原生 input 的外层容器）
    var ddSel = mergeSel(CUSTOM_DROPDOWN_SEL, adapter && adapter.dropdownSelectors);
    var ddNodes = rootNode.querySelectorAll(ddSel);
    for (var d = 0; d < ddNodes.length; d++) {
      var dd = ddNodes[d];
      if (dd.disabled || (dd.getAttribute && dd.getAttribute('aria-disabled') === 'true')) continue;
      if (!isVisible(dd)) continue;
      var dup = false;
      for (var k = 0; k < seen.length; k++) {
        var s = seen[k];
        if (s === dd || (dd.contains && dd.contains(s)) || (s.contains && s.contains(dd))) {
          dup = true;
          break;
        }
      }
      if (dup) continue;
      seen.push(dd);
      out.push(buildField(dd, out.length, adapter));
    }

    // 穿透 Shadow DOM
    var all = rootNode.querySelectorAll('*');
    for (var j = 0; j < all.length; j++) {
      if (all[j].shadowRoot) collect(all[j].shadowRoot, out, adapter, seen);
    }
    return out;
  }

  function scan(adapter) {
    if (!adapter && WB.adapters && WB.adapters.getActive) adapter = WB.adapters.getActive();
    var fields = collect(document.body || document.documentElement, [], adapter, []);
    // DOM 顺序即视觉顺序，重复行按出现次序编号
    return fields;
  }

  // 序列化：去掉 DOM 引用，才能通过消息发给弹窗
  function serialize(fields) {
    return fields.map(function (f) {
      return {
        id: f.id,
        control: f.control,
        label: f.label,
        sectionText: f.sectionText,
        sectionGroup: f.sectionGroup,
        occurrence: f.occurrence,
        path: f.match ? f.match.path : '',
        matchLabel: f.match ? f.match.label : '',
        score: f.match ? f.match.score : 0,
        status: f.match ? f.match.status : 'ignore',
        source: f.match ? f.match.source : 'none'
      };
    });
  }

  WB.scanner = {
    scan: scan,
    serialize: serialize,
    findSectionText: findSectionText,
    formItemLabel: formItemLabel,
    controlType: controlType,
    makeFingerprint: makeFingerprint,
    isVisible: isVisible
  };
})(globalThis);
