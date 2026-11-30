#!/usr/bin/env python3
"""Build the .docx fixtures for the writing spike.

Only python-docx is used for the baseline file; the feature-heavy files are
built by editing the OOXML by hand (python-docx has no API for OMML, fields,
sdt, tracked changes or text boxes).  Every file is written into this folder.

Run:  python3 fixtures/make_fixtures.py
"""
import os
import shutil
import struct
import zipfile
import zlib
from io import BytesIO

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.opc.packuri import PackURI
from docx.opc.part import Part
from docx.oxml import parse_xml
from docx.oxml.ns import qn
from docx.shared import Pt, Inches, RGBColor
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
M = "http://schemas.openxmlformats.org/officeDocument/2006/math"


def png(path, w, h, rgb):
    Image.new("RGB", (w, h), rgb).save(path, "PNG")


def el(xml):
    """Parse a fragment declared with all the prefixes the fixtures use."""
    return parse_xml(
        '<root xmlns:w="%s" xmlns:m="%s" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
        'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
        'xmlns:v="urn:schemas-microsoft-com:vml" '
        'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
        'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">'
        '<w:body>%s</w:body></root>' % (W, M, xml)
    ).find(qn("w:body"))


def append_xml(doc, xml):
    """Append body content before the body-level w:sectPr (it must stay last)."""
    body = doc.element.body
    frag = el(xml)
    for child in list(frag):
        sect = body.find(qn("w:sectPr"))
        if sect is None:
            body.append(child)
        else:
            sect.addprevious(child)


def add_math(doc, latexish="E = m c^2"):
    """OMML equation as a real Office math object (oMathPara)."""
    append_xml(
        doc,
        """
<w:p><w:pPr><w:jc w:val="center"/></w:pPr>
  <m:oMathPara><m:oMath>
    <m:r><m:t>E</m:t></m:r><m:r><m:t>=</m:t></m:r>
    <m:r><m:t>m</m:t></m:r><m:sSup>
      <m:e><m:r><m:t>c</m:t></m:r></m:e>
      <m:sup><m:r><m:t>2</m:t></m:r></m:sup>
    </m:sSup>
  </m:oMath></m:oMathPara>
</w:p>""",
    )
    # A second display equation with a fraction, to exercise m:f.
    append_xml(
        doc,
        """
<w:p><m:oMathPara><m:oMath>
  <m:f><m:num><m:r><m:t>1</m:t></m:r></m:num>
       <m:den><m:r><m:t>2</m:t></m:r></m:den></m:f>
</m:oMath></m:oMathPara></w:p>""",
    )


def add_footnote(doc, text):
    """Footnotes need a part + content-type + relationship that python-docx
    does not manage, so they are assembled by hand."""
    # Ensure one footnote: id 1, plus the mandatory separator pair (-1, 0).
    footnotes = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:footnotes xmlns:w="%s">'
        '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>'
        '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
        '<w:footnote w:id="1"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>'
        '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>'
        '<w:r><w:t xml:space="preserve"> %s</w:t></w:r></w:p></w:footnote>'
        "</w:footnotes>" % (W, text)
    )
    part = Part(
        PackURI("/word/footnotes.xml"),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml",
        footnotes.encode("utf-8"),
        doc.part.package,
    )
    doc.part.relate_to(part, RT.FOOTNOTES)
    append_xml(
        doc,
        '<w:p><w:r><w:t xml:space="preserve">这里引用一条脚注</w:t></w:r>'
        '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>'
        '<w:footnoteReference w:id="1"/></w:r></w:p>',
    )


def add_hyperlink(doc, text, url):
    part = doc.part
    r_id = part.relate_to(
        url,
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
        is_external=True,
    )
    append_xml(
        doc,
        '<w:p><w:r><w:t xml:space="preserve">详见 </w:t></w:r>'
        '<w:hyperlink r:id="%s"><w:r><w:rPr><w:color w:val="1d5e4d"/><w:u w:val="single"/></w:rPr>'
        '<w:t xml:space="preserve">%s</w:t></w:r></w:hyperlink>'
        '<w:r><w:t xml:space="preserve"> 这一页。</w:t></w:r></w:p>' % (r_id, text),
    )


