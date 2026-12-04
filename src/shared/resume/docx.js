/* 本地文件解析：自写 ZIP 读取 + DecompressionStream，零第三方依赖 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});
  var resume = WB.resume || (WB.resume = {});

  function viewOf(u8) {
    return new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  }

  // 从尾部倒着找 End Of Central Directory 签名
  function findEOCD(u8) {
    var v = viewOf(u8);
    var limit = Math.max(0, u8.length - 66000);
    for (var i = u8.length - 22; i >= limit; i--) {
      if (v.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  // 读 central directory，得到 文件名 -> {method, csize, lho}
  function listZip(u8) {
    var eocd = findEOCD(u8);
    if (eocd < 0) throw new Error('不是有效的 zip / docx 文件');
    var v = viewOf(u8);
    var count = v.getUint16(eocd + 10, true);
    var p = v.getUint32(eocd + 16, true);
    var out = {};
    var dec = new TextDecoder('utf-8');

    for (var n = 0; n < count; n++) {
      if (p + 46 > u8.length || v.getUint32(p, true) !== 0x02014b50) break;
      var method = v.getUint16(p + 10, true);
      var csize = v.getUint32(p + 20, true);
      var nlen = v.getUint16(p + 28, true);
      var elen = v.getUint16(p + 30, true);
      var clen = v.getUint16(p + 32, true);
      var lho = v.getUint32(p + 42, true);
      var name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      out[name] = { method: method, csize: csize, lho: lho };
      p += 46 + nlen + elen + clen;
    }
    return out;
  }

  // local header 之后才是真实数据
  function dataOffset(u8, lho) {
    var v = viewOf(u8);
    if (v.getUint32(lho, true) !== 0x04034b50) throw new Error('zip 结构损坏');
    return lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true);
  }

  function inflateRaw(u8, method) {
    if (method === 0) return Promise.resolve(u8);            // store
    if (method !== 8) return Promise.reject(new Error('不支持的压缩方式：' + method));
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('当前浏览器不支持 DecompressionStream，无法解析 docx'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (buf) {
      return new Uint8Array(buf);
    });
  }

  // 剥掉 OOXML 标签，还原成带换行的纯文本
  function xmlToText(xml) {
    return xml
      .replace(/<w:p\b[^>]*>/g, '\n')
      .replace(/<w:br\b[^>]*\/?>/g, '\n')
      .replace(/<w:tab\b[^>]*\/?>/g, '\t')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\r/g, '')
      .split('\n')
      .map(function (s) { return s.replace(/\s+/g, ' ').trim(); })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function readDocx(arrayBuffer) {
    var u8 = new Uint8Array(arrayBuffer);
    var entries = listZip(u8);
    var target = 'word/document.xml';
    if (!entries[target]) throw new Error('docx 中找不到 word/document.xml');
    var e = entries[target];
    if (e.csize === 0xFFFFFFFF) throw new Error('暂不支持 zip64 格式的 docx');
    var start = dataOffset(u8, e.lho);
    var raw = u8.subarray(start, start + e.csize);
    return inflateRaw(raw, e.method).then(function (out) {
      return xmlToText(new TextDecoder('utf-8').decode(out));
    });
  }

  function readPlain(arrayBuffer) {
    var text = new TextDecoder('utf-8').decode(new Uint8Array(arrayBuffer));
    // 容忍 UTF-8 BOM
    return text.replace(/^\uFEFF/, '');
  }

  /**
   * 按文件类型读取为纯文本
   * @param {File} file
   * @returns {Promise<string>}
   */
  function readFile(file) {
    var name = (file && file.name ? file.name : '').toLowerCase();
    return file.arrayBuffer().then(function (buf) {
      if (/\.docx$/.test(name)) return readDocx(buf);
      if (/\.doc$/.test(name)) {
        return Promise.reject(new Error('不支持旧版 .doc（二进制格式），请用 Word 另存为 .docx，或改用截图识别'));
      }
      if (/\.pdf$/.test(name)) {
        if (typeof resume.readPdf === 'function') return resume.readPdf(buf);
        return Promise.reject(new Error('PDF 解析模块未加载，请改用「截图识别」或「粘贴文本」'));
      }
      return readPlain(buf);
    });
  }

  function fileToBase64(file) {
    return file.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      var chunk = 0x8000;
      var parts = [];
      for (var i = 0; i < bytes.length; i += chunk) {
        parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
      }
      return btoa(parts.join(''));
    });
  }

  resume.readFile = readFile;
  resume.readDocx = readDocx;
  resume.readPlain = readPlain;
  resume.xmlToText = xmlToText;
  resume.fileToBase64 = fileToBase64;
})(globalThis);
