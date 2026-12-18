#!/usr/bin/env python3
"""Export docs/MoteBench-使用介绍.md to a styled Word document (.docx).

Requires python-docx:  pip install python-docx
Usage: python3 scripts/export-docx.py [input.md] [output.docx]
"""
import os
import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent
INPUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "docs" / "MoteBench-使用介绍.md"
OUTPUT = Path(sys.argv[2]) if len(sys.argv) > 2 else INPUT.with_suffix(".docx")
BASE_DIR = INPUT.parent

BODY_FONT = "Calibri"
EA_FONT = "Microsoft YaHei"
MONO_FONT = "Consolas"
C_ACCENT = "C7000B"
C_TEXT = "1F2328"
C_TEXT2 = "34363D"
C_MUTED = "7B7D86"
C_CODE = "A51D13"
C_LINK = "0B57D0"
C_BORDER = "E4E0DC"
C_HEADER_BG = "F8F4F3"
C_ROW_ALT = "FCFBFA"
C_QUOTE_BG = "FDF3F3"
C_CODE_BG = "F7F6F4"
C_CODE_BORDER = "EAE7E4"

PPR_ORDER = [
    "w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr",
    "w:widowControl", "w:numPr", "w:suppressLineNumbers", "w:pBdr", "w:shd",
    "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap", "w:overflowPunct",
    "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN", "w:bidi", "w:adjustRightInd",
    "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents",
    "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
    "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
]
TBLPR_ORDER = [
    "w:tblStyle", "w:tblpPr", "w:tblOverlap", "w:bidiVisual", "w:tblStyleRowBandSize",
    "w:tblStyleColBandSize", "w:tblW", "w:jc", "w:tblCellSpacing", "w:tblInd",
    "w:tblBorders", "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook",
    "w:tblCaption", "w:tblDescription", "w:tblPrChange",
]
TCPR_ORDER = [
    "w:cnfStyle", "w:tcW", "w:gridSpan", "w:hMerge", "w:vMerge", "w:tcBorders",
    "w:shd", "w:noWrap", "w:tcMar", "w:textDirection", "w:tcFitText", "w:vAlign",
    "w:hideMark", "w:headers", "w:cellIns", "w:cellDel", "w:cellMerge", "w:tcPrChange",
]


def insert_ordered(parent, el, order):
    tag = el.tag
    # Convert Clark notation to w:local for lookup.
    name = "w:" + tag.split("}")[-1]
    idx = order.index(name)
    successors = order[idx + 1:]
    parent.insert_element_before(el, *successors)


def set_rfonts(rpr, latin, east):
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    rfonts.set(qn("w:ascii"), latin)
    rfonts.set(qn("w:hAnsi"), latin)
    rfonts.set(qn("w:eastAsia"), east)
    rfonts.set(qn("w:cs"), latin)


def style_fonts(style, latin, east):
    style.font.name = latin
    rpr = style.element.get_or_add_rPr()
    set_rfonts(rpr, latin, east)


def set_run_font(run, *, size=None, bold=None, italic=None, color=None, latin=BODY_FONT, east=EA_FONT):
    run.font.name = latin
    rpr = run._element.get_or_add_rPr()
    set_rfonts(rpr, latin, east)
    if size is not None:
        run.font.size = Pt(size)
    if bold is not None:
        run.font.bold = bold
    if italic is not None:
        run.font.italic = italic
    if color is not None:
        run.font.color.rgb = RGBColor.from_string(color)


def shade_run(run, fill):
    rpr = run._element.get_or_add_rPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    rpr.append(shd)


def shade_paragraph(p, fill):
    ppr = p._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    insert_ordered(ppr, shd, PPR_ORDER)


def border_paragraph(p, *, bottom=None, left=None, top=None, right=None, space=4):
    ppr = p._p.get_or_add_pPr()
    pbdr = OxmlElement("w:pBdr")
    for side, spec in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        if not spec:
            continue
        color, sz = spec
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), str(sz))
        el.set(qn("w:space"), str(space))
        el.set(qn("w:color"), color)
        pbdr.append(el)
    insert_ordered(ppr, pbdr, PPR_ORDER)


