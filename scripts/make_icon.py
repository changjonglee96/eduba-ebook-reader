"""Regenerate the macOS iconset from the canonical Eduba Reader artwork.

Requires macOS `sips` and `iconutil`; no third-party Python packages are needed.
"""
from pathlib import Path
import subprocess
import argparse
import shutil

ROOT = Path(__file__).resolve().parent.parent
# Canonical shipped canvas, including its existing padding and shadow.
SOURCE = ROOT / "assets" / "Eduba-Reader-App-Icon-1024.png"
parser = argparse.ArgumentParser()
parser.add_argument("--output", type=Path, default=ROOT / "assets")
output_root = parser.parse_args().output
output_root.mkdir(parents=True, exist_ok=True)
ICONSET = output_root / "Folio.iconset"
ICNS = output_root / "Folio.icns"

if not SOURCE.is_file():
    raise SystemExit(f"Missing icon artwork: {SOURCE}")

ICONSET.mkdir(parents=True, exist_ok=True)
for size in (16, 32, 128, 256, 512):
    for pixels, suffix in ((size, ""), (size * 2, "@2x")):
        output = ICONSET / f"icon_{size}x{size}{suffix}.png"
        if pixels == 1024:
            shutil.copyfile(SOURCE, output)
            continue
        subprocess.run(
            ["sips", "-z", str(pixels), str(pixels), str(SOURCE), "--out", str(output)],
            check=True,
            stdout=subprocess.DEVNULL,
        )

subprocess.run(["iconutil", "-c", "icns", str(ICONSET), "-o", str(ICNS)], check=True)
print(f"Generated {ICNS}")
