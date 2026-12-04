/* 文本归一化：所有打分前的字符串必经此处理 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  // 需要剔除的标点与空白
  var PUNCT = /[\s\u3000*:：、,，.。;；!！?？"'“”‘’()（）[\]【】<>《》\/\\|_\-–—+~`^$#@&]/g;

  // 表单里常见但无语义的噪声词
  var NOISE = /(必填|选填|非必填|请填写|请输入|请选择|可选|可多选|最多\d+字)/g;

  function toHalfWidth(str) {
    return String(str)
      .replace(/[\uFF01-\uFF5E]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
      })
      .replace(/\u3000/g, ' ');
  }

  // 归一化：用于比对。全角转半角 -> 去噪声词 -> 去标点空白 -> 小写
  function normalize(text) {
    if (text === null || text === undefined) return '';
    return toHalfWidth(text)
      .replace(NOISE, '')
      .replace(PUNCT, '')
      .toLowerCase();
  }

  // 只做展示用的清洗：压缩空白，不改语义
  function cleanText(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/\s+/g, ' ').trim();
  }

  // 截断过长的区块标题文本
  function clip(text, max) {
    var s = cleanText(text);
    return s.length > (max || 40) ? s.slice(0, max || 40) : s;
  }

  // 命中判定：2=完全命中，1=包含命中，0=未命中
  // normText 过短时不启用反向包含，避免 "名" 命中 "姓名" 这类误判
  function hitLevel(normText, alias) {
    if (!normText || !alias) return 0;
    if (normText === alias) return 2;
    if (normText.indexOf(alias) >= 0) return 1;
    if (normText.length >= 2 && alias.indexOf(normText) >= 0) return 1;
    return 0;
  }

  WB.normalize = normalize;
  WB.cleanText = cleanText;
  WB.clip = clip;
  WB.hitLevel = hitLevel;
})(globalThis);
