/* 招聘平台声明式 Adapter：提供常见秋招平台的 DOM 选择器与专属字段别名 */
(function (root) {
  'use strict';
  var WB = root.WB || (root.WB = {});

  var ADAPTERS = [
    {
      id: 'beisen',
      name: '北森 / 智聘',
      hostRe: /(?:^|\.)(?:zhiye|beisen)\.com$/i,
      sectionSelectors: ['.phoenix-section__title', '.section-header', '[class*="block-title"]', '[class*="module-title"]'],
      formItemSelectors: ['.phoenix-form-item', '.bs-form-item', '.ant-form-item'],
      labelSelectors: ['.phoenix-form-item-label', '.bs-form-item__label', '.ant-form-item-label'],
      dropdownSelectors: ['.phoenix-select', '.phoenix-cascader', '[class*="phoenix-select-selection"]'],
      addButtonSelectors: ['.phoenix-add-btn', '[class*="add-experience"]', '[class*="add-item"]'],
      fieldAliases: {
        '出生年月': 'basics.birthDate',
        '最高学位': 'education.degree',
        '学制类型': 'education.studyMode',
        '毕业届数': 'basics.gradYear',
        '现居住地': 'basics.city',
        '紧急联系人': 'basics.emergencyName',
        '紧急联系人手机': 'basics.emergencyPhone',
        '个人主页/作品链接': 'basics.portfolio'
      }
    },
    {
      id: 'moka',
      name: 'Moka 招聘',
      hostRe: /(?:^|\.)(?:mokahr|moka)\.com$/i,
      sectionSelectors: ['.sd-Block-title', '[class*="sectionTitle"]', '[class*="group-title"]'],
      formItemSelectors: ['.sd-Field', '.sd-FormItem', '.ant-form-item'],
      labelSelectors: ['.sd-Field-label', '.sd-FormItem-label', '[class*="fieldLabel"]'],
      dropdownSelectors: ['.sd-Select', '.sd-Cascader', '[class*="sd-Select-control"]'],
      addButtonSelectors: ['[class*="addButton"]', '[class*="add-btn"]'],
      fieldAliases: {
        '预计毕业时间': 'education.endDate',
        '在校时间': 'education.startDate',
        '院校名称': 'education.school',
        '院系名称': 'education.college',
        '培养类型': 'education.studyMode',
        '个人网站/博客': 'basics.portfolio',
        '期望工作地点': 'basics.expectCity'
      }
    },
    {
      id: 'dayee',
      name: '大易 / Wintalent',
      hostRe: /(?:^|\.)(?:wintalent|dayee)\.cn$/i,
      sectionSelectors: ['.form-section-title', '.block-header', '.title-bar'],
      formItemSelectors: ['.el-form-item', '.form-row', '.field-row'],
      labelSelectors: ['.el-form-item__label', '.field-label', '.row-label'],
      dropdownSelectors: ['.el-select__wrapper', '.el-cascader', '[class*="select-box"]'],
      addButtonSelectors: ['.add-row-btn', '.btn-add', '[class*="add-group"]'],
      fieldAliases: {
        '生源地': 'basics.hukou',
        '户籍所在地': 'basics.hukou',
        '第一外语': 'skills.languages',
        '英语四级成绩': 'skills.cet4',
        '英语六级成绩': 'skills.cet6',
        '院系': 'education.college',
        '学制/培养方式': 'education.studyMode'
      }
    },
    {
      id: 'nowcoder',
      name: '牛客网',
      hostRe: /(?:^|\.)nowcoder\.com$/i,
      sectionSelectors: ['.resume-section-title', '.module-head', 'h2', 'h3'],
      formItemSelectors: ['.el-form-item', '.nc-form-item', '.form-item'],
      labelSelectors: ['.el-form-item__label', '.nc-form-label', '.item-label'],
      dropdownSelectors: ['.el-select__wrapper', '.nc-select'],
      addButtonSelectors: ['.add-exp-btn', '[class*="add-btn"]'],
      fieldAliases: {
        '届别': 'basics.gradYear',
        '学院': 'education.college',
        '投递意向城市': 'basics.expectCity',
        '期望职位': 'basics.expectRole',
        '代码仓库/个人主页': 'basics.portfolio'
      }
    },
    {
      id: 'bytedance',
      name: '字节跳动 / 飞书招聘',
      hostRe: /(?:^|\.)(?:jobs\.bytedance\.com|feishu\.cn)$/i,
      sectionSelectors: ['.atsx-section-title', '[class*="section-title"]', '[class*="blockTitle"]'],
      formItemSelectors: ['.atsx-form-item', '.ud__form-item', '.ant-form-item'],
      labelSelectors: ['.atsx-form-item-label', '.ud__form-item-label', '.ant-form-item-label'],
      dropdownSelectors: ['.atsx-select', '.ud__select-selector', '.ant-select-selector'],
      addButtonSelectors: ['[class*="add-btn"]', '[class*="addItem"]'],
      fieldAliases: {
        '预计毕业年份': 'basics.gradYear',
        '所在学院': 'education.college',
        '最快入职时间': 'basics.availableDate',
        '期望工作城市': 'basics.expectCity',
        '个人链接/GitHub': 'basics.portfolio'
      }
    },
    {
      id: 'tencent',
      name: '腾讯招聘',
      hostRe: /(?:^|\.)(?:join\.qq\.com|careers\.tencent\.com)$/i,
      sectionSelectors: ['.section-title', '.form-title', '[class*="module-title"]'],
      formItemSelectors: ['.t-form__item', '.form-item'],
      labelSelectors: ['.t-form__label', '.form-label'],
      dropdownSelectors: ['.t-select', '.t-cascader'],
      addButtonSelectors: ['.add-btn', '[class*="add-item"]'],
      fieldAliases: {
        '毕业时间/届别': 'basics.gradYear',
        '院系/学院': 'education.college',
        '微信号码': 'basics.wechat',
        '期望工作地': 'basics.expectCity'
      }
    },
    {
      id: 'alibaba',
      name: '阿里巴巴招聘',
      hostRe: /(?:^|\.)(?:talent\.alibaba\.com|aidc-jobs\.alibaba\.com)$/i,
      sectionSelectors: ['.next-form-title', '[class*="section-title"]'],
      formItemSelectors: ['.next-form-item', '.ant-form-item'],
      labelSelectors: ['.next-form-item-label', '.ant-form-item-label'],
      dropdownSelectors: ['.next-select', '.ant-select-selector'],
      addButtonSelectors: ['[class*="add-btn"]', '.next-btn-add'],
      fieldAliases: {
        '学校学院': 'education.college',
        '期望工作地点': 'basics.expectCity',
        '最快可到岗时间': 'basics.availableDate'
      }
    },
    {
      id: 'huawei',
      name: '华为招聘',
      hostRe: /(?:^|\.)career\.huawei\.com$/i,
      sectionSelectors: ['.panel-title', '.form-section-title', 'h3'],
      formItemSelectors: ['.el-form-item', '.hw-form-item'],
      labelSelectors: ['.el-form-item__label', '.hw-form-label'],
      dropdownSelectors: ['.el-select__wrapper', '.hw-select'],
      addButtonSelectors: ['.add-btn', '[class*="addRow"]'],
      fieldAliases: {
        '毕业年份/届别': 'basics.gradYear',
        '所属院系': 'education.college',
        '外语四级': 'skills.cet4',
        '外语六级': 'skills.cet6'
      }
    },
    {
      id: 'meituan',
      name: '美团招聘',
      hostRe: /(?:^|\.)zhaopin\.meituan\.com$/i,
      sectionSelectors: ['.mtd-section-title', '[class*="section-title"]'],
      formItemSelectors: ['.mtd-form-item', '.ant-form-item'],
      labelSelectors: ['.mtd-form-item-label', '.ant-form-item-label'],
      dropdownSelectors: ['.mtd-select', '.ant-select-selector'],
      addButtonSelectors: ['[class*="add-btn"]'],
      fieldAliases: {
        '学院/系': 'education.college',
        '届别': 'basics.gradYear',
        '意向工作城市': 'basics.expectCity'
      }
    }
  ];

  function matchHost(host) {
    var h = String(host || '').split(':')[0].trim().toLowerCase();
    if (!h) return null;
    for (var i = 0; i < ADAPTERS.length; i++) {
      if (ADAPTERS[i].hostRe.test(h)) return ADAPTERS[i];
    }
    return null;
  }

  function getActive(host) {
    var h = host;
    if (!h && typeof location !== 'undefined' && location.host) h = location.host;
    return matchHost(h);
  }

  function resolveAlias(adapter, field) {
    if (!adapter || !adapter.fieldAliases || !field) return '';
    var map = adapter.fieldAliases;
    var normMap = {};
    Object.keys(map).forEach(function (k) {
      var nk = WB.normalize ? WB.normalize(k) : k.toLowerCase();
      if (nk) normMap[nk] = map[k];
    });

    var candidates = [];
    if (field.label) candidates.push(field.label);
    (field.cues || []).forEach(function (c) {
      if (c && c.kind === 'label' && c.text) candidates.push(c.text);
    });

    for (var i = 0; i < candidates.length; i++) {
      var nc = WB.normalize ? WB.normalize(candidates[i]) : String(candidates[i]).toLowerCase();
      if (nc && normMap[nc]) return normMap[nc];
    }
    return '';
  }

  WB.ADAPTERS = ADAPTERS;
  WB.adapters = {
    ADAPTERS: ADAPTERS,
    matchHost: matchHost,
    getActive: getActive,
    resolveAlias: resolveAlias
  };
})(globalThis);
