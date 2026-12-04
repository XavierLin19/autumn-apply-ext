# 生成一份真实的 docx 测试样本（供 unit-resume.test.js 验证本地解压解析）
import os
import zipfile

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, 'fixtures', 'sample.docx')

LINES = [
    '张明远',
    '男 | 2002-05 | 13800001234 | zhangmingyuan@example.com',
    '求职意向：后端开发工程师',
    '教育经历',
    '同济大学 硕士 软件工程 2024.09-2027.06',
    'GPA 3.8/4.0 专业排名 前 15%',
    '实习经历',
    '某科技有限公司 基础架构部 后端开发实习生 2025.06-2025.09',
    '负责订单服务接口重构，将 P95 响应时间从 420ms 降到 180ms。',
    '技能与证书',
    'CET-6 580 分；Java / Go / Python',
]

paras = ''.join(
    '<w:p><w:r><w:t xml:space="preserve">%s</w:t></w:r></w:p>' % l.replace('&', '&amp;').replace('<', '&lt;')
    for l in LINES
)

document = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    '<w:body>' + paras + '</w:body></w:document>'
)

content_types = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '</Types>'
)

rels = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    '</Relationships>'
)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', content_types)
    z.writestr('_rels/.rels', rels)
    z.writestr('word/document.xml', document)

print('written:', OUT, os.path.getsize(OUT), 'bytes')