def shade_cell(cell, fill):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill)
    insert_ordered(tcpr, shd, TCPR_ORDER)


def set_cell_margins(cell, top=60, bottom=60, left=100, right=100):
    tcpr = cell._tc.get_or_add_tcPr()
    mar = OxmlElement("w:tcMar")
    for side, val in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:w"), str(val))
        el.set(qn("w:type"), "dxa")
        mar.append(el)
    insert_ordered(tcpr, mar, TCPR_ORDER)


def set_table_borders(table, color=C_BORDER, sz=4):
    tblpr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), str(sz))
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), color)
        borders.append(el)
    insert_ordered(tblpr, borders, TBLPR_ORDER)


def mark_header_row(row):
    trpr = row._tr.get_or_add_trPr()
    header = OxmlElement("w:tblHeader")
    header.set(qn("w:val"), "true")
    trpr.append(header)


def slugify(text):
    text = text.lower()
    text = re.sub(r"[^\w\s-]", "", text)
    return re.sub(r"\s+", "-", text.strip())


def plain_text(md):
    s = re.sub(r"`+([^`]*)`+", r"\1", md)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = s.replace("**", "")
    return s


INLINE_RE_LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")


def parse_inline(text, base=None):
    base = dict(base or {})
    segs = []
    buf = []

    def flush():
        if buf:
            segs.append(("".join(buf), dict(base)))
            buf.clear()

    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if ch == "`":
            j = i
            while j < n and text[j] == "`":
                j += 1
            ticks = text[i:j]
            close = text.find(ticks, j)
            if close != -1:
                flush()
                code = text[j:close]
                if len(code) >= 2 and code.startswith(" ") and code.endswith(" ") and code.strip():
                    code = code[1:-1]
                st = dict(base)
                st["code"] = True
                segs.append((code, st))
                i = close + len(ticks)
                continue
        if text.startswith("**", i):
            close = text.find("**", i + 2)
            if close != -1:
                flush()
                st = dict(base)
                st["bold"] = True
                segs.extend(parse_inline(text[i + 2:close], st))
                i = close + 2
                continue
        if ch == "[":
            m = INLINE_RE_LINK.match(text, i)
            if m:
                flush()
                label, url = m.group(1), m.group(2)
                st = dict(base)
                if url.startswith("#"):
                    st["anchor"] = url[1:]
                else:
                    st["href"] = url
                segs.extend(parse_inline(label, st))
                i = m.end()
                continue
        buf.append(ch)
        i += 1
    flush()
    return segs


