/* 中英同义词典 + 区块分组规则 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  // 区块识别：从控件向上找最近的标题，命中即归入该分组
  // 注意：校园经历原挂在实习组下，现已独立成组（含经历描述），社会实践也从实习组移出
  var SECTION_PATTERNS = [
    { group: 'basics', re: /基本信息|个人资料|个人信息|基本资料|联系方式|身份信息|个人概况/ },
    { group: 'education', re: /教育经历|教育背景|学历信息|在校经历|学业信息|教育情况/ },
    { group: 'campus', re: /校园经历|校园社经历|学校社经历|学校社团经历|社团经历|学生工作|校内经历|社会实践|学生会|社团活动|学生干部/ },
    { group: 'internships', re: /实习经历|实习经验|工作经历|工作经验/ },
    { group: 'projects', re: /项目经历|项目经验|科研经历|课题研究|竞赛项目/ },
    { group: 'awards', re: /获奖情况|奖励荣誉|荣誉奖励|奖学金|获奖经历|所获荣誉/ },
    { group: 'skills', re: /技能特长|专业技能|语言能力|证书资质|资格证书|其他信息/ },
    { group: 'family', re: /家庭成员|家庭情况|主要社会关系|家庭信息|亲属情况|社会关系/ }
  ];

  // 档案字段词典：path 决定取档案里的哪个值，group 决定允许在哪个区块出现
  var DICT = [
    { path: 'basics.name', label: '姓名', group: 'basics', aliases: ['姓名', '名字', '真实姓名', '中文名', 'name', 'fullname', 'realname', 'xm'] },
    { path: 'basics.gender', label: '性别', group: 'basics', aliases: ['性别', 'gender', 'sex', 'xb'] },
    { path: 'basics.birthDate', label: '出生日期', group: 'basics', aliases: ['出生日期', '出生年月', '生日', 'birth', 'birthday', 'borndate', 'csrq'] },
    { path: 'basics.phone', label: '手机号', group: 'basics', aliases: ['手机号', '手机号码', '手机', '联系电话', '联系方式', '移动电话', '电话', 'phone', 'mobile', 'tel', 'telephone', 'sjhm', 'lxfs'] },
    { path: 'basics.email', label: '邮箱', group: 'basics', aliases: ['邮箱', '电子邮箱', '电子邮件', 'email', 'mail', 'emailaddress', 'yx'] },
    { path: 'basics.wechat', label: '微信号', group: 'basics', aliases: ['微信号', '微信', 'wechat', 'weixin', 'wx'] },
    { path: 'basics.politicalStatus', label: '政治面貌', group: 'basics', aliases: ['政治面貌', 'political', 'zzmm'] },
    { path: 'basics.hukou', label: '籍贯/户籍', group: 'basics', aliases: ['籍贯', '户籍', '户口所在地', '户口', 'hukou', 'nativeplace', 'jg'] },
    { path: 'basics.city', label: '现居城市', group: 'basics', aliases: ['现居城市', '所在城市', '居住地', '现居住地', '居住城市', 'city', 'currentcity'] },
    { path: 'basics.address', label: '通讯地址', group: 'basics', aliases: ['通讯地址', '通信地址', '联系地址', '家庭住址', '详细地址', '地址', 'address', 'homeaddress'] },
    { path: 'basics.height', label: '身高', group: 'basics', aliases: ['身高', 'height', 'stature'] },
    { path: 'basics.weight', label: '体重', group: 'basics', aliases: ['体重', 'weight'] },
    { path: 'basics.nation', label: '民族', group: 'basics', aliases: ['民族', 'nation', 'ethnic', 'ethnicity'] },
    { path: 'basics.birthPlace', label: '出生地', group: 'basics', aliases: ['出生地', '出生地点', '出生所在地', '籍贯地', 'birthplace'] },
    { path: 'basics.health', label: '健康状况', group: 'basics', aliases: ['健康状况', '健康情况', '身体情况', '身体状况', 'health'] },
    { path: 'basics.maritalStatus', label: '婚姻状况', group: 'basics', aliases: ['婚姻状况', '婚姻状态', '婚姻', 'marital', 'marriage'] },
    { path: 'basics.emergencyName', label: '紧急联系人', group: 'basics', aliases: ['紧急联系人姓名', '紧急联系人', '联系人姓名', '联系人', 'emergencycontact', 'emergencyname'] },
    { path: 'basics.emergencyPhone', label: '紧急联系方式', group: 'basics', aliases: ['紧急联系方式', '紧急联系电话', '紧急联系人电话', '紧急电话', 'emergencyphone', 'emergencytel'] },
    { path: 'basics.gradYear', label: '毕业届别', group: 'basics', aliases: ['毕业届别', '届别', '毕业届', '应届届别', '应届年份', 'gradyear', 'graduationyear'] },
    { path: 'basics.expectRole', label: '意向岗位', group: 'basics', aliases: ['意向岗位', '期望岗位', '求职意向', '目标岗位', '期望职位', '应聘职位', 'expectrole', 'desiredposition'] },
    { path: 'basics.expectCity', label: '意向城市', group: 'basics', aliases: ['意向城市', '期望城市', '期望工作地', '期望工作城市', '意向工作地', '工作地点意向', 'expectcity', 'desiredcity'] },
    { path: 'basics.expectSalary', label: '期望薪资', group: 'basics', aliases: ['期望薪资', '期望月薪', '期望年薪', '薪资要求', '期待薪资', 'salary', 'expectsalary'] },
    { path: 'basics.availableDate', label: '可到岗时间', group: 'basics', aliases: ['可到岗时间', '到岗时间', '最快到岗时间', '预计入职时间', '可入职时间', 'availabledate', 'onboarddate'] },
    { path: 'basics.portfolio', label: 'GitHub/作品集', group: 'basics', aliases: ['github', '个人主页', '个人网站', '作品集', '博客', '技术博客', 'portfolio', 'homepage', 'website', 'blog'] },
    { path: 'basics.selfEvaluation', label: '自我评价', group: 'basics', aliases: ['自我评价', '个人评价', '自我介绍', '自我描述', '个人简介', 'evaluation', 'selfintro'] },

    { path: 'education.school', label: '学校', group: 'education', aliases: ['学校', '院校', '毕业院校', '学校名称', '就读学校', '所在院校', '大学', 'school', 'university', 'college', 'xx'] },
    { path: 'education.college', label: '学院/院系', group: 'education', aliases: ['学院', '院系', '所在学院', '学院名称', '二级学院', 'faculty', 'xueyuan'] },
    { path: 'education.degree', label: '学历', group: 'education', aliases: ['学历', '学位', '最高学历', 'education', 'degree', 'xueli'] },
    { path: 'education.studyMode', label: '培养方式', group: 'education', aliases: ['培养方式', '学习形式', '学习方式', '是否全日制', '学历性质', '统招', '全日制', 'studymode'] },
    { path: 'education.major', label: '专业', group: 'education', aliases: ['专业', '所学专业', '专业名称', '主修专业', 'major', 'zhuanye'] },
    { path: 'education.startDate', label: '入学时间', group: 'education', aliases: ['入学时间', '入学日期', '开始时间', '起始时间', '就读时间', 'starttime', 'startdate', 'from'] },
    { path: 'education.endDate', label: '毕业时间', group: 'education', aliases: ['毕业时间', '结束时间', '截止时间', '毕业年份', 'endtime', 'enddate', 'to', 'graduation'] },
    { path: 'education.gpa', label: 'GPA', group: 'education', aliases: ['gpa', '绩点', '平均绩点', '平均成绩', '平均学分绩'] },
    { path: 'education.ranking', label: '专业排名', group: 'education', aliases: ['专业排名', '年级排名', '成绩排名', '排名', 'rank', 'ranking'] },

    { path: 'internships.company', label: '公司名称', group: 'internships', aliases: ['公司名称', '实习单位', '工作单位', '企业名称', '单位名称', '公司', 'company', 'employer', 'organization'] },
    { path: 'internships.department', label: '部门', group: 'internships', aliases: ['部门', '所在部门', 'department', 'dept'] },
    { path: 'internships.role', label: '职位', group: 'internships', aliases: ['职位', '岗位', '实习岗位', '担任职务', '职务', 'position', 'role', 'jobtitle'] },
    { path: 'internships.startDate', label: '开始时间', group: 'internships', aliases: ['开始时间', '入职时间', '实习开始', '起始时间', 'starttime', 'startdate', 'from'] },
    { path: 'internships.endDate', label: '结束时间', group: 'internships', aliases: ['结束时间', '离职时间', '实习结束', 'endtime', 'enddate', 'to'] },
    { path: 'internships.description', label: '工作内容', group: 'internships', aliases: ['工作内容', '实习内容', '工作职责', '主要职责', '工作描述', '实习描述', 'description', 'responsibility'] },

    { path: 'projects.name', label: '项目名称', group: 'projects', aliases: ['项目名称', '项目名', 'projectname', 'project'] },
    { path: 'projects.role', label: '项目角色', group: 'projects', aliases: ['项目角色', '担任角色', '角色', 'role'] },
    { path: 'projects.startDate', label: '项目开始时间', group: 'projects', aliases: ['开始时间', '项目开始', '起始时间', 'starttime', 'startdate'] },
    { path: 'projects.endDate', label: '项目结束时间', group: 'projects', aliases: ['结束时间', '项目结束', 'endtime', 'enddate'] },
    { path: 'projects.description', label: '项目描述', group: 'projects', aliases: ['项目描述', '项目介绍', '项目内容', '主要工作', 'description'] },

    { path: 'awards.name', label: '奖项名称', group: 'awards', aliases: ['奖项名称', '获奖名称', '荣誉名称', '奖励名称', 'award', 'honor'] },
    { path: 'awards.issuer', label: '颁发机构', group: 'awards', aliases: ['颁发机构', '颁奖单位', '授予单位', 'issuer'] },
    { path: 'awards.date', label: '获奖时间', group: 'awards', aliases: ['获奖时间', '获得时间', '获奖日期', 'date'] },

    { path: 'skills.languages', label: '语言能力', group: 'skills', aliases: ['语言能力', '外语水平', '外语能力', '英语水平', 'language'] },
    { path: 'skills.cet4', label: '英语四级', group: 'skills', aliases: ['英语四级', '四级成绩', '四级分数', '大学英语四级', 'cet4', 'cet-4'] },
    { path: 'skills.cet6', label: '英语六级', group: 'skills', aliases: ['英语六级', '六级成绩', '六级分数', '大学英语六级', 'cet6', 'cet-6'] },
    { path: 'skills.ieltsToefl', label: '雅思/托福', group: 'skills', aliases: ['雅思', '托福', '雅思成绩', '托福成绩', 'ielts', 'toefl'] },
    { path: 'skills.certificates', label: '证书', group: 'skills', aliases: ['证书', '资格证书', '技能证书', '获得证书', 'certificate'] },
    { path: 'skills.tools', label: '专业技能', group: 'skills', aliases: ['专业技能', '技能特长', '技能', '计算机能力', 'software', 'skill'] },

    { path: 'campus.org', label: '组织名称', group: 'campus', aliases: ['组织名称', '社团名称', '所在组织', '学生组织', '组织', '社团', 'organization', 'club', 'assoc'] },
    { path: 'campus.role', label: '职位', group: 'campus', aliases: ['职位', '职务', '担任职务', '岗位', 'role', 'position'] },
    { path: 'campus.startDate', label: '开始时间', group: 'campus', aliases: ['开始时间', '加入时间', '起始时间', 'starttime', 'startdate', 'from'] },
    { path: 'campus.endDate', label: '结束时间', group: 'campus', aliases: ['结束时间', '截止时间', 'endtime', 'enddate', 'to'] },
    { path: 'campus.description', label: '经历描述', group: 'campus', aliases: ['经历描述', '工作内容', '主要工作', '职责描述', '社团描述', '描述', 'description'] },

    { path: 'family.name', label: '姓名', group: 'family', aliases: ['姓名', '名字', '成员姓名', 'name'] },
    { path: 'family.relation', label: '关系', group: 'family', aliases: ['关系', '与本人关系', '称谓', 'relation', 'relationship'] },
    { path: 'family.age', label: '年龄', group: 'family', aliases: ['年龄', '岁数', 'age'] },
    { path: 'family.workplace', label: '工作单位', group: 'family', aliases: ['工作单位', '所在单位', '单位名称', '单位', 'workunit', 'workplace'] },
    { path: 'family.phone', label: '电话', group: 'family', aliases: ['电话', '联系电话', '手机', '手机号码', 'phone', 'mobile', 'tel'] },
    { path: 'family.position', label: '职务', group: 'family', aliases: ['职务', '职位', '工作职务'] }
  ];

  function groupOfSectionText(text) {
    if (!text) return null;
    for (var i = 0; i < SECTION_PATTERNS.length; i++) {
      if (SECTION_PATTERNS[i].re.test(text)) return SECTION_PATTERNS[i].group;
    }
    return null;
  }

  function entryOf(path) {
    for (var i = 0; i < DICT.length; i++) {
      if (DICT[i].path === path) return DICT[i];
    }
    return null;
  }

  WB.DICT = DICT;
  WB.SECTION_PATTERNS = SECTION_PATTERNS;
  WB.groupOfSectionText = groupOfSectionText;
  WB.entryOf = entryOf;
})(globalThis);