def base_styles(doc):
    styles = doc.styles
    # Word's Chinese defaults; python-docx's default template is en-US.
    normal = styles["Normal"]
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(12)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")
    for name in ("Heading 1", "Heading 2", "Heading 3"):
        st = styles[name]
        st.font.name = "Times New Roman"
        st.element.rPr.rFonts.set(qn("w:eastAsia"), "黑体")


def make_thesis(path):
    media = os.path.join(HERE, "media")
    os.makedirs(media, exist_ok=True)
    figure = os.path.join(media, "figure.png")
    png(figure, 320, 180, (211, 220, 206))
    logo = os.path.join(media, "logo.png")
    png(logo, 64, 64, (217, 90, 58))

    doc = Document()
    base_styles(doc)
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Inches(8.27), Inches(11.69)
    sec.left_margin = sec.right_margin = Inches(1.0)

    doc.add_heading("基于深度学习的古籍文字识别方法研究", 0)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("开题报告")
    r.bold = True
    r.font.size = Pt(16)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run("2026 年 12 月")

    doc.add_heading("一、研究背景与意义", 1)
    p = doc.add_paragraph(
        "古籍数字化是文化传承的基础工作。近年来，深度学习在文字识别领域取得了显著进展，"
        "但面向竖排、繁体、异体字密集的古籍页面，现有方法的准确率仍然不足。"
    )
    p.paragraph_format.first_line_indent = Pt(24)
    p = doc.add_paragraph("本课题拟从以下三个方面展开：")
    p.paragraph_format.first_line_indent = Pt(24)

    # A paragraph whose text is split over several runs with mixed formatting.
    p = doc.add_paragraph()
    p.paragraph_format.first_line_indent = Pt(24)
    p.add_run("第一，构建")
    r = p.add_run("大规模")
    r.bold = True
    p.add_run("、")
    r = p.add_run("多字体")
    r.italic = True
    p.add_run("的古籍版面数据集；第二，设计")
    r = p.add_run("轻量化")
    r.font.size = Pt(14)
    r.font.color.rgb = RGBColor(0x1D, 0x5E, 0x4D)
    p.add_run("的识别网络；第三，")
    r = p.add_run("开源")
    r.bold = True
    r.italic = True
    r.underline = True
    p.add_run("全部代码与模型。")

    doc.add_heading("二、国内外研究现状", 1)
    doc.add_heading("2.1 传统方法", 2)
    doc.add_paragraph("早期工作依赖投影切分与模板匹配，对版面倾斜和污损十分敏感。")
    doc.add_heading("2.2 深度学习方法", 2)
    doc.add_heading("2.2.1 检测阶段", 3)
    doc.add_paragraph("检测阶段多采用 DBNet 一类的可微二值化方法，配合数据增强处理小目标。")
    doc.add_heading("2.2.2 识别阶段", 3)
    doc.add_paragraph("识别阶段以 CRNN 与 Transformer 两类结构为主，后者在长文本行上更有优势。")

    p = doc.add_paragraph("主要参考文献如下：")
    p.paragraph_format.first_line_indent = Pt(24)
    doc.add_paragraph("（1）检测阶段优先使用分割式方法，因为它对小目标更稳定；", style="List Number")
    doc.add_paragraph("（2）识别阶段优先使用序列到序列模型；", style="List Number")
    doc.add_paragraph("（3）评估阶段同时报告字符准确率与整行准确率。", style="List Number")

    doc.add_heading("三、研究内容与方法", 1)
    doc.add_paragraph("数据集构建：以公开古籍扫描件为基础，人工校对 5000 页。", style="List Bullet")
    doc.add_paragraph("模型设计：在现有骨干网络上加入竖排方向编码。", style="List Bullet")
    p = doc.add_paragraph("实验验证：与三个基线方法在同一测试集上对比。", style="List Bullet")
    p.paragraph_format.left_indent = Pt(72)

    doc.add_paragraph(
        "表 1 给出了数据集的基本统计。表格单元格里的文字也要能被读到。"
    )
    table = doc.add_table(rows=3, cols=3)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    headers = ["数据集", "页数", "字符数"]
    for i, h in enumerate(headers):
        cell = table.cell(0, i)
        cell.text = ""
        run = cell.paragraphs[0].add_run(h)
        run.bold = True
    rows = [("Train", "4000", "1,280,000"), ("Test", "1000", "320,000")]
    for ri, row in enumerate(rows, start=1):
        for ci, value in enumerate(row):
            table.cell(ri, ci).text = value

    doc.add_paragraph("损失函数定义如下：")
    add_math(doc)
    doc.add_paragraph("式中的 c 为光速，这里仅用来占位。")

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run().add_picture(figure, width=Inches(3.2))
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run("图 1 数据集样例")

    p = doc.add_paragraph()
    p.add_run("图 2 中的红色标记表示错误区域，")
    p.add_run().add_picture(logo, width=Inches(0.5))
    p.add_run("其余为正确识别。")

    add_footnote(doc, "脚注：数据集的授权协议见附录 A。")
    add_hyperlink(doc, "公开数据集主页", "https://example.org/dataset")

    doc.add_heading("四、进度安排", 1)
    for i, (when, what) in enumerate(
        [("2027 年 1 月", "完成数据采集与标注规范"), ("2027 年 3 月", "完成基线复现"), ("2027 年 6 月", "完成论文初稿")]
    ):
        p = doc.add_paragraph(style="List Number")
        p.add_run(when + "：").bold = True
        p.add_run(what)

    doc.add_heading("参考文献", 1)
    refs = [
        "[1] 张三, 李四. 古籍文字识别综述[J]. 中文信息学报, 2024, 38(2): 1-18.",
        "[2] Wang L, Zhang Y. Layout-aware recognition for historical documents[C]//ICDAR. 2023: 220-227.",
        "[3] 陈五. 基于 Transformer 的竖排文本识别[D]. 北京: 某大学, 2025.",
    ]
    for ref in refs:
        p = doc.add_paragraph(ref)
        p.paragraph_format.first_line_indent = Pt(-24)
        p.paragraph_format.left_indent = Pt(24)

    doc.save(path)


