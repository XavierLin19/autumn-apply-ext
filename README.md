# 秋招网申填表助手 (autumn-apply-ext)

一个 Chrome（Manifest V3）扩展：识别网申表单字段，用本机档案一键填充。**零构建步骤、零外部依赖**，克隆即可加载运行。

---

## 一、快速开始

1. 克隆仓库（或点击 GitHub 右上角 `Code -> Download ZIP` 下载并解压）：
   ```bash
   git clone https://github.com/XavierLin19/autumn-apply-ext.git
   ```
2. 打开 Chrome，地址栏输入 `chrome://extensions/`，右上角打开 **开发者模式**
3. 点 **加载已解压的扩展程序**，直接选择克隆下来的 `autumn-apply-ext` 仓库根目录（包含 `manifest.json` 的那一层）
4. 打开测试页：若要用本地测试页 `tests/mock-form.html` 验证，在扩展「详情」里开启 **允许访问文件网址**，再把文件拖进浏览器
5. 点工具栏上的扩展图标 → **扫描** → **一键填充**（填错可随时点底部 **撤销填充** 恢复）
6. 验证受控组件：填完后点测试页上的 **模拟框架重新渲染**，值还在说明事件派发成功

首次加载会自动写入一份示例档案（"张明远"），先去 **编辑档案** 改成你自己的信息再用。

---

## 二、目录结构

```
autumn-apply-ext/
├─ .github/workflows/test.yml     GitHub Actions CI（自动跑 manifest 校验与全量单测）
├─ icons/                         16 / 48 / 128px 扩展图标
├─ LICENSE                        MIT 开源协议
├─ manifest.json                  MV3 配置（按需注入 + 最小权限）
├─ package.json                   npm test 脚本入口
├─ README.md
├─ src/
│  ├─ shared/                     基础层：内容脚本 / 弹窗 / 后台共用
│  │  ├─ normalize.js             文本归一化（全角转半角、去必填噪声、去标点）
│  │  ├─ dict.js                  中英同义词典 + 区块分组规则
│  │  ├─ adapters.js              高频招聘平台（北森/Moka/大易/牛客/大厂）声明式适配器
│  │  ├─ frames.js                多 frame / iframe 扫描与填充结果聚合
│  │  ├─ schema.js                档案结构 + 示例档案
│  │  ├─ storage.js               chrome.storage 封装（档案 / 设置 / 站点记忆 / 备份）
│  │  ├─ matcher.js               五级权重打分（纯函数，核心单测对象）
│  │  └─ resume/                  简历导入解析（pdf / docx / 本地规则 / 可选 AI 解析）
│  │     ├─ docx.js
│  │     ├─ pdf.js
│  │     ├─ rules.js
│  │     └─ llm.js
│  ├─ content/
│  │  ├─ scanner.js               扫描控件、采集线索、识别区块、穿透 Shadow DOM
│  │  ├─ filler.js                native setter 写入、各类控件策略、动态行展开与快照撤销
│  │  ├─ overlay.js               页面内高亮标记（记录原始样式、支持 Shadow DOM 清理）
│  │  └─ index.js                 消息路由（严格单向调用）
│  ├─ popup/                      弹窗：扫描 / 填充 / 改绑 / 记值 / 撤销 / 备份
│  │  ├─ popup.html
│  │  ├─ popup.js
│  │  └─ popup.css
│  ├─ options/                    档案编辑页与简历导入确认页
│  │  ├─ options.html / .js / .css
│  │  └─ import.html / .js / .css
│  └─ background/service-worker.js  首次安装预置示例档案 & AI 请求代理
└─ tests/
   ├─ run-all.js                  全量测试与 manifest 校验入口
   ├─ mock-form.html              模拟网申表单（table 布局 + 受控组件 + 动态行）
   ├─ fixture-aspnet-form.html    仿 ASP.NET 网申表单样本
   ├─ make-fixture.py             生成测试用 docx 样本
   ├─ fixtures/sample.docx
   ├─ unit-matcher.test.js        匹配器单测
   ├─ unit-filler.test.js         填充器选项匹配、日历与回读单测
   ├─ unit-storage.test.js        站点记忆存储单测
   ├─ unit-scanner.test.js        扫描器可见性与指纹隔离单测
   ├─ unit-content.test.js        内容脚本编排与改绑/记值/撤销单测
   ├─ unit-adapters.test.js       平台 Adapter 与高频秋招字段单测
   ├─ unit-frames.test.js         多 frame / iframe 聚合单测
   ├─ unit-pdf.test.js            本地 PDF 解析单测
   ├─ unit-resume.test.js         简历解析单测
   └─ unit-llm.test.js            AI 设置、超时重试与隐私脱敏单测
```

