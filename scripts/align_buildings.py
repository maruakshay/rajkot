"""Line the building footprints up with the OpenStreetMap roads.

Overture's footprints (traced by Microsoft and Google from satellite images) are offset
from OSM's road centre lines by up to ~2.5 m, and the offset changes across the city
(different source images). This script measures it: on a 1 km grid, it tries shifting the
buildings by whole metres and keeps the shift that puts the least building area on road
surfaces (2 km windows, sub-metre parabola fit, smoothed). Each building then moves by
the shift interpolated at its centre.

Run after fetch_overture.py (and before or after fetch_heights.py):
  python3 -m venv .venv && .venv/bin/pip install numpy pillow
  .venv/bin/python scripts/align_buildings.py
Running it twice does nothing the second time: it records what it applied.
"""
import json
import os

import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")
OSM = os.path.join(ROOT, "public", "data", "rajkot.json")
OUT = os.path.join(ROOT, "public", "data", "overture.json")
# narrow roads only: their centre lines are tight, wide roads' real widths vary too much
WIDTH = {"tertiary": 8.5, "unclassified": 6, "residential": 5, "living_street": 4, "service": 3.5}
CELL = 1000  # metres between grid points
WIN = 2000  # measuring window around each grid point
MAXS = 5  # largest shift tried, metres
MIN_ROAD = 40000  # m² of road needed in a window to trust it
MAXC = 4.0  # cap on the correction, metres


def main():
    osm = json.load(open(OSM))
    data = json.load(open(OUT))
    if data.get("alignment"):
        print("already aligned:", data["alignment"]["note"])
        return
    xs = [b[i] for b in data["buildings"] for i in range(2, len(b), 2)]
    zs = [b[i] for b in data["buildings"] for i in range(3, len(b), 2)]
    X0, Z0 = int(min(xs)) - 50, int(min(zs)) - 50
    SX, SZ = int(max(xs)) - X0 + 50, int(max(zs)) - Z0 + 50

    img = Image.new("1", (SX, SZ), 0)
    d = ImageDraw.Draw(img)
    for r in osm["roads"]:
        w = WIDTH.get(r["type"])
        if w:
            d.line([(p[0] - X0, p[1] - Z0) for p in r["pts"]], fill=1, width=round(w))
    R = np.array(img)
    img = Image.new("1", (SX, SZ), 0)
    d = ImageDraw.Draw(img)
    for b in data["buildings"]:
        pts = [(b[i] - X0, b[i + 1] - Z0) for i in range(2, len(b), 2)]
        if len(pts) >= 3:
            d.polygon(pts, fill=1)
    B = np.array(img)
    del img

    gx = np.arange(X0 + CELL // 2, X0 + SX, CELL)
    gz = np.arange(Z0 + CELL // 2, Z0 + SZ, CELL)
    DX = np.full((len(gz), len(gx)), np.nan)
    DZ = np.full((len(gz), len(gx)), np.nan)
    m = MAXS + 1

    def vertex(f0, f1, f2):
        den = f0 - 2 * f1 + f2
        return 0.0 if den <= 0 else (f0 - f2) / (2 * den)

    for j, cz in enumerate(gz):
        for i, cx in enumerate(gx):
            x0, z0 = max(m, cx - X0 - WIN // 2), max(m, cz - Z0 - WIN // 2)
            x1, z1 = min(SX - m, cx - X0 + WIN // 2), min(SZ - m, cz - Z0 + WIN // 2)
            if x1 - x0 < WIN // 2 or z1 - z0 < WIN // 2:
                continue
            Rc = R[z0:z1, x0:x1]
            area = Rc.sum()
            if area < MIN_ROAD:
                continue
            f = {}
            for dz in range(-MAXS, MAXS + 1):
                for dx in range(-MAXS, MAXS + 1):
                    f[dx, dz] = (Rc & B[z0 - dz:z1 - dz, x0 - dx:x1 - dx]).sum() / area
            bx, bz = min(f, key=f.get)
            if abs(bx) == MAXS or abs(bz) == MAXS:
                continue  # no clear minimum
            DX[j, i] = bx + vertex(f[bx - 1, bz], f[bx, bz], f[bx + 1, bz])
            DZ[j, i] = bz + vertex(f[bx, bz - 1], f[bx, bz], f[bx, bz + 1])

    # fill gaps with 0 and smooth (3x3 mean of known cells)
    def smooth(A):
        K = np.where(np.isnan(A), 0, A)
        N = (~np.isnan(A)).astype(float)
        pad = lambda a: np.pad(a, 1)
        S = sum(pad(K)[1 + a:1 + a + A.shape[0], 1 + b:1 + b + A.shape[1]] for a in (-1, 0, 1) for b in (-1, 0, 1))
        C = sum(pad(N)[1 + a:1 + a + A.shape[0], 1 + b:1 + b + A.shape[1]] for a in (-1, 0, 1) for b in (-1, 0, 1))
        return np.clip(np.where(C > 0, S / np.maximum(C, 1), 0), -MAXC, MAXC)

    DX, DZ = smooth(DX), smooth(DZ)

    def at(A, x, z):
        fi = np.clip((x - gx[0]) / CELL, 0, len(gx) - 1)
        fj = np.clip((z - gz[0]) / CELL, 0, len(gz) - 1)
        i0, j0 = int(fi), int(fj)
        i1, j1 = min(i0 + 1, len(gx) - 1), min(j0 + 1, len(gz) - 1)
        u, v = fi - i0, fj - j0
        return (A[j0, i0] * (1 - u) + A[j0, i1] * u) * (1 - v) + (A[j1, i0] * (1 - u) + A[j1, i1] * u) * v

    before = (R & B).sum() / R.sum()
    moved = []
    for b in data["buildings"]:
        n = (len(b) - 2) // 2
        cx = sum(b[2::2]) / n
        cz = sum(b[3::2]) / n
        sx, sz = at(DX, cx, cz), at(DZ, cx, cz)
        for k in range(2, len(b), 2):
            b[k] = round(b[k] + sx, 1)
            b[k + 1] = round(b[k + 1] + sz, 1)
        moved.append(np.hypot(sx, sz))

    img = Image.new("1", (SX, SZ), 0)
    d = ImageDraw.Draw(img)
    for b in data["buildings"]:
        pts = [(b[i] - X0, b[i + 1] - Z0) for i in range(2, len(b), 2)]
        if len(pts) >= 3:
            d.polygon(pts, fill=1)
    after = (R & np.array(img)).sum() / R.sum()
    moved = np.array(moved)
    note = f"shifted to OSM roads: median {np.median(moved):.1f} m, max {moved.max():.1f} m; road area under buildings {100 * before:.2f}% -> {100 * after:.2f}%"
    data["alignment"] = {"method": "least building area on narrow OSM roads, 1 km grid", "note": note}
    with open(OUT, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(note)
    print("grid of shifts east (+) / west (-), north at top:")
    for row in DX:
        print("  " + " ".join(f"{v:+.1f}" for v in row))


if __name__ == "__main__":
    main()
