"""Generate docs/demo.gif from the recorded terminal transcript in docs/demo-transcript.txt.

Usage:  python scripts/demo_gif.py   (needs Pillow: pip install pillow)

The transcript is real output already shown in the README. Lines that start
with "$ " are typed out as commands; the rest appear as their output.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "docs" / "demo-transcript.txt"
TARGET = ROOT / "docs" / "demo.gif"

SIZE, MARGIN, LINE_H = 14, 20, 20
BG, FG, PROMPT, DIM = (24, 26, 33), (230, 232, 238), (126, 211, 133), (150, 156, 170)
RED, GREEN, YELLOW = (240, 113, 120), (126, 211, 133), (229, 192, 123)
FONTS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/Library/Fonts/Menlo.ttc",
    "C:/Windows/Fonts/consola.ttf",
]


def load_font() -> ImageFont.FreeTypeFont:
    for path in FONTS:
        if Path(path).exists():
            return ImageFont.truetype(path, SIZE)
    return ImageFont.load_default()


def colour(line: str) -> tuple[int, int, int]:
    text = line.strip()
    if text.startswith(("✗", "FAIL", "BLOCKED")) or " FAIL" in text[:16]:
        return RED
    if text.startswith(("✓", "PASS", "OK")) or text.startswith("Verdict"):
        return GREEN
    if text.startswith(("──", "Result", "Note", "Excluded")):
        return YELLOW
    return FG


def frame(lines: list[str], font, width: int, height: int, cursor: bool) -> Image.Image:
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        draw.ellipse((MARGIN + i * 22, 12, MARGIN + i * 22 + 12, 24), fill=c)
    rows = (height - 50) // LINE_H
    visible = lines[-rows:]
    y = 42
    for text in visible:
        if text.startswith("$ "):
            draw.text((MARGIN, y), "$", font=font, fill=PROMPT)
            draw.text((MARGIN + 18, y), text[2:], font=font, fill=FG)
        else:
            draw.text((MARGIN, y), text, font=font, fill=colour(text))
        y += LINE_H
    if cursor and visible:
        last = visible[-1]
        x = MARGIN + (font.getlength(last[2:]) + 18 if last.startswith("$ ") else 0)
        draw.rectangle((x + 2, y - LINE_H + 3, x + 10, y - 3), fill=DIM)
    return img


def main() -> None:
    transcript = SOURCE.read_text(encoding="utf-8").rstrip("\n").splitlines()
    font = load_font()
    longest = max(font.getlength(line) for line in transcript)
    width = int(min(max(longest + 2 * MARGIN, 720), 1400))
    height = int(min(max(len(transcript) + 3, 12) * LINE_H + 50, 760))

    frames: list[Image.Image] = []
    durations: list[int] = []
    screen: list[str] = []

    def add(cursor: bool, ms: int) -> None:
        frames.append(frame(screen, font, width, height, cursor))
        durations.append(ms)

    for line in transcript:
        if line.startswith("$ "):
            screen.append("$ ")
            add(True, 500)
            command = line[2:]
            step = max(2, len(command) // 30)
            for i in range(step, len(command) + 1, step):
                screen[-1] = "$ " + command[:i]
                add(True, 40)
            screen[-1] = line
            add(True, 400)
        else:
            screen.append(line)
            add(False, 90)
    durations[-1] = 4000

    TARGET.parent.mkdir(exist_ok=True)
    palette = [f.quantize(colors=32, method=Image.Quantize.MEDIANCUT) for f in frames]
    palette[0].save(TARGET, save_all=True, append_images=palette[1:], duration=durations, loop=0, optimize=True)
    print(f"{TARGET} ({TARGET.stat().st_size // 1024} KB, {len(frames)} frames)")


if __name__ == "__main__":
    main()
