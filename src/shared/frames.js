/* 多 frame 聚合工具（纯函数，弹窗聚合与单测共用） */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  function makeUid(frameId, rawId) {
    return String(frameId) + ':' + String(rawId);
  }

  function computeStats(fields) {
    var s = { total: (fields || []).length, auto: 0, confirm: 0, ignore: 0 };
    (fields || []).forEach(function (f) {
      var st = (f && f.status) || 'ignore';
      s[st] = (s[st] || 0) + 1;
    });
    return s;
  }

  function tagField(frameId, f) {
    var rawId = f.rawId || f.id;
    return Object.assign({}, f, {
      frameId: frameId,
      rawId: rawId,
      id: makeUid(frameId, rawId)
    });
  }

  function sortFrameResults(list) {
    return (list || []).slice().sort(function (a, b) {
      if (a.frameId === 0) return -1;
      if (b.frameId === 0) return 1;
      return (a.frameId || 0) - (b.frameId || 0);
    });
  }

  function mergeScanResponses(frameResults) {
    var sorted = sortFrameResults(frameResults);
    var fields = [];
    var frameCount = 0;
    var iframeFieldCount = 0;

    sorted.forEach(function (item) {
      var fid = typeof item.frameId === 'number' ? item.frameId : 0;
      var arr = item.fields || [];
      if (arr.length) frameCount += 1;
      arr.forEach(function (f) {
        if (fid !== 0) iframeFieldCount += 1;
        fields.push(tagField(fid, f));
      });
    });

    return {
      fields: fields,
      stats: computeStats(fields),
      frameCount: frameCount,
      iframeFieldCount: iframeFieldCount
    };
  }

  function replaceFrameFields(allFields, frameId, rawFields) {
    var tagged = (rawFields || []).map(function (f) { return tagField(frameId, f); });
    var out = [];
    var inserted = false;

    (allFields || []).forEach(function (f) {
      if (f.frameId === frameId) {
        if (!inserted) {
          Array.prototype.push.apply(out, tagged);
          inserted = true;
        }
      } else {
        out.push(f);
      }
    });

    if (!inserted) Array.prototype.push.apply(out, tagged);
    return out;
  }

  function mergeFillResponses(currentFields, framePayloads) {
    var fields = (currentFields || []).slice();
    var results = [];
    var added = 0;
    var aiApplied = 0;

    sortFrameResults(framePayloads).forEach(function (item) {
      var fid = typeof item.frameId === 'number' ? item.frameId : 0;
      var p = item.payload || {};
      if (Array.isArray(p.fields)) {
        fields = replaceFrameFields(fields, fid, p.fields);
      }
      (p.results || []).forEach(function (r) {
        var rawId = r.rawId || r.id;
        results.push(Object.assign({}, r, {
          frameId: fid,
          rawId: rawId,
          id: makeUid(fid, rawId)
        }));
      });
      added += p.added || 0;
      aiApplied += p.aiApplied || 0;
    });

    return {
      fields: fields,
      results: results,
      added: added,
      aiApplied: aiApplied,
      stats: computeStats(fields)
    };
  }

  function uniqueFrameIds(fields, predicate) {
    var seen = {};
    var ids = [];
    (fields || []).forEach(function (f) {
      if (predicate && !predicate(f)) return;
      var fid = typeof f.frameId === 'number' ? f.frameId : 0;
      if (seen[fid]) return;
      seen[fid] = 1;
      ids.push(fid);
    });
    return ids;
  }

  WB.frames = {
    makeUid: makeUid,
    computeStats: computeStats,
    tagField: tagField,
    mergeScanResponses: mergeScanResponses,
    replaceFrameFields: replaceFrameFields,
    mergeFillResponses: mergeFillResponses,
    uniqueFrameIds: uniqueFrameIds
  };
})(globalThis);