---

## 三、识别是怎么工作的

对每个控件采集三类线索，按来源加权打分（满分 14）：

| 线索来源 | 权重 | 说明 |
|---|---|---|
| label 关联（`<label for>` / `aria-label` / 包裹式 label / 框架表单项） | 5 | 命中即高置信 |
| 属性池（name / id / placeholder / autocomplete） | 3 | 企业网申常用拼音缩写如 `xm`、`schoolName` |
| 邻近文本（左侧 `<td>`、前序兄弟节点） | 2 | 老式 table 布局的刚需 |

- 完全命中 ×2，包含命中 ×1；**区块一致再加 4 分**
- 阈值：≥ 0.75 自动填，0.45–0.75 页面高亮待确认并给"填充"按钮，< 0.45 忽略
- **平台 Adapter**：内置北森、Moka、大易、牛客、字节/飞书、腾讯、阿里、华为、美团等常见校招平台选择器与别名
- **区块分组**解决同名字段歧义："开始时间"在教育区映射到 `education.startDate`，在实习区映射到 `internships.startDate`
- **多 iframe 聚合**：自动探测并扫描页面内嵌 iframe，统一在弹窗汇总与串行填充
- **站点记忆与手动修正**：可在弹窗里直接改绑字段映射；选项型控件匹配失败手动选好后点「记值」，下次访问同站自动选中
- **一键撤销**：每次填充前自动保留页面原值快照，支持点「撤销填充」一键还原

---

## 四、AI 辅助识别（填表链路）

填表默认是**纯本地、零联网**的。遇到陌生站点、未识别字段偏多时，弹窗上有一个 **「AI 辅助」** 按钮：

- **只对未识别 / 待确认的字段批量问一次**，不是逐字段问，也不是每次扫描都问
- **只发送页面上的字段标签、区块标题、控件类型**（select 还会带上选项文本），**不发送任何档案内容**
- 返回的结果标为「待确认」，**仍需你点一次「填充」才写入**；你接受后该映射写入站点记忆，下次访问同站不再调用
- 网络请求由后台 Service Worker 发出（内容脚本直接 fetch 会被页面 CORS 拦掉），内置请求超时、瞬态重试与 `response_format` 自动降级
- 未配置 AI 或调用失败时静默降级，不影响本地匹配结果

隐私回归测试：`tests/unit-llm.test.js` 里有断言确保请求体不含真实档案值。

## 五、从简历导入（新建档案不用手填）

档案页右上角 **「从简历导入」** 进入，提供三种方式：

| 方式 | 依赖 | 说明 |
|---|---|---|
| **上传 .pdf / .docx / .txt** | 零依赖、不联网 | 自写 PDF 流解压与 `ToUnicode CMap` 解析 / ZIP 读取取 `word/document.xml`，再用本地正则抓字段 |
| **截图识别**（上传或 Ctrl+V 粘贴） | 需开启 AI 并配置视觉模型 | 走视觉大模型，图片 base64 直传你填的接口（扫描图片版 PDF 可用此方式） |
| **粘贴简历文本** | 零依赖、不联网 | 从 Word/PDF 里复制全文粘进去，最稳的兜底方式 |