def rezip(src, dst, replace=None, add=None, drop=None):
    """Rewrite a .docx, replacing only the named parts (bytes stay identical
    for everything else, deflate is deterministic for identical content)."""
    replace = replace or {}
    add = add or {}
    drop = drop or set()
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.filename in drop:
                continue
            data = zin.read(item.filename)
            if item.filename in replace:
                data = replace[item.filename]
            zout.writestr(item, data)
        for name, data in add.items():
            zout.writestr(name, data)


def patch_xml(data, old, new):
    text = data.decode("utf-8")
    assert old in text, old[:80]
    return text.replace(old, new).encode("utf-8")


def make_tracked(src, dst):
    """Existing tracked changes written by another author (审阅者)."""
    with zipfile.ZipFile(src) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    # Turn the first body paragraph into del + ins, and mark a word inside the
    # mixed-run paragraph as inserted.
    old = '<w:p><w:pPr><w:ind w:firstLine="480"/></w:pPr><w:r><w:t>古籍数字化是文化传承的基础工作。近年来，深度学习在文字识别领域取得了显著进展，但面向竖排、繁体、异体字密集的古籍页面，现有方法的准确率仍然不足。</w:t></w:r></w:p>'
    assert old in xml
    new = (
        '<w:p><w:pPr><w:ind w:firstLine="480"/></w:pPr>'
        '<w:del w:id="101" w:author="审阅者" w:date="2026-11-20T09:00:00Z">'
        '<w:r><w:delText>古籍数字化是文化传承的基础工作。</w:delText></w:r></w:del>'
        '<w:ins w:id="102" w:author="审阅者" w:date="2026-11-20T09:00:00Z">'
        '<w:r><w:t>古籍数字化是文化传承的重要基础工作。</w:t></w:r></w:ins>'
        '<w:r><w:t>近年来，深度学习在文字识别领域取得了显著进展，但面向竖排、繁体、异体字密集的古籍页面，现有方法的准确率仍然不足。</w:t></w:r>'
        '</w:p>'
    )
    xml = xml.replace(old, new, 1)
    xml = xml.replace(
        '<w:r><w:t>第一，构建</w:t></w:r>',
        '<w:ins w:id="103" w:author="审阅者" w:date="2026-11-21T10:00:00Z">'
        '<w:r><w:t>第一，构建</w:t></w:r></w:ins>',
        1,
    )
    rezip(
        src,
        dst,
        replace={"word/document.xml": xml.encode("utf-8")},
        add={
            "word/people.xml": (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">'
                '<w15:person w15:author="审阅者"><w15:presenceInfo w15:providerId="None" w15:userId="审阅者"/></w15:person>'
                "</w15:people>"
            ).encode("utf-8")
        },
    )


