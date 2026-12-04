/* chrome.storage 读写封装（内容脚本 / 弹窗 / 后台共用） */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  var PREFIX = 'wb_apply_';
  var K = {
    profiles: PREFIX + 'profiles',   // { list:[{id,label}], active:id }
    settings: PREFIX + 'settings',
    profile: function (id) { return PREFIX + 'profile_' + id; },
    memory: function (host) { return PREFIX + 'memory_' + host; }
  };

  var DEFAULT_SETTINGS = {
    thresholdAuto: 0.75,
    thresholdConfirm: 0.45,
    expandRows: true,
    aiEnabled: false
  };

  function hasApi() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  // 无 chrome.storage 时（例如在普通网页里调试）退化为 localStorage
  function fallbackGet(key) {
    try {
      var raw = root.localStorage ? root.localStorage.getItem(key) : null;
      return raw ? JSON.parse(raw) : undefined;
    } catch (e) { return undefined; }
  }
  function fallbackSet(obj) {
    try {
      Object.keys(obj).forEach(function (k) {
        if (root.localStorage) root.localStorage.setItem(k, JSON.stringify(obj[k]));
      });
    } catch (e) { /* 忽略 */ }
  }

  function get(keys) {
    if (!hasApi()) {
      return Promise.resolve(fallbackGet(keys) !== undefined ? { [keys]: fallbackGet(keys) } : {});
    }
    return new Promise(function (resolve) {
      chrome.storage.local.get(keys, function (res) { resolve(res || {}); });
    });
  }

  function set(obj) {
    if (!hasApi()) { fallbackSet(obj); return Promise.resolve(); }
    return new Promise(function (resolve) {
      chrome.storage.local.set(obj, function () { resolve(); });
    });
  }

  function remove(key) {
    if (!hasApi()) return Promise.resolve();
    return new Promise(function (resolve) {
      chrome.storage.local.remove(key, function () { resolve(); });
    });
  }

  /* ---------- 档案列表 ---------- */

  function getIndex() {
    return get(K.profiles).then(function (res) {
      return res[K.profiles] || { list: [], active: '' };
    });
  }

  function saveIndex(index) {
    var payload = {};
    payload[K.profiles] = index;
    return set(payload);
  }

  function getProfile(id) {
    return getIndex().then(function (index) {
      var target = id || index.active || (index.list[0] && index.list[0].id);
      if (!target) return null;
      return get(K.profile(target)).then(function (res) {
        return res[K.profile(target)] || null;
      });
    });
  }

  function saveProfile(profile) {
    var payload = {};
    payload[K.profile(profile.id)] = profile;
    return set(payload).then(function () {
      return getIndex().then(function (index) {
        var exists = index.list.some(function (p) { return p.id === profile.id; });
        if (!exists) index.list.push({ id: profile.id, label: profile.label });
        index.list = index.list.map(function (p) {
          return p.id === profile.id ? { id: profile.id, label: profile.label } : p;
        });
        if (!index.active) index.active = profile.id;
        return saveIndex(index);
      });
    }).then(function () { return profile; });
  }

  function deleteProfile(id) {
    return remove(K.profile(id)).then(function () {
      return getIndex().then(function (index) {
        index.list = index.list.filter(function (p) { return p.id !== id; });
        if (index.active === id) index.active = index.list[0] ? index.list[0].id : '';
        return saveIndex(index);
      });
    });
  }

  function setActive(id) {
    return getIndex().then(function (index) {
      index.active = id;
      return saveIndex(index);
    });
  }

  /* ---------- 设置 ---------- */

  function getSettings() {
    return get(K.settings).then(function (res) {
      return Object.assign({}, DEFAULT_SETTINGS, res[K.settings] || {});
    });
  }

  function saveSettings(patch) {
    return getSettings().then(function (cur) {
      var next = Object.assign({}, cur, patch || {});
      var payload = {};
      payload[K.settings] = next;
      return set(payload).then(function () { return next; });
    });
  }

  /* ---------- 站点记忆 ---------- */

  var memLocks = {};
  function withMemoryLock(host, fn) {
    var prev = memLocks[host] || Promise.resolve();
    var next = prev.then(fn, fn);
    memLocks[host] = next.then(function () {}, function () {});
    return next;
  }

  function getMemory(host) {
    if (!host) return Promise.resolve({});
    return get(K.memory(host)).then(function (res) { return res[K.memory(host)] || {}; });
  }

  function memorize(host, fingerprint, path, sectionGroup) {
    if (!host || !fingerprint || !path) return Promise.resolve();
    return withMemoryLock(host, function () {
      return getMemory(host).then(function (mem) {
        var prev = mem[fingerprint] || {};
        mem[fingerprint] = Object.assign({}, prev, { path: path, section: sectionGroup || '', at: Date.now() });
        var payload = {};
        payload[K.memory(host)] = mem;
        return set(payload);
      });
    });
  }

  /**
   * 记住某个站点上"档案值 → 页面选项文本"的对应关系（AI 语义映射选中后调用）。
   * 同时存下当时的档案值：档案改了旧记忆就作废，避免用过期的选项文本。
   */
  function memorizeValue(host, fingerprint, optionText, sourceValue) {
    if (!host || !fingerprint || !optionText) return Promise.resolve();
    return withMemoryLock(host, function () {
      return getMemory(host).then(function (mem) {
        var rec = mem[fingerprint] || {};
        rec.option = optionText;
        rec.optValue = String(sourceValue === undefined || sourceValue === null ? '' : sourceValue);
        rec.at = Date.now();
        mem[fingerprint] = rec;
        var payload = {};
        payload[K.memory(host)] = mem;
        return set(payload);
      });
    });
  }

  /**
   * 批量写入站点记忆（合并已有字段，避免并发写互相覆盖或抹掉 option/optValue）
   * entries: [{ fingerprint, path?, sectionGroup?, option?, optValue? }]
   */
  function memorizeBatch(host, entries) {
    if (!host || !Array.isArray(entries) || !entries.length) return Promise.resolve();
    return withMemoryLock(host, function () {
      return getMemory(host).then(function (mem) {
        var now = Date.now();
        var changed = false;
        entries.forEach(function (it) {
          if (!it || !it.fingerprint) return;
          var prev = mem[it.fingerprint] || {};
          var next = Object.assign({}, prev, { at: now });
          if (it.path) {
            next.path = it.path;
            next.section = it.sectionGroup || prev.section || '';
          }
          if (it.option) {
            next.option = it.option;
            next.optValue = String(it.optValue === undefined || it.optValue === null ? '' : it.optValue);
          }
          mem[it.fingerprint] = next;
          changed = true;
        });
        if (!changed) return;
        var payload = {};
        payload[K.memory(host)] = mem;
        return set(payload);
      });
    });
  }

  // 取出该站该字段对当前档案值记住的选项文本；没有或档案值已变则返回 ''
  function rememberedOption(host, fingerprint, sourceValue) {
    if (!host || !fingerprint) return Promise.resolve('');
    return getMemory(host).then(function (mem) {
      var rec = mem[fingerprint];
      if (!rec || !rec.option) return '';
      return String(rec.optValue || '') === String(sourceValue || '') ? rec.option : '';
    });
  }

  function clearMemory(host) {
    if (!host) return Promise.resolve();
    return withMemoryLock(host, function () {
      return remove(K.memory(host));
    });
  }

  /* ---------- 备份导出 / 导入 ---------- */

  function exportAll() {
    return getIndex().then(function (index) {
      var ids = index.list.map(function (p) { return p.id; });
      if (!ids.length) return { schemaVersion: WB.SCHEMA_VERSION, active: '', profiles: [] };
      var keys = ids.map(K.profile);
      return get(keys).then(function (res) {
        var profiles = ids.map(function (id) { return res[K.profile(id)]; }).filter(Boolean);
        return {
          schemaVersion: WB.SCHEMA_VERSION,
          exportedAt: new Date().toISOString(),
          active: index.active,
          profiles: profiles
        };
      });
    });
  }

  function normalizeProfile(p) {
    if (!WB.emptyProfile) return p;
    var base = WB.emptyProfile(p.id, p.label || p.id);
    var out = Object.assign({}, base, p);
    out.basics = Object.assign({}, base.basics, p.basics || {});
    out.skills = Object.assign({}, base.skills, p.skills || {});
    var blanks = {
      education: WB.blankEducation,
      campus: WB.blankCampus,
      internships: WB.blankInternship,
      projects: WB.blankProject,
      awards: WB.blankAward,
      family: WB.blankFamily
    };
    Object.keys(blanks).forEach(function (g) {
      if (Array.isArray(p[g])) {
        out[g] = p[g].map(function (item) {
          return Object.assign({}, blanks[g](), item || {});
        });
      }
    });
    return out;
  }

  function importAll(data) {
    if (!data || !Array.isArray(data.profiles) || !data.profiles.length) {
      return Promise.reject(new Error('文件格式不正确：缺少 profiles 数组'));
    }
    var payload = {};
    var valid = [];
    data.profiles.forEach(function (p) {
      if (!p || !p.id) return;
      var np = normalizeProfile(p);
      payload[K.profile(np.id)] = np;
      valid.push(np);
    });
    if (!valid.length) {
      return Promise.reject(new Error('文件格式不正确：没有有效档案'));
    }
    var index = {
      list: valid.map(function (p) { return { id: p.id, label: p.label || p.id }; }),
      active: data.active || valid[0].id
    };
    payload[K.profiles] = index;
    return set(payload).then(function () { return index; });
  }

  WB.KEYS = K;
  WB.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
  WB.storage = {
    get: get,
    set: set,
    remove: remove,
    getIndex: getIndex,
    getProfile: getProfile,
    saveProfile: saveProfile,
    deleteProfile: deleteProfile,
    setActive: setActive,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getMemory: getMemory,
    memorize: memorize,
    memorizeValue: memorizeValue,
    memorizeBatch: memorizeBatch,
    rememberedOption: rememberedOption,
    clearMemory: clearMemory,
    exportAll: exportAll,
    importAll: importAll
  };
})(globalThis);
