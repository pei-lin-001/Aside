"""Builds story 2's Word draft: a Chinese proposal with a title, a numbered
chapter, an unnumbered abstract and references, a bullet list and a table.

python-docx is available on this machine; the walkthrough runs this from its
seed so the fixture is reproducible instead of a checked-in binary.
"""
import sys
from docx import Document

doc = Document()
doc.add_paragraph('基于增量排版的长文档写作支持', style='Title')

doc.add_heading('摘要', level=1)
doc.add_paragraph(
    '长文档写作中的排版开销随篇幅增长。本文研究一种增量排版方法，把每次输入的影响限制在局部段落，'
    '目标是让两万字以上的开题报告在普通笔记本上保持可交互。'
)

doc.add_heading('1 研究背景与意义', level=1)
doc.add_paragraph(
    '开题报告通常需要反复修改。整篇重排会让输入延迟随文档长度线性增长，作者在写作后段明显感到卡顿。'
)
doc.add_heading('1.1 国内外研究现状', level=1)
doc.add_paragraph(
    '已有工作把排版视作批处理，交互式编辑支持有限。增量排版把状态保存在文档结构上，只重算受影响区间。'
)
doc.add_paragraph('代表性方向包括：', style='List Bullet')
doc.add_paragraph('结构化编辑器中的局部重排', style='List Bullet')
doc.add_paragraph('基于差异的增量布局', style='List Bullet')
doc.add_paragraph('以段落为单位的缓存', style='List Bullet')

doc.add_heading('2 研究方法', level=1)
doc.add_paragraph('表 1 给出三种方法在三个数据集上的平均耗时。')
table = doc.add_table(rows=3, cols=3)
table.style = 'Table Grid'
for i, text in enumerate(['方法', '平均耗时', '峰值内存']):
    table.cell(0, i).text = text
for i, text in enumerate(['整篇重排', '820 ms', '1.4 GB']):
    table.cell(1, i).text = text
for i, text in enumerate(['增量排版', '96 ms', '210 MB']):
    table.cell(2, i).text = text

doc.add_heading('参考文献', level=1)
doc.add_paragraph('[1] 李明. 面向长文档的增量排版方法[J]. 计算机学报, 2020.')

doc.save(sys.argv[1])