def make_fields(src, dst):
    """TOC field, cross-reference field, a stale PAGEREF and a DOCPROPERTY."""
    with zipfile.ZipFile(src) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    toc = (
        '<w:p><w:r><w:t xml:space="preserve">目录</w:t></w:r></w:p>'
        '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>'
        '<w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r>'
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
        '<w:r><w:t xml:space="preserve">一、研究背景与意义\t1</w:t></w:r>'
        '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
        '<w:p><w:r><w:t xml:space="preserve">见第 </w:t></w:r>'
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
        '<w:r><w:instrText xml:space="preserve"> PAGEREF _Toc123 \\h </w:instrText></w:r>'
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
        '<w:r><w:t>3</w:t></w:r>'
        '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
        '<w:r><w:t xml:space="preserve"> 页。</w:t></w:r></w:p>'
        '<w:p><w:r><w:fldSimple w:instr=" DOCPROPERTY Title "><w:r><w:t>未命名</w:t></w:r></w:fldSimple></w:r></w:p>'
    )
    # Insert right after the title paragraph so the field is near the top.
    marker = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>开题报告</w:t></w:r></w:p>'
    assert marker in xml, "title paragraph shape changed"
    xml = xml.replace(marker, marker + toc, 1)
    # settings.xml: turn on update-fields-on-open, as Word does for TOC fields.
    with zipfile.ZipFile(src) as z:
        settings = z.read("word/settings.xml").decode("utf-8")
    if "<w:updateFields" not in settings:
        idx = settings.index(">", settings.index("<w:settings")) + 1
        settings = settings[:idx] + '<w:updateFields w:val="true"/>' + settings[idx:]
    rezip(
        src,
        dst,
        replace={
            "word/document.xml": xml.encode("utf-8"),
            "word/settings.xml": settings.encode("utf-8"),
        },
    )


def make_controls(src, dst):
    """Block-level sdt (rich text + dropdown) and an inline sdt."""
    with zipfile.ZipFile(src) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    sdt = (
        '<w:sdt><w:sdtPr><w:alias w:val="课题名称"/><w:tag w:val="topic"/><w:id w:val="501"/>'
        '<w:text/></w:sdtPr><w:sdtContent>'
        '<w:p><w:r><w:t>基于深度学习的古籍文字识别方法研究</w:t></w:r></w:p>'
        "</w:sdtContent></w:sdt>"
        '<w:sdt><w:sdtPr><w:alias w:val="研究类型"/><w:id w:val="502"/>'
        '<w:dropDownList><w:listItem w:displayText="基础研究" w:value="basic"/>'
        '<w:listItem w:displayText="应用研究" w:value="applied"/></w:dropDownList></w:sdtPr>'
        '<w:sdtContent><w:p><w:r><w:t>基础研究</w:t></w:r></w:p></w:sdtContent></w:sdt>'
    )
    marker = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>开题报告</w:t></w:r></w:p>'
    assert marker in xml
    xml = xml.replace(marker, marker + sdt, 1)
    # Inline content control inside a paragraph.
    inline = (
        '<w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr>'
        '<w:r><w:t xml:space="preserve">数据集构建：以公开古籍扫描件为基础，人工校对 </w:t></w:r>'
        '<w:sdt><w:sdtPr><w:alias w:val="页数"/><w:id w:val="503"/><w:text/></w:sdtPr>'
        '<w:sdtContent><w:r><w:t>5000</w:t></w:r></w:sdtContent></w:sdt>'
        '<w:r><w:t xml:space="preserve"> 页。</w:t></w:r></w:p>'
    )
    old_inline = (
        '<w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr>'
        '<w:r><w:t>数据集构建：以公开古籍扫描件为基础，人工校对 5000 页。</w:t></w:r></w:p>'
    )
    assert old_inline in xml, "bullet paragraph shape changed"
    xml = xml.replace(old_inline, inline, 1)
    rezip(src, dst, replace={"word/document.xml": xml.encode("utf-8")})


def make_comments(src, dst):
    doc = Document(src)
    first = doc.paragraphs[2]
    second = doc.paragraphs[6]
    doc.add_comment(first.runs, text="这里需要补充一句文献支持。", author="导师")
    doc.add_comment(second.runs[0], text="措辞可以再收紧。", author="导师")
    doc.save(dst)


