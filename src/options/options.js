/* 档案编辑页：按词典生成表单，支持多套档案与可增删条目 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var REPEAT_GROUPS = [
    { group: 'education', title: '教育经历', blank: function () { return WB.blankEducation(); } },
    { group: 'campus', title: '校园经历', blank: function () { return WB.blankCampus(); } },
    { group: 'internships', title: '实习 / 工作经历', blank: function () { return WB.blankInternship(); } },
    { group: 'projects', title: '项目经历', blank: function () { return WB.blankProject(); } },
    { group: 'awards', title: '获奖情况', blank: function () { return WB.blankAward(); } },
    { group: 'family', title: '家庭成员及主要社会关系', blank: function () { return WB.blankFamily(); } }
  ];

  var FLAT_GROUPS = [
    { group: 'basics', title: '基本信息' },
    { group: 'skills', title: '技能与证书' }
  ];

  var state = { profile: null, index: null };

  function setHint(text, kind) {
    var el = $('hint');
    el.textContent = text;
    el.className = 'hint' + (kind ? ' ' + kind : '');
  }

  function leavesOf(group) {
    return WB.DICT.filter(function (e) { return e.group === group; });
  }

  function inputField(label, value, dataPath, multiline) {
    var wrap = document.createElement('div');
    wrap.className = 'f';

    var lab = document.createElement('label');
    lab.textContent = label;
    lab.setAttribute('for', 'i_' + dataPath.replace(/[^a-z0-9]/gi, '_'));

    var input = document.createElement(multiline ? 'textarea' : 'input');
    if (!multiline) input.type = 'text';
    input.id = lab.getAttribute('for');
    input.value = value || '';
    input.setAttribute('data-path', dataPath);

    wrap.appendChild(lab);
    wrap.appendChild(input);
    return wrap;
  }

  function flatCard(meta) {
    var card = document.createElement('div');
    card.className = 'card';
    var h = document.createElement('h3');
    h.textContent = meta.title;
    card.appendChild(h);

    var grid = document.createElement('div');
    grid.className = 'grid';
    leavesOf(meta.group).forEach(function (entry) {
      var leaf = entry.path.split('.')[1];
      var cur = (state.profile[meta.group] || {})[leaf] || '';
      grid.appendChild(inputField(entry.label, cur, meta.group + '.' + leaf, /description|selfEvaluation|address/i.test(leaf)));
    });
    card.appendChild(grid);
    return card;
  }

  function repeatCard(meta) {
    var card = document.createElement('div');
    card.className = 'card';

    var h = document.createElement('h3');
    h.textContent = meta.title;
    var add = document.createElement('button');
    add.className = 'add';
    add.textContent = '+ 添加一条';
    add.addEventListener('click', function () {
      (state.profile[meta.group] = state.profile[meta.group] || []).push(meta.blank());
      refreshAll();
    });
    h.appendChild(add);
    card.appendChild(h);

    var list = state.profile[meta.group] || [];
    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'item-hd';
      empty.textContent = '暂无记录';
      card.appendChild(empty);
      return card;
    }

    list.forEach(function (item, idx) {
      var box = document.createElement('div');
      box.className = 'item';

      var hd = document.createElement('div');
      hd.className = 'item-hd';
      var no = document.createElement('span');
      no.textContent = '第 ' + (idx + 1) + ' 条';
      var rm = document.createElement('button');
      rm.className = 'rm';
      rm.textContent = '删除';
      rm.addEventListener('click', function () {
        state.profile[meta.group].splice(idx, 1);
        refreshAll();
      });
      hd.appendChild(no);
      hd.appendChild(rm);
      box.appendChild(hd);

      var grid = document.createElement('div');
      grid.className = 'grid';
      leavesOf(meta.group).forEach(function (entry) {
        var leaf = entry.path.split('.')[1];
        grid.appendChild(inputField(entry.label, item[leaf] || '', meta.group + '.' + idx + '.' + leaf, /description/i.test(leaf)));
      });
      box.appendChild(grid);
      card.appendChild(box);
    });

    return card;
  }

  /* ---------- 渲染层（统一入口 refreshAll） ---------- */

  function renderSelect() {
    var sel = $('profileSel');
    sel.innerHTML = '';
    ((state.index && state.index.list) || []).forEach(function (p) {
      var o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.label;
      if (state.profile && p.id === state.profile.id) o.selected = true;
      sel.appendChild(o);
    });
    $('labelInput').value = state.profile ? state.profile.label : '';
  }

  function renderForm() {
    var box = $('form');
    box.innerHTML = '';
    if (!state.profile) {
      var e = document.createElement('div');
      e.className = 'hint';
      e.textContent = '还没有档案，点右上角「新建档案」。';
      box.appendChild(e);
      return;
    }
    FLAT_GROUPS.forEach(function (m) { box.appendChild(flatCard(m)); });
    REPEAT_GROUPS.forEach(function (m) { box.appendChild(repeatCard(m)); });
  }

  function refreshAll() {
    renderSelect();
    renderForm();
  }

  /* ---------- 行为层 ---------- */

  function load(id) {
    return WB.storage.getProfile(id).then(function (p) {
      state.profile = p || WB.emptyProfile('p' + Date.now(), '新档案');
      return WB.storage.getIndex();
    }).then(function (index) {
      state.index = index;
      refreshAll();
    });
  }

  function collectFromDom() {
    var nodes = document.querySelectorAll('[data-path]');
    var p = state.profile;
    for (var i = 0; i < nodes.length; i++) {
      var path = nodes[i].getAttribute('data-path');
      var val = nodes[i].value;
      var parts = path.split('.');
      if (parts.length === 2) {
        p[parts[0]] = p[parts[0]] || {};
        p[parts[0]][parts[1]] = val;
      } else if (parts.length === 3) {
        var g = parts[0], idx = parseInt(parts[1], 10), leaf = parts[2];
        p[g] = p[g] || [];
        if (!p[g][idx]) p[g][idx] = {};
        p[g][idx][leaf] = val;
      }
    }
    p.label = $('labelInput').value || p.label;
    return p;
  }

  function onSave() {
    var p = collectFromDom();
    WB.storage.saveProfile(p).then(function () {
      return WB.storage.setActive(p.id);
    }).then(function () {
      return WB.storage.getIndex();
    }).then(function (index) {
      state.index = index;
      refreshAll();
      setHint('已保存到本机。', 'ok');
    }).catch(function (err) { setHint('保存失败：' + err.message, 'err'); });
  }

  function onNew() {
    var p = WB.emptyProfile('p' + Date.now(), '新档案');
    WB.storage.saveProfile(p).then(function () { return WB.storage.setActive(p.id); })
      .then(function () { return load(p.id); })
      .then(function () { setHint('已新建档案，填写后记得保存。'); })
      .catch(function (err) { setHint('新建失败：' + err.message, 'err'); });
  }

  function onDelete() {
    if (!state.profile) return;
    if (!window.confirm('确定删除档案「' + state.profile.label + '」？此操作不可恢复，建议先导出备份。')) return;
    WB.storage.deleteProfile(state.profile.id)
      .then(function () { return load(); })
      .then(function () { setHint('已删除。'); })
      .catch(function (err) { setHint('删除失败：' + err.message, 'err'); });
  }

  function onExport() {
    WB.storage.exportAll().then(function (data) {
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var name = '网申档案备份-' + new Date().toISOString().slice(0, 10) + '.json';
      if (chrome.downloads && chrome.downloads.download) {
        chrome.downloads.download({ url: url, filename: name, saveAs: true });
      } else {
        var a = document.createElement('a');
        a.href = url; a.download = name; a.click();
      }
      setHint('已导出备份文件。', 'ok');
    }).catch(function (err) { setHint('导出失败：' + err.message, 'err'); });
  }

  function onImport(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = JSON.parse(String(reader.result)); }
      catch (e) { setHint('不是有效的 JSON 文件。', 'err'); return; }
      WB.storage.importAll(data).then(function () { return load(); })
        .then(function () { setHint('导入完成。', 'ok'); })
        .catch(function (err) { setHint('导入失败：' + err.message, 'err'); });
    };
    reader.readAsText(file);
  }

  document.addEventListener('DOMContentLoaded', function () {
    load();
    $('btnSave').addEventListener('click', onSave);
    $('btnImport0').addEventListener('click', function () { location.href = 'import.html'; });
    $('btnNew').addEventListener('click', onNew);
    $('btnDel').addEventListener('click', onDelete);
    $('btnExport').addEventListener('click', onExport);
    $('btnImport').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) onImport(f);
      e.target.value = '';
    });
    $('profileSel').addEventListener('change', function (e) { load(e.target.value); });
  });
})();