class Exporter:
    def __init__(self):
        self.doc = Document()
        self.bm_id = 100
        self.bookmarks = {}
        self.heading_count = 0
        self.images = 0
        self._setup()

    def _setup(self):
        sec = self.doc.sections[0]
        sec.page_width = Cm(21.0)
        sec.page_height = Cm(29.7)
        sec.left_margin = sec.right_margin = Cm(1.9)
        sec.top_margin = Cm(2.0)
        sec.bottom_margin = Cm(1.8)
        sec.header_distance = Cm(1.0)
        sec.footer_distance = Cm(0.9)

        normal = self.doc.styles["Normal"]
        style_fonts(normal, BODY_FONT, EA_FONT)
        normal.font.size = Pt(10.5)
        normal.font.color.rgb = RGBColor.from_string(C_TEXT2)
        normal.paragraph_format.line_spacing = 1.45
        normal.paragraph_format.space_after = Pt(5)
        normal.paragraph_format.space_before = Pt(0)

        specs = {
            "Heading 1": (24, True, C_TEXT, 0, 12),
            "Heading 2": (16, True, C_TEXT, 22, 8),
            "Heading 3": (12.5, True, C_ACCENT, 14, 4),
        }
        for name, (size, bold, color, before, after) in specs.items():
            st = self.doc.styles[name]
            style_fonts(st, BODY_FONT, EA_FONT)
            st.font.size = Pt(size)
            st.font.bold = bold
            st.font.color.rgb = RGBColor.from_string(color)
            st.paragraph_format.space_before = Pt(before)
            st.paragraph_format.space_after = Pt(after)
            st.paragraph_format.line_spacing = 1.3
            st.paragraph_format.keep_with_next = True
            # Clear any theme color attributes left by the default template.
            for color_el in st.element.findall(".//" + qn("w:color")):
                for attr in ("themeColor", "themeShade", "themeTint"):
                    if color_el.get(qn("w:" + attr)) is not None:
                        del color_el.attrib[qn("w:" + attr)]

        self._add_footer()
        self.doc.core_properties.title = "MoteBench 使用介绍"
        self.doc.core_properties.subject = "MoteBench 使用介绍"

    def _add_footer(self):
        footer = self.doc.sections[0].footer
        p = footer.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = p.add_run("MoteBench 使用介绍  ·  ")
        set_run_font(run, size=8.5, color=C_MUTED)
        fld = OxmlElement("w:fldSimple")
        fld.set(qn("w:instr"), "PAGE")
        r = OxmlElement("w:r")
        rpr = OxmlElement("w:rPr")
        sz = OxmlElement("w:sz")
        sz.set(qn("w:val"), "17")
        rpr.append(sz)
        color = OxmlElement("w:color")
        color.set(qn("w:val"), C_MUTED)
        rpr.append(color)
        r.append(rpr)
        t = OxmlElement("w:t")
        t.text = "1"
        r.append(t)
        fld.append(r)
        p._p.append(fld)

    def _bookmark_name(self, slug):
        if slug not in self.bookmarks:
            safe = re.sub(r"[^A-Za-z0-9_]", "_", slug)[:32] or "section"
            self.bookmarks[slug] = f"bm_{len(self.bookmarks) + 1}_{safe}"
        return self.bookmarks[slug]

    def add_bookmark(self, paragraph, slug):
        name = self._bookmark_name(slug)
        start = OxmlElement("w:bookmarkStart")
        start.set(qn("w:id"), str(self.bm_id))
        start.set(qn("w:name"), name)
        end = OxmlElement("w:bookmarkEnd")
        end.set(qn("w:id"), str(self.bm_id))
        self.bm_id += 1
        p = paragraph._p
        ppr = p.pPr
        if ppr is not None:
            ppr.addnext(start)
        else:
            p.insert(0, start)
        p.append(end)

    def add_link(self, paragraph, text, *, url=None, anchor=None, size=10.5, bold=False):
        hl = OxmlElement("w:hyperlink")
        if url:
            r_id = paragraph.part.relate_to(url, RT.HYPERLINK, is_external=True)
            hl.set(qn("r:id"), r_id)
        if anchor:
            bm = self._bookmark_name(anchor)
            hl.set(qn("w:anchor"), bm)
        run = paragraph.add_run(text)
        set_run_font(run, size=size, bold=bold or None, color=(C_ACCENT if anchor else C_LINK))
        run.font.underline = True
        run._r.addprevious(hl)
        hl.append(run._r)

    def add_inline(self, paragraph, text, *, size=10.5, color=C_TEXT2, base_bold=False, code_size=None):
        for chunk, st in parse_inline(text, {"bold": base_bold}):
            if not chunk:
                continue
            bold = bool(st.get("bold"))
            if st.get("code"):
                run = paragraph.add_run(chunk)
                set_run_font(run, size=code_size if code_size is not None else max(size - 0.8, 8), bold=bold or None, color=C_CODE, latin=MONO_FONT, east=EA_FONT)
                shade_run(run, "F4F1EF")
            elif st.get("anchor") is not None:
                self.add_link(paragraph, chunk, anchor=st["anchor"], size=size, bold=bold)
            elif st.get("href"):
                self.add_link(paragraph, chunk, url=st["href"], size=size, bold=bold)
            else:
                run = paragraph.add_run(chunk)
                set_run_font(run, size=size, bold=bold or None, color=(C_TEXT if bold else color))

    def heading(self, level, text):
        style = f"Heading {min(level, 3)}"
        p = self.doc.add_paragraph(style=style)
        if level == 1:
            p.paragraph_format.space_after = Pt(14)
            border_paragraph(p, bottom=(C_ACCENT, 18), space=8)
        elif level == 2:
            border_paragraph(p, bottom=("E7E4E2", 6), space=4)
        sizes = {1: 24, 2: 16, 3: 12.5}
        colors = {1: C_TEXT, 2: C_TEXT, 3: C_ACCENT}
        size = sizes.get(level, 12.5)
        self.add_inline(p, text, size=size, color=colors.get(level, C_TEXT), base_bold=True, code_size=size - 1.5)
        slug = slugify(plain_text(text))
        self.add_bookmark(p, slug)
        return p

    def paragraph(self, text):
        p = self.doc.add_paragraph()
        self.add_inline(p, text)
        return p

    def blockquote(self, lines):
        for idx, line in enumerate(lines):
            p = self.doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.35)
            p.paragraph_format.right_indent = Cm(0.2)
            p.paragraph_format.space_before = Pt(6 if idx == 0 else 1)
            p.paragraph_format.space_after = Pt(8 if idx == len(lines) - 1 else 1)
            p.paragraph_format.line_spacing = 1.45
            shade_paragraph(p, C_QUOTE_BG)
            border_paragraph(p, left=(C_ACCENT, 18), space=8)
            self.add_inline(p, line, size=10.5, color="4B4D55")

    def list_item(self, marker, text, level=1):
        p = self.doc.add_paragraph()
        if level >= 2:
            p.paragraph_format.left_indent = Cm(1.55)
            p.paragraph_format.first_line_indent = Cm(-0.42)
        else:
            p.paragraph_format.left_indent = Cm(0.82)
            p.paragraph_format.first_line_indent = Cm(-0.52)
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(2.5)
        p.paragraph_format.line_spacing = 1.45
        run = p.add_run(marker + " ")
        set_run_font(run, size=10.5, bold=(marker.endswith(".") and marker[:-1].isdigit()) or None, color=(C_ACCENT if level == 1 else C_MUTED))
        self.add_inline(p, text)

    def code_block(self, lines):
        p = self.doc.add_paragraph()
        p.paragraph_format.left_indent = Cm(0.1)
        p.paragraph_format.right_indent = Cm(0.1)
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.space_after = Pt(10)
        p.paragraph_format.line_spacing = 1.15
        p.paragraph_format.keep_together = True
        shade_paragraph(p, C_CODE_BG)
        border_paragraph(p, top=(C_CODE_BORDER, 4), left=(C_CODE_BORDER, 4), bottom=(C_CODE_BORDER, 4), right=(C_CODE_BORDER, 4), space=6)
        for i, line in enumerate(lines):
            run = p.add_run(line if line else " ")
            set_run_font(run, size=8.5, color="33343B", latin=MONO_FONT, east=EA_FONT)
            if i < len(lines) - 1:
                run.add_break()

    def table(self, rows):
        ncols = max(len(r) for r in rows)
        table = self.doc.add_table(rows=len(rows), cols=ncols)
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        table.autofit = True
        set_table_borders(table)
        for r_idx, row in enumerate(rows):
            if r_idx == 0:
                mark_header_row(table.rows[0])
            for c_idx in range(ncols):
                cell = table.cell(r_idx, c_idx)
                text = row[c_idx] if c_idx < len(row) else ""
                p = cell.paragraphs[0]
                p.paragraph_format.space_before = Pt(1)
                p.paragraph_format.space_after = Pt(1)
                p.paragraph_format.line_spacing = 1.35
                self.add_inline(p, text, size=9.5, color=(C_TEXT if r_idx == 0 else C_TEXT2), base_bold=(r_idx == 0), code_size=9)
                set_cell_margins(cell)
                if r_idx == 0:
                    shade_cell(cell, C_HEADER_BG)
                elif r_idx % 2 == 0:
                    shade_cell(cell, C_ROW_ALT)
        spacer = self.doc.add_paragraph()
        spacer.paragraph_format.space_after = Pt(2)
        spacer.paragraph_format.space_before = Pt(0)
        spacer.paragraph_format.line_spacing = 0.6

    def image(self, alt, href):
        path = (BASE_DIR / href).resolve()
        if not path.exists():
            print(f"warning: image not found: {href}", file=sys.stderr)
            self.paragraph(f"[图片: {alt}]")
            return
        p = self.doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(8)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.keep_with_next = True
        run = p.add_run()
        run.add_picture(str(path), width=Cm(15.2))
        self.images += 1
        if alt.strip():
            cap = self.doc.add_paragraph()
            cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
            cap.paragraph_format.space_before = Pt(0)
            cap.paragraph_format.space_after = Pt(12)
            cr = cap.add_run(alt.strip())
            set_run_font(cr, size=9, color=C_MUTED)

    def hr(self):
        p = self.doc.add_paragraph()
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 0.5
        border_paragraph(p, bottom=("E7E4E2", 6), space=1)

    def export(self, markdown):
        lines = markdown.splitlines()
        i, n = 0, len(lines)
        while i < n:
            line = lines[i]
            stripped = line.strip()
            if not stripped:
                i += 1
                continue
            if stripped.startswith("```"):
                i += 1
                block = []
                while i < n and not lines[i].strip().startswith("```"):
                    block.append(lines[i].rstrip("\n"))
                    i += 1
                i += 1
                self.code_block(block)
                continue
            m = re.match(r"^(#{1,4})\s+(.*)$", stripped)
            if m:
                self.heading(len(m.group(1)), m.group(2).strip())
                i += 1
                continue
            if re.match(r"^-{3,}\s*$", stripped):
                self.hr()
                i += 1
                continue
            m = re.match(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$", stripped)
            if m:
                self.image(m.group(1), m.group(2))
                i += 1
                continue
            if stripped.startswith(">"):
                quotes = []
                while i < n and lines[i].strip().startswith(">"):
                    content = lines[i].strip()[1:]
                    if content.startswith(" "):
                        content = content[1:]
                    quotes.append(content)
                    i += 1
                self.blockquote([q for q in quotes if q.strip()])
                continue
            if stripped.startswith("|") and i + 1 < n and re.match(r"^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$", lines[i + 1].strip()):
                rows = []

                def split_row(raw):
                    s = raw.strip()
                    if s.startswith("|"):
                        s = s[1:]
                    if s.endswith("|"):
                        s = s[:-1]
                    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]

                rows.append(split_row(lines[i]))
                i += 2
                while i < n and lines[i].strip().startswith("|"):
                    rows.append(split_row(lines[i]))
                    i += 1
                self.table(rows)
                continue
            m = re.match(r"^(\s*)[-*]\s+(.*)$", line)
            if m:
                level = 2 if len(m.group(1)) >= 2 else 1
                self.list_item("–" if level >= 2 else "•", m.group(2).strip(), level)
                i += 1
                continue
            m = re.match(r"^(\s*)(\d+)\.\s+(.*)$", line)
            if m:
                level = 2 if len(m.group(1)) >= 2 else 1
                self.list_item(f"{m.group(2)}.", m.group(3).strip(), level)
                i += 1
                continue
            # Plain paragraph: join consecutive text lines until a block starts.
            para = [stripped]
            i += 1
            while i < n:
                nxt = lines[i]
                ns = nxt.strip()
                if not ns:
                    break
                if (
                    ns.startswith(("```", "#", ">", "|", "!["))
                    or re.match(r"^-{3,}\s*$", ns)
                    or re.match(r"^[-*]\s+", ns)
                    or re.match(r"^\d+\.\s+", ns)
                ):
                    break
                para.append(ns)
                i += 1
            text = ""
            for part in para:
                if not text:
                    text = part
                elif re.search(r"[　-〿一-鿿＀-￯]$", text) or re.match(r"^[　-〿一-鿿＀-￯]", part):
                    text += part
                else:
                    text += " " + part
            self.paragraph(text)

    def save(self, output):
        output.parent.mkdir(parents=True, exist_ok=True)
        self.doc.save(str(output))


def main():
    markdown = INPUT.read_text(encoding="utf-8")
    exp = Exporter()
    exp.export(markdown)
    exp.save(OUTPUT)
    size_kb = OUTPUT.stat().st_size / 1024
    print(f"wrote {OUTPUT} ({size_kb:.0f} KB, {exp.images} images, {len(exp.bookmarks)} bookmarks)")


if __name__ == "__main__":
    main()
