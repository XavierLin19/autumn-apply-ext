/* 页面内高亮：绿色=已填充，琥珀=待确认，红色=失败 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  var MARK = 'data-wb-mark';
  var COLORS = {
    ok: '#0F6E56',
    confirm: '#854F0B',
    fail: '#A32D2D',
    skip: '#888780'
  };

  // 记录被标色元素的原始行内样式，支持跨 Shadow DOM 精确还原与清理
  var marked = [];

  function findEntry(el) {
    for (var i = 0; i < marked.length; i++) {
      if (marked[i].el === el) return marked[i];
    }
    return null;
  }

  function mark(el, kind) {
    if (!el || !el.style) return;
    if (!findEntry(el)) {
      marked.push({
        el: el,
        outline: el.style.outline || '',
        outlineOffset: el.style.outlineOffset || '',
        transition: el.style.transition || ''
      });
    }
    el.setAttribute && el.setAttribute(MARK, kind);
    el.style.outline = '2px solid ' + (COLORS[kind] || COLORS.skip);
    el.style.outlineOffset = '1px';
    el.style.transition = 'outline-color .2s';
  }

  function clear() {
    marked.forEach(function (rec) {
      var el = rec.el;
      if (!el) return;
      el.removeAttribute && el.removeAttribute(MARK);
      if (el.style) {
        el.style.outline = rec.outline;
        el.style.outlineOffset = rec.outlineOffset;
        el.style.transition = rec.transition;
      }
    });
    marked = [];

    if (typeof document !== 'undefined' && document.querySelectorAll) {
      var nodes = document.querySelectorAll('[' + MARK + ']');
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].removeAttribute(MARK);
        if (nodes[i].style) {
          nodes[i].style.outline = '';
          nodes[i].style.outlineOffset = '';
        }
      }
    }
  }

  function apply(fields, results) {
    var byId = {};
    (results || []).forEach(function (r) { byId[r.id] = r; });
    fields.forEach(function (f) {
      var r = byId[f.id];
      if (!r) return;
      if (r.ok) mark(f.el, 'ok');
      else if (r.pending) mark(f.el, 'confirm');
      else if (r.reason === '未识别' || (r.reason && /未匹配|未能选中|写入失败/.test(r.reason))) mark(f.el, 'fail');
      else mark(f.el, 'skip');
    });
  }

  function markPending(fields) {
    fields.forEach(function (f) {
      if (f.match && f.match.status === 'confirm') mark(f.el, 'confirm');
    });
  }

  WB.overlay = { mark: mark, clear: clear, apply: apply, markPending: markPending };
})(globalThis);
