/* 后台：仅在首次安装时预置示例档案，保证用户打开就有数据可用 */
importScripts(
  '../shared/normalize.js',
  '../shared/dict.js',
  '../shared/schema.js',
  '../shared/storage.js',
  '../shared/resume/llm.js'
);

chrome.runtime.onInstalled.addListener(function () {
  WB.storage.getIndex().then(function (index) {
    if (index.list && index.list.length) return; // 已有数据，不覆盖
    return WB.storage.saveProfile(WB.DEMO_PROFILE).then(function () {
      return WB.storage.setActive(WB.DEMO_PROFILE.id);
    });
  }).catch(function (err) {
    console.warn('[秋招填表助手] 初始化示例档案失败：', err);
  });
});

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || !message.type) return false;

  if (message.type === 'WB_EXPORT') {
    WB.storage.exportAll().then(function (data) { sendResponse({ ok: true, data: data }); })
      .catch(function (e) { sendResponse({ ok: false, error: e.message }); });
    return true;
  }

  if (message.type === 'WB_IMPORT') {
    WB.storage.importAll(message.data).then(function (index) { sendResponse({ ok: true, index: index }); })
      .catch(function (e) { sendResponse({ ok: false, error: e.message }); });
    return true;
  }

  // 内容脚本直接 fetch 会受页面 CORS 限制，网络请求统一由后台发出
  if (message.type === 'WB_AI_MATCH') {
    WB.resume.llm.getConfig().then(function (cfg) {
      if (!cfg.aiEnabled || !cfg.apiKey) {
        return { ok: false, error: '未开启 AI 辅助解析，或未配置 API Key' };
      }
      return WB.resume.llm.matchFields(message.payload, cfg).then(function (map) {
        return { ok: true, map: map || {} };
      });
    }).then(sendResponse).catch(function (e) {
      sendResponse({ ok: false, error: e && e.message ? e.message : 'AI 匹配失败' });
    });
    return true;
  }

  // 选项语义映射：下拉/单选本地匹配不上时，让模型在备选项里挑一个
  if (message.type === 'WB_AI_MAP_VALUE') {
    WB.resume.llm.getConfig().then(function (cfg) {
      if (!cfg.aiEnabled || !cfg.apiKey) {
        return { ok: false, error: '未开启 AI 辅助，或未配置 API Key' };
      }
      if (cfg.valueMap === false) {
        return { ok: false, error: '选项语义映射已关闭' };
      }
      return WB.resume.llm.mapValues(message.payload, cfg).then(function (map) {
        return { ok: true, map: map || {} };
      });
    }).then(sendResponse).catch(function (e) {
      sendResponse({ ok: false, error: e && e.message ? e.message : 'AI 选项映射失败' });
    });
    return true;
  }

  if (message.type === 'WB_AI_STATUS') {
    WB.resume.llm.getConfig().then(function (cfg) {
      sendResponse({ ok: true, enabled: !!cfg.aiEnabled && !!cfg.apiKey });
    }).catch(function () { sendResponse({ ok: true, enabled: false }); });
    return true;
  }

  if (message.type === 'WB_PROFILES') {
    Promise.all([WB.storage.getIndex(), WB.storage.getProfile()]).then(function (arr) {
      sendResponse({ ok: true, index: arr[0], active: arr[1] });
    });
    return true;
  }

  return false;
});
