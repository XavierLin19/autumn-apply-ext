/* 语义匹配打分 —— 纯函数，无 DOM 依赖，可完整单测 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  var WEIGHT = { label: 5, attrs: 3, neighbor: 2 };
  var SECTION_BONUS = 4;
  var MAX_SCORE = 14; // label 完全命中(10) + 区块一致(4)

  var THRESHOLD = { AUTO: 0.75, CONFIRM: 0.45 };

  function scoreEntry(field, entry) {
    var raw = 0;
    var cues = field.cues || [];
    for (var i = 0; i < cues.length; i++) {
      var cue = cues[i];
      var weight = WEIGHT[cue.kind] || 0;
      if (!weight) continue;
      var norm = WB.normalize(cue.text);
      if (!norm) continue;
      var best = 0;
      for (var j = 0; j < entry.aliases.length; j++) {
        var lv = WB.hitLevel(norm, WB.normalize(entry.aliases[j]));
        if (lv > best) best = lv;
        if (best === 2) break;
      }
      if (best > 0) raw += weight * best;
    }
    if (raw === 0) return 0;

    // 区块一致加分：解决"学校名称"在教育区 vs 实习区的歧义
    if (field.sectionGroup && entry.group === field.sectionGroup) raw += SECTION_BONUS;

    return Math.min(1, raw / MAX_SCORE);
  }

  /**
   * 为单个字段选出最佳映射
   * @param {Object} field  scanner 产出的字段对象
   * @param {Object} opts   { strictGroup:boolean, memory:{fingerprint->path} }
   * @returns {Object} { path, label, group, score, status, source }
   */
  function matchField(field, opts) {
    opts = opts || {};
    var memory = opts.memory || {};

    // 1) 站点记忆优先：命中即满分
    var remembered = memory[field.fingerprint];
    if (remembered && remembered.path) {
      var e = WB.entryOf(remembered.path);
      if (e) {
        return { path: e.path, label: e.label, group: e.group, score: 1, status: 'auto', source: 'memory' };
      }
    }

    // 2) 平台声明式 Adapter 专属别名：仅在区块匹配或无区块冲突时生效
    if (opts.adapter && WB.adapters && WB.adapters.resolveAlias) {
      var aliasPath = WB.adapters.resolveAlias(opts.adapter, field);
      if (aliasPath) {
        var ae = WB.entryOf(aliasPath);
        if (ae && (!field.sectionGroup || ae.group === field.sectionGroup || ae.group === 'basics' || ae.group === 'skills')) {
          return { path: ae.path, label: ae.label, group: ae.group, score: 0.95, status: 'auto', source: 'adapter' };
        }
      }
    }

    var dict = WB.DICT;
    var best = null;      // 与区块一致的候选（已含区块加分）
    var bestLoose = null; // 跨区块候选，作为兜底

    for (var i = 0; i < dict.length; i++) {
      var entry = dict[i];
      var score = scoreEntry(field, entry);
      if (score <= 0) continue;
      if (entry.group === field.sectionGroup) {
        if (!best || score > best.score) {
          best = { path: entry.path, label: entry.label, group: entry.group, score: score, source: 'dict' };
        }
      } else if (!bestLoose || score > bestLoose.score) {
        bestLoose = { path: entry.path, label: entry.label, group: entry.group, score: score, source: 'dict' };
      }
    }

    var picked = best || bestLoose;
    if (!picked) {
      return { path: '', label: '', group: field.sectionGroup || '', score: 0, status: 'ignore', source: 'none' };
    }

    // 跨区块命中：打折后再判定，宁可让用户确认也不误填。
    // 但区块未知（sectionGroup 为空）时不打折——老式网申常探测不到区块，此时
    // label 完全命中本身已是强信号，再罚一次会把"姓名"这种字段压到识别线以下。
    if (field.sectionGroup && !best && bestLoose) picked.score = Math.round(picked.score * 0.8 * 100) / 100;

    picked.status = picked.score >= THRESHOLD.AUTO ? 'auto'
      : picked.score >= THRESHOLD.CONFIRM ? 'confirm' : 'ignore';
    return picked;
  }

  /**
   * 批量匹配，并计算重复行序号（occurrence）
   * 同一区块内同一 path 出现多次时，依次对应档案里的第 0、1、2… 条记录
   */
  function matchAll(fields, opts) {
    var counter = {};
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      f.match = matchField(f, opts);
      if (!f.match.path) continue;
      var ck = (f.sectionGroup || '_') + '|' + f.match.path;
      counter[ck] = (counter[ck] || 0);
      f.occurrence = counter[ck];
      counter[ck] += 1;
    }
    return fields;
  }

  WB.matcher = {
    WEIGHT: WEIGHT,
    SECTION_BONUS: SECTION_BONUS,
    MAX_SCORE: MAX_SCORE,
    THRESHOLD: THRESHOLD,
    scoreEntry: scoreEntry,
    matchField: matchField,
    matchAll: matchAll
  };
})(globalThis);
