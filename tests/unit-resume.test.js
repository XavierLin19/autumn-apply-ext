/* 简历解析单测：node tests/unit-resume.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = { console, TextDecoder, TextEncoder, Blob, Response, DecompressionStream, URL, fetch };
ctx.globalThis = ctx;
vm.createContext(ctx);

[
  '../src/shared/normalize.js',
  '../src/shared/dict.js',
  '../src/shared/schema.js',
  '../src/shared/resume/docx.js',
  '../src/shared/resume/rules.js'
].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});

const rules = ctx.WB.resume.rules;
const docx = ctx.WB.resume;

const SAMPLE = [
  '张明远',
  '男 | 2002-05 | 13800001234 | zhangmingyuan@example.com',
  '求职意向：后端开发工程师',
  '',
  '教育经历',
  '同济大学 硕士 软件工程 2024.09-2027.06',
  'GPA 3.8/4.0 专业排名 前 15%',
  '南京邮电大学 本科 计算机科学与技术 2020.09-2024.06',
  '',
  '实习经历',
  '某科技有限公司 基础架构部 后端开发实习生 2025.06-2025.09',
  '负责订单服务接口重构，将 P95 响应时间从 420ms 降到 180ms。',
  '',
  '项目经历',
  '分布式任务调度系统 2025.03-2025.07',
  '基于 Raft 实现高可用调度器，支持 5000+ 任务每分钟。',
  '',
  '获奖情况',
  '国家奖学金 教育部 2023-10',
  '',
  '校园经历',
  '校新闻中心 部长 2021.09-2022.06',
  '负责校园新闻采编与团队管理，全年组织 10 余场活动报道。',
  '',
  '家庭成员及主要社会关系',
  '张建国 父亲 52 某制造企业 13800004321',
  '李秀兰 母亲 50',
  '',
  '技能与证书',
  'CET-6 580 分；Java / Go / Python；MySQL、Redis'
].join('\n');

const cases = [];

function t(name, fn) { cases.push([name, fn]); }

t('行合并不会吃掉栏目标题', function () {
  const m = rules.mergeLines(SAMPLE);
  return m.indexOf('\n教育经历\n') >= 0 && m.indexOf('\n实习经历\n') >= 0;
});

t('栏目分区识别出 6 个区块', function () {
  const s = rules.splitSections(rules.mergeLines(SAMPLE));
  return ['education', 'internships', 'projects', 'awards', 'skills'].every(function (k) { return !!s[k]; });
});

t('猜姓名：独立成行', function () {
  return rules.guessName('张明远\n男 | 2002').value === '张明远';
});
t('猜姓名：与联系方式同行', function () {
  return rules.guessName('张明远 男 | 2002-05 | 13800001234').value === '张明远';
});
t('猜姓名：跳过求职意向等栏目词', function () {
  return rules.guessName('求职意向：后端开发\n教育经历').value === '';
});

t('日期区间 2024.09-2027.06', function () {
  const r = rules.parseDateRange('2024.09-2027.06');
  return r.start === '2024-09' && r.end === '2027-06' && r.inferred === false;
});
t('日期区间 2021年9月至今', function () {
  const r = rules.parseDateRange('2021年9月至今');
  return r.start === '2021-09' && r.end === '';
});
t('日期区间 只有年份应标记推断', function () {
  const r = rules.parseDateRange('2021-2025');
  return r.start === '2021-09' && r.end === '2025-09' && r.inferred === true;
});
t('日期区间 Sep 2023 - Present', function () {
  const r = rules.parseDateRange('Sep 2023 - Present');
  return r.start === '2023-09' && r.end === '';
});

t('草稿：抓到手机号', function () {
  return rules.buildDraft(SAMPLE).basics.phone === '13800001234';
});
t('草稿：抓到邮箱', function () {
  return rules.buildDraft(SAMPLE).basics.email === 'zhangmingyuan@example.com';
});
t('草稿：抓到姓名', function () {
  return rules.buildDraft(SAMPLE).basics.name === '张明远';
});
t('草稿：教育经历学校与时间', function () {
  const e = rules.buildDraft(SAMPLE).education[0];
  return e && e.school.indexOf('同济') >= 0 && e.startDate === '2024-09' && e.endDate === '2027-06';
});
t('草稿：抓到 GPA', function () {
  return /3\.8/.test(rules.buildDraft(SAMPLE).education[0].gpa || '');
});
t('草稿：抓到实习/项目/获奖条目', function () {
  const d = rules.buildDraft(SAMPLE);
  return d.internships.length >= 1 && d.projects.length >= 1 && d.awards.length >= 1;
});
t('草稿：抓到 CET-6', function () {
  return /CET-6/.test(rules.buildDraft(SAMPLE).skills.languages || '');
});
t('草稿：校园经历含组织与描述', function () {
  const d = rules.buildDraft(SAMPLE);
  const c = d.campus && d.campus[0];
  return !!c && c.org.indexOf('校新闻中心') >= 0 && c.startDate === '2021-09'
    && c.endDate === '2022-06' && c.description.indexOf('采编') >= 0;
});
t('草稿：家庭成员解析出关系与电话', function () {
  const d = rules.buildDraft(SAMPLE);
  const f = (d.family || []).find(function (x) { return x.relation === '父亲'; });
  return !!f && f.phone === '13800004321' && f.age === '52';
});
t('草稿：校园经历不再混进实习组', function () {
  const d = rules.buildDraft(SAMPLE);
  return d.internships.every(function (x) { return x.company.indexOf('校新闻中心') < 0; });
});
t('草稿：空输入不崩溃', function () {
  const d = rules.buildDraft('');
  return d && d.basics && Array.isArray(d.education) && d.basics.name === '';
});
t('草稿：乱码输入不崩溃', function () {
  const d = rules.buildDraft('!!!! @@@ ###\n\n\n哈哈哈');
  return !!d && Array.isArray(d.projects);
});

t('xmlToText 能剥掉 OOXML 标签', function () {
  const xml = '<w:p><w:r><w:t>张明远</w:t></w:r></w:p><w:p><w:r><w:t>教育经历</w:t></w:r></w:p>';
  const out = docx.xmlToText(xml);
  return out.indexOf('张明远') >= 0 && out.indexOf('<w:') < 0;
});

let failed = 0;
const asyncCases = [];

// docx 真实解压（异步）
asyncCases.push(['docx 真实文件解压出正确文本', function () {
  const p = path.join(__dirname, 'fixtures', 'sample.docx');
  if (!fs.existsSync(p)) throw new Error('缺少 fixtures/sample.docx，请先运行 tests/make-fixture.py');
  const buf = fs.readFileSync(p);
  return docx.readDocx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)).then(function (text) {
    if (text.indexOf('张明远') < 0) throw new Error('没抽到姓名：' + text.slice(0, 80));
    if (text.indexOf('教育经历') < 0) throw new Error('没抽到栏目：' + text.slice(0, 80));
    if (text.indexOf('<w:') >= 0) throw new Error('标签没剥干净');
    return true;
  });
}]);

/* ---- 新增 basics 字段：身高/体重/民族/出生地/健康/婚姻/紧急联系人 ---- */
const SAMPLE2 = [
  '李雷',
  '性别：男  民族：汉族  身高：180cm  体重：70kg',
  '出生地：江苏南京  婚姻状况：未婚  健康状况：良好',
  '紧急联系人：李刚  紧急联系电话：13900002222'
].join('\n');

