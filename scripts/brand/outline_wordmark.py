"""브랜드 SVG 의 <text> 를 Geist Mono 외곽선 <path> 로 바꾼다.

<img> 로 불러온 SVG 는 페이지 웹폰트를 쓰지 못해 방문자 기기의 고정폭 글꼴로
대신 그려진다(261218). 글자를 도형으로 박아 어느 기기에서나 같게 보이게 한다.

사용: python3 scripts/brand/outline_wordmark.py <원본.svg> <결과.svg>
원본은 <text> 가 남아 있는 편집용 판(public/brand/src/)을 쓴다.
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

SVG_NS = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG_NS)
FONT_DIR = Path(__file__).resolve().parents[2] / "public" / "fonts"
STYLE_ATTRS = ("fill", "opacity", "stroke", "stroke-width", "paint-order")


def load_font(weight: str) -> TTFont:
    return TTFont(FONT_DIR / f"GeistMono-{weight}.ttf")


def runs_of(text_el):
    """(글자, 스타일 dict) 묶음 목록. text 자신의 스타일을 tspan 이 덮는다."""
    base = {k: text_el.get(k) for k in STYLE_ATTRS if text_el.get(k) is not None}
    out = []
    if text_el.text:
        out.append((text_el.text, dict(base)))
    for child in text_el:
        style = dict(base)
        style.update({k: child.get(k) for k in STYLE_ATTRS if child.get(k) is not None})
        if child.text:
            out.append((child.text, style))
        if child.tail:
            out.append((child.tail, dict(base)))
    # SVG 기본 공백 처리(xml:space=default): 줄바꿈 삭제, 탭→공백, 연속 공백 하나로, 앞뒤 공백 삭제
    out = [(re.sub(r" +", " ", c.replace("\n", "").replace("\r", "").replace("\t", " ")), s) for c, s in out]
    if out:
        out[0] = (out[0][0].lstrip(), out[0][1])
        out[-1] = (out[-1][0].rstrip(), out[-1][1])
    return [(c, s) for c, s in out if c]


def outline_text(text_el):
    weight = text_el.get("font-weight", "400")
    font = load_font(weight)
    cmap = font.getBestCmap()
    gset = font.getGlyphSet()
    upem = font["head"].unitsPerEm
    size = float(text_el.get("font-size"))
    spacing = float(text_el.get("letter-spacing", "0"))
    scale = size / upem
    x0, y0 = float(text_el.get("x")), float(text_el.get("y"))

    runs = runs_of(text_el)
    total = 0.0
    for chars, _ in runs:
        for ch in chars:
            total += gset[cmap[ord(ch)]].width * scale + spacing
    total -= spacing
    anchor = text_el.get("text-anchor", "start")
    x = x0 - (total / 2 if anchor == "middle" else total if anchor == "end" else 0)

    group = ET.Element(f"{{{SVG_NS}}}g", {"aria-hidden": "true"})
    for chars, style in runs:
        pen = SVGPathPen(gset)
        for ch in chars:
            gname = cmap[ord(ch)]
            tpen = TransformPen(pen, (scale, 0, 0, -scale, x, y0))
            gset[gname].draw(tpen)
            x += gset[gname].width * scale + spacing
        d = pen.getCommands()
        if not d:
            continue
        attrs = {"d": re.sub(r"(\d+\.\d{2})\d+", r"\1", d)}
        attrs.update(style)
        ET.SubElement(group, f"{{{SVG_NS}}}path", attrs)
    return group


def main(src: str, dst: str) -> None:
    tree = ET.parse(src)
    root = tree.getroot()
    for parent in root.iter():
        for i, child in enumerate(list(parent)):
            if child.tag == f"{{{SVG_NS}}}text":
                parent.remove(child)
                parent.insert(i, outline_text(child))
    tree.write(dst, encoding="UTF-8", xml_declaration=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
