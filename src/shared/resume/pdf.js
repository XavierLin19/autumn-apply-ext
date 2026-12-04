/* 本地 PDF 文本提取：零第三方依赖，支持 FlateDecode + ToUnicode CMap（中文/英文） */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});
  var resume = WB.resume || (WB.resume = {});

  function bytesToLatin1(u8) {
    var chunk = 0x8000;
    var parts = [];
    for (var i = 0; i < u8.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + chunk)));
    }
    return parts.join('');
  }

  function decompressWith(u8, format) {
    var ds = new DecompressionStream(format);
    var stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (buf) {
      return new Uint8Array(buf);
    });
  }

  function inflatePdfStream(u8) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('当前浏览器不支持 DecompressionStream，无法本地解压 PDF'));
    }
    return decompressWith(u8, 'deflate').catch(function () {
      var slice = u8.length > 2 ? u8.subarray(2) : u8;
      return decompressWith(slice, 'deflate-raw');
    });
  }

  function hexToUtf16(hex) {
    var clean = String(hex || '').replace(/\s+/g, '');
    if (!clean) return '';
    if (clean.length % 2 === 1) clean += '0';
    var out = '';
    if (clean.length === 2) {
      return String.fromCharCode(parseInt(clean, 16));
    }
    for (var i = 0; i + 3 < clean.length; i += 4) {
      out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
    }
    if (clean.length % 4 === 2) {
      out += String.fromCharCode(parseInt(clean.slice(-2), 16));
    }
    return out;
  }

  function parseCMap(text) {
    var map = { by4: {}, by2: {} };
    var src = String(text || '');

    function put(cidHex, uniHex) {
      var k = cidHex.toUpperCase();
      var val = hexToUtf16(uniHex);
      if (!val) return;
      if (k.length === 4) map.by4[k] = val;
      else if (k.length === 2) map.by2[k] = val;
    }

    var charBlocks = src.match(/beginbfchar[\s\S]*?endbfchar/g) || [];
    charBlocks.forEach(function (blk) {
      var re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      var m;
      while ((m = re.exec(blk))) put(m[1], m[2]);
    });

    var rangeBlocks = src.match(/beginbfrange[\s\S]*?endbfrange/g) || [];
    rangeBlocks.forEach(function (blk) {
      var lines = blk.split(/\r?\n/);
      lines.forEach(function (line) {
        var arrM = line.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]+)\]/);
        if (arrM) {
          var start = parseInt(arrM[1], 16);
          var width = arrM[1].length;
          var targets = arrM[3].match(/<([0-9A-Fa-f]+)>/g) || [];
          targets.forEach(function (t, idx) {
            var codeHex = (start + idx).toString(16).toUpperCase();
            while (codeHex.length < width) codeHex = '0' + codeHex;
            put(codeHex, t.slice(1, -1));
          });
          return;
        }
        var seqM = line.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/);
        if (seqM) {
          var s = parseInt(seqM[1], 16);
          var e = parseInt(seqM[2], 16);
          var w = seqM[1].length;
          var base = parseInt(seqM[3], 16);
          var dw = seqM[3].length;
          if (e - s > 4096) return;
          for (var c = s; c <= e; c++) {
            var ch = c.toString(16).toUpperCase();
            while (ch.length < w) ch = '0' + ch;
            var dh = (base + (c - s)).toString(16).toUpperCase();
            while (dh.length < dw) dh = '0' + dh;
            put(ch, dh);
          }
        }
      });
    });

    return map;
  }

  function decodeHexString(hex, cmap) {
    var clean = String(hex || '').replace(/\s+/g, '').toUpperCase();
    if (!clean) return '';
    if (clean.length % 2 === 1) clean += '0';

    if (clean.slice(0, 4) === 'FEFF') {
      return hexToUtf16(clean.slice(4));
    }

    var has4 = cmap && Object.keys(cmap.by4).length > 0;
    var has2 = cmap && Object.keys(cmap.by2).length > 0;

    if (has4 && clean.length % 4 === 0) {
      var out4 = '';
      var hits4 = 0;
      for (var i = 0; i < clean.length; i += 4) {
        var k4 = clean.slice(i, i + 4);
        if (cmap.by4[k4] !== undefined) {
          out4 += cmap.by4[k4];
          hits4 += 1;
        } else if (has2) {
          var a = k4.slice(0, 2), b = k4.slice(2, 4);
          out4 += (cmap.by2[a] || '') + (cmap.by2[b] || '');
        } else {
          var code4 = parseInt(k4, 16);
          if (code4 >= 32 && code4 !== 127) out4 += String.fromCharCode(code4);
        }
      }
      if (hits4 > 0 || !has2) return out4;
    }

    if (has2) {
      var out2 = '';
      for (var j = 0; j < clean.length; j += 2) {
        var k2 = clean.slice(j, j + 2);
        if (cmap.by2[k2] !== undefined) out2 += cmap.by2[k2];
        else {
          var code2 = parseInt(k2, 16);
          if (code2 >= 32 && code2 < 127) out2 += String.fromCharCode(code2);
        }
      }
      return out2;
    }

    var ascii = '';
    for (var m = 0; m < clean.length; m += 2) {
      var bCode = parseInt(clean.slice(m, m + 2), 16);
      if (bCode === 10 || bCode === 13 || (bCode >= 32 && bCode < 127)) {
        ascii += String.fromCharCode(bCode);
      }
    }
    return ascii;
  }

  function decodeLiteralString(raw) {
    var out = '';
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i];
      if (ch !== '\\') { out += ch; continue; }
      i += 1;
      if (i >= raw.length) break;
      var esc = raw[i];
      if (esc === 'n') out += '\n';
      else if (esc === 'r') out += '\r';
      else if (esc === 't') out += '\t';
      else if (esc === 'b') out += '\b';
      else if (esc === 'f') out += '\f';
      else if (esc === '\r') { if (raw[i + 1] === '\n') i += 1; }
      else if (esc === '\n') { /* 行续接 */ }
      else if (esc >= '0' && esc <= '7') {
        var oct = esc;
        if (raw[i + 1] >= '0' && raw[i + 1] <= '7') { oct += raw[++i]; }
        if (raw[i + 1] >= '0' && raw[i + 1] <= '7') { oct += raw[++i]; }
        out += String.fromCharCode(parseInt(oct, 8));
      } else {
        out += esc;
      }
    }
    if (out.length >= 2 && out.charCodeAt(0) === 0xFE && out.charCodeAt(1) === 0xFF) {
      var u16 = '';
      for (var k = 2; k + 1 < out.length; k += 2) {
        u16 += String.fromCharCode((out.charCodeAt(k) << 8) | out.charCodeAt(k + 1));
      }
      return u16;
    }
    return out;
  }

  function extractTextFromContent(content, cmap) {
    var blocks = String(content || '').match(/BT[\s\S]*?ET/g) || [];
    var chunks = [];
    var lastY = null;

    function pushText(t) {
      if (!t) return;
      chunks.push(t);
    }

    function pushBreak() {
      if (chunks.length && chunks[chunks.length - 1] !== '\n') chunks.push('\n');
    }

    blocks.forEach(function (blk) {
      var i = 0;
      var len = blk.length;
      var stack = [];

      while (i < len) {
        var c = blk[i];
        if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i += 1; continue; }
        if (c === '%') {
          while (i < len && blk[i] !== '\n' && blk[i] !== '\r') i += 1;
          continue;
        }
        if (c === '(') {
          var depth = 1;
          var start = i + 1;
          i += 1;
          while (i < len && depth > 0) {
            if (blk[i] === '\\') { i += 2; continue; }
            if (blk[i] === '(') depth += 1;
            else if (blk[i] === ')') depth -= 1;
            i += 1;
          }
          stack.push({ type: 'str', text: decodeLiteralString(blk.slice(start, i - 1)) });
          continue;
        }
        if (c === '<' && blk[i + 1] !== '<') {
          var endH = blk.indexOf('>', i + 1);
          if (endH < 0) break;
          stack.push({ type: 'str', text: decodeHexString(blk.slice(i + 1, endH), cmap) });
          i = endH + 1;
          continue;
        }
        if (c === '[') {
          var arrItems = [];
          i += 1;
          while (i < len && blk[i] !== ']') {
            var ac = blk[i];
            if (ac === '(') {
              var ad = 1, as = i + 1; i += 1;
              while (i < len && ad > 0) {
                if (blk[i] === '\\') { i += 2; continue; }
                if (blk[i] === '(') ad += 1;
                else if (blk[i] === ')') ad -= 1;
                i += 1;
              }
              arrItems.push(decodeLiteralString(blk.slice(as, i - 1)));
            } else if (ac === '<' && blk[i + 1] !== '<') {
              var ae = blk.indexOf('>', i + 1);
              if (ae < 0) break;
              arrItems.push(decodeHexString(blk.slice(i + 1, ae), cmap));
              i = ae + 1;
            } else if (/[-+\d.]/.test(ac)) {
              var ns = i;
              i += 1;
              while (i < len && /[\d.]/.test(blk[i])) i += 1;
              var num = parseFloat(blk.slice(ns, i));
              if (!isNaN(num) && num < -180) arrItems.push(' ');
            } else {
              i += 1;
            }
          }
          i += 1;
          stack.push({ type: 'arr', text: arrItems.join('') });
          continue;
        }

        // 操作符或数字
        var ts = i;
        while (i < len && !/[\s()<>[\]/%]/.test(blk[i])) i += 1;
        if (i === ts) { i += 1; continue; }
        var tok = blk.slice(ts, i);

        if (tok === 'Tj' || tok === "'" || tok === '"') {
          if (tok === "'" || tok === '"') pushBreak();
          var top = stack.pop();
          if (top && top.text) pushText(top.text);
        } else if (tok === 'TJ') {
          var topArr = stack.pop();
          if (topArr && topArr.text) pushText(topArr.text);
        } else if (tok === 'T*') {
          pushBreak();
          stack.length = 0;
        } else if (tok === 'Td' || tok === 'TD') {
          var dyTok = stack.pop();
          stack.pop();
          var dy = dyTok ? parseFloat(dyTok.val) : 0;
          if (!isNaN(dy) && Math.abs(dy) > 1) pushBreak();
          else if (chunks.length && !/[\s\n]$/.test(chunks[chunks.length - 1])) pushText(' ');
          stack.length = 0;
        } else if (tok === 'Tm') {
          var yTok = stack.pop();
          stack.pop(); stack.pop(); stack.pop(); stack.pop(); stack.pop();
          var curY = yTok ? parseFloat(yTok.val) : null;
          if (curY !== null && !isNaN(curY)) {
            if (lastY !== null && Math.abs(curY - lastY) > 2) pushBreak();
            lastY = curY;
          }
          stack.length = 0;
        } else if (tok === 'ET') {
          pushBreak();
          lastY = null;
          stack.length = 0;
        } else if (/^[-+\d.]+$/.test(tok)) {
          stack.push({ type: 'num', val: tok });
        } else {
          if (tok !== 'BT') stack.length = 0;
        }
      }
    });

    return chunks.join('');
  }

  function extractStreams(u8) {
    var latin = bytesToLatin1(u8);
    var streams = [];
    var re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
    var m;
    while ((m = re.exec(latin))) {
      var dict = m[1];
      var start = m.index + m[0].length;
      var end = latin.indexOf('endstream', start);
      if (end < 0) break;
      // 去掉紧贴 endstream 前的一个 \r\n 或 \n
      var dataEnd = end;
      if (latin[dataEnd - 1] === '\n') dataEnd -= 1;
      if (latin[dataEnd - 1] === '\r') dataEnd -= 1;
      var slice = u8.subarray(start, Math.max(start, dataEnd));
      var flate = /\/FlateDecode\b/i.test(dict);
      streams.push({ dict: dict, bytes: slice, flate: flate });
      re.lastIndex = end + 9;
    }
    return streams;
  }

  function readPdf(arrayBuffer) {
    var u8 = new Uint8Array(arrayBuffer);
    var streams = extractStreams(u8);

    // 无 stream 时兜底直接按纯内容流扫描（适合极简手写测试 PDF）
    var jobs = streams.map(function (s) {
      if (!s.flate) return Promise.resolve(bytesToLatin1(s.bytes));
      return inflatePdfStream(s.bytes).then(bytesToLatin1).catch(function () { return ''; });
    });

    return Promise.all(jobs).then(function (decodedList) {
      if (!decodedList.length) decodedList = [bytesToLatin1(u8)];

      var cmap = { by4: {}, by2: {} };
      decodedList.forEach(function (txt) {
        if (txt.indexOf('beginbfchar') >= 0 || txt.indexOf('beginbfrange') >= 0) {
          var sub = parseCMap(txt);
          Object.assign(cmap.by4, sub.by4);
          Object.assign(cmap.by2, sub.by2);
        }
      });

      var pieces = [];
      decodedList.forEach(function (txt) {
        if (txt.indexOf('BT') >= 0 && txt.indexOf('ET') >= 0) {
          var extracted = extractTextFromContent(txt, cmap);
          if (extracted.trim()) pieces.push(extracted);
        }
      });

      var out = pieces.join('\n')
        .replace(/\r/g, '')
        .split('\n')
        .map(function (l) { return l.replace(/[ \t]+/g, ' ').trim(); })
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      if (!out) {
        throw new Error('该 PDF 未提取到可读文字（可能是扫描图片版或加密 PDF），请改用「截图识别」或「粘贴文本」');
      }
      return out;
    });
  }

  resume.readPdf = readPdf;
  resume.parseCMap = parseCMap;
  resume.extractTextFromContent = extractTextFromContent;
})(globalThis);