t('身高：180cm', function () { return rules.buildDraft(SAMPLE2).basics.height === '180'; });
t('体重：70kg', function () { return rules.buildDraft(SAMPLE2).basics.weight === '70'; });
t('民族：带标签命中', function () { return rules.buildDraft(SAMPLE2).basics.nation === '汉族'; });
t('民族：无标签独立成词也能命中', function () {
  return rules.buildDraft('李雷 | 回族 | 男').basics.nation === '回族';
});
t('出生地', function () { return rules.buildDraft(SAMPLE2).basics.birthPlace === '江苏南京'; });
t('婚姻状况', function () { return rules.buildDraft(SAMPLE2).basics.maritalStatus === '未婚'; });
t('健康状况', function () { return rules.buildDraft(SAMPLE2).basics.health === '良好'; });
t('紧急联系人', function () { return rules.buildDraft(SAMPLE2).basics.emergencyName === '李刚'; });
t('紧急联系方式', function () { return rules.buildDraft(SAMPLE2).basics.emergencyPhone === '13900002222'; });
t('不误伤：正文里的“家族”不算民族', function () {
  return rules.buildDraft('参与过多个家族企业数字化项目').basics.nation === '';
});
t('不误伤：响应时延 180ms 不算身高', function () {
  return rules.buildDraft('负责接口优化，P95 从 420ms 降到 180ms。').basics.height === '';
});

cases.forEach(function (c) {
  let ok = false;
  try { ok = !!c[1](); } catch (e) { ok = false; console.log('  ERROR ' + e.message); }
  if (!ok) failed += 1;
  console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
});

(async function () {
  for (const c of asyncCases) {
    let ok = false;
    try { ok = await c[1](); } catch (e) { ok = false; console.log('  ERROR ' + e.message); }
    if (!ok) failed += 1;
    console.log((ok ? 'pass  ' : 'FAIL  ') + c[0]);
  }
  const total = cases.length + asyncCases.length;
  console.log('\n通过 ' + (total - failed) + '/' + total + '，失败 ' + failed);
  process.exit(failed ? 1 : 0);
})();
