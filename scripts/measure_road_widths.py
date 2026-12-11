"""Estimate each road's width from the satellite-traced buildings along it.

Roads in OSM rarely carry a width, so the app draws every road of a type at one width.
The building footprints (Microsoft / Google, traced from satellite images, aligned to the
roads by align_buildings.py) show how much room a street really has: this script casts
rays sideways from the road every 6 m, finds the building walls on both sides, takes the
10th percentile of the gaps (its narrow parts) and keeps about half of it (60% on main roads) as carriageway. Roads named with a width ("150 Feet Ring Road") use that.
The result is saved as `w` (carriageway metres) on each road in rajkot.json.

Run after fetch-osm and the building scripts:
  .venv/bin/python scripts/measure_road_widths.py
"""
import json
import math
import os
import re
import sys

import numpy as np

ROOT = os.path.join(os.path.dirname(__file__), "..")
OSM = os.path.join(ROOT, "public", "data", "rajkot.json")
OV = os.path.join(ROOT, "public", "data", "overture.json")
DEFAULT = {"motorway": 18, "trunk": 16, "primary": 14, "secondary": 11, "tertiary": 8.5, "motorway_link": 8, "trunk_link": 8,
           "primary_link": 8, "secondary_link": 7, "tertiary_link": 7, "unclassified": 6, "residential": 5, "living_street": 4, "service": 3.5}
STEP, RAY, CELL, END = 6.0, 40.0, 25.0, 15.0
SHARE = {"trunk": 0.6, "primary": 0.6, "secondary": 0.55, "motorway": 0.6}  # others 0.5
FEET = re.compile(r"(\d{2,3})\s*(?:ft|feet|foot|fit)\b", re.I)


def build_index(buildings):
    segs = []
    for b in buildings:
        pts = [(b[i], b[i + 1]) for i in range(2, len(b), 2)]
        for a, c in zip(pts, pts[1:] + pts[:1]):
            if a != c:
                segs.append((a[0], a[1], c[0], c[1]))
    S = np.array(segs, np.float64)
    grid = {}
    for k, (x0, z0, x1, z1) in enumerate(S):
        for gx in range(int(min(x0, x1) // CELL), int(max(x0, x1) // CELL) + 1):
            for gz in range(int(min(z0, z1) // CELL), int(max(z0, z1) // CELL) + 1):
                grid.setdefault((gx, gz), []).append(k)
    return S, grid


def ray_hit(S, grid, px, pz, nx, nz):
    """Distance along (nx, nz) from (px, pz) to the nearest building edge, or None."""
    ex, ez = px + nx * RAY, pz + nz * RAY
    cand = set()
    for gx in range(int(min(px, ex) // CELL), int(max(px, ex) // CELL) + 1):
        for gz in range(int(min(pz, ez) // CELL), int(max(pz, ez) // CELL) + 1):
            cand.update(grid.get((gx, gz), ()))
    if not cand:
        return None
    s = S[list(cand)]
    ax, az, bx, bz = s[:, 0], s[:, 1], s[:, 2], s[:, 3]
    dx, dz = bx - ax, bz - az
    den = nx * dz - nz * dx
    ok = np.abs(den) > 1e-9
    t = ((ax - px) * dz - (az - pz) * dx) / np.where(ok, den, 1)
    u = ((ax - px) * nz - (az - pz) * nx) / np.where(ok, den, 1)
    hit = ok & (t > 0.2) & (t <= RAY) & (u >= 0) & (u <= 1)
    return float(t[hit].min()) if hit.any() else None


def road_gaps(r, S, grid):
    pts = r["pts"]
    gaps = []
    total = 0.0
    for a, b in zip(pts, pts[1:]):
        L = math.dist(a, b)
        if L < 0.5:
            continue
        ux, uz = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        nx, nz = -uz, ux
        s = STEP / 2
        while s < L:
            d = total + s
            px, pz = a[0] + ux * s, a[1] + uz * s
            s += STEP
            if d < END:
                continue
            l, rr = ray_hit(S, grid, px, pz, nx, nz), ray_hit(S, grid, px, pz, -nx, -nz)
            if l is not None and rr is not None:
                gaps.append(l + rr)
        total += L
    length = total
    return gaps, length


def main():
    osm = json.load(open(OSM))
    ov = json.load(open(OV))
    S, grid = build_index(ov["buildings"])
    report = "--report" in sys.argv
    stats = {}
    named = measured = 0
    for r in osm["roads"]:
        r.pop("w", None)
        default = DEFAULT.get(r["type"], 4)
        if r.get("lanes", 0) > 2:
            default += (r["lanes"] - 2) * 1.5
        if r.get("wTag"):  # mapped in OSM: trust it
            r["w"] = round(r["wTag"], 1)
            named += 1
            continue
        m = FEET.search(r.get("name") or "")
        if m:
            row = int(m.group(1)) * 0.3048  # right of way, wall to wall
            r["w"] = round(max(default * 0.6, row * 0.72), 1)
            named += 1
            continue
        gaps, length = road_gaps(r, S, grid)
        n_samples = max(1, int((length - 2 * END) / STEP))
        if len(gaps) < 3 or len(gaps) < 0.3 * n_samples:
            continue
        gap = float(np.percentile(gaps, 10))
        stats.setdefault(r["type"], []).append(gap)
        # carriageway as a share of the wall-to-wall gap: front setbacks, compound walls,
        # parking and footpaths take the rest (more of it on main roads with footpaths)
        share = SHARE.get(r["type"], 0.5)
        w = min(gap * share, default * 1.8)
        w = max(w, 2.8, default * 0.45)
        r["w"] = round(w, 1)
        measured += 1
    if report:
        for t, g in sorted(stats.items(), key=lambda x: -len(x[1])):
            g = np.array(g)
            print(f"{t:15s} n={len(g):5d} default {DEFAULT.get(t, 4):5.1f}  gap p10 {np.percentile(g, 10):5.1f} median {np.median(g):5.1f} p90 {np.percentile(g, 90):5.1f}")
    ws = [r["w"] for r in osm["roads"] if "w" in r]
    osm["roadWidths"] = {"method": "building gaps (10th percentile) or width in the name", "measured": measured, "named": named}
    with open(OSM, "w") as f:
        json.dump(osm, f, separators=(",", ":"))
    print(f"widths for {measured + named} of {len(osm['roads'])} roads ({measured} from building gaps, {named} from names); median {np.median(ws):.1f} m")


if __name__ == "__main__":
    main()
