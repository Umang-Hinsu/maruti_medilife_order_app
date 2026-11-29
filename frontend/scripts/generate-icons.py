"""Generate install icons from the approved PNG (requires Pillow)."""
from pathlib import Path
from math import sqrt
from PIL import Image, ImageOps

icons = Path(__file__).resolve().parents[1] / "public" / "icons"
with Image.open(icons / "app-icon.png") as source:
    if source.format not in ("PNG", "JPEG") or min(source.size) < 192:
        raise ValueError("app-icon.png must be a PNG or JPEG image at least 192 pixels on each side")
    logo = source.convert("RGBA")

background = logo.getpixel((0, 0))[:3] if logo.getpixel((0, 0))[3] == 255 else (255, 255, 255)

def render(size, maskable=False):
    side = int(size * 0.8 / sqrt(2)) if maskable else size
    artwork = ImageOps.contain(logo, (side, side), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (size, size), background)
    canvas.paste(artwork, ((size - artwork.width) // 2, (size - artwork.height) // 2), artwork)
    return canvas

for name, size, maskable in [
    ("icon-192.png", 192, False), ("icon-512.png", 512, False),
    ("maskable-192.png", 192, True), ("maskable-512.png", 512, True),
    ("apple-touch-icon.png", 180, False),
]:
    render(size, maskable).save(icons / name)
    print(f"{icons / name} ({size}x{size})")

render(48).save(icons / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
print(f"{icons / 'favicon.ico'} (16x16, 32x32, 48x48)")

