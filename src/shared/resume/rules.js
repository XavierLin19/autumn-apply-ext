/* 规则层：行合并、栏目分区、正则抓取、日期归一化（纯函数，可单测） */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});
  var resume = WB.resume || (WB.resume = {});

  var SECTIONS = [
    { group: 'education', re: /(教育经历|教育背景|学历背景|在校经历|学业经历)/ },
    { group: 'campus', re: /(校园经历|校园社经历|学校社经历|社团经历|学生工作|校内经历|社会实践)/ },
    { group: 'internships', re: /(实习经历|实习经验|工作经历|工作经验)/ },
    { group: 'projects', re: /(项目经历|项目经验|科研经历|课题研究|竞赛项目)/ },
    { group: 'awards', re: /(获奖情况|奖励荣誉|荣誉奖励|奖学金|获奖经历|所获荣誉|荣誉奖项)/ },
    { group: 'skills', re: /(技能特长|专业技能|技能与证书|语言能力|证书资质|资格证书|其他信息)/ },
    { group: 'basics', re: /(基本信息|个人信息|个人概况|基本资料|联系方式|自我评价|个人评价)/ },
    { group: 'family', re: /(家庭成员|家庭情况|主要社会关系|家庭信息|亲属情况|社会关系)/ }
  ];

  /* ---------- 预处理 ---------- */

  /**
   * 判断某行是不是"栏目标题"。
   * 关键：不能只看关键词。像"国家奖学金 教育部 2023-10"这种内容行也含"奖学金"，
   * 若当成标题就会把整条记录丢掉。所以要求：短、且不含数字/标点/分隔符。
   */
  function headingGroup(line) {
    if (!line) return null;
    var s = String(line).trim();
    if (!s || s.length > 12) return null;
    if (/[\d@|｜,，、:：;；.。\/]/.test(s)) return null;   // 含数字或分隔符号的一律不是标题
    for (var i = 0; i < SECTIONS.length; i++) {
      if (SECTIONS[i].re.test(s)) return SECTIONS[i].group;
    }
    return null;
  }

  function isHeading(line) {
    return !!headingGroup(line);
  }

  // PDF/docx 抽出来的文本是按视觉行切碎的，先合并成段落
  function mergeLines(text) {
    var lines = String(text || '').split('\n');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var cur = lines[i].trim();
      if (!cur) { out.push(''); continue; }
      var next = (lines[i + 1] || '').trim();
      // 栏目标题必须保持独立成行，否则分区会失败
      var guardHeading = isHeading(cur) || isHeading(next);
      // 行尾无终止符、且下一行不像新条目（- • 数字. 开头）时，与下一行合并
      if (!guardHeading && next && !/[。；;！!？?]$/.test(cur) && !/^[-•·*\d]/.test(next) && cur.length < 60) {
        out.push(cur + ' ' + next);
        i += 1;
      } else {
        out.push(cur);
      }
    }
    return out.join('\n');
  }

  // 按栏目标题切块
  function splitSections(text) {
    var lines = String(text || '').split('\n');
    var blocks = [];
    var cur = { group: 'header', lines: [] };

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      var hit = headingGroup(line);
      if (hit) {
        if (cur.lines.length) blocks.push(cur);
        cur = { group: hit, lines: [] };
      } else {
        cur.lines.push(line);
      }
    }
    if (cur.lines.length) blocks.push(cur);

    var result = {};
    blocks.forEach(function (b) {
      var body = b.lines.join('\n').trim();
      if (!body) return;
      result[b.group] = result[b.group] ? result[b.group] + '\n' + body : body;
    });
    return result;
  }

  /* ---------- 日期归一化 ---------- */

  function pad2(n) { return String(n).length === 1 ? '0' + n : String(n); }

  function toYearMonth(y, m) {
    if (!y) return '';
    var mm = m ? pad2(parseInt(m, 10)) : '09'; // 只有年份时按 9 月（秋季入学/入职）推断
    return y + '-' + mm;
  }

  /**
   * 解析时间区间
   * 支持：2021.09-2024.06 / 2021年9月至今 / Sep 2021 - Present / 2021-2025
   * @returns {{start:string, end:string, inferred:boolean}}
   */
  function parseDateRange(str) {
    var s = String(str || '');
    var inferred = false;
    var nowMark = /至今|现在|目前|present|current|now/i.test(s);
    var nums = s.match(/(19|20)\d{2}/g) || [];

    var start = '';
    var end = '';

    // 月份必须是 1-12 且后面不能再跟数字，否则 "2021-2025" 会被误读成 2021 年 20 月
    var MONTH = '(0?[1-9]|1[0-2])(?![0-9])';

    if (nums && nums.length) {
      var y1 = nums[0];
      var m1 = s.match(new RegExp(y1 + '\\s*[.\\-/年]\\s*' + MONTH));
      start = toYearMonth(y1, m1 ? m1[1] : null);
      if (!m1) inferred = true;

      if (nums.length >= 2) {
        var y2 = nums[nums.length - 1];
        var m2 = s.match(new RegExp(y2 + '\\s*[.\\-/年]\\s*' + MONTH));
        end = toYearMonth(y2, m2 ? m2[1] : null);
        if (!m2) inferred = true;
      } else {
        end = '';   // 只有一个年份且无"至今"标记时，结束时间留空比瞎猜安全
      }
    }
    if (start && !/[.\-/年]/.test(s)) inferred = true;
    return { start: start, end: end, inferred: inferred };
  }

  /* ---------- 高置信字段正则 ---------- */

  var RE = {
    phone: /1[3-9]\d{9}/,
    email: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/,
    political: /(中共党员|中共预备党员|预备党员|共青团员|群众|民主党派)/,
    degree: /(博士(研究生)?|硕士(研究生)?|研究生|MBA|本科|学士|大专|专科)/,
    gpa: /(?:gpa|绩点|平均绩点|平均成绩)\s*[:：]?\s*([\d.]+)\s*(?:\/\s*([\d.]+))?/i,
    gpa2: /([\d]\.\d{1,2})\s*\/\s*(?:4\.0|5\.0|100)/,
    ranking: /((?:专业|年级|综合)?排名?\s*[:：]?\s*(?:前\s*)?\d+\s*[%％]?(?:\s*\/\s*\d+)?)/,
    cet: /(?:CET|CET-?)\s*([46])\s*(?:(\d{3})\s*分?)?/i,
    ielts: /(?:雅思|IELTS)\s*[:：]?\s*([\d.]+)/i,
    toefl: /(?:托福|TOEFL)\s*[:：]?\s*(\d{2,3})/i,
    school: /([^\s,，。;；]{2,20}(?:大学|学院|学校|University|College))/i,
    wechat: /(?:微信|wechat|wx)\s*[:：]?\s*([A-Za-z][\w-]{4,19})/i,
    height: /(?:身高\s*[:：]?\s*)?(\d{2,3})\s*(?:cm|CM|厘米)/,
    weight: /(?:体重\s*[:：]?\s*)?(\d{2,3})\s*(?:kg|KG|公斤)/,
    nation: /(?:民族)\s*[:：]?\s*([\u4e00-\u9fa5]{1,4}族)/,
    // 无标签兜底：只认常见民族名且必须独立成词，避免"家族""种族"误伤
    nationBare: /(?:^|[\s|｜,，、:：;；])(汉族|回族|满族|蒙古族|藏族|维吾尔族|壮族|苗族|彝族|土家族|朝鲜族|侗族|瑶族|白族|哈萨克族|傣族|黎族|畲族|纳西族|布依族|高山族|羌族|水族|傈僳族|佤族|拉祜族|东乡族|土族|仫佬族|锡伯族|撒拉族|景颇族|达斡尔族)/,
    birthPlace: /(?:出生地|出生地点|出生所在地)\s*[:：]?\s*([\u4e00-\u9fa5]{2,10})(?=[\s|｜,，、;；]|$)/,
    marital: /(未婚|已婚|离异|丧偶)/,
    health: /(?:健康状况|健康情况|身体情况|身体状况)\s*[:：]?\s*([\u4e00-\u9fa5]{1,8})/,
    emergencyName: /(?:紧急联系人姓名|紧急联系人)\s*[:：]?\s*([\u4e00-\u9fa5]{2,4})(?=[\s|｜,，、;；]|$)/,
    emergencyPhone: /(?:紧急联系方式|紧急联系电话|紧急联系人电话|紧急电话)\s*[:：]?\s*(1[3-9]\d{9}|\d{3,4}-?\d{7,8})/,
    dateRange: /((?:19|20)\d{2}\s*[.\-/年]?\s*(?:\d{1,2}\s*[月]?)?\s*(?:[-~—至到]\s*(?:至今|现在|present|current|(?:19|20)\d{2}\s*[.\-/年]?\s*(?:\d{1,2}\s*[月]?)?)?)?)/i
  };

  function first(pattern, text) {
    var m = String(text || '').match(pattern);
    return m ? (m[1] !== undefined ? m[1] : m[0]) : '';
  }

  // 猜姓名：取开头几行里最像中文人名的（2-4 个汉字，且不是常见栏目词）
  var NOT_NAME = /(简历|个人简历|应聘|求职|意向|姓名|性别|年龄|电话|邮箱|手机|地址|学历|专业|教育|实习|项目|技能|获奖|大学|学院|公司|岗位|职位|民族|政治|籍贯|出生|婚姻|身高)/;

  function guessName(text) {
    var lines = String(text || '').split('\n').slice(0, 8);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (NOT_NAME.test(line)) continue;
      // 取行首 2-4 个汉字，后面必须跟分隔符或行尾
      // 兼容"张明远"和"张明远 男 | 2002-05 | 138xxx"两种写法
      var m = line.match(/^([\u4e00-\u9fa5]{2,4})(?=[\s|｜,，、:：]|$)/);
      if (m) return { value: m[1], inferred: true };
    }
    return { value: '', inferred: true };
  }

  /* ---------- 条目切分 ---------- */

  // 在一个区块内按"日期行"或空行切成多条经历
  function splitItems(blockText) {
    if (!blockText) return [];
    var parts = String(blockText).split(/\n\s*\n|\n(?=(?:19|20)\d{2}\s*[.\-/年])/);
    return parts.map(function (p) { return p.trim(); }).filter(function (p) { return p.length > 1; });
  }

  // 常见学生干部 / 职务词，用于从标题行里剥出"组织名称 职位"
  var ROLE_RE = /(副部长|部长|副主席|主席|副会长|会长|副社长|社长|副队长|队长|副组长|组长|团支书|班长|干事|委员|负责人|秘书长)/;

  /**
   * 把"校新闻中心 部长 2021.09-2022.06 负责校园新闻采编"这种单行条目
   * 切成 标题部分 + 描述部分（描述从日期区间之后开始）
   */
  function splitHeadDesc(head) {
    var m = String(head || '').match(RE.dateRange);
    if (m && typeof m.index === 'number') {
      var after = head.slice(m.index + m[0].length).trim();
      if (after.length > 4) {
        return { head: head.slice(0, m.index).trim(), desc: after };
      }
    }
    return { head: String(head || '').trim(), desc: '' };
  }

  /* ---------- 规则版草稿 ---------- */

  function blankDraft() {
    return {
      basics: {
        name: '', gender: '', birthDate: '', phone: '', email: '', wechat: '',
        politicalStatus: '', hukou: '', city: '', address: '', selfEvaluation: '',
        height: '', weight: '', nation: '', birthPlace: '', health: '',
        maritalStatus: '', emergencyName: '', emergencyPhone: '',
        gradYear: '', expectRole: '', expectCity: '', expectSalary: '',
        availableDate: '', portfolio: ''
      },
      education: [],
      campus: [],
      internships: [],
      projects: [],
      awards: [],
      family: [],
      skills: { languages: '', cet4: '', cet6: '', ieltsToefl: '', certificates: '', tools: '' },
      _meta: { source: 'rules', inferred: {} }
    };
  }

  function markInferred(draft, path, value) {
    if (!value) return;
    draft._meta.inferred[path] = true;
  }

  // 纯规则抽取：只抓高置信字段，其余留空等用户或 AI 补
  function buildDraft(text) {
    var merged = mergeLines(text);
    var sections = splitSections(merged);
    var all = merged;
    var draft = blankDraft();
    var b = draft.basics;

    var name = guessName(merged);
    b.name = name.value;
    if (name.value) markInferred(draft, 'basics.name', true);

    b.phone = first(RE.phone, all) || '';
    b.email = first(RE.email, all) || '';
    b.politicalStatus = first(RE.political, all) || '';
    b.wechat = first(RE.wechat, all) || '';

    // 体貌与状态类：全部要求「有标签」或「独立成词」，避免正文里的数字被误当成身高体重
    b.height = first(RE.height, all) || '';
    b.weight = first(RE.weight, all) || '';
    b.birthPlace = first(RE.birthPlace, all) || '';
    b.health = first(RE.health, all) || '';
    b.maritalStatus = first(RE.marital, all) || '';
    b.emergencyName = first(RE.emergencyName, all) || '';
    b.emergencyPhone = first(RE.emergencyPhone, all) || '';
    b.expectRole = first(/(?:求职意向|意向岗位|期望岗位)\s*[:：]\s*([^\n|｜,，;；]{2,24})/, all) || '';
    b.portfolio = first(/(https?:\/\/(?:github\.com|gitee\.com)\/[^\s,，;；)]+)/i, all) || '';

    // 两个民族正则都只有 1 个捕获组（民族名），统一取 m[1]
    var nationM = all.match(RE.nation) || all.match(RE.nationBare);
    b.nation = nationM ? nationM[1] : '';

    var edu = sections.education || '';
    var degree = first(RE.degree, all) || '';
    var gpaM = edu.match(RE.gpa) || all.match(RE.gpa) || all.match(RE.gpa2);
    var school = first(RE.school, edu) || first(RE.school, all) || '';

    if (school || degree) {
      var range = parseDateRange(first(RE.dateRange, edu) || '');
      var college = first(/([^\s,，。;；\d]{2,12}学院)/, edu) || '';
      if (college && college === school) college = '';
      draft.education.push({
        school: school,
        college: college,
        degree: degree,
        studyMode: /全日制/.test(edu) ? '全日制统招' : '',
        major: '',
        startDate: range.start,
        endDate: range.end,
        gpa: gpaM ? (gpaM[2] ? gpaM[1] + '/' + gpaM[2] : gpaM[1]) : '',
        ranking: first(RE.ranking, edu) || ''
      });
      if (range.inferred) markInferred(draft, 'education.0.date', true);
    }

    // 实习 / 校园 / 项目 / 获奖：按条目切分，标题取首行，其余作为描述
    ['campus', 'internships', 'projects', 'awards'].forEach(function (group) {
      var block = sections[group];
      if (!block) return;
      splitItems(block).forEach(function (item) {
        var lines = item.split('\n').filter(Boolean);
        var whole = lines[0] || '';
        var parts = splitHeadDesc(whole);       // 单行条目也能切出描述
        var head = parts.head || whole;
        var desc = [parts.desc].concat(lines.slice(1)).filter(Boolean).join('\n');
        // 日期要从原始整行取：splitHeadDesc 会把日期从 head 里剥掉
        var date = parseDateRange(first(RE.dateRange, whole) || '');
        var rec;
        if (group === 'internships') {
          rec = { company: first(RE.school, head) || head.slice(0, 30), department: '', role: '', startDate: date.start, endDate: date.end, description: desc };
        } else if (group === 'campus') {
          var role = first(ROLE_RE, head);
          var org = role ? head.replace(role, '').trim() : (first(RE.school, head) || head.slice(0, 30));
          rec = { org: org, role: role, startDate: date.start, endDate: date.end, description: desc };
        } else if (group === 'projects') {
          rec = { name: head.slice(0, 40), role: '', startDate: date.start, endDate: date.end, description: desc };
        } else {
          rec = { name: head.slice(0, 40), issuer: '', date: date.start };
        }
        draft[group].push(rec);
        if (date.inferred) markInferred(draft, group + '.' + (draft[group].length - 1) + '.date', true);
      });
    });

    // 家庭成员：逐行解析 "姓名 关系 年龄 单位 电话 职务"
    var famBlock = sections.family || '';
    if (famBlock) {
      famBlock.split('\n').forEach(function (line) {
        var l = line.trim();
        if (!l || l.length < 4) return;
        var phone = first(RE.phone, l);
        var rel = first(/(父亲|母亲|爸爸|妈妈|哥哥|姐姐|弟弟|妹妹|兄弟|姐妹|丈夫|妻子|配偶|儿子|女儿|祖父|祖母|外祖父|外祖母)/, l);
        var ageM = l.match(/(?:^|\s)(\d{1,3})\s*岁?(?:$|\s)/);
        var nameM = l.match(/^[\u4e00-\u9fa5]{2,4}(?=[\s|｜,，、]|$)/);
        if (!rel && !phone && !nameM) return; // 完全不像成员信息就跳过
        draft.family.push({
          name: nameM ? nameM[0] : '',
          relation: rel,
          age: ageM ? ageM[1] : '',
          workplace: '',
          phone: phone,
          position: ''
        });
      });
    }

    // 技能与语言
    var sk = sections.skills || '';
    var langs = [];
    var cet = all.match(RE.cet);
    if (cet) langs.push('CET-' + cet[1] + (cet[2] ? ' ' + cet[2] + ' 分' : ''));
    var ielts = all.match(RE.ielts);
    if (ielts) langs.push('雅思 ' + ielts[1]);
    var toefl = all.match(RE.toefl);
    if (toefl) langs.push('托福 ' + toefl[1]);
    draft.skills.languages = langs.join('，');

    var cet4M = all.match(/(?:CET-?4|英语四级|大学英语四级)\s*[:：]?\s*(\d{3})?/i);
    var cet6M = all.match(/(?:CET-?6|英语六级|大学英语六级)\s*[:：]?\s*(\d{3})?/i);
    draft.skills.cet4 = cet4M ? (cet4M[1] || '通过') : '';
    draft.skills.cet6 = cet6M ? (cet6M[1] || '通过') : '';
    draft.skills.ieltsToefl = [
      ielts ? '雅思 ' + ielts[1] : '',
      toefl ? '托福 ' + toefl[1] : ''
    ].filter(Boolean).join('，');

    draft.skills.tools = sk ? sk.split('\n').slice(0, 6).join('；').slice(0, 200) : '';
    draft.skills.certificates = '';

    return draft;
  }

  resume.rules = {
    SECTIONS: SECTIONS,
    RE: RE,
    mergeLines: mergeLines,
    splitSections: splitSections,
    parseDateRange: parseDateRange,
    guessName: guessName,
    splitItems: splitItems,
    splitHeadDesc: splitHeadDesc,
    ROLE_RE: ROLE_RE,
    buildDraft: buildDraft
  };
})(globalThis);
