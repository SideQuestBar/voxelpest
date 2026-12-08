"""The viewer's address search: every OSM address and named street on the map -> web/public/data/addresses.json.

OSM's `addr:street` + `addr:housenumber` (on buildings, entrances and shops) and the named `highway` ways, in grid
metres (x = column, z = row, the viewer's x and z). A street name used in several parts of town (Kossuth Lajos utca)
is one entry per place: the points of a name are clustered (single linkage, `GAP` m) and each cluster is named with
the districts its postcodes give (1061 -> VI). Per street: the houses sorted by number, one point per number (an
entrance if mapped, else the building's middle, else any node).

    {"v": 1, "streets": [[name, districts, x, z, [number, x, z, number, x, z, ...]], ...]}

Needs only data/raw/osm.json (seconds, no rebuild): `PYTHONPATH=scripts uv run python scripts/addresses.py`.
The viewer's side is web/src/addresses.ts.
"""
import json
import os
import re
from collections import defaultdict

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from aoi import D, RAW, W, WGS_TO_EOV, to_grid

OUT = os.environ.get("OUT", "web/public/data")
GAP = 350  # metres between two points of one street; farther apart, two streets of the same name
EDGE = 30  # addresses this far outside the map still count (a building across the edge)
ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI",
         "XVII", "XVIII", "XIX", "XX", "XXI", "XXII", "XXIII"]
STREETS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
           "pedestrian", "service", "footway", "path", "cycleway", "steps", "track", "busway",
           "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}


def grid(lon, lat):
    x, y = WGS_TO_EOV.transform(np.asarray(lon, float), np.asarray(lat, float))
    return to_grid(x, y)


def points(e):
    """An element's coordinates as (lon, lat) pairs: a node's own, a way's, a relation's outer ways'."""
    if e["type"] == "node":
        return [(e["lon"], e["lat"])]
    if e["type"] == "way":
        return [(p["lon"], p["lat"]) for p in e.get("geometry") or [] if p]
    return [(p["lon"], p["lat"]) for m in e.get("members", []) if m.get("role") != "inner"
            for p in m.get("geometry") or [] if p]


def middle(pts):
    """The middle of a building's outline: of its bounding box, which a long L-shaped block keeps inside its lot
    more often than the mean of unevenly spaced corners."""
    i, j = grid([p[0] for p in pts], [p[1] for p in pts])
    return (float(i.min() + i.max()) / 2, float(j.min() + j.max()) / 2)


def number_key(n):
    """Numbers in a street's order: 2, 2/A, 2/B, 3, 10, 10-12."""
    m = re.match(r"\s*(\d+)(.*)", n)
    return (0, int(m.group(1)), m.group(2).lower()) if m else (1, 0, n.lower())


def district(postcode):
    m = re.fullmatch(r"1(\d\d)\d", (postcode or "").strip())
    return int(m.group(1)) if m and 0 < int(m.group(1)) < len(ROMAN) else 0


def clean(s):
    return re.sub(r"\s+", " ", s).strip()


