/* 平台 Adapter 与高频秋招字段单测：node tests/unit-adapters.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);

[
  '../src/shared/normalize.js',
  '../src/shared/dict.js',
  '../src/shared/adapters.js',
  '../src/shared/schema.js',
  '../src/shared/matcher.js',
  '../src/shared/resume/rules.js'
].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const WB = ctx.WB;

const cases = [
  ['host 匹配北森（zhiye/beisen）', function () {
    const a1 = WB.adapters.matchHost('campus.zhiye.com');
    const a2 = WB.adapters.matchHost('hr.beisen.com:8443');
    return a1 && a1.id === 'beisen' && a2 && a2.id === 'beisen';
  }],
  ['host 匹配 Moka / 大易 / 牛客 / 字节 / 腾讯 / 阿里 / 华为 / 美团', function () {
    return WB.adapters.matchHost('app.mokahr.com').id === 'moka'
      && WB.adapters.matchHost('xyz.wintalent.cn').id === 'dayee'
      && WB.adapters.matchHost('www.nowcoder.com').id === 'nowcoder'
      && WB.adapters.matchHost('jobs.bytedance.com').id === 'bytedance'
      && WB.adapters.matchHost('join.qq.com').id === 'tencent'
      && WB.adapters.matchHost('talent.alibaba.com').id === 'alibaba'
      && WB.adapters.matchHost('career.huawei.com').id === 'huawei'
      && WB.adapters.matchHost('zhaopin.meituan.com').id === 'meituan'
      && WB.adapters.matchHost('example.com') === null;
  }],
  ['Adapter 专属别名直接命中且标记 source=adapter', function () {
    const beisen = WB.adapters.matchHost('campus.zhiye.com');
    const r = WB.matcher.matchField({
      label: '学制类型',
      cues: [{ text: '学制类型', kind: 'label' }],
      sectionGroup: 'education',
      fingerprint: 'education|学制类型||dropdown'
    }, { adapter: beisen });
    return r.path === 'education.studyMode' && r.source === 'adapter' && r.status === 'auto';
  }],
  ['11 个新增高频字段均存在于示例档案与空档案模板中', function () {
    const demo = WB.DEMO_PROFILE;
    const empty = WB.emptyProfile('t', 't');
    const bKeys = ['gradYear', 'expectRole', 'expectCity', 'expectSalary', 'availableDate', 'portfolio'];
    const eKeys = ['college', 'studyMode'];
    const sKeys = ['cet4', 'cet6', 'ieltsToefl'];
    return bKeys.every(function (k) { return k in demo.basics && k in empty.basics; })
      && eKeys.every(function (k) { return k in demo.education[0] && k in empty.education[0]; })
      && sKeys.every(function (k) { return k in demo.skills && k in empty.skills; });
  }],
  ['新增高频字段均可正确匹配，且学院不抢占学校', function () {
    const m = function (txt, sg) {
      return WB.matcher.matchField({ cues: [{ text: txt, kind: 'label' }], sectionGroup: sg, fingerprint: 'fp' }, {}).path;
    };
    return m('毕业届别', 'basics') === 'basics.gradYear'
      && m('意向岗位', 'basics') === 'basics.expectRole'
      && m('意向城市', 'basics') === 'basics.expectCity'
      && m('期望薪资', 'basics') === 'basics.expectSalary'
      && m('可到岗时间', 'basics') === 'basics.availableDate'
      && m('GitHub', 'basics') === 'basics.portfolio'
      && m('所在学院', 'education') === 'education.college'
      && m('college', 'education') === 'education.school'
      && m('培养方式', 'education') === 'education.studyMode'
      && m('英语四级', 'skills') === 'skills.cet4'
      && m('英语六级', 'skills') === 'skills.cet6'
      && m('雅思成绩', 'skills') === 'skills.ieltsToefl'
      && m('毕业年份', 'education') === 'education.endDate';
  }],
  ['简历规则可抽取四六级、意向岗位、GitHub 与培养方式', function () {
    const text = [
      '张明远',
      '求职意向：Go 后端开发工程师',
      'GitHub: https://github.com/example/demo',
      '教育经历',
      '同济大学 软件学院 硕士 全日制 2024.09-2027.06',
      '技能特长',
      'CET-4 610 分，CET-6 580 分，雅思 7.0'
    ].join('\n');
    const d = WB.resume.rules.buildDraft(text);
    return d.basics.expectRole === 'Go 后端开发工程师'
      && d.basics.portfolio === 'https://github.com/example/demo'
      && d.education[0].college === '软件学院'
      && d.education[0].studyMode === '全日制统招'
      && d.skills.cet4 === '610'
      && d.skills.cet6 === '580'
      && d.skills.ieltsToefl.indexOf('7.0') >= 0
      && /CET-4/.test(d.skills.languages);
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
