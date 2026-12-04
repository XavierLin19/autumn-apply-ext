/* 档案结构与示例数据 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  var SCHEMA_VERSION = 1;

  // 空档案模板
  function emptyProfile(id, label) {
    return {
      id: id || 'default',
      label: label || '默认档案',
      schemaVersion: SCHEMA_VERSION,
      basics: {
        name: '', gender: '', birthDate: '', phone: '', email: '', wechat: '',
        politicalStatus: '', hukou: '', city: '', address: '', selfEvaluation: '',
        height: '', weight: '', nation: '', birthPlace: '', health: '',
        maritalStatus: '', emergencyName: '', emergencyPhone: '',
        gradYear: '', expectRole: '', expectCity: '', expectSalary: '',
        availableDate: '', portfolio: ''
      },
      education: [blankEducation()],
      campus: [blankCampus()],
      internships: [blankInternship()],
      projects: [blankProject()],
      awards: [blankAward()],
      family: [blankFamily()],
      skills: { languages: '', cet4: '', cet6: '', ieltsToefl: '', certificates: '', tools: '' }
    };
  }

  function blankEducation() {
    return { school: '', college: '', degree: '', studyMode: '', major: '', startDate: '', endDate: '', gpa: '', ranking: '' };
  }
  function blankInternship() {
    return { company: '', department: '', role: '', startDate: '', endDate: '', description: '' };
  }
  function blankProject() {
    return { name: '', role: '', startDate: '', endDate: '', description: '' };
  }
  function blankAward() {
    return { name: '', issuer: '', date: '' };
  }
  function blankCampus() {
    return { org: '', role: '', startDate: '', endDate: '', description: '' };
  }
  function blankFamily() {
    return { name: '', relation: '', age: '', workplace: '', phone: '', position: '' };
  }

  // 首次安装时预置的示例档案，让用户一打开就有东西可填
  var DEMO_PROFILE = {
    id: 'demo',
    label: '示例档案（请先改成你自己的）',
    schemaVersion: SCHEMA_VERSION,
    basics: {
      name: '张明远',
      gender: '男',
      birthDate: '2002-05-18',
      phone: '13800001234',
      email: 'zhangmingyuan@example.com',
      wechat: 'zmy_2002',
      politicalStatus: '共青团员',
      hukou: '浙江省杭州市',
      city: '上海',
      address: '上海市杨浦区某路 100 号',
      height: '178',
      weight: '68',
      nation: '汉族',
      birthPlace: '浙江省杭州市',
      health: '良好',
      maritalStatus: '未婚',
      emergencyName: '张建国',
      emergencyPhone: '13800004321',
      gradYear: '2027届',
      expectRole: '后端开发工程师',
      expectCity: '上海 / 杭州',
      expectSalary: '面议',
      availableDate: '2026-07',
      portfolio: 'https://github.com/example',
      selfEvaluation: '计算机专业硕士在读，工程能力强，习惯用数据验证方案效果，能承受高强度项目节奏。'
    },
    education: [
      { school: '同济大学', college: '软件学院', degree: '硕士', studyMode: '全日制统招', major: '软件工程', startDate: '2024-09', endDate: '2027-06', gpa: '3.8/4.0', ranking: '前 15%' },
      { school: '南京邮电大学', college: '计算机学院', degree: '本科', studyMode: '全日制统招', major: '计算机科学与技术', startDate: '2020-09', endDate: '2024-06', gpa: '3.6/4.0', ranking: '前 10%' }
    ],
    campus: [
      {
        org: '校新闻中心',
        role: '部长',
        startDate: '2021-09',
        endDate: '2022-06',
        description: '负责校园新闻采编与 12 人团队管理，全年组织 10 余场校园活动的报道，产出稿件 40 余篇。'
      }
    ],
    internships: [
      {
        company: '某科技有限公司',
        department: '基础架构部',
        role: '后端开发实习生',
        startDate: '2025-06',
        endDate: '2025-09',
        description: '负责订单服务接口重构，将 P95 响应时间从 420ms 降到 180ms；搭建灰度发布配置平台，覆盖 12 个服务。'
      }
    ],
    projects: [
      {
        name: '分布式任务调度系统',
        role: '主要负责人',
        startDate: '2025-03',
        endDate: '2025-07',
        description: '基于 Raft 实现高可用调度器，支持 5000+ 任务/分钟的吞吐，故障自动转移时间小于 3 秒。'
      }
    ],
    awards: [
      { name: '国家奖学金', issuer: '教育部', date: '2023-10' },
      { name: 'ACM-ICPC 亚洲区域赛银奖', issuer: 'ACM 组委会', date: '2022-11' }
    ],
    family: [
      { name: '张建国', relation: '父亲', age: '52', workplace: '某制造企业', phone: '13800004321', position: '技术工人' },
      { name: '李秀兰', relation: '母亲', age: '50', workplace: '无', phone: '', position: '' }
    ],
    skills: {
      languages: 'CET-6 580 分，可无障碍阅读英文技术文档',
      cet4: '610',
      cet6: '580',
      ieltsToefl: '',
      certificates: '计算机技术与软件专业技术资格（中级）',
      tools: 'Java / Go / Python；MySQL、Redis、Kafka；Docker、Kubernetes'
    }
  };

  WB.emptyProfile = emptyProfile;
  WB.blankEducation = blankEducation;
  WB.blankCampus = blankCampus;
  WB.blankInternship = blankInternship;
  WB.blankProject = blankProject;
  WB.blankAward = blankAward;
  WB.blankFamily = blankFamily;
  WB.DEMO_PROFILE = DEMO_PROFILE;
  WB.SCHEMA_VERSION = SCHEMA_VERSION;
})(globalThis);