解析后**必须**经过左右对照的确认页：左侧原文、右侧结果，每个字段可直接改，推断值标「待核对」，确认后才写入一个新档案（不会覆盖已有档案）。

**AI 设置**：导入页右上角「AI 设置」，填 OpenAI 兼容接口的地址 / Key / 模型名。默认**关闭**，开启前会明确告知简历内容将离开本机。开启后：
- 姓名、手机、邮箱、微信号、住址、紧急联系人及家庭成员电话会先被替换成占位符再发送，返回后本地回填
- 接口调用失败自动降级为纯本地规则解析，功能不中断

## 六、运行单测

运行全部单元测试与 `manifest.json` 校验：

```bash
node tests/run-all.js
# 或 npm test
```

也可以按模块单独运行：

```bash
node tests/unit-matcher.test.js    # 字段识别
node tests/unit-filler.test.js     # 填充器选项匹配、日历与级联回读
node tests/unit-storage.test.js    # 站点记忆存储与备份兼容
node tests/unit-scanner.test.js    # 扫描器可见性与指纹隔离
node tests/unit-content.test.js    # 内容脚本编排与改绑/记值/撤销
node tests/unit-adapters.test.js   # 平台 Adapter 与高频秋招字段
node tests/unit-frames.test.js     # 多 frame / iframe 聚合
node tests/unit-pdf.test.js        # 本地 PDF 解析
node tests/unit-resume.test.js     # 简历解析（含真实 docx 解压）
node tests/unit-llm.test.js        # AI 设置、超时重试与隐私脱敏
```

如需重新生成 docx 测试样本（仓库已附带 `tests/fixtures/sample.docx`）：

```bash
python3 tests/make-fixture.py      # Windows 可用 python tests/make-fixture.py
```

---

## 七、常见问题

**Q：点「扫描」提示"页面未就绪"？**
已内置自动修复：点击扩展图标并在弹窗操作时，会通过 `activeTab` + `scripting` 权限按需探测并注入内容脚本（包括内嵌 `iframe`），一般无需手动刷新。若提示"注入失败"，说明该页面 Chrome 禁止注入（如 `chrome://` 设置页、应用商店），换到招聘网站页面即可。
另外注意：扩展更新后旧标签页里的脚本仍是旧版本，重新打开或刷新一次页面最保险。

**Q：某公司网申页面是 table 老式布局，能识别吗？**
能，且这正是重点适配对象。左侧单元格里的短文本（如"姓名:"）会按**标签权重**参与打分，而不是降权的"邻近文本"；区块标题即使不是 h1-h6/legend（比如普通 div/b/span）也能探测。典型样本：`tests/fixture-aspnet-form.html`（仿 ASP.NET 网申，可用它验证识别效果）。
若个别字段仍落到"待确认"，点一次「填充」即写入站点记忆，下次自动命中。

---

## 八、数据与安全

- 档案、站点记忆**全部存在 `chrome.storage.local`**，不上传任何服务器
- 遵循**最小权限原则**：仅对内置常见校招平台自动挂载内容脚本，其余站点仅在点击扩展时按 `activeTab` 临时授权运行；AI 接口域名通过 `optional_host_permissions` 在开启/测试时按需申请
- 弹窗与档案页都提供 **导出 JSON 备份 / 导入恢复**，删除档案需二次确认，误填支持 **撤销填充**
- 不采集身份证等敏感信息
- AI 解析**默认关闭**，开启后也只发给你自己填的接口地址，且敏感字段先做占位符脱敏；发送前会有明确提示
- 简历原始文件解析完即丢弃，不保存副本
- 本插件只做"搬运"：所有内容来自你自己的简历，不做经历美化，不做批量自动投递

---

## 九、开源协议

本项目基于 [MIT License](./LICENSE) 开源。
