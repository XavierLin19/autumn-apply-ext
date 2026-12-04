/* Content Script 入口：消息路由（严格单向调用，禁止渲染函数互调） */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  // 内容脚本内的运行态（Service Worker 会休眠，页面侧自己保留即可）
  var state = {
    fields: [],
    profile: null,
    settings: null,
    memory: {},
    undoStack: []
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

  function activeAdapter() {
    return (WB.adapters && WB.adapters.getActive && typeof location !== 'undefined')
      ? WB.adapters.getActive(location.host) : null;
  }

  // 扫描 + 匹配 + 计算重复行序号
  function doScan() {
    var adapter = activeAdapter();
    var fields = WB.scanner.scan(adapter);
    WB.matcher.matchAll(fields, { memory: state.memory, adapter: adapter });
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

  function recomputeOccurrences(fields) {
    var counter = {};
    fields.forEach(function (f) {
      if (!f.match || !f.match.path) { f.occurrence = 0; return; }
      var ck = (f.sectionGroup || '_') + '|' + f.match.path;
      f.occurrence = counter[ck] || 0;
      counter[ck] = (counter[ck] || 0) + 1;
    });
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
            email: (profile.basics || {}).email || '',
            wechat: (profile.basics || {}).wechat || '',
            address: (profile.basics || {}).address || '',
            emergencyName: (profile.basics || {}).emergencyName || '',
            emergencyPhone: (profile.basics || {}).emergencyPhone || '',
            familyPhones: (profile.family || []).map(function (m) { return m && m.phone; }).filter(Boolean)
          }
        }
      }, function (r) {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(r);
      });
    });
    if (!res || !res.ok || !res.map) return 0;

    var applied = 0;
    var optEntries = [];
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
        optEntries.push({
          fingerprint: field.fingerprint,
          option: text,
          optValue: String(it.value === undefined || it.value === null ? '' : it.value)
        });
        state.memory[field.fingerprint] = Object.assign({}, state.memory[field.fingerprint] || {}, {
          option: text,
          optValue: String(it.value === undefined || it.value === null ? '' : it.value)
        });
      }
      applied += 1;
    }
    if (location.host && optEntries.length) {
      await WB.storage.memorizeBatch(location.host, optEntries);
    }
    return applied;
  }

  // 执行填充：必要时先展开动态行，再逐字段写入
  // 注意：自定义下拉的浮层是全局唯一的，必须逐个串行填充，不能并发
  async function doFill(opts) {
    opts = opts || {};
    var fields = (state.fields && state.fields.length) ? state.fields : doScan();

    var expandOpts = Object.assign({}, state.settings, {
      adapter: activeAdapter(),
      recount: function (group) {
        return WB.filler.countRows(doScan(), group);
      }
    });
    var exp = await WB.filler.expandRows(fields, state.profile, expandOpts);
    if (exp.added > 0) fields = doScan(); // DOM 变了，重新扫描匹配

    var preSnap = {};
    var results = [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (opts.force !== true) {
        if (!f.match || !f.match.path || f.match.status === 'ignore') {
          results.push({ id: f.id, ok: false, skipped: true, reason: '未识别' });
          continue;
        }
        if (f.match.status !== 'auto') {
          results.push({ id: f.id, ok: false, skipped: true, pending: true, reason: '待确认' });
          continue;
        }
      }
      preSnap[f.id] = WB.filler.captureSnapshot([f])[0];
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

    var undoItems = [];
    results.forEach(function (r) {
      if (r.ok && preSnap[r.id]) undoItems.push(preSnap[r.id]);
    });
    if (undoItems.length) {
      state.undoStack.push(undoItems);
      if (state.undoStack.length > 5) state.undoStack.shift();
    }

    WB.overlay.apply(fields, results);

    // 用户实际接受（填充成功）的映射批量写入站点记忆（合并已有字段，保留 option/optValue）
    var host = location.host || '';
    if (host) {
      var byId = {};
      fields.forEach(function (f) { byId[f.id] = f; });
      var memEntries = [];
      results.forEach(function (r) {
        if (!r.ok) return;
        var f = byId[r.id];
        if (!f || !f.match || !f.match.path || !f.fingerprint) return;
        memEntries.push({
          fingerprint: f.fingerprint,
          path: f.match.path,
          sectionGroup: f.sectionGroup
        });
        state.memory[f.fingerprint] = Object.assign({}, state.memory[f.fingerprint] || {}, {
          path: f.match.path,
          section: f.sectionGroup || ''
        });
      });
      if (memEntries.length) await WB.storage.memorizeBatch(host, memEntries);
    }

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
        var preOne = WB.filler.captureSnapshot([target]);
        var memRec = (state.memory || {})[target.fingerprint] || {};
        var forValue = String(WB.filler.resolveValue(state.profile, target.match && target.match.path, target.occurrence) || '');
        var remembered = (memRec.option && String(memRec.optValue || '') === forValue) ? memRec.option : '';
        var r = await WB.filler.fillOne(target, state.profile, {
          force: true,
          rememberedOption: remembered,
          rememberedFor: forValue
        });
        if (r.ok && preOne.length) {
          state.undoStack.push(preOne);
          if (state.undoStack.length > 5) state.undoStack.shift();
        }
        if (r.ok && target.match && target.match.path) {
          target.match.status = 'auto';
          target.match.source = 'memory';
          target.match.score = 1;
          if (location.host && target.fingerprint) {
            await WB.storage.memorize(location.host, target.fingerprint, target.match.path, target.sectionGroup);
            state.memory[target.fingerprint] = Object.assign({}, state.memory[target.fingerprint] || {}, {
              path: target.match.path,
              section: target.sectionGroup || ''
            });
          }
        }
        WB.overlay.apply(state.fields, [r]);
        return {
          ok: true,
          result: r,
          fields: WB.scanner.serialize(state.fields),
          stats: summarize(state.fields)
        };
      }).then(sendResponse).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : '填充失败' });
      });
      return;
    }

    if (type === 'WB_REMAP') {
      loadContext().then(async function () {
        var target = null;
        for (var i = 0; i < state.fields.length; i++) {
          if (state.fields[i].id === message.id) { target = state.fields[i]; break; }
        }
        if (!target) return { ok: false, error: '字段已失效，请重新扫描' };
        var path = message.path || '';
        if (!path) {
          target.match = { path: '', label: '', group: target.sectionGroup || '', score: 0, status: 'ignore', source: 'none' };
        } else {
          var entry = WB.entryOf(path);
          if (!entry) return { ok: false, error: '无效的字段路径：' + path };
          target.match = { path: entry.path, label: entry.label, group: entry.group, score: 1, status: 'auto', source: 'memory' };
          if (location.host && target.fingerprint) {
            await WB.storage.memorize(location.host, target.fingerprint, entry.path, target.sectionGroup);
            state.memory[target.fingerprint] = Object.assign({}, state.memory[target.fingerprint] || {}, {
              path: entry.path,
              section: target.sectionGroup || ''
            });
          }
        }
        recomputeOccurrences(state.fields);
        WB.overlay.clear();
        WB.overlay.markPending(state.fields);
        return {
          ok: true,
          fields: WB.scanner.serialize(state.fields),
          stats: summarize(state.fields)
        };
      }).then(sendResponse).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : '改绑失败' });
      });
      return;
    }

    if (type === 'WB_LEARN_VALUE') {
      loadContext().then(async function () {
        var target = null;
        for (var i = 0; i < state.fields.length; i++) {
          if (state.fields[i].id === message.id) { target = state.fields[i]; break; }
        }
        if (!target) return { ok: false, error: '字段已失效，请重新扫描' };
        if (!target.match || !target.match.path) {
          return { ok: false, error: '请先为该字段选择映射目标' };
        }
        var picked = WB.filler.readCurrentValue(target);
        if (!picked) {
          return { ok: false, error: '页面该字段当前为空，请先在网页里手动选好值再点「记值」' };
        }
        var srcVal = WB.filler.resolveValue(state.profile, target.match.path, target.occurrence);
        if (!srcVal) {
          return { ok: false, error: '当前档案中该字段无值，无法建立选项记忆' };
        }
        target.match.status = 'auto';
        target.match.source = 'memory';
        target.match.score = 1;
        if (location.host && target.fingerprint) {
          await WB.storage.memorizeBatch(location.host, [{
            fingerprint: target.fingerprint,
            path: target.match.path,
            sectionGroup: target.sectionGroup,
            option: picked,
            optValue: String(srcVal)
          }]);
          state.memory[target.fingerprint] = Object.assign({}, state.memory[target.fingerprint] || {}, {
            path: target.match.path,
            section: target.sectionGroup || '',
            option: picked,
            optValue: String(srcVal)
          });
        }
        var r = { id: target.id, ok: true, reason: '已记住：' + picked, value: picked, source: 'memory' };
        WB.overlay.apply(state.fields, [r]);
        return {
          ok: true,
          result: r,
          fields: WB.scanner.serialize(state.fields),
          stats: summarize(state.fields)
        };
      }).then(sendResponse).catch(function (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : '记忆失败' });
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
          recomputeOccurrences(fields);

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

    if (type === 'WB_UNDO') {
      var snap = state.undoStack.pop();
      if (!snap || !snap.length) {
        sendResponse({ ok: false, error: '当前页面没有可撤销的填充记录' });
        return;
      }
      var undoRes = WB.filler.restoreSnapshot(snap);
      WB.overlay.clear();
      WB.overlay.markPending(state.fields);
      sendResponse({
        ok: true,
        restored: undoRes.restored,
        skipped: undoRes.skipped,
        remaining: state.undoStack.length
      });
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
    // 非顶层 frame 未指定 frameId 且页面上没有可填字段时，不抢答，避免单帧广播场景抢走响应
    if (!(message && message._frameTargeted) && !isTopFrame() && !document.querySelector('input, textarea, select, [contenteditable="true"], [role="combobox"]')) {
      return false;
    }
    handle(message, sendResponse);
    return true; // 保持异步响应通道
  });

  WB.content = { state: state, doScan: doScan, doFill: doFill, handle: handle };
})(globalThis);
