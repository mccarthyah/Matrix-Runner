#!/usr/bin/env python3
"""Rasterize SIGNAL//18 for Godot and build its reusable SVG reference atlas.

Usage: python3 tools/build_signal_glyphs.py
Requires Pillow. The canonical vector definitions are read from
web/src/signalGlyphs.js; WebGL draws those definitions directly at runtime.
"""
from __future__ import annotations

import json
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "web/src/signalGlyphs.js"
RAIN_DIR = ROOT / "assets/rain"
GLYPH_DIR = ROOT / "assets/glyphs"
ATLAS = ROOT / "docs/signal-glyphs.svg"
SUPERSAMPLE = 4


def definitions() -> tuple[list[dict], list[list[list[float]]]]:
    source = SOURCE.read_text(encoding="utf-8")
    decoder = json.JSONDecoder()

    def read_export(name: str):
        marker = f"export const {name} = "
        start = source.index(marker) + len(marker)
        return decoder.raw_decode(source[start:])[0]

    return read_export("SIGNAL_GLYPHS"), read_export("SIGNAL_FRAME")


def draw_glyph(draw: ImageDraw.ImageDraw, glyph: dict, frame: list,
               x: float, y: float, size: float, color: tuple[int, int, int, int],
               line_width: float) -> None:
    """Draw a centered design cell into a supersampled Pillow canvas."""
    scale = size / 100.0
    left, top = x - size / 2.0, y - size / 2.0

    def point(p: list[float]) -> tuple[float, float]:
        return left + p[0] * scale, top + p[1] * scale

    def trace(points: list, stroke: tuple[int, int, int, int], width: float) -> None:
        draw.line([point(p) for p in points], fill=stroke,
                  width=max(1, round(width * SUPERSAMPLE)), joint="curve")

    framed = (*color[:3], round(color[3] * 0.58))
    for path in frame:
        trace(path, framed, line_width)
    for path in glyph["strokes"]:
        trace(path, color, line_width)
    for dx, dy, radius in glyph["dots"]:
        cx, cy = point([dx, dy])
        r = radius * 0.72 * scale
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=color)


def save_rain(glyphs: list[dict], frame: list) -> None:
    RAIN_DIR.mkdir(parents=True, exist_ok=True)
    palette = [(40, 137, 255), (67, 168, 255), (91, 195, 255), (28, 105, 238)]
    for strip_index in range(18):
        image = Image.new("RGBA", (96 * SUPERSAMPLE, 1024 * SUPERSAMPLE), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        for row in range(12):
            glyph_index = (row * 7 + strip_index * 5) % len(glyphs)
            is_head = row == (strip_index * 7) % 12
            rgb = (200, 239, 255) if is_head else palette[(row + strip_index) % len(palette)]
            alpha = 245 if is_head else max(76, 216 - row * 9)
            draw_glyph(
                draw, glyphs[glyph_index], frame,
                48 * SUPERSAMPLE, (42 + row * 84) * SUPERSAMPLE,
                57 * SUPERSAMPLE, (*rgb, alpha), 3.4 if is_head else 2.7,
            )
        image = image.resize((96, 1024), Image.Resampling.LANCZOS)
        image.save(RAIN_DIR / f"rain_{strip_index:02d}.png", optimize=True)


def save_recovery_glyphs(glyphs: list[dict], frame: list) -> None:
    GLYPH_DIR.mkdir(parents=True, exist_ok=True)
    for old in GLYPH_DIR.glob("signal_*.png"):
        old.unlink()
    for index, glyph in enumerate(glyphs):
        image = Image.new("RGBA", (128 * SUPERSAMPLE, 128 * SUPERSAMPLE), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        draw_glyph(draw, glyph, frame, 64 * SUPERSAMPLE, 64 * SUPERSAMPLE,
                   104 * SUPERSAMPLE, (108, 198, 255, 255), 4.0)
        image = image.resize((128, 128), Image.Resampling.LANCZOS)
        image.save(GLYPH_DIR / f"signal_{index:02d}.png", optimize=True)


def svg_path(points: list) -> str:
    return "M" + " L".join(f"{p[0]:g},{p[1]:g}" for p in points)


def save_atlas(glyphs: list[dict], frame: list) -> None:
    ATLAS.parent.mkdir(parents=True, exist_ok=True)
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="790" viewBox="0 0 1200 790">',
        '<rect width="1200" height="790" fill="#020713"/>',
        '<g font-family="monospace">',
        '<text x="46" y="54" fill="#d5eaff" font-size="25" font-weight="700">SIGNAL//18</text>',
        '<text x="46" y="82" fill="#6f95bd" font-size="12" letter-spacing="2">ORIGINAL VECTOR GLYPH LANGUAGE / MATRIX RUNNER</text>',
    ]
    frame_markup = "".join(f'<path d="{svg_path(path)}"/>' for path in frame)
    for index, glyph in enumerate(glyphs):
        col, row = index % 6, index // 6
        x, y = 45 + col * 193, 126 + row * 190
        parts.append(f'<rect x="{x - 12}" y="{y - 18}" width="142" height="164" rx="3" fill="#061329" stroke="#173b68"/>')
        parts.append(f'<g transform="translate({x} {y}) scale(1.1)" fill="none" stroke="#59baff" stroke-width="2.6" stroke-linecap="square" stroke-linejoin="miter">')
        parts.append(f'<g stroke-opacity=".58">{frame_markup}</g>')
        parts.append("".join(f'<path d="{svg_path(path)}"/>' for path in glyph["strokes"]))
        parts.append("".join(f'<circle cx="{dx}" cy="{dy}" r="{radius * 0.72:g}" fill="#59baff" stroke="none"/>' for dx, dy, radius in glyph["dots"]))
        parts.append('</g>')
        label = f"{index:02d} / {glyph['id'].upper()}"
        parts.append(f'<text x="{x}" y="{y + 132}" fill="#8fb9e8" font-size="11" letter-spacing="1">{escape(label)}</text>')
    parts.extend([
        '<line x1="46" y1="718" x2="1154" y2="718" stroke="#173b68"/>',
        '<text x="46" y="751" fill="#59baff" font-size="12">ELECTRIC BLUE</text>',
        '<text x="245" y="751" fill="#d5eaff" font-size="12">ICE / ACTIVE HEAD</text>',
        '<text x="500" y="751" fill="#b48cff" font-size="12">VIOLET / HAZARD</text>',
        '<text x="746" y="751" fill="#ffd166" font-size="12">AMBER / BOOST + TURN</text>',
        '</g></svg>',
    ])
    ATLAS.write_text("\n".join(parts) + "\n", encoding="utf-8")


def main() -> None:
    glyphs, frame = definitions()
    assert len(glyphs) == 18, "SIGNAL//18 must contain exactly 18 glyphs"
    save_rain(glyphs, frame)
    save_recovery_glyphs(glyphs, frame)
    save_atlas(glyphs, frame)
    print(f"Built {len(glyphs)} original glyphs, 18 rain strips, and {ATLAS.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
