#!/usr/bin/env python3
"""「サンプルを見る」のデータ（src/sample.js）を作る。
使い方: python3 tools/make_sample.py RIDE_CSV WIND_GRID_JSON TITLE
RIDE_CSV は ride-wind の data/<日付>/ride.csv（発着点の周辺を除いた公開済みのもの）を使うこと。"""
import calendar, csv, json, sys, time
from pathlib import Path
import math

ride, grid, title = sys.argv[1:4]
lines = Path(ride).read_text(encoding="utf-8").splitlines()
t0 = int(lines[0].split("=")[1])
rows = [r for r in csv.DictReader(lines[1:]) if r["lat"] and r["lon"]]


def delta(key, scale, add=0):
    """整数にして前の値との差で持つ（小さくするため）"""
    out, prev = [], 0
    for r in rows:
        v = round(float(r[key] or 0) * scale) + add
        out.append(v - prev); prev = v
    return out


d = json.loads(Path(grid).read_text(encoding="utf-8"))
lats = sorted({x["latitude"] for x in d}); lons = sorted({x["longitude"] for x in d})
at = {(x["latitude"], x["longitude"]): x["hourly"] for x in d}
off = d[0]["utc_offset_seconds"]
times = [calendar.timegm(time.strptime(t, "%Y-%m-%dT%H:%M")) - off for t in d[0]["hourly"]["time"]]
U, V = [], []
for k in range(len(times)):
    for a in lats:
        for o in lons:
            h = at[a, o]; s = h["wind_speed_10m"][k]; w = math.radians(h["wind_direction_10m"][k])
            U.append(round(-s * math.sin(w) * 100)); V.append(round(-s * math.cos(w) * 100))
out = {"title": title, "off": off, "t": delta("t_sec", 1, t0), "lat": delta("lat", 1e5), "lon": delta("lon", 1e5), "dist": delta("dist_m", 1),
       "spd": delta("speed_ms", 100), "alt": delta("alt_m", 10), "cad": delta("cadence", 1),
       "wind": {"lats": lats, "lons": lons, "times": times, "U": U, "V": V, "src": "気象庁MSM 約5km格子"}}
p = Path(__file__).resolve().parent.parent / "src/sample.js"
p.write_text("// 「サンプルを見る」のライド（tools/make_sample.py で作成。発着点の周辺は除いてある）\nconst SAMPLE = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
print(p, p.stat().st_size // 1024, "KB", len(rows), "points")
