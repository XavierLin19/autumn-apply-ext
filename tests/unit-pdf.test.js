/* 本地 PDF 文本提取单测：node tests/unit-pdf.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const ctx = { console, TextDecoder, TextEncoder, Blob, Response, DecompressionStream };
ctx.globalThis = ctx;
vm.createContext(ctx);

[
  '../src/shared/normalize.js',
  '../src/shared/resume/docx.js',
  '../src/shared/resume/pdf.js'
].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const resume = ctx.WB.resume;

function buildPdf(streamDefs) {
  const parts = ['%PDF-1.4\n'];
  streamDefs.forEach(function (s, idx) {
    const data = s.flate ? zlib.deflateSync(Buffer.from(s.body, 'latin1')) : Buffer.from(s.body, 'latin1');
    const dict = s.flate ? '<< /Length ' + data.length + ' /Filter /FlateDecode >>' : '<< /Length ' + data.length + ' >>';
    parts.push((idx + 1) + ' 0 obj\n' + dict + '\nstream\n');
    parts.push(data);
    parts.push('\nendstream\nendobj\n');
  });
  parts.push('%%EOF\n');
  return Buffer.concat(parts.map(function (p) { return Buffer.isBuffer(p) ? p : Buffer.from(p, 'latin1'); }));
}

const cases = [];
function t(name, fn) { cases.push([name, fn]); }

t('提取未压缩 ASCII PDF 文本（Tj 与 TJ）', async function () {
  const buf = buildPdf([{
    flate: false,
    body: 'BT\n/F1 12 Tf\n(Zhang Mingyuan) Tj\n0 -18 Td\n[(Tel: ) -120 (13800001234)] TJ\nET'
  }]);
  const text = await resume.readPdf(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return text.indexOf('Zhang Mingyuan') >= 0 && text.indexOf('13800001234') >= 0;
});

t('提取 FlateDecode + ToUnicode CMap 中文 PDF 文本', async function () {
  const cmap = [
    '/CIDInit /ProcSet findresource begin',
    'beginbfchar',
    '<0001> <5F20>', // 张
    '<0002> <660E>', // 明
    '<0003> <8FDC>', // 远
    'endbfchar',
    'beginbfrange',
    '<0010> <0011> <540C>', // 0010->同, 0011->?(实际用数组测试)
    '<0020> <0022> [<6D4E> <5927> <5B66>]', // 济 大 学
    'endbfrange',
    'endcmap'
  ].join('\n');

  const content = 'BT\n<000100020003> Tj\n0 -20 Td\n<0010002000210022> Tj\nET';
  const buf = buildPdf([
    { flate: true, body: cmap },
    { flate: true, body: content }
  ]);
  const text = await resume.readPdf(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return text.indexOf('张明远') >= 0 && text.indexOf('同济大学') >= 0;
});

t('readFile 按 .pdf 扩展名路由到本地 PDF 解析', async function () {
  const buf = buildPdf([{ flate: true, body: 'BT (Hello Resume) Tj ET' }]);
  const fakeFile = {
    name: 'my_resume.pdf',
    arrayBuffer: function () { return Promise.resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)); }
  };
  const text = await resume.readFile(fakeFile);
  return text === 'Hello Resume';
});

t('无文字流的扫描版 PDF 给出友好降级提示', async function () {
  const buf = buildPdf([{ flate: false, body: 'q 100 0 0 100 0 0 cm /Im0 Do Q' }]);
  let msg = '';
  try {
    await resume.readPdf(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  } catch (e) {
    msg = e.message || '';
  }
  return msg.indexOf('截图识别') >= 0;
});

let failed = 0;
(async function () {
  for (const c of cases) {
    let ok = false;
    try { ok = !!(await c[1]()); } catch (e) { ok = false; console.log('  ERROR', e.message); }
    if (!ok) failed += 1;
    console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
  }
  console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})();
