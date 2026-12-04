/* Content Script 入口：消息路由（严格单向调用，禁止渲染函数互调） */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  // 内容脚本内的运行态（Service Worker 会休眠，页面侧自己保留即可）
  var state = {
    fields: [],
    profile: null,
    settings: null,
    memory: {}
  };

  function isTopFrame() {
    try { return window.top === window; } catch (e) { return false; }
  }

  function loadContext() {
    var host = location.host || '_';
    return Promise.all([
      WB.storage.getProfile(),
      WB.storage.getSettings(),
      WB.storage.getMemory(host)
    ]).then(function (arr) {
      state.profile = arr[0] || WB.DEMO_PROFILE;
      state.settings = arr[1] || WB.DEFAULT_SETTINGS;
      state.memory = arr[2] || {};
      return state;
    });
  }

  // 扫描 + 匹配 + 计算重复行序号
  function doScan() {
    var fields = WB.scanner.scan();
    WB.matcher.matchAll(fields, { memory: state.memory });
    state.fields = fields;
    return fields;
  }

  function summarize(fields) {
    var s = { total: fields.length, auto: 0, confirm: 0, ignore: 0 };
    fields.forEach(function (f) {
      var st = (f.match && f.match.status) || 'ignore';
      s[st] = (s[st] || 0) + 1;
    });
    return s;
  }

  // AI 选项语义映射：本地文本匹配失败的下拉/单选，把"标签+备选项+档案值"发一次模型选下标
  async function aiMapValues(fields, results, profile) {
    var byId = {};
    fields.forEach(function (f) { byId[f.id] = f; });

    // 只处理"选项匹配失败"的字段：文本没匹配上，但档案里确实有值
    var candidates = results.filter(function (r) {
      if (r.ok || r.skipped) return false;
      if (!/选项|下拉|未选中|未能选中/.test(r.reason || '')) return false;
      var f = byId[r.id];
      if (!f || !f.match || !f.match.path) return false;
      return f.control === 'select' || f.control === 'dropdown' || f.control === 'radio';
    });
    if (!candidates.length) return 0;

    var items = [];
    for (var i = 0; i < candidates.length; i++) {
      var f = byId[candidates[i].id];
      var value = WB.filler.resolveValue(profile, f.match.path, f.occurrence);
      if (!value) continue;
      var options = await WB.filler.readOptions(f); // 下拉要开浮层，串行
      if (!options || options.length < 2) continue;
      items.push({
        id: f.id,
        label: f.label,
        section: f.sectionText,
        control: f.control,
        value: value,
        options: options.slice(0, 40)
      });
    }
    if (!items.length) return 0;

    var res = await new Promise(function (resolve) {
      chrome.runtime.sendMessage({
        type: 'WB_AI_MAP_VALUE',
        payload: {
          items: items,
          known: {
            name: (profile.basics || {}).name || '',
            phone: (profile.basics || {}).phone || '',
            email: (profile.basics || {}).email || ''
          }
        }
      }, function (r) {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(r);
      });
    });
    if (!res || !res.ok || !res.map) return 0;

    var applied = 0;
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var idx = res.map[it.id];
      if (typeof idx !== 'number' || idx < 0 || idx >= it.options.length) continue;
      var text = it.options[idx];
      var field = byId[it.id];
      var ok = await WB.filler.applyOptionByText(field, text);
      if (!ok) continue;

      // 覆盖原来那条失败结果，标明来源是 AI，用户一眼能看出来
      for (var m = 0; m < results.length; m++) {
        if (results[m].id !== it.id) continue;
        results[m] = { id: it.id, ok: true, reason: 'AI 语义匹配：' + text, value: text, source: 'ai' };
        break;
      }
      // 记住"这个档案值 → 该站这个选项"，下次同站直接命中，不必再问 AI
      if (location.host && field && field.fingerprint) {
        WB.storage.memorizeValue(location.host, field.fingerprint, text, it.value);
      }
      applied += 1;
    }
    return applied;
  }

  // 执行填充：必要时先展开动态行，再逐字段写入
  // 注意：自定义下拉的浮层是全局唯一的，必须逐个串行填充，不能并发
  async function doFill(opts) {
    opts = opts || {};
    var fields = (state.fields && state.fields.length) ? state.fields : doScan();

    var exp = await WB.filler.expandRows(fields, state.profile, state.settings);
    if (exp.added > 0) fields = doScan(); // DOM 变了，重新扫描匹配

    var results = [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (opts.force !== true && (!f.match || f.match.status === 'ignore')) {
        results.push({ id: f.id, ok: false, skipped: true, reason: '未识别' });
        continue;
      }
      // 带上该站这个字段记住过的选项文本（档案值没变才生效）
      var memRec = (state.memory || {})[f.fingerprint] || {};
      var forValue = String(WB.filler.resolveValue(state.profile, f.match && f.match.path, f.occurrence) || '');
      var remembered = (memRec.option && String(memRec.optValue || '') === forValue) ? memRec.option : '';
      results.push(await WB.filler.fillOne(f, state.profile,
        Object.assign({}, opts, { rememberedOption: remembered, rememberedFor: forValue })));
    }

    // 本地没匹配上的选项型字段，交给 AI 做一次语义映射（未开启 AI 时静默跳过）
    var aiApplied = 0;
    try {
      aiApplied = await aiMapValues(fields, results, state.profile);
    } catch (e) { aiApplied = 0; }

    WB.overlay.apply(fields, results);

    // 用户实际接受（填充成功）的映射写入站点记忆，下次访问同站直接命中
    var host = location.host || '';
    results.forEach(function (r) {
      if (!r.ok) return;
      for (var i = 0; i < fields.length; i++) {
        if (fields[i].id !== r.id) continue;
        if (fields[i].match && fields[i].match.path && host) {
          WB.storage.memorize(host, fields[i].fingerprint, fields[i].match.path, fields[i].sectionGroup);
        }
        break;
      }
    });

    return {
      fields: WB.scanner.serialize(fields),
      results: results,
      added: exp.added,
      aiApplied: aiApplied,
      stats: summarize(fields)
    };
  }

  function handle(message, sendResponse) {
    var type = message && message.type;

    if (type === 'WB_PING') {
      sendResponse({ ready: true, url: location.href });
      return;
    }

    if (type === 'WB_SCAN') {
      loadContext().then(function () {
        var fields = doScan();
        WB.overlay.clear();
        WB.overlay.markPending(fields);
        sendResponse({
          ok: true,
          fields: WB.scanner.serialize(fields),
          stats: summarize(fields),
          profile: state.profile ? { id: state.profile.id, label: state.profile.label } : null
        });
      }).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : '扫描失败' });
      });
      return;
    }

    if (type === 'WB_FILL') {
      loadContext().then(function () {
        if (!state.fields.length) doScan();
        return doFill(message.options || {});
      }).then(function (payload) {
        sendResponse({ ok: true, profile: state.profile ? { id: state.profile.id, label: state.profile.label } : null, payload: payload });
      }).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : '填充失败' });
      });
      return;
    }

    if (type === 'WB_FILL_ONE') {
      loadContext().then(async function () {
        var target = null;
        for (var i = 0; i < state.fields.length; i++) {
          if (state.fields[i].id === message.id) { target = state.fields[i]; break; }
        }
        if (!target) return { ok: false, error: '字段已失效，请重新扫描' };
        var r = await WB.filler.fillOne(target, state.profile, { force: true });
        WB.overlay.apply(state.fields, [r]);
        return { ok: true, result: r };
      }).then(sendResponse).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : '填充失败' });
      });
      return;
    }

    // AI 辅助识别：只对未识别/待确认的字段批量问一次
    if (type === 'WB_AI_MATCH') {
      loadContext().then(function () {
        var fields = state.fields.length ? state.fields : doScan();
        var pending = fields.filter(function (f) {
          return !f.match || f.match.status !== 'auto' || !f.match.path;
        });
        if (!pending.length) {
          return { ok: true, applied: 0, fields: WB.scanner.serialize(fields), stats: summarize(fields) };
        }

        var payload = {
          targets: WB.DICT.map(function (e) { return { path: e.path, label: e.label, group: e.group }; }),
          fields: pending.map(function (f) {
            var opts = [];
            if (f.el && f.el.tagName === 'SELECT') {
              opts = Array.prototype.slice.call(f.el.options || [])
                .slice(0, 12)
                .map(function (o) { return WB.cleanText(o.textContent || ''); })
                .filter(Boolean);
            }
            return { id: f.id, label: f.label, section: f.sectionText, control: f.control, options: opts };
          })
        };

        return new Promise(function (resolve) {
          chrome.runtime.sendMessage({ type: 'WB_AI_MATCH', payload: payload }, function (res) {
            if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
            resolve(res);
          });
        }).then(function (res) {
          if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'AI 匹配失败' };

          var map = res.map || {};
          var applied = 0;
          pending.forEach(function (f) {
            var path = map[f.id];
            if (!path) return;
            var entry = WB.entryOf(path);
            if (!entry) return;
            // 0.7 分：落到"待确认"，仍需用户点一次才写入，不自动填
            f.match = { path: entry.path, label: entry.label, group: entry.group, score: 0.7, status: 'confirm', source: 'ai' };
            applied += 1;
          });

          // 重新计算重复行序号
          var counter = {};
          fields.forEach(function (f) {
            if (!f.match || !f.match.path) { f.occurrence = 0; return; }
            var ck = (f.sectionGroup || '_') + '|' + f.match.path;
            f.occurrence = counter[ck] || 0;
            counter[ck] = (counter[ck] || 0) + 1;
          });

          WB.overlay.clear();
          WB.overlay.markPending(fields);
          return { ok: true, applied: applied, fields: WB.scanner.serialize(fields), stats: summarize(fields) };
        });
      }).then(sendResponse).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : 'AI 匹配失败' });
      });
      return;
    }

    if (type === 'WB_MEMORIZE') {
      WB.storage.memorize(location.host, message.fingerprint, message.path, message.sectionGroup)
        .then(function () { sendResponse({ ok: true }); })
        .catch(function (err) { sendResponse({ ok: false, error: err && err.message }); });
      return;
    }

    if (type === 'WB_CLEAR') {
      WB.overlay.clear();
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: '未知消息类型：' + type });
  }

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    // 非顶层 frame 且页面上没有可填字段时，不抢答，避免 iframe 场景抢走响应
    if (!isTopFrame() && !document.querySelector('input, textarea, select, [contenteditable="true"]')) {
      return false;
    }
    handle(message, sendResponse);
    return true; // 保持异步响应通道
  });

  WB.content = { state: state, doScan: doScan, doFill: doFill };
})(globalThis);
