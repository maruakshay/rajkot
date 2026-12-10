"""Download 2026 Overture Maps buildings + places for the Rajkot area.

Overture merges OpenStreetMap with Microsoft and Google satellite-derived building
footprints (~10x more buildings than OSM alone here) and a large places/business
dataset with addresses. Output: public/data/overture.json in the same local-metre
projection as fetch-osm.mjs.

Run:  python3 -m venv .venv && .venv/bin/pip install duckdb && .venv/bin/python scripts/fetch_overture.py
"""
import json
import math
import os
import sys

import duckdb

RELEASE = os.environ.get("OVERTURE_RELEASE", "2026-11-18.0")
BBOX = dict(south=22.255, west=70.72, north=22.345, east=70.865)  # keep in sync with fetch-osm.mjs
CENTER = dict(lat=22.2984, lon=70.7964)

R = 6378137
K = math.cos(math.radians(CENTER["lat"]))


def proj(lon, lat):
    return [round(math.radians(lon - CENTER["lon"]) * R * K, 1), round(-math.radians(lat - CENTER["lat"]) * R, 1)]


def main():
    c = duckdb.connect()
    c.sql("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';")
    base = f"s3://overturemaps-us-west-2/release/{RELEASE}"
    where = (
        f"bbox.xmin > {BBOX['west']} AND bbox.xmax < {BBOX['east']} "
        f"AND bbox.ymin > {BBOX['south']} AND bbox.ymax < {BBOX['north']}"
    )

    print("Downloading buildings…", file=sys.stderr)
    rows = c.sql(
        f"""SELECT ST_AsGeoJSON(geometry) g, height, num_floors, class, sources[1].dataset src
            FROM read_parquet('{base}/theme=buildings/type=building/*')
            WHERE {where}"""
    ).fetchall()
    buildings = []
    for g, height, floors, cls, src in rows:
        geom = json.loads(g)
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        for poly in polys:
            ring = [proj(x, y) for x, y in poly[0]]
            if len(ring) < 4:
                continue
            h = height or (floors * 3.2 + 0.6 if floors else 0)
            # compact: [height, kind, x0, z0, x1, z1, ...] with coordinates rounded to 0.5 m
            flat = [v for pt in ring for v in (round(pt[0] * 2) / 2, round(pt[1] * 2) / 2)]
            buildings.append([round(h or 0, 1), cls or "", *[int(v) if v == int(v) else v for v in flat]])

    print("Downloading places…", file=sys.stderr)
    rows = c.sql(
        f"""SELECT names.primary name, coalesce(taxonomy.primary, basic_category) cat, addresses[1].freeform addr,
                   addresses[1].postcode pin, confidence, ST_X(geometry) x, ST_Y(geometry) y
            FROM read_parquet('{base}/theme=places/type=place/*')
            WHERE {where} AND confidence > 0.35 AND names.primary IS NOT NULL AND coalesce(operating_status, 'open') <> 'permanently_closed'"""
    ).fetchall()
    places = [
        {"name": n, "cat": (cat or "place").replace("_", " "), "addr": a or "", "pin": pin or "", "p": [round(v) for v in proj(x, y)]}
        for n, cat, a, pin, conf, x, y in rows
    ]

    os.makedirs("public/data", exist_ok=True)
    with open("public/data/overture.json", "w") as f:
        json.dump({"release": RELEASE, "buildings": buildings, "places": places}, f, separators=(",", ":"))
    print(f"release {RELEASE}: buildings {len(buildings)}, places {len(places)}", file=sys.stderr)


if __name__ == "__main__":
    main()
