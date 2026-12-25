#!/usr/bin/env python3
"""src/ と vendor/ を1枚の HTML（velo-ride-lab.html）にまとめる。 使い方: python3 build.py"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
read = lambda p: (ROOT / p).read_text(encoding="utf-8")
css = re.sub(r"url\(images/[^)]*\)", "none", read("vendor/leaflet.css")) + read("src/style.css")
js = "/* Leaflet 1.9.4 (BSD-2-Clause)\n" + read("vendor/leaflet-LICENSE.txt") + "*/\n" + read("vendor/leaflet.js").split("//# sourceMappingURL")[0]
js += "\n" + "\n".join(read(f"src/{n}.js") for n in ("parse", "analyze", "wind", "store", "sample", "map", "app"))
assert "</script" not in js.lower()
out = ROOT / "velo-ride-lab.html"
out.write_text(read("src/page.html").replace("__CSS__", css).replace("__JS__", js), encoding="utf-8")
print(out, out.stat().st_size // 1024, "KB")
