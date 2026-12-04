/* 弹窗：扫描 / 填充 / 结果反馈 / 备份。所有渲染统一由 refreshAll 调度 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var state = {
    fields: [],
    results: {},
    index: null,
    activeId: '',
    host: '',
    busy: false,
    undoHistory: []
  };

  /* ---------- 工具 ---------- */

  function setHint(text, kind) {
    var el = $('hint');
    if (!el) return;
    el.textContent = text;
    el.className = 'hint' + (kind ? ' ' + kind : '');
  }

  function setBusy(v) {
    state.busy = v;
    $('btnScan').disabled = v;
    $('btnFill').disabled = v;
    $('btnAi').disabled = v;
  }

  // 与 manifest.json content_scripts 保持一致的注入顺序
  var CONTENT_FILES = [
    'src/shared/normalize.js',
    'src/shared/dict.js',
    'src/shared/adapters.js',
    'src/shared/schema.js',
    'src/shared/storage.js',
    'src/shared/matcher.js',
    'src/content/scanner.js',
    'src/content/filler.js',
    'src/content/overlay.js',
    'src/content/index.js'
  ];

  // 标签页若在扩展加载/重载之前就打开，内容脚本不存在，需按 frameIds 动态补注入
  function injectContentScripts(tabId, frameIds) {
    return new Promise(function (resolve, reject) {
      if (!chrome.scripting || !chrome.scripting.executeScript) {
        return reject(new Error('当前浏览器不支持动态注入，请刷新页面（F5）'));
      }
      var target = (frameIds && frameIds.length)
        ? { tabId: tabId, frameIds: frameIds }
        : { tabId: tabId, allFrames: true };
      chrome.scripting.executeScript({
        target: target,
        files: CONTENT_FILES
      }, function () {
        if (chrome.runtime.lastError) {
          return reject(new Error('注入失败（' + chrome.runtime.lastError.message + '），请刷新页面后重试'));
        }
        setTimeout(resolve, 150);
      });
    });
  }

  // 探测标签页内全部可访问的 frame（含 iframe），并自动给未就绪的 frame 补注入脚本
  function discoverAndEnsureFrames(tabId) {
    if (!chrome.scripting || !chrome.scripting.executeScript) {
      return Promise.resolve([0]);
    }
    return new Promise(function (resolve, reject) {
      chrome.scripting.executeScript({
        target: { tabId: tabId, allFrames: true },
        func: function () { return !!(globalThis.WB && globalThis.WB.content); }
      }, function (results) {
        if (chrome.runtime.lastError || !results || !results.length) {
          return reject(new Error('无法访问页面（' + ((chrome.runtime.lastError && chrome.runtime.lastError.message) || '受限页面') + '），请切换到招聘网站页面'));
        }
        var allIds = [];
        var missing = [];
        results.forEach(function (r) {
          var fid = typeof r.frameId === 'number' ? r.frameId : 0;
          allIds.push(fid);
          if (!r.result) missing.push(fid);
        });
        allIds.sort(function (a, b) { return a === 0 ? -1 : b === 0 ? 1 : a - b; });
        if (!missing.length) return resolve(allIds);
        injectContentScripts(tabId, missing).then(function () {
          resolve(allIds);
        }, reject);
      });
    });
  }

  function currentTab() {
    return new Promise(function (resolve) {
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        resolve(tabs && tabs[0] ? tabs[0] : null);
      });
    });
  }

  function withTab() {
    return currentTab().then(function (tab) {
      if (!tab || !tab.id) throw new Error('没有可用的标签页');
      try {
        state.host = tab.url ? new URL(tab.url).host : '';
      } catch (e) { state.host = ''; }
      return tab;
    });
  }

  function sendFrame(tabId, frameId, type, payload, retried) {
    var msg = { type: type, _frameTargeted: true };
    Object.keys(payload || {}).forEach(function (k) { msg[k] = payload[k]; });
    return new Promise(function (resolve, reject) {
      chrome.tabs.sendMessage(tabId, msg, { frameId: frameId }, function (res) {
        var lastErr = chrome.runtime.lastError;
        if (lastErr) {
          if (!retried && /receiving end|establish/i.test(lastErr.message || '')) {
            return injectContentScripts(tabId, [frameId]).then(function () {
              return sendFrame(tabId, frameId, type, payload, true);
            }).then(resolve, reject);
          }
          return reject(new Error('页面未就绪：请刷新页面（F5）后重试'));
        }
        if (!res) return reject(new Error('页面无响应，请刷新页面后重试'));
        if (!res.ok) return reject(new Error(res.error || '操作失败'));
        resolve(res);
      });
    });
  }

  function sendBg(type, payload) {
    var msg = { type: type };
    Object.keys(payload || {}).forEach(function (k) { msg[k] = payload[k]; });
    return new Promise(function (resolve, reject) {
      chrome.runtime.sendMessage(msg, function (res) {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!res || !res.ok) return reject(new Error((res && res.error) || '操作失败'));
        resolve(res);
      });
    });
  }

  /* ---------- 渲染层（彼此不互调） ---------- */

  function renderHeader() {
    $('siteName').textContent = state.host || '—';
  }

  function renderProfileSelect() {
    var sel = $('profileSel');
    sel.innerHTML = '';
    var list = (state.index && state.index.list) || [];
    if (!list.length) {
      var o = document.createElement('option');
      o.textContent = '（暂无档案）';
      sel.appendChild(o);
      return;
    }
    list.forEach(function (p) {
      var opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      if (p.id === state.activeId) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function renderStats() {
    var auto = 0, confirm = 0, ignore = 0;
    state.fields.forEach(function (f) {
      if (f.status === 'auto') auto += 1;
      else if (f.status === 'confirm') confirm += 1;
      else ignore += 1;
    });
    $('nAuto').textContent = auto;
    $('nConfirm').textContent = confirm;
    $('nIgnore').textContent = ignore;
  }

  var GROUP_LABELS = {
    basics: '基本信息',
    education: '教育经历',
    campus: '校园经历',
    internships: '实习经历',
    projects: '项目经历',
    awards: '获奖情况',
    skills: '技能特长',
    family: '家庭成员'
  };

  function buildMapSelect(f) {
    var sel = document.createElement('select');
    sel.className = 'map-sel';
    sel.title = '修改该字段对应的档案项（立即记住到当前网站）';

    var empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '— 未映射 —';
    sel.appendChild(empty);

    var groups = {};
    (WB.DICT || []).forEach(function (e) {
      if (!groups[e.group]) groups[e.group] = [];
      groups[e.group].push(e);
    });

    Object.keys(GROUP_LABELS).forEach(function (g) {
      var items = groups[g];
      if (!items || !items.length) return;
      var og = document.createElement('optgroup');
      og.label = GROUP_LABELS[g];
      items.forEach(function (e) {
        var opt = document.createElement('option');
        opt.value = e.path;
        opt.textContent = e.label;
        if (f.path === e.path) opt.selected = true;
        og.appendChild(opt);
      });
      sel.appendChild(og);
    });

    sel.value = f.path || '';
    sel.addEventListener('change', function () {
      remapField(f.id, sel.value);
    });
    return sel;
  }

  function rowOf(f) {
    var r = state.results[f.id];
    var status = r ? (r.ok ? 'ok' : (r.pending ? 'confirm' : (r.skipped ? 'ignore' : 'fail'))) : f.status;
    var tagText = r ? (r.ok ? (r.reason || '已填') : r.reason) : (
      f.status === 'auto' ? '待填充' : f.status === 'confirm' ? '待确认' : '未识别'
    );

    var row = document.createElement('div');
    row.className = 'row';

    var lbl = document.createElement('div');
    lbl.className = 'lbl';
    var n1 = document.createElement('div');
    n1.className = 'n1';
    n1.textContent = f.label || '(无标签)';
    var n2 = document.createElement('div');
    n2.className = 'n2';
    if (f.sectionText) {
      var sec = document.createElement('span');
      sec.className = 'sec';
      sec.textContent = f.sectionText;
      sec.title = f.sectionText;
      n2.appendChild(sec);
    }
    n2.appendChild(buildMapSelect(f));
    lbl.appendChild(n1);
    lbl.appendChild(n2);

    var tag = document.createElement('span');
    tag.className = 'tag ' + status;
    tag.textContent = tagText;

    row.appendChild(lbl);
    row.appendChild(tag);

    var acts = document.createElement('div');
    acts.className = 'acts';

    // 有映射且尚未填充成功时，给「填充」按钮（用于确认待确认项或重试）
    if ((!r || !r.ok) && f.path) {
      var btn = document.createElement('button');
      btn.className = 'act';
      btn.textContent = '填充';
      btn.addEventListener('click', function () { fillOne(f.id); });
      acts.appendChild(btn);
    }

    // 选项型控件填充失败时，提供「记值」按钮记住用户在网页上手动选中的选项
    var isOptionType = f.control === 'select' || f.control === 'dropdown' || f.control === 'radio';
    if (r && !r.ok && !r.skipped && f.path && isOptionType) {
      var btnLearn = document.createElement('button');
      btnLearn.className = 'act sub';
      btnLearn.textContent = '记值';
      btnLearn.title = '记住你在网页里手动选好的选项，下次同站自动命中';
      btnLearn.addEventListener('click', function () { learnValue(f.id); });
      acts.appendChild(btnLearn);
    }

    if (acts.children.length) row.appendChild(acts);
    return row;
  }

  function renderList() {
    var box = $('list');
    box.innerHTML = '';
    if (!state.fields.length) {
      var e = document.createElement('div');
      e.className = 'empty';
      e.textContent = '还没有扫描结果';
      box.appendChild(e);
      return;
    }
    state.fields.forEach(function (f) { box.appendChild(rowOf(f)); });
  }

  // 统一刷新入口
  function refreshAll() {
    renderHeader();
    renderProfileSelect();
    renderStats();
    renderList();
    if ($('btnUndo')) $('btnUndo').disabled = state.busy || !state.undoHistory.length;
  }

  /* ---------- 行为层 ---------- */

  function loadProfiles() {
    return sendBg('WB_PROFILES').then(function (res) {
      state.index = res.index;
      state.activeId = (res.index && res.index.active) || (res.active && res.active.id) || '';
      refreshAll();
    }).catch(function () {
      state.index = { list: [], active: '' };
      refreshAll();
    });
  }

  function fieldByUid(uid) {
    for (var i = 0; i < state.fields.length; i++) {
      if (state.fields[i].id === uid) return state.fields[i];
    }
    return null;
  }

  function targetOf(uid) {
    var f = fieldByUid(uid);
    if (f) return { frameId: typeof f.frameId === 'number' ? f.frameId : 0, rawId: f.rawId || uid };
    var idx = String(uid).indexOf(':');
    if (idx > 0) return { frameId: parseInt(uid.slice(0, idx), 10) || 0, rawId: uid.slice(idx + 1) };
    return { frameId: 0, rawId: uid };
  }

  function onScan() {
    if (state.busy) return;
    setBusy(true);
    setHint('正在扫描页面及 iframe 字段…');
    withTab().then(function (tab) {
      return discoverAndEnsureFrames(tab.id).then(function (frameIds) {
        return Promise.all(frameIds.map(function (fid) {
          return sendFrame(tab.id, fid, 'WB_SCAN').then(function (res) {
            return { ok: true, frameId: fid, fields: res.fields || [] };
          }).catch(function (err) {
            return { ok: false, frameId: fid, error: err };
          });
        }));
      });
    }).then(function (items) {
      var okItems = items.filter(function (x) { return x.ok; });
      if (!okItems.length && items[0] && items[0].error) throw items[0].error;
      var merged = WB.frames.mergeScanResponses(okItems);
      state.fields = merged.fields;
      state.results = {};
      refreshAll();
      var s = merged.stats;
      if (!s.total) setHint('这个页面（含 iframe）没有找到可填的表单控件。', 'warn');
      else {
        setHint('识别到 ' + s.total + ' 个字段' +
          (merged.iframeFieldCount ? '（含 iframe 内 ' + merged.iframeFieldCount + ' 个）' : '') +
          '：' + (s.auto || 0) + ' 个可直接填，' + (s.confirm || 0) + ' 个待确认。');
      }
    }).catch(function (err) {
      setHint(err.message, 'err');
    }).then(function () { setBusy(false); });
  }

  function onFill() {
    if (state.busy) return;
    if (!state.fields.length) { setHint('请先点「扫描」。', 'warn'); return; }
    setBusy(true);
    setHint('正在填充…');
    withTab().then(function (tab) {
      var frameIds = WB.frames.uniqueFrameIds(state.fields);
      if (!frameIds.length) frameIds = [0];
      // 按 frame 顺序串行填充，避免全局弹层/焦点冲突
      var seq = Promise.resolve([]);
      frameIds.forEach(function (fid) {
        seq = seq.then(function (acc) {
          return sendFrame(tab.id, fid, 'WB_FILL', { options: { force: false } }).then(function (res) {
            acc.push({ frameId: fid, payload: res.payload || {} });
            return acc;
          });
        });
      });
      return seq;
    }).then(function (framePayloads) {
      var merged = WB.frames.mergeFillResponses(state.fields, framePayloads);
      state.fields = merged.fields;
      state.results = {};
      merged.results.forEach(function (r) { state.results[r.id] = r; });
      var filledFrames = [];
      framePayloads.forEach(function (fp) {
        if ((fp.payload && fp.payload.results || []).some(function (r) { return r.ok; })) {
          filledFrames.push(fp.frameId);
        }
      });
      if (filledFrames.length) {
        state.undoHistory.push(filledFrames);
        if (state.undoHistory.length > 5) state.undoHistory.shift();
      }
      refreshAll();
      var okCount = merged.results.filter(function (r) { return r.ok; }).length;
      var pendingCount = merged.results.filter(function (r) { return r.pending; }).length;
      var aiCount = merged.results.filter(function (r) { return r.ok && r.source === 'ai'; }).length;
      setHint('已填入 ' + okCount + ' 个字段' +
        (merged.added ? '，自动展开了 ' + merged.added + ' 行' : '') +
        (pendingCount ? '，另有 ' + pendingCount + ' 个待确认项可点右侧「填充」确认' : '') +
        (aiCount ? '，其中 ' + aiCount + ' 个由 AI 语义匹配选中（字段上标了"AI 语义匹配"）' : '') +
        '。红色项可手动处理后点「记值」。');
    }).catch(function (err) {
      setHint(err.message, 'err');
    }).then(function () { setBusy(false); });
  }

  function onAiMatch() {
    if (state.busy) return;
    if (!state.fields.length) { setHint('请先点「扫描」。', 'warn'); return; }
    setBusy(true);
    setHint('正在调用 AI 补全未识别字段…');
    withTab().then(function (tab) {
      var frameIds = WB.frames.uniqueFrameIds(state.fields, function (f) {
        return f.status !== 'auto' || !f.path;
      });
      if (!frameIds.length) return [];
      return Promise.all(frameIds.map(function (fid) {
        return sendFrame(tab.id, fid, 'WB_AI_MATCH').then(function (res) {
          return { frameId: fid, res: res };
        });
      }));
    }).then(function (arr) {
      var totalApplied = 0;
      arr.forEach(function (item) {
        if (item.res && Array.isArray(item.res.fields)) {
          state.fields = WB.frames.replaceFrameFields(state.fields, item.frameId, item.res.fields);
        }
        totalApplied += (item.res && item.res.applied) || 0;
      });
      state.results = {};
      refreshAll();
      if (!totalApplied) setHint('AI 没能匹配到更多字段，可以手动修改下拉映射或点右侧「填充」逐项处理。', 'warn');
      else setHint('AI 补上了 ' + totalApplied + ' 个字段，仍需你点「填充」确认后才会写入（确认结果会记住，下次不用再问）。');
    }).catch(function (err) {
      setHint(err.message, 'err');
    }).then(function () { setBusy(false); });
  }

  function fillOne(id) {
    var t = targetOf(id);
    withTab().then(function (tab) {
      return sendFrame(tab.id, t.frameId, 'WB_FILL_ONE', { id: t.rawId });
    }).then(function (res) {
      if (res && Array.isArray(res.fields)) {
        state.fields = WB.frames.replaceFrameFields(state.fields, t.frameId, res.fields);
      }
      if (res && res.result) {
        var tagged = Object.assign({}, res.result, { frameId: t.frameId, rawId: t.rawId, id: id });
        state.results[id] = tagged;
        if (tagged.ok) {
          state.undoHistory.push([t.frameId]);
          if (state.undoHistory.length > 5) state.undoHistory.shift();
        }
        refreshAll();
        if (tagged.ok) setHint('已填入并记住该字段映射。');
        else setHint(tagged.reason || '填充未成功', 'warn');
      }
    }).catch(function (err) { setHint(err.message, 'err'); });
  }

  function remapField(id, path) {
    var t = targetOf(id);
    withTab().then(function (tab) {
      return sendFrame(tab.id, t.frameId, 'WB_REMAP', { id: t.rawId, path: path });
    }).then(function (res) {
      if (res && Array.isArray(res.fields)) {
        state.fields = WB.frames.replaceFrameFields(state.fields, t.frameId, res.fields);
      }
      delete state.results[id];
      refreshAll();
      setHint(path ? '已更新字段映射并记住到当前网站，可点「填充」写入。' : '已取消该字段映射。');
    }).catch(function (err) { setHint(err.message, 'err'); });
  }

  function learnValue(id) {
    var t = targetOf(id);
    withTab().then(function (tab) {
      return sendFrame(tab.id, t.frameId, 'WB_LEARN_VALUE', { id: t.rawId });
    }).then(function (res) {
      if (res && Array.isArray(res.fields)) {
        state.fields = WB.frames.replaceFrameFields(state.fields, t.frameId, res.fields);
      }
      if (res && res.result) {
        state.results[id] = Object.assign({}, res.result, { frameId: t.frameId, rawId: t.rawId, id: id });
        refreshAll();
        setHint('已记住你的选项选择，下次访问同站将自动选中。');
      }
    }).catch(function (err) { setHint(err.message, 'err'); });
  }

  function onExport() {
    sendBg('WB_EXPORT').then(function (res) {
      var blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var name = '网申档案备份-' + new Date().toISOString().slice(0, 10) + '.json';
      if (chrome.downloads && chrome.downloads.download) {
        chrome.downloads.download({ url: url, filename: name, saveAs: true });
      } else {
        var a = document.createElement('a');
        a.href = url; a.download = name; a.click();
      }
      setHint('已导出备份文件。');
    }).catch(function (err) { setHint(err.message, 'err'); });
  }

  function onImport(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = JSON.parse(String(reader.result)); }
      catch (e) { setHint('不是有效的 JSON 文件。', 'err'); return; }
      sendBg('WB_IMPORT', { data: data }).then(function () {
        return loadProfiles();
      }).then(function () {
        setHint('导入完成，已切换到导入的档案。');
      }).catch(function (err) { setHint(err.message, 'err'); });
    };
    reader.onerror = function () { setHint('读取文件失败。', 'err'); };
    reader.readAsText(file);
  }

  /* ---------- 事件绑定 ---------- */

  document.addEventListener('DOMContentLoaded', function () {
    // 初始化链路：加载档案 -> 首次渲染 -> 探测全部 frame 并按需补注入
    loadProfiles();
    withTab().then(function (tab) {
      return discoverAndEnsureFrames(tab.id);
    }).catch(function () { /* 静默：某些页面（chrome:// 等）本来就不能注入 */ });

    $('btnScan').addEventListener('click', onScan);
    $('btnFill').addEventListener('click', onFill);
    $('btnAi').addEventListener('click', onAiMatch);

    $('profileSel').addEventListener('change', function (e) {
      WB.storage.setActive(e.target.value).then(function () {
        state.activeId = e.target.value;
        setHint('已切换档案，重新扫描后生效。');
      });
    });

    $('btnExport').addEventListener('click', onExport);
    $('btnImport').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) onImport(f);
      e.target.value = '';
    });

    $('btnEdit').addEventListener('click', function () {
      if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    });

    $('btnUndo').addEventListener('click', function () {
      if (state.busy || !state.undoHistory.length) return;
      var fids = state.undoHistory.pop();
      setBusy(true);
      withTab().then(function (tab) {
        return Promise.all(fids.map(function (fid) {
          return sendFrame(tab.id, fid, 'WB_UNDO').catch(function () { return { restored: 0, skipped: 0 }; });
        }));
      }).then(function (arr) {
        var restored = 0, skipped = 0;
        arr.forEach(function (r) { restored += r.restored || 0; skipped += r.skipped || 0; });
        state.results = {};
        setHint('已撤销 ' + restored + ' 个字段的填充' + (skipped ? '（' + skipped + ' 个自定义下拉需手动调整）' : '') + '。');
      }).catch(function (err) {
        setHint(err.message, 'err');
      }).then(function () {
        setBusy(false);
        refreshAll();
      });
    });

    $('btnClear').addEventListener('click', function () {
      withTab().then(function (tab) {
        var frameIds = WB.frames.uniqueFrameIds(state.fields);
        if (!frameIds.length) frameIds = [0];
        return Promise.all(frameIds.map(function (fid) {
          return sendFrame(tab.id, fid, 'WB_CLEAR').catch(function () {});
        }));
      }).then(function () { setHint('已清除页面标记。'); })
        .catch(function () { setHint('清除标记失败。', 'err'); });
    });
  });
})();
