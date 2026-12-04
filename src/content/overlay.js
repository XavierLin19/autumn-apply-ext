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

  function mark(el, kind) {
    if (!el || !el.style) return;
    el.setAttribute(MARK, kind);
    el.style.outline = '2px solid ' + (COLORS[kind] || COLORS.skip);
    el.style.outlineOffset = '1px';
    el.style.transition = 'outline-color .2s';
  }

  function clear() {
    var nodes = document.querySelectorAll('[' + MARK + ']');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].removeAttribute(MARK);
      nodes[i].style.outline = '';
      nodes[i].style.outlineOffset = '';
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
