/* 多 frame / iframe 聚合单测：node tests/unit-frames.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);

vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/shared/frames.js'), 'utf8'), ctx, { filename: 'frames.js' });

const frames = ctx.WB.frames;

const cases = [
  ['mergeScanResponses：主页面排前并隔离各 frame 的 id', function () {
    const merged = frames.mergeScanResponses([
      { frameId: 5, fields: [{ id: 'f0', label: '学校', status: 'auto', path: 'education.school' }, { id: 'f1', label: '奇怪字段', status: 'ignore', path: '' }] },
      { frameId: 0, fields: [{ id: 'f0', label: '姓名', status: 'confirm', path: 'basics.name' }] }
    ]);
    return merged.fields.length === 3
      && merged.fields[0].id === '0:f0' && merged.fields[0].frameId === 0 && merged.fields[0].rawId === 'f0'
      && merged.fields[1].id === '5:f0' && merged.fields[1].frameId === 5
      && merged.iframeFieldCount === 2
      && merged.frameCount === 2
      && merged.stats.total === 3 && merged.stats.auto === 1 && merged.stats.confirm === 1 && merged.stats.ignore === 1;
  }],

  ['mergeFillResponses：汇总多 frame 填充结果与展开行数', function () {
    const cur = [
      { id: '0:f0', rawId: 'f0', frameId: 0, status: 'auto', path: 'basics.name' },
      { id: '5:f0', rawId: 'f0', frameId: 5, status: 'confirm', path: 'education.school' }
    ];
    const filled = frames.mergeFillResponses(cur, [
      { frameId: 0, payload: { added: 1, aiApplied: 0, fields: [{ id: 'f0', status: 'auto', path: 'basics.name' }], results: [{ id: 'f0', ok: true, reason: '已写入' }] } },
      { frameId: 5, payload: { added: 2, aiApplied: 1, fields: [{ id: 'f0', status: 'auto', path: 'education.school' }], results: [{ id: 'f0', ok: false, skipped: true, pending: true, reason: '待确认' }] } }
    ]);
    return filled.added === 3
      && filled.aiApplied === 1
      && filled.results.length === 2
      && filled.results[0].id === '0:f0' && filled.results[0].ok === true
      && filled.results[1].id === '5:f0' && filled.results[1].pending === true
      && filled.stats.auto === 2;
  }],

  ['replaceFrameFields：局部更新单个 iframe 字段不影响主页面字段', function () {
    const cur = [
      { id: '0:f0', rawId: 'f0', frameId: 0, status: 'auto', path: 'basics.name' },
      { id: '5:f0', rawId: 'f0', frameId: 5, status: 'ignore', path: '' },
      { id: '5:f1', rawId: 'f1', frameId: 5, status: 'auto', path: 'basics.phone' }
    ];
    const next = frames.replaceFrameFields(cur, 5, [
      { id: 'f0', status: 'auto', path: 'basics.wechat' },
      { id: 'f1', status: 'auto', path: 'basics.phone' }
    ]);
    return next.length === 3
      && next[0].id === '0:f0' && next[0].path === 'basics.name'
      && next[1].id === '5:f0' && next[1].path === 'basics.wechat'
      && next[2].id === '5:f1';
  }],

  ['uniqueFrameIds：按条件去重提取涉及的 frameId', function () {
    const list = [
      { id: '0:f0', frameId: 0, status: 'auto', path: 'basics.name' },
      { id: '5:f0', frameId: 5, status: 'ignore', path: '' },
      { id: '5:f1', frameId: 5, status: 'confirm', path: 'basics.phone' }
    ];
    const allIds = frames.uniqueFrameIds(list);
    const pendingIds = frames.uniqueFrameIds(list, function (f) { return f.status !== 'auto' || !f.path; });
    return allIds.length === 2 && allIds[0] === 0 && allIds[1] === 5
      && pendingIds.length === 1 && pendingIds[0] === 5;
  }]
];

let failed = 0;
cases.forEach(function (c) {
  let ok = false;
  try { ok = !!c[1](); } catch (e) { ok = false; console.log('  ERROR', e.message); }
  if (!ok) failed += 1;
  console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
});

console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
