/* 简历导入：文件 / 截图 / 粘贴 → 解析 → 人工确认 → 写入档案 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var REPEAT = [
    { group: 'education', title: '教育经历', blank: function () { return WB.blankEducation(); } },
    { group: 'campus', title: '校园经历', blank: function () { return WB.blankCampus(); } },
    { group: 'internships', title: '实习 / 工作经历', blank: function () { return WB.blankInternship(); } },
    { group: 'projects', title: '项目经历', blank: function () { return WB.blankProject(); } },
    { group: 'awards', title: '获奖情况', blank: function () { return WB.blankAward(); } },
    { group: 'family', title: '家庭成员及主要社会关系', blank: function () { return WB.blankFamily(); } }
  ];
  var FLAT = [
    { group: 'basics', title: '基本信息' },
    { group: 'skills', title: '技能与证书' }
  ];
  var MULTILINE = /^(description|selfEvaluation|address|tools|certificates)$/;

  // 分组 -> 空白条目工厂，collect 时兜底用
  var BLANK = {
    education: WB.blankEducation,
    campus: WB.blankCampus,
    internships: WB.blankInternship,
    projects: WB.blankProject,
    awards: WB.blankAward,
    family: WB.blankFamily
  };

  var state = { draft: null, rawText: '', cfg: null, source: '', image: null };

  /* ---------- 提示 ---------- */

  function hint(text, kind) {
    var el = $('hint');
    el.textContent = text;
    el.className = 'hint' + (kind ? ' ' + kind : '');
  }

  function step(n) {
    ['st1', 'st2', 'st3'].forEach(function (id, i) {
      $(id).className = 'st' + (i + 1 === n ? ' on' : '');
    });
  }

  /* ---------- 设置 ---------- */

  function loadConfig() {
    return WB.resume.llm.getConfig().then(function (cfg) {
      state.cfg = cfg;
      $('aiEnabled').value = cfg.aiEnabled ? '1' : '0';
      $('aiBaseUrl').value = cfg.baseUrl || '';
      $('aiApiKey').value = cfg.apiKey || '';
      $('aiModel').value = cfg.model || '';
      $('aiVisionModel').value = cfg.visionModel || '';
      $('aiDesensitize').value = cfg.desensitize ? '1' : '0';
      $('aiValueMap').value = cfg.valueMap === false ? '0' : '1';
    });
  }

  function readForm() {
    return {
      aiEnabled: $('aiEnabled').value === '1',
      baseUrl: $('aiBaseUrl').value.trim(),
      apiKey: $('aiApiKey').value.trim(),
      model: $('aiModel').value.trim(),
      visionModel: $('aiVisionModel').value.trim(),
      desensitize: $('aiDesensitize').value === '1',
      valueMap: $('aiValueMap').value === '1'
    };
  }

  function ensureApiPermission(baseUrl) {
    if (!baseUrl || typeof chrome === 'undefined' || !chrome.permissions || !chrome.permissions.request) {
      return Promise.resolve(true);
    }
    try {
      var origin = new URL(baseUrl).origin + '/*';
      return new Promise(function (resolve) {
        chrome.permissions.request({ origins: [origin] }, function (granted) {
          resolve(!!granted);
        });
      });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function saveConfig() {
    var form = readForm();
    if (form.aiEnabled && !form.apiKey) {
      hint('已选择开启 AI，但还没有填 API Key，保存后将无法调用。', 'warn');
    }
    var permJob = form.aiEnabled && form.baseUrl ? ensureApiPermission(form.baseUrl) : Promise.resolve(true);
    return permJob.then(function () {
      return WB.resume.llm.saveConfig(form);
    }).then(function () {
      return loadConfig();
    }).then(function () {
      $('cfgHint').textContent = '已保存';
      setTimeout(function () { $('cfgHint').textContent = ''; }, 2500);
      if (form.aiEnabled) {
        return testConnection().then(function (ok) {
          if (ok) hint('设置已保存，AI 辅助解析已开启，连接测试通过。');
          // 保存前可能因为未开启而拒绝过截图识别，现在有图就自动补一次
          if (ok && state.image) return parseImage(state.image.base64, state.image.mime);
        });
      }
      hint('设置已保存。当前为纯本地规则解析，不联网。');
    });
  }

  /**
   * 测试连接：文本模型必测；视觉模型仅在选择开启时测。
   * 返回是否全部通过。
   */
  function testConnection() {
    var cfg = readForm();
    if (!cfg.baseUrl) { hint('请先填写接口地址。', 'warn'); return Promise.resolve(false); }
    if (!cfg.apiKey) { hint('请先填写 API Key。', 'warn'); return Promise.resolve(false); }
    if (!cfg.model) { hint('请先填写文本模型名。', 'warn'); return Promise.resolve(false); }

    $('cfgHint').textContent = '正在测试连接…';
    $('btnTestConn').disabled = true;

    return ensureApiPermission(cfg.baseUrl).then(function (granted) {
      if (!granted) throw new Error('未授予该接口域名的网络访问权限');
      return WB.resume.llm.testChat(Object.assign({}, state.cfg, cfg));
    }).then(function (r1) {
      var line = '文本模型连通：' + r1.model + '，' + r1.latency + 'ms';
      if (!cfg.aiEnabled) {
        $('cfgHint').textContent = line + '（当前未开启 AI，仅测试）';
        return true;
      }
      if (!cfg.visionModel) {
        $('cfgHint').textContent = line + '；未填视觉模型，截图识别不可用';
        hint('文本模型可用。截图识别还需要一个支持图片输入的视觉模型（如 qwen-vl、glm-4v、gpt-4o）。', 'warn');
        return true;
      }
      return WB.resume.llm.testVision(Object.assign({}, state.cfg, cfg)).then(function (r2) {
        $('cfgHint').textContent = line + '；视觉模型：' + r2.model + '，' + r2.latency + 'ms';
        if (r2.suspicious) {
          hint('注意：模型「' + r2.model + '」回复"' + r2.reply + '"，疑似不支持图片输入。截图识别请换成视觉模型（qwen-vl / glm-4v / gpt-4o 等），纯文本模型即使连通也读不了图。', 'warn');
        } else {
          hint('文本与视觉模型均连通，截图识别可用。');
        }
        return true;
      });
    }).catch(function (err) {
      $('cfgHint').textContent = '';
      hint('连接测试失败：' + err.message + '。请检查接口地址（通常以 /v1 结尾）、API Key、模型名是否正确。', 'err');
      return false;
    }).then(function (ok) {
      $('btnTestConn').disabled = false;
      return ok;
    });
  }

  /* ---------- 解析 ---------- */

  function leavesOf(group) {
    return WB.DICT.filter(function (e) { return e.group === group; })
      .map(function (e) { return { leaf: e.path.split('.')[1], label: e.label }; });
  }

  // 规则结果优先用于强模式字段（正则精确），其余用 AI 结果补齐
  function mergeDrafts(ruleDraft, aiDraft) {
    if (!aiDraft) return ruleDraft;
    var out = ruleDraft;
    var EXACT = { name: 1, phone: 1, email: 1, wechat: 1 };

    Object.keys(aiDraft.basics || {}).forEach(function (k) {
      if (EXACT[k] && out.basics[k]) return;
      if (!out.basics[k] && aiDraft.basics[k]) out.basics[k] = aiDraft.basics[k];
    });
    Object.keys(aiDraft.skills || {}).forEach(function (k) {
      if (!out.skills[k] && aiDraft.skills[k]) out.skills[k] = aiDraft.skills[k];
    });
    ['education', 'campus', 'internships', 'projects', 'awards', 'family'].forEach(function (g) {
      var mine = out[g] || [];
      var theirs = aiDraft[g] || [];
      if (theirs.length > mine.length) out[g] = theirs;
      else if (mine.length) {
        mine.forEach(function (item, i) {
          var t = theirs[i] || {};
          Object.keys(t).forEach(function (k) { if (!item[k] && t[k]) item[k] = t[k]; });
        });
      }
    });
    out._meta.source = aiDraft._meta.source;
    return out;
  }

  function markAllInferred(draft) {
    ['name', 'phone', 'email', 'wechat', 'politicalStatus', 'hukou', 'city', 'address', 'selfEvaluation',
     'height', 'weight', 'nation', 'birthPlace', 'health', 'maritalStatus', 'emergencyName', 'emergencyPhone',
     'gradYear', 'expectRole', 'expectCity', 'expectSalary', 'availableDate', 'portfolio'].forEach(function (k) {
      if (draft.basics[k]) draft._meta.inferred['basics.' + k] = true;
    });
    ['education', 'campus', 'internships', 'projects', 'awards', 'family'].forEach(function (g) {
      (draft[g] || []).forEach(function (item, i) {
        Object.keys(item).forEach(function (k) {
          if (item[k]) draft._meta.inferred[g + '.' + i + '.' + k] = true;
        });
      });
    });
    Object.keys(draft.skills || {}).forEach(function (k) {
      if (draft.skills[k]) draft._meta.inferred['skills.' + k] = true;
    });
    return draft;
  }

  function parseText(text, source) {
    text = String(text || '').trim();
    if (!text) {
      // 常见误操作：上传了截图却点了"解析粘贴的文本"
      if (state.image) {
        hint('粘贴文本是空的，但你已上传截图 —— 请点截图卡片里的「识别这张截图」。', 'warn');
      } else {
        hint('没有获取到任何文本：请先粘贴简历全文，或改用上面两种方式。', 'warn');
      }
      return Promise.resolve();
    }
    state.rawText = text;
    step(2);

    var ruleDraft = WB.resume.rules.buildDraft(text);
    var known = {
      name: ruleDraft.basics.name,
      phone: ruleDraft.basics.phone,
      email: ruleDraft.basics.email,
      wechat: ruleDraft.basics.wechat,
      address: ruleDraft.basics.address,
      emergencyName: ruleDraft.basics.emergencyName,
      emergencyPhone: ruleDraft.basics.emergencyPhone,
      familyPhones: (ruleDraft.family || []).map(function (f) { return f && f.phone; }).filter(Boolean)
    };

    function done(draft, usedAi) {
      if (usedAi) markAllInferred(draft);
      state.draft = draft;
      state.source = draft._meta.source;
      showConfirm();
      hint((usedAi ? 'AI 解析完成' : '本地规则解析完成') + '，请逐项核对后写入。解析结果不会自动生效。');
    }

    if (state.cfg && state.cfg.aiEnabled && state.cfg.apiKey) {
      return WB.resume.llm.structureText(text, state.cfg, known).then(function (aiDraft) {
        done(mergeDrafts(ruleDraft, aiDraft), true);
      }).catch(function (err) {
        hint('AI 解析失败（' + err.message + '），已改用本地规则解析。', 'warn');
        done(ruleDraft, false);
      });
    }
    done(ruleDraft, false);
    return Promise.resolve();
  }

  function parseImage(base64, mime) {
    if (!base64) { hint('请先上传或粘贴截图。', 'warn'); return Promise.resolve(); }
    // 用当前表单里的最新值判断，而不是上次保存的旧配置
    var live = readForm();
    if (!live.aiEnabled || !live.apiKey || !live.baseUrl) {
      hint('截图识别需要先开启 AI 并保存设置（接口地址 + API Key）。也可以改用「粘贴文本」，零依赖不联网。', 'warn');
      return Promise.resolve();
    }
    step(2);
    hint('正在识别截图…（截图越大耗时越长，通常 10–40 秒）');
    return WB.resume.llm.structureImage(base64, mime, Object.assign({}, state.cfg, live)).then(function (draft) {
      markAllInferred(draft);
      state.draft = draft;
      state.rawText = '';
      state.source = 'vision';
      showConfirm();
      hint('截图识别完成，请逐项核对后写入。截图识别准确率低于文件导入，务必逐字段核对。');
    }).catch(function (err) {
      step(1);
      var msg = String(err.message || err);
      hint('截图识别失败：' + msg + '。若提示内容为空或不支持图片，请确认「视觉模型」填的是支持图片输入的模型（如 qwen-vl、glm-4v、gpt-4o），而不是纯文本模型。', 'err');
    });
  }

  /* ---------- 确认页渲染 ---------- */

  function inputField(label, value, dataPath, inferred, multiline) {
    var wrap = document.createElement('div');
    wrap.className = 'f' + (inferred ? ' inferred' : '');

    var lab = document.createElement('label');
    lab.textContent = label;
    if (inferred) {
      var b = document.createElement('span');
      b.className = 'badge';
      b.textContent = '待核对';
      lab.appendChild(b);
    }

    var input = document.createElement(multiline ? 'textarea' : 'input');
    if (!multiline) input.type = 'text';
    input.value = value || '';
    input.setAttribute('data-path', dataPath);

    wrap.appendChild(lab);
    wrap.appendChild(input);
    return wrap;
  }

  function flatGroup(meta) {
    var box = document.createElement('div');
    box.className = 'group';
    var t = document.createElement('div');
    t.className = 'group-t';
    t.textContent = meta.title;
    box.appendChild(t);

    var grid = document.createElement('div');
    grid.className = 'fgrid';
    leavesOf(meta.group).forEach(function (lf) {
      var v = (state.draft[meta.group] || {})[lf.leaf] || '';
      var inferred = !!(state.draft._meta.inferred[meta.group + '.' + lf.leaf]);
      grid.appendChild(inputField(lf.label, v, meta.group + '.' + lf.leaf, inferred, MULTILINE.test(lf.leaf)));
    });
    box.appendChild(grid);
    return box;
  }

  function repeatGroup(meta) {
    var box = document.createElement('div');
    box.className = 'group';

    var t = document.createElement('div');
    t.className = 'group-t';
    var span = document.createElement('span');
    span.textContent = meta.title;
    var add = document.createElement('button');
    add.className = 'add';
    add.textContent = '+ 添加一条';
    add.addEventListener('click', function () {
      state.draft[meta.group].push(meta.blank());
      renderFields();
    });
    t.appendChild(span);
    t.appendChild(add);
    box.appendChild(t);

    var list = state.draft[meta.group] || [];
    if (!list.length) {
      var e = document.createElement('div');
      e.className = 'item-hd';
      e.textContent = '未识别到，可手动添加';
      box.appendChild(e);
      return box;
    }

    list.forEach(function (item, idx) {
      var it = document.createElement('div');
      it.className = 'item';

      var hd = document.createElement('div');
      hd.className = 'item-hd';
      var no = document.createElement('span');
      no.textContent = '第 ' + (idx + 1) + ' 条';
      var rm = document.createElement('button');
      rm.className = 'rm';
      rm.textContent = '删除';
      rm.addEventListener('click', function () {
        state.draft[meta.group].splice(idx, 1);
        renderFields();
      });
      hd.appendChild(no);
      hd.appendChild(rm);
      it.appendChild(hd);

      var grid = document.createElement('div');
      grid.className = 'fgrid';
      leavesOf(meta.group).forEach(function (lf) {
        var v = item[lf.leaf] || '';
        var inferred = !!(state.draft._meta.inferred[meta.group + '.' + idx + '.' + lf.leaf]);
        grid.appendChild(inputField(lf.label, v, meta.group + '.' + idx + '.' + lf.leaf, inferred, MULTILINE.test(lf.leaf)));
      });
      it.appendChild(grid);
      box.appendChild(it);
    });
    return box;
  }

  function renderFields() {
    var box = $('fields');
    box.innerHTML = '';
    FLAT.forEach(function (m) { box.appendChild(flatGroup(m)); });
    REPEAT.forEach(function (m) { box.appendChild(repeatGroup(m)); });
  }

  function showConfirm() {
    if (!state.draft) return;
    $('inputPanel').hidden = true;
    $('confirmPanel').hidden = false;
    step(3);

    $('rawView').textContent = state.rawText || '(截图识别，无原文)';

    var srcText = state.source === 'vision' ? '截图视觉识别'
      : state.source === 'llm' ? 'AI 文本解析'
        : '本地规则解析';
    $('metaTip').textContent = '来源：' + srcText + '。黄色字段为解析推断值，请重点核对；所有内容都可直接修改。';

    renderFields();
    window.scrollTo(0, 0);
  }

  /* ---------- 写入 ---------- */

  function collect() {
    var p = WB.emptyProfile('p' + Date.now(), '简历导入 ' + new Date().toISOString().slice(0, 10));
    var nodes = document.querySelectorAll('[data-path]');
    for (var i = 0; i < nodes.length; i++) {
      var parts = nodes[i].getAttribute('data-path').split('.');
      var val = nodes[i].value;
      if (parts.length === 2) {
        p[parts[0]] = p[parts[0]] || {};
        p[parts[0]][parts[1]] = val;
      } else if (parts.length === 3) {
        var g = parts[0], idx = parseInt(parts[1], 10), leaf = parts[2];
        p[g] = p[g] || [];
        if (!p[g][idx]) p[g][idx] = BLANK[g] ? BLANK[g]() : {};
        p[g][idx][leaf] = val;
      }
    }
    return p;
  }

  function write() {
    var p = collect();
    WB.storage.saveProfile(p).then(function () {
      return WB.storage.setActive(p.id);
    }).then(function () {
      hint('已写入新档案「' + p.label + '」，正在跳转…', 'ok');
      setTimeout(function () { location.href = 'options.html'; }, 600);
    }).catch(function (err) { hint('写入失败：' + err.message, 'err'); });
  }

  function reset() {
    state.draft = null;
    state.image = null;
    $('confirmPanel').hidden = true;
    $('inputPanel').hidden = false;
    $('imgPreview').hidden = true;
    step(1);
  }

  /* ---------- 事件 ---------- */

  function bindDrop(dropId, inputId, onFile) {
    var drop = $(dropId);
    var input = $(inputId);
    drop.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) onFile(f);
      e.target.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onFile(f);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    loadConfig();

    $('btnSettings').addEventListener('click', function () {
      $('settingsPanel').hidden = !$('settingsPanel').hidden;
    });
    $('btnSaveCfg').addEventListener('click', saveConfig);
    $('btnTestConn').addEventListener('click', function () { testConnection(); });
    $('btnBack').addEventListener('click', function () { location.href = 'options.html'; });

    bindDrop('dropFile', 'fileInput', function (file) {
      hint('正在读取 ' + file.name + ' …');
      WB.resume.readFile(file).then(function (text) {
        parseText(text, 'file');
      }).catch(function (err) {
        hint(err.message, 'err');
      });
    });

    function onImage(file) {
      if (!/^image\//.test(file.type || '')) { hint('请选择图片文件。', 'warn'); return; }
      WB.resume.fileToBase64(file).then(function (b64) {
        state.image = { base64: b64, mime: file.type || 'image/png' };
        var tag = $('imgTag');
        tag.src = 'data:' + state.image.mime + ';base64,' + b64;
        $('imgPreview').hidden = false;
        parseImage(state.image.base64, state.image.mime);
      });
    }    bindDrop('dropImage', 'imageInput', onImage);

    document.addEventListener('paste', function (e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile();
          if (f) { onImage(f); e.preventDefault(); return; }
        }
      }
    });

    $('btnParseText').addEventListener('click', function () {
      parseText($('rawText').value, 'paste');
    });

    $('btnParseImg').addEventListener('click', function () {
      if (!state.image) { hint('请先上传或 Ctrl+V 粘贴截图。', 'warn'); return; }
      parseImage(state.image.base64, state.image.mime);
    });

    $('btnClearImg').addEventListener('click', function () {
      state.image = null;
      $('imgTag').src = '';
      $('imgPreview').hidden = true;
      hint('已移除截图。');
    });

    $('btnWrite').addEventListener('click', write);
    $('btnCancel').addEventListener('click', reset);
  });
})();
