"""Службова записка на додатковий час: файл .docx за зразком цеху, без сторонніх бібліотек."""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass
from datetime import date, time
from xml.sax.saxutils import escape

DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
_COLUMNS = (567, 4253, 2410, 3119)
_HEADERS = ("№", "ПІБ", "Професія", "Вид роботи")

_CONTENT_TYPES = f"""{_XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="{DOCX_TYPE}.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"""
_RELS = f"""{_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""
_DOCUMENT_RELS = f"""{_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""
_STYLES = f"""{_XML}<w:styles xmlns:w="{_W}"><w:docDefaults><w:rPrDefault><w:rPr>
<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>
<w:sz w:val="28"/><w:szCs w:val="28"/><w:lang w:val="uk-UA"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>
</w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>"""


@dataclass(frozen=True)
class MemoRow:
    name: str
    profession: str
    work: str


def _run(text: str, bold: bool = False) -> str:
    # У XML не можна керівних символів, навіть екранованих.
    clean = "".join(char for char in text if char.isprintable())
    style = "<w:rPr><w:b/></w:rPr>" if bold else ""
    return f'<w:r>{style}<w:t xml:space="preserve">{escape(clean)}</w:t></w:r>'


def _paragraph(content: str = "", properties: str = "") -> str:
    return f"<w:p><w:pPr>{properties}</w:pPr>{content}</w:p>"


def _cell(text: str, width: int, *, header: bool = False, center: bool = False) -> str:
    fill = '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>' if header else ""
    align = '<w:jc w:val="center"/>' if header or center else ""
    return (
        f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>{fill}<w:vAlign w:val="center"/></w:tcPr>'
        f"{_paragraph(_run(text, header), align)}</w:tc>"
    )


def _table(people: list[MemoRow]) -> str:
    borders = "".join(
        f'<w:{side} w:val="single" w:sz="{size}" w:space="0" w:color="auto"/>'
        for side, size in (
            ("top", 18), ("left", 18), ("bottom", 18), ("right", 18), ("insideH", 4), ("insideV", 4),
        )
    )
    grid = "".join(f'<w:gridCol w:w="{width}"/>' for width in _COLUMNS)
    header = "".join(
        _cell(text, width, header=True) for text, width in zip(_HEADERS, _COLUMNS, strict=True)
    )
    rows = [f"<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>{header}</w:tr>"]
    for number, person in enumerate(people, start=1):
        values = (str(number), person.name, person.profession, person.work)
        cells = "".join(
            _cell(text, width, center=index == 0)
            for index, (text, width) in enumerate(zip(values, _COLUMNS, strict=True))
        )
        rows.append(f"<w:tr><w:trPr><w:cantSplit/></w:trPr>{cells}</w:tr>")
    return (
        f'<w:tbl><w:tblPr><w:tblW w:w="{sum(_COLUMNS)}" w:type="dxa"/><w:tblInd w:w="-874" w:type="dxa"/>'
        f'<w:tblBorders>{borders}</w:tblBorders><w:tblLayout w:type="fixed"/>'
        '<w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>'
        f"<w:tblGrid>{grid}</w:tblGrid>{''.join(rows)}</w:tbl>"
    )


def memo_docx(
    *,
    addressee: list[str],
    memo_date: date,
    work_date: date,
    start: time,
    end: time,
    people: list[MemoRow],
    signer_position: str,
    signer_name: str,
) -> bytes:
    request = (
        f"Прошу погодити роботу працівників МЦ {work_date:%d.%m.%Y}р"
        f" з {start:%H-%M} до {end:%H-%M}"
    )
    body = [
        *(_paragraph(_run(line), '<w:ind w:firstLine="5670"/>') for line in addressee),
        _paragraph(),
        _paragraph(
            _run(f"Службова записка МЦ від {memo_date:%d.%m.%Y}р", bold=True),
            '<w:jc w:val="center"/>',
        ),
        _paragraph(),
        _paragraph(_run(request), '<w:ind w:firstLine="567"/>'),
        _paragraph(),
        _table(people),
        _paragraph(),
        _paragraph(),
        _paragraph(
            f"{_run(signer_position)}<w:r><w:tab/></w:r>{_run(signer_name)}",
            '<w:keepLines/><w:tabs><w:tab w:val="right" w:pos="9355"/></w:tabs>',
        ),
    ]
    document = (
        f'{_XML}<w:document xmlns:w="{_W}"><w:body>{"".join(body)}'
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701"'
        ' w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>'
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", _CONTENT_TYPES)
        archive.writestr("_rels/.rels", _RELS)
        archive.writestr("word/document.xml", document)
        archive.writestr("word/_rels/document.xml.rels", _DOCUMENT_RELS)
        archive.writestr("word/styles.xml", _STYLES)
    return buffer.getvalue()
