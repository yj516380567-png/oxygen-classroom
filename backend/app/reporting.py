import io
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw, ImageFont
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.platypus import Image as PdfImage, Paragraph, SimpleDocTemplate, Spacer


def export_pdf(material, child_code, photo=None):
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    output = io.BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=(210 * mm, 297 * mm),
        rightMargin=22 * mm,
        leftMargin=22 * mm,
        topMargin=22 * mm,
        bottomMargin=20 * mm,
    )
    title = ParagraphStyle(
        "title",
        fontName="STSong-Light",
        fontSize=24,
        leading=34,
        textColor=colors.HexColor("#244d40"),
        spaceAfter=18,
    )
    body = ParagraphStyle(
        "body",
        fontName="STSong-Light",
        fontSize=13,
        leading=23,
        spaceAfter=12,
        wordWrap="CJK",
    )
    small = ParagraphStyle(
        "small", parent=body, fontSize=10, textColor=colors.HexColor("#748278")
    )
    heading = {
        "story": "学习故事",
        "bubble": "孩子的声音",
        "label": "作品里的小小想法",
    }[material.kind]
    story = [
        Paragraph("氧气教室  /  " + heading, small),
        Spacer(1, 10 * mm),
        Paragraph(escape(material.title), title),
        Paragraph(f"幼儿编号 {escape(child_code)}", small),
    ]
    if photo:
        image = PdfImage(io.BytesIO(photo))
        image._restrictSize(150 * mm, 80 * mm)
        story.extend([Spacer(1, 6 * mm), image, Spacer(1, 7 * mm)])
    for paragraph in material.body.split("\n"):
        if paragraph.strip():
            story.append(Paragraph(escape(paragraph), body))
    if material.child_quote:
        story.extend(
            [
                Spacer(1, 6 * mm),
                Paragraph("孩子的声音", small),
                Paragraph(escape(material.child_quote), body),
            ]
        )
    document.build(story)
    return output.getvalue()


def font_path():
    for location in [
        "/System/Library/Fonts/Supplemental/Songti.ttc",
        "/System/Library/Fonts/STHeiti Light.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    ]:
        if Path(location).exists():
            return location
    raise ValueError("请安装 Noto Sans CJK 中文字体后导出图片")


def lines_for(draw, value, font, width):
    lines = []
    for paragraph in value.split("\n"):
        current = ""
        for char in paragraph:
            if current and draw.textlength(current + char, font=font) > width:
                lines.append(current)
                current = char
            else:
                current += char
        lines.append(current)
    return lines


def export_png(material, child_code, photo=None):
    path = font_path()
    image = Image.new("RGB", (1240, 1754), "#fffef9")
    draw = ImageDraw.Draw(image)
    regular_index = 6 if Path(path).name == "Songti.ttc" else 0
    title_index = 1 if Path(path).name == "Songti.ttc" else 0
    title_font = ImageFont.truetype(path, 52, index=title_index)
    body_font = ImageFont.truetype(path, 29, index=regular_index)
    small_font = ImageFont.truetype(path, 22, index=regular_index)
    draw.rounded_rectangle((58, 58, 1182, 1696), radius=24, outline="#dce4d7", width=2)
    heading = {
        "story": "学习故事",
        "bubble": "孩子的声音",
        "label": "作品里的小小想法",
    }[material.kind]
    draw.text((105, 105), "氧气教室  /  " + heading, font=small_font, fill="#748278")
    y = 200
    for line in lines_for(draw, material.title, title_font, 1020):
        draw.text((105, y), line, font=title_font, fill="#244d40")
        y += 74
    draw.text((105, y + 10), f"幼儿编号 {child_code}", font=small_font, fill="#748278")
    y += 95
    if photo:
        visual = Image.open(io.BytesIO(photo)).convert("RGB")
        visual.thumbnail((1020, 430))
        image.paste(visual, (105 + (1020 - visual.width) // 2, y))
        y += visual.height + 44
    content = material.body
    lines = lines_for(draw, content, body_font, 1020)
    quote_lines = (
        lines_for(draw, material.child_quote, body_font, 930)
        if material.child_quote
        else []
    )
    quote_height = len(quote_lines) * 49 + 95 if quote_lines else 0
    if y + len(lines) * 49 + quote_height > 1600:
        raise ValueError("内容超过单页图片容量，请精简文字或导出可自动分页的 PDF")
    for line in lines:
        draw.text((105, y), line, font=body_font, fill="#31423a")
        y += 49
    if quote_lines:
        y += 30
        draw.rounded_rectangle(
            (105, y, 1135, y + quote_height - 30), radius=24, fill="#edf2e6"
        )
        y += 25
        for line in quote_lines:
            draw.text((145, y), line, font=body_font, fill="#547444")
            y += 49
    output = io.BytesIO()
    image.save(output, "PNG", dpi=(150, 150))
    return output.getvalue()