def make_textbox(src, dst):
    with zipfile.ZipFile(src) as z:
        xml = z.read("word/document.xml").decode("utf-8")
    box = (
        '<w:p><w:r><w:t>正文里有一个文本框：</w:t></w:r>'
        '<w:r><mc:AlternateContent><mc:Choice Requires="wps">'
        '<w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
        '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>'
        '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV>'
        '<wp:extent cx="1828800" cy="457200"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
        '<wp:wrapSquare wrapText="bothSides"/>'
        '<wp:docPr id="91" name="文本框 1"/>'
        '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        '<wps:wsp xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        '<wps:cNvSpPr txBox="1"/><wps:spPr>'
        '<a:xfrm><a:off x="0" y="0"/><a:ext cx="1828800" cy="457200"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>'
        "<wps:txbx><w:txbxContent>"
        '<w:p><w:r><w:t>文本框里的说明文字</w:t></w:r></w:p>'
        "</w:txbxContent></wps:txbx>"
        '<wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720"/>'
        "</wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>"
        "</mc:Choice></mc:AlternateContent></w:r></w:p>"
    )
    marker = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>开题报告</w:t></w:r></w:p>'
    assert marker in xml
    xml = xml.replace(marker, marker + box, 1)
    rezip(src, dst, replace={"word/document.xml": xml.encode("utf-8")})


def make_sections(src, dst):
    """Two extra sectPr blocks: a continuous one mid-body, a next-page one
    before the references.  A sectPr lives in the pPr of the paragraph that
    ends the section, so this exercises section breaks without page breaks."""
    doc = Document(src)
    body_sect = doc.sections[0]._sectPr
    first_break = body_sect.__copy__()
    second_break = body_sect.__copy__()
    # Put the continuous break on "表 1 ..." and the next-page break on the
    # "四、进度安排" heading.  w:type must be the first child of w:sectPr.
    anchor1 = next(p for p in doc.paragraphs if p.text.startswith("表 1"))
    anchor1._p.get_or_add_pPr().append(first_break)
    first_break.insert(0, parse_xml('<w:type xmlns:w="%s" w:val="continuous"/>' % W))
    anchor2 = next(p for p in doc.paragraphs if p.text.startswith("四、进度安排"))
    anchor2._p.get_or_add_pPr().append(second_break)
    second_break.insert(0, parse_xml('<w:type xmlns:w="%s" w:val="nextPage"/>' % W))
    doc.save(dst)


def make_nested_table(src, dst):
    doc = Document(src)
    outer = doc.add_table(rows=2, cols=2)
    outer.style = "Table Grid"
    outer.cell(0, 0).text = "外层单元格"
    inner = outer.cell(0, 1).add_table(rows=2, cols=1)
    inner.style = "Table Grid"
    inner.cell(0, 0).text = "内层第一行"
    inner.cell(1, 0).text = "内层第二行"
    outer.cell(1, 0).text = "合并单元格"
    outer.cell(1, 0).merge(outer.cell(1, 1))
    doc.save(dst)


def make_protected(src, dst):
    """A document whose editing is restricted, as Word writes it when the user
    turns on "restrict editing" with a password."""
    with zipfile.ZipFile(src) as z:
        settings = z.read("word/settings.xml").decode("utf-8")
    assert "<w:documentProtection" not in settings
    idx = settings.index(">", settings.index("<w:settings")) + 1
    settings = (
        settings[:idx]
        + '<w:documentProtection w:edit="readOnly" w:enforcement="1" w:cryptProviderType="rsaFull" w:cryptAlgorithmClass="hash" w:cryptAlgorithmSid="4"/>'
        + settings[idx:]
    )
    rezip(src, dst, replace={"word/settings.xml": settings.encode("utf-8")})


def main():
    thesis = os.path.join(HERE, "thesis.docx")
    make_thesis(thesis)
    make_tracked(thesis, os.path.join(HERE, "tracked.docx"))
    make_fields(thesis, os.path.join(HERE, "fields.docx"))
    make_controls(thesis, os.path.join(HERE, "controls.docx"))
    make_comments(thesis, os.path.join(HERE, "comments.docx"))
    make_textbox(thesis, os.path.join(HERE, "textbox.docx"))
    make_sections(thesis, os.path.join(HERE, "sections.docx"))
    make_nested_table(thesis, os.path.join(HERE, "nested.docx"))
    make_protected(thesis, os.path.join(HERE, "protected.docx"))
    print("fixtures written to", HERE)


if __name__ == "__main__":
    main()
