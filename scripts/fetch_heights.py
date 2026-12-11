"""Add estimated building heights from 3D-GloBFP to overture.json.

3D-GloBFP (Che et al. 2024, Earth Syst. Sci. Data 16, 5357-5374; CC BY 4.0) estimates a
height for every building footprint in the world (as of 2020) from satellite data. It is
free, with no account. One grid tile covers Rajkot:
  https://zenodo.org/records/15487006  ->  figshare PART VII  ->  1807_70.0_21.25_71.25_22.5_IN.zip

Each Overture building takes the area-weighted height of the 3D-GloBFP footprints whose
centres lie inside it, or else the nearest one within 6 m. Buildings that already have a
height (from OpenStreetMap) keep it.

Run (downloads the 210 MB tile into scripts/cache once):
  python3 -m venv .venv && .venv/bin/pip install pyshp numpy
  .venv/bin/python scripts/fetch_heights.py
Run it again after scripts/fetch_overture.py, which rewrites overture.json.
"""
import json
import math
import os
import urllib.request
import zipfile

import numpy as np
import shapefile

BBOX = dict(south=22.255, west=70.72, north=22.345, east=70.865)  # keep in sync with fetch-osm.mjs
CENTER = dict(lat=22.2984, lon=70.7964)
TILE_URL = "https://ndownloader.figshare.com/files/54094562"
TILE_NAME = "1807_70.0_21.25_71.25_22.5_IN"
ROOT = os.path.join(os.path.dirname(__file__), "..")
OUT = os.path.join(ROOT, "public", "data", "overture.json")
CACHE = os.path.join(os.path.dirname(__file__), "cache", "globfp")
CELL = 20  # metres, grid for looking up footprint centres

R = 6378137
K = math.cos(math.radians(CENTER["lat"]))


def proj(lon, lat):
    return math.radians(lon - CENTER["lon"]) * R * K, -math.radians(lat - CENTER["lat"]) * R


def ring_area_centroid(pts):
    a = cx = cz = 0.0
    for (x0, z0), (x1, z1) in zip(pts, pts[1:] + pts[:1]):
        c = x0 * z1 - x1 * z0
        a += c
        cx += (x0 + x1) * c
        cz += (z0 + z1) * c
    if abs(a) < 1e-9:
        return 0.0, sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    return abs(a) / 2, cx / (3 * a), cz / (3 * a)


def point_in(x, z, pts):
    inside = False
    xj, zj = pts[-1]
    for xi, zi in pts:
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            inside = not inside
        xj, zj = xi, zi
    return inside


def load_tile():
    shp = os.path.join(CACHE, "tile", TILE_NAME + ".shp")
    if not os.path.exists(shp):
        os.makedirs(CACHE, exist_ok=True)
        z = os.path.join(CACHE, TILE_NAME + ".zip")
        if not os.path.exists(z):
            print("downloading", TILE_URL, "(210 MB)")
            urllib.request.urlretrieve(TILE_URL, z)
        zipfile.ZipFile(z).extractall(os.path.join(CACHE, "tile"))
    base = shp[:-4]
    r = shapefile.Reader(shp=open(base + ".shp", "rb"), shx=open(base + ".shx", "rb"), dbf=open(base + ".dbf", "rb"))
    fields = [f[0] for f in r.fields[1:]]
    hi = fields.index("Height")
    out = []  # (x, z, area, height)
    for sr in r.iterShapeRecords(bbox=[BBOX["west"], BBOX["south"], BBOX["east"], BBOX["north"]]):
        h = sr.record[hi]
        if not h or h <= 0:
            continue
        pts = [proj(lon, lat) for lon, lat in sr.shape.points]
        area, cx, cz = ring_area_centroid(pts)
        out.append((cx, cz, area, float(h)))
    print(f"{len(out)} 3D-GloBFP footprints with heights in the area")
    return out


def main():
    fp = load_tile()
    grid = {}
    for i, (x, z, _, _) in enumerate(fp):
        grid.setdefault((int(x // CELL), int(z // CELL)), []).append(i)

    data = json.load(open(OUT))
    inside_n = near_n = kept = 0
    hist = [0] * 8
    for b in data["buildings"]:
        if b[0]:
            kept += 1
            continue
        pts = [(b[i], b[i + 1]) for i in range(2, len(b), 2)]
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts = pts[:-1]
        xs, zs = [p[0] for p in pts], [p[1] for p in pts]
        x0, x1, z0, z1 = min(xs), max(xs), min(zs), max(zs)
        cands = [i for gx in range(int(x0 // CELL) - 1, int(x1 // CELL) + 2) for gz in range(int(z0 // CELL) - 1, int(z1 // CELL) + 2) for i in grid.get((gx, gz), ())]
        hits = [i for i in cands if x0 <= fp[i][0] <= x1 and z0 <= fp[i][1] <= z1 and point_in(fp[i][0], fp[i][1], pts)]
        if hits:
            w = sum(max(fp[i][2], 1.0) for i in hits)
            h = sum(fp[i][3] * max(fp[i][2], 1.0) for i in hits) / w
            inside_n += 1
        else:
            _, cx, cz = ring_area_centroid(pts)
            best, bd = None, 6.0
            for i in cands:
                d = math.hypot(fp[i][0] - cx, fp[i][1] - cz)
                if d < bd:
                    best, bd = i, d
            if best is None:
                continue
            h = fp[best][3]
            near_n += 1
        h = max(3.0, h)
        b[0] = round(h, 1)
        hist[min(7, int(h // 6))] += 1
    total = len(data["buildings"])
    matched = inside_n + near_n
    data["heights"] = {"source": "3D-GloBFP", "year": 2020, "license": "CC BY 4.0", "matched": matched}
    with open(OUT, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"heights for {matched} of {total} buildings ({100 * matched / total:.1f}%): {inside_n} by overlap, {near_n} by nearest; {kept} kept their own")
    print("by height:", ", ".join(f"{i * 6}-{i * 6 + 6} m: {n}" for i, n in enumerate(hist[:-1])), f", 42+ m: {hist[-1]}")


if __name__ == "__main__":
    main()