def main():
    data = json.load(open(f"{RAW}/osm.json"))
    inside = lambda x, z, m=0: -m <= x <= W + m and -m <= z <= D + m
    # per street name: the houses (number, x, z, rank, district) and the street's own points
    houses, ways = defaultdict(list), defaultdict(list)
    for e in data["elements"]:
        t = e.get("tags") or {}
        street, num = t.get("addr:street") or t.get("addr:place"), t.get("addr:housenumber")
        if street and num:
            pts = points(e)
            if pts:
                x, z = middle(pts)
                if inside(x, z, EDGE):
                    # one point per number: an entrance before the building before a shop or a loose node
                    rank = 0 if e["type"] == "node" and t.get("entrance") else 1 if e["type"] != "node" else 2
                    for n in clean(num).split(";"):  # "12;14": two numbers on one building
                        if clean(n) and len(clean(n)) <= 12:
                            houses[clean(street)].append((clean(n), min(max(x, 0), W), min(max(z, 0), D), rank,
                                                          district(t.get("addr:postcode"))))
        name = t.get("name")
        if name and e["type"] == "way" and (t.get("highway") in STREETS or t.get("place") == "square"):
            pts = points(e)
            if pts:
                i, j = grid([p[0] for p in pts], [p[1] for p in pts])
                # a point at least every 100 m: a long straight stretch has no nodes, and would split the street
                step = np.maximum(np.ceil(np.hypot(np.diff(i), np.diff(j)) / 100), 1).astype(int)
                t = np.concatenate([k + np.arange(n) / n for k, n in enumerate(step)] + [[len(i) - 1.0]])
                i, j = np.interp(t, np.arange(len(i)), i), np.interp(t, np.arange(len(j)), j)
                ways[clean(name)] += [(float(a), float(b)) for a, b in zip(i, j) if inside(a, b)]

    streets, n_houses = [], 0
    for name in sorted(set(houses) | set(ways)):
        hs, ws = houses.get(name, []), ways.get(name, [])
        # a footway called "Lépcső" with no address is not worth a line; a street, a square or anything with houses is
        if not hs and len(ws) < 2:
            continue
        P = np.array([(h[1], h[2]) for h in hs] + ws)
        if len(P) > 1:
            pairs = cKDTree(P).query_pairs(GAP, output_type="ndarray")
            g = coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(len(P), len(P)))
            lab = connected_components(g, directed=False)[1]
        else:
            lab = np.zeros(1, int)
        # a name is one street within a district: clusters sharing one are joined (a stray house, a street mapped in
        # two pieces), and a piece without addresses joins a named one within 1 km
        groups = [np.flatnonzero(lab == c) for c in np.unique(lab)]
        dist = [{hs[i][4] for i in idx if i < len(hs)} - {0} for idx in groups]
        for a in range(len(groups)):
            for b in range(a):
                if lab[groups[a][0]] != lab[groups[b][0]] and (dist[a] & dist[b] or (not (dist[a] and dist[b]) and
                        np.hypot(*(P[groups[a]].mean(0) - P[groups[b]].mean(0))) < 1000)):
                    lab[lab == lab[groups[a][0]]] = lab[groups[b][0]]
        for c in np.unique(lab):
            idx = np.flatnonzero(lab == c)
            mine = [hs[i] for i in idx if i < len(hs)]
            road = P[idx[idx >= len(hs)]]
            # where the street is: the point of the street itself nearest to the middle of it all (a point on the
            # carriageway, not in a block between two bends); without a mapped way, the house nearest the middle
            pool = road if len(road) else P[idx]
            cx, cz = pool[np.argmin(((pool - P[idx].mean(0)) ** 2).sum(1))]
            best = {}
            for num, x, z, rank, _ in mine:
                k = num.lower()
                if k not in best or rank < best[k][3]:
                    best[k] = (num, x, z, rank)
            flat = []
            for num, x, z, _ in sorted(best.values(), key=lambda h: number_key(h[0])):
                flat += [num, round(x), round(z)]
            ds = sorted({h[4] for h in mine if h[4]})
            streets.append([name, ", ".join(ROMAN[d] + "." for d in ds), round(float(cx)), round(float(cz)), flat])
            n_houses += len(best)

    os.makedirs(OUT, exist_ok=True)
    path = f"{OUT}/addresses.json"
    with open(path, "w") as f:
        json.dump({"v": 1, "osm": data.get("osm3s", {}).get("timestamp_osm_base", ""), "streets": streets}, f,
                  ensure_ascii=False, separators=(",", ":"))
    names = len({s[0] for s in streets})
    print(f"addresses: {n_houses} houses on {len(streets)} streets ({names} names, "
          f"{sum(1 for s in streets if not s[4])} without numbers) -> {path}, {os.path.getsize(path) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
