"""Génère claude-bar.woff et déclare ses icônes dans package.json.

Usage : python tools/build_font.py   (nécessite fontTools)

Un glyphe = une case de barre, nommée claudebar-<remplissage 0-4><n|l|r> :
n = sans trait « maintenant », l = trait à gauche, r = trait à droite.
"""
import json
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

ROOT = Path(__file__).resolve().parent.parent
PX = 100  # VS Code affiche les icônes à 16 px : 1600 unités par cadratin.
CELL = 8 * PX
CENTER = 7 * PX  # aligné sur le milieu du texte voisin
FILL_STEPS = 4
OVERLAP = 10  # déborde sur la case suivante pour éviter une couture visible
TRACK_HEIGHT = 2 * PX
FILL_HEIGHT = 6 * PX
MARKER_HEIGHT = 12 * PX
MARKER_WIDTH = 2 * PX
MARKER_GAP = 1 * PX
MARKER_X = {"n": None, "l": 1 * PX, "r": 5 * PX}


def rect(pen, x0, x1, height):
    if x1 <= x0:
        return
    y0, y1 = CENTER - height // 2, CENTER + height // 2
    pen.moveTo((x0, y0))
    pen.lineTo((x0, y1))
    pen.lineTo((x1, y1))
    pen.lineTo((x1, y0))
    pen.closePath()


def draw_cell(fill, side):
    pen = TTGlyphPen(None)
    split = CELL * fill // FILL_STEPS
    end = CELL + OVERLAP
    segments = [(0, end if fill == FILL_STEPS else split, FILL_HEIGHT)]
    if fill < FILL_STEPS:
        segments.append((split, end, TRACK_HEIGHT))

    marker = MARKER_X[side]
    for x0, x1, height in segments:
        if marker is None:
            rect(pen, x0, x1, height)
        else:
            rect(pen, x0, min(x1, marker - MARKER_GAP), height)
            rect(pen, max(x0, marker + MARKER_WIDTH + MARKER_GAP), x1, height)
    if marker is not None:
        rect(pen, marker, marker + MARKER_WIDTH, MARKER_HEIGHT)
    return pen.glyph()


glyphs = {".notdef": TTGlyphPen(None).glyph()}
cmap = {}
icons = {}
for fill in range(FILL_STEPS + 1):
    for side in MARKER_X:
        name = f"claudebar-{fill}{side}"
        code = 0xE000 + len(cmap)
        glyphs[name] = draw_cell(fill, side)
        cmap[code] = name
        icons[name] = {
            "description": "Case de jauge Claude Usage",
            "default": {"fontPath": "./claude-bar.woff", "fontCharacter": f"\\{code:X}"},
        }

font = FontBuilder(16 * PX, isTTF=True)
font.setupGlyphOrder(list(glyphs))
font.setupCharacterMap(cmap)
font.setupGlyf(glyphs)
glyf = font.font["glyf"]
font.setupHorizontalMetrics({name: (CELL, getattr(glyf[name], "xMin", 0)) for name in glyphs})
font.setupHorizontalHeader(ascent=16 * PX, descent=0)
font.setupNameTable({"familyName": "claude-bar", "styleName": "Regular"})
font.setupOS2(sTypoAscender=16 * PX, sTypoDescender=0, sTypoLineGap=0, usWinAscent=16 * PX, usWinDescent=0)
font.setupPost()
font.font.flavor = "woff"
font.save(ROOT / "claude-bar.woff")

manifest_path = ROOT / "package.json"
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
manifest["contributes"]["icons"] = icons
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
print(f"{len(icons)} icônes générées")
