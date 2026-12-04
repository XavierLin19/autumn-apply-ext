/* 匹配器核心逻辑单测（无需浏览器）：node tests/unit-matcher.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { console };
ctx.globalThis = ctx;
vm.createContext(ctx);

['../src/shared/normalize.js', '../src/shared/dict.js', '../src/shared/matcher.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const WB = ctx.WB;

function F(cues, sectionGroup) {
  return { cues: cues, sectionGroup: sectionGroup, fingerprint: 'fp' };
}
function match(cues, sg, opts) {
  return WB.matcher.matchField(F(cues, sg), opts || {});
}

const cases = [
  ['归一化去掉必填噪声', function () { return WB.normalize('姓名（必填）') === '姓名'; }],
  ['归一化全角转半角', function () { return WB.normalize('ＧＰＡ') === 'gpa'; }],

  ['label 命中姓名 -> basics.name 且自动填', function () {
    const r = match([{ text: '姓名（必填）', kind: 'label' }], 'basics');
    return r.path === 'basics.name' && r.status === 'auto';
  }],
  ['教育区"学校名称" -> education.school', function () {
    return match([{ text: '学校名称', kind: 'label' }], 'education').path === 'education.school';
  }],
  ['同名字段按区块区分：开始时间@实习', function () {
    return match([{ text: '开始时间', kind: 'label' }], 'internships').path === 'internships.startDate';
  }],
  ['同名字段按区块区分：开始时间@教育', function () {
    return match([{ text: '开始时间', kind: 'label' }], 'education').path === 'education.startDate';
  }],
  ['同名字段按区块区分：开始时间@项目', function () {
    return match([{ text: '开始时间', kind: 'label' }], 'projects').path === 'projects.startDate';
  }],
  ['属性池 name=xm -> basics.name', function () {
    return match([{ text: 'xm', kind: 'attrs' }], 'basics').path === 'basics.name';
  }],
  ['邻近文本 手机号码 -> basics.phone', function () {
    return match([{ text: '手机号码', kind: 'neighbor' }], 'basics').path === 'basics.phone';
  }],
  ['跨区块命中被降级（公司@教育区不应自动填）', function () {
    const r = match([{ text: '公司', kind: 'label' }], 'education');
    return r.path !== 'internships.company' || r.score < 0.75;
  }],
  ['校园经历区块的组织名称 -> campus.org', function () {
    return match([{ text: '组织名称', kind: 'label' }], 'campus').path === 'campus.org';
  }],
  ['校园经历的经历描述 -> campus.description', function () {
    return match([{ text: '经历描述', kind: 'label' }], 'campus').path === 'campus.description';
  }],
  ['家庭成员区块的姓名 -> family.name（不误填本人姓名）', function () {
    return match([{ text: '姓名', kind: 'label' }], 'family').path === 'family.name';
  }],
  ['家庭成员区块的电话 -> family.phone（不误填本人手机）', function () {
    return match([{ text: '联系电话', kind: 'label' }], 'family').path === 'family.phone';
  }],
  ['基本信息区块的姓名仍 -> basics.name', function () {
    return match([{ text: '姓名', kind: 'label' }], 'basics').path === 'basics.name';
  }],

  ['label 命中但找不到区块 -> 待确认而非忽略（回归：老式 table 网申全灭问题）', function () {
    const r = match([{ text: '姓名', kind: 'label' }], null);
    return r.path === 'basics.name' && r.status === 'confirm' && Math.abs(r.score - 10 / 14) < 0.001;
  }],
  ['仅属性池且无区块 -> 不自动填', function () {
    return match([{ text: 'ctl00contenttxtname', kind: 'attrs' }], null).status !== 'auto';
  }],

  // 含"姓名"子串的干扰项（如紧急联系人姓名）不应被自动填入，只能落到待确认由人工把关
  ['无关/干扰标签不应自动填入', function () {
    const r = match([{ text: '爷爷奶奶姓名', kind: 'label' }], 'basics');
    return r.status !== 'auto';
  }],
  ['站点记忆优先且满分', function () {
    const r = match([{ text: '联系方式', kind: 'label' }], 'basics', { memory: { fp: { path: 'basics.email' } } });
    return r.path === 'basics.email' && r.score === 1 && r.source === 'memory';
  }],
  ['带区块前缀的指纹在同标签跨区块时不串记忆', function () {
    const mem = {
      'education|开始时间||text': { path: 'education.startDate' },
      'internships|开始时间||text': { path: 'internships.startDate' }
    };
    const rEdu = WB.matcher.matchField({ cues: [{ text: '开始时间', kind: 'label' }], sectionGroup: 'education', fingerprint: 'education|开始时间||text' }, { memory: mem });
    const rInt = WB.matcher.matchField({ cues: [{ text: '开始时间', kind: 'label' }], sectionGroup: 'internships', fingerprint: 'internships|开始时间||text' }, { memory: mem });
    return rEdu.path === 'education.startDate' && rInt.path === 'internships.startDate';
  }],

  ['身高 -> basics.height', function () {
    return match([{ text: '身高', kind: 'label' }], 'basics').path === 'basics.height';
  }],
  ['体重 -> basics.weight', function () {
    return match([{ text: '体重', kind: 'label' }], 'basics').path === 'basics.weight';
  }],
  ['民族 -> basics.nation（不与籍贯混淆）', function () {
    return match([{ text: '民族', kind: 'label' }], 'basics').path === 'basics.nation';
  }],
  ['出生地 -> basics.birthPlace（区分籍贯/户籍）', function () {
    const r = match([{ text: '出生地', kind: 'label' }], 'basics');
    return r.path === 'basics.birthPlace';
  }],
  ['籍贯仍归 basics.hukou', function () {
    return match([{ text: '籍贯', kind: 'label' }], 'basics').path === 'basics.hukou';
  }],
  ['婚姻状况 -> basics.maritalStatus', function () {
    return match([{ text: '婚姻状况', kind: 'label' }], 'basics').path === 'basics.maritalStatus';
  }],
  ['健康状况 -> basics.health', function () {
    return match([{ text: '健康状况', kind: 'label' }], 'basics').path === 'basics.health';
  }],
  ['紧急联系人 -> basics.emergencyName（不是本人姓名）', function () {
    return match([{ text: '紧急联系人', kind: 'label' }], 'basics').path === 'basics.emergencyName';
  }],
  ['紧急联系方式 -> basics.emergencyPhone', function () {
    return match([{ text: '紧急联系方式', kind: 'label' }], 'basics').path === 'basics.emergencyPhone';
  }],
  ['通讯地址 -> basics.address', function () {
    return match([{ text: '通讯地址', kind: 'label' }], 'basics').path === 'basics.address';
  }],

  ['重复行序号：两条教育经历依次编号', function () {
    const fields = [
      { id: 'a', cues: [{ text: '学校名称', kind: 'label' }], sectionGroup: 'education', fingerprint: 'f1' },
      { id: 'b', cues: [{ text: '学校名称', kind: 'label' }], sectionGroup: 'education', fingerprint: 'f1' }
    ];
    WB.matcher.matchAll(fields, {});
    return fields[0].occurrence === 0 && fields[1].occurrence === 1;
  }]
];

let failed = 0;
cases.forEach(function (c) {
  let ok = false;
  try { ok = !!c[1](); } catch (e) { ok = false; console.log('  ERROR', e.message); }
  if (!ok) failed += 1;
  console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
});

console.log('\n样例：label 命中 =', JSON.stringify(match([{ text: '姓名（必填）', kind: 'label' }], 'basics')));
console.log('样例：属性池命中 =', JSON.stringify(match([{ text: 'xm', kind: 'attrs' }], 'basics')));
console.log('\n通过 ' + (cases.length - failed) + '/' + cases.length + '，失败 ' + failed);
process.exit(failed ? 1 : 0);
