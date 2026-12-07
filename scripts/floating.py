"""Floating things in the built tiles: solid voxels with no path of solid voxels down to the ground.

Reads the level-1 tiles under web/public/data/tiles (the format in tiles.py), a block of BLOCK x BLOCK tiles at a time
with a one-tile margin, labels the solid voxels (26-connected, leaves left out: a crown doesn't hold anything up) and
lists every component of the block that never reaches the ground layer. A component that runs out through the margin
is counted as attached (it would have to be over 64 m of floating structure).

    PYTHONPATH=scripts uv run python scripts/floating.py                  # the whole map -> data/debug/floating.json
    PYTHONPATH=scripts uv run python scripts/floating.py --box 5000,3000,5600,3600   # grid metres x0,y0,x1,y1
    PYTHONPATH=scripts uv run python scripts/floating.py --min 4 --top 60

Each entry: voxels, the bounding box in grid metres and metres above the base, the gaps under it (metres down to the
next solid voxel: `gap` under its lowest voxel, `lift` the smallest of any of its columns, `hover` the median: a tower
cap one voxel over its walls has lift 0.5 and shows as nothing, a canopy without posts 3) and its kind: `tree` (bark colours), `lamp` (LAMP material), `water` (jets),
`flag`/other by the commonest palette colour. The summary groups them by kind and size.
"""
import argparse
import gzip
import json
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy import ndimage

N = 128
S = N + 2
BLOCK = 4
LEAF, WATER, LAMP = 3, 4, 5
DATA = Path("web/public/data")


def read(tx, ty):
    p = DATA / "tiles" / "1" / f"{tx}_{ty}.bin"
    if not p.exists():
        return None
    b = gzip.open(p).read()
    n2 = S * S
    counts = np.frombuffer(b, np.uint16, n2).astype(np.int64).reshape(S, S)
    nr = int(counts.sum())
    runs = np.frombuffer(b, np.uint16, nr * 3, n2 * 3).reshape(-1, 3).astype(np.int64)
    col = np.repeat(np.arange(n2), counts.ravel())
    r, c = col // S - 1, col % S - 1
    k = (r >= 0) & (r < N) & (c >= 0) & (c < N)
    return r[k], c[k], runs[k]


def block(args):
    bx, by, nx, ny, mats, bark, minv = args
    t0x, t0y = bx * BLOCK - 1, by * BLOCK - 1
    nt = BLOCK + 2
    size = nt * N
    parts = []
    for j in range(nt):
        for i in range(nt):
            tx, ty = t0x + i, t0y + j
            if 0 <= tx < nx and 0 <= ty < ny:
                t = read(tx, ty)
                if t is not None:
                    parts.append((t[0] + j * N, t[1] + i * N, t[2]))
    if not parts:
        return []
    R = np.concatenate([p[0] for p in parts])
    C = np.concatenate([p[1] for p in parts])
    runs = np.concatenate([p[2] for p in parts])
    z0, ln, pal = runs[:, 0], runs[:, 1], runs[:, 2]
    base = z0 == 0
    zlo = max(int(ln[base].min()) - 2, 0)          # everything below is ground
    ztop = int((z0 + ln).max())
    H = ztop - zlo + 2
    # the palette volume by differences along z (uint16 wraps, the runs of a column never overlap)
    vol = np.zeros((size * size, H + 1), np.uint16)
    ci = R * size + C
    a = np.maximum(z0 - zlo, 0)
    b = z0 + ln - zlo
    np.add.at(vol, (ci, a), pal.astype(np.uint16))
    np.subtract.at(vol, (ci, b), pal.astype(np.uint16))
    np.cumsum(vol, axis=1, out=vol)
    vol = vol[:, :H].reshape(size, size, H)
    solid = (vol != 0) & (mats[vol] != LEAF)
    lab, n = ndimage.label(solid, structure=np.ones((3, 3, 3), bool))
    del solid
    grounded = np.zeros(n + 1, bool)
    grounded[np.unique(lab[:, :, 0])] = True
    # the block's edge: what leaves through it is somebody else's or attached out there
    for sl in (lab[0], lab[-1], lab[:, 0], lab[:, -1]):
        grounded[np.unique(sl)] = True
    grounded[0] = True
    if grounded.all():
        return []
    objs = ndimage.find_objects(lab)
    out = []
    for k in np.flatnonzero(~grounded):
        sl = objs[k - 1]
        m = lab[sl] == k
        nv = int(m.sum())
        if nv < minv:
            continue
        rr, cc, zz = np.nonzero(m)
        cr, cc_ = rr.mean() + sl[0].start, cc.mean() + sl[1].start
        # owned by the block whose core holds its centre
        if not (N <= cr < N + BLOCK * N and N <= cc_ < N + BLOCK * N):
            continue
        ps = vol[sl][m]
        top = Counter(ps.tolist()).most_common(3)
        mt = mats[ps]
        kind = "tree" if bark[ps].mean() > 0.5 else "lamp" if (mt == LAMP).any() and nv < 400 else \
            "water" if (mt == WATER).mean() > 0.5 else "other"
        # the gap under it, column by column: from its lowest voxel in the column down to the next solid one.
        # gap: under its lowest voxel; lift: the smallest gap of any column (a tower cap one voxel over its walls
        # has 0.5, a canopy without posts its whole height); hover: the median
        order = np.lexsort((zz, cc, rr))
        r2, c2, z2 = rr[order], cc[order], zz[order]
        first = np.ones(len(r2), bool)
        first[1:] = (r2[1:] != r2[:-1]) | (c2[1:] != c2[:-1])
        r2, c2, z2 = r2[first] + sl[0].start, c2[first] + sl[1].start, z2[first] + sl[2].start
        if len(r2) > 400:
            pick = np.linspace(0, len(r2) - 1, 400).astype(int)
            r2, c2, z2 = r2[pick], c2[pick], z2[pick]
        gaps = []
        for r_, c_, z_ in zip(r2, c2, z2):
            colv = vol[r_, c_, :z_]
            below = np.flatnonzero((colv != 0) & (mats[colv] != LEAF))
            gaps.append((z_ - 1 - int(below[-1])) if len(below) else z_)
        gaps = np.array(gaps)
        gap = int(gaps[np.argmin(z2)])
        lift, hover = int(gaps.min()), float(np.median(gaps))
        out.append(dict(
            voxels=nv, kind=kind,
            x=round((t0x * N + cc_) / 2, 1), y=round((t0y * N + cr) / 2, 1),
            x0=(t0x * N + sl[1].start) / 2, x1=(t0x * N + sl[1].stop) / 2,
            y0=(t0y * N + sl[0].start) / 2, y1=(t0y * N + sl[0].stop) / 2,
            z0=(zlo + sl[2].start) / 2, z1=(zlo + sl[2].stop) / 2, gap=gap / 2, lift=lift / 2, hover=hover / 2,
            pal=[[int(p), int(c)] for p, c in top]))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--box", help="x0,y0,x1,y1 in grid metres")
    ap.add_argument("--min", type=int, default=1, help="smallest component, voxels")
    ap.add_argument("--top", type=int, default=40)
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--out", default="data/debug/floating.json")
    a = ap.parse_args()
    meta = json.load(open(DATA / "meta.json"))
    palette = np.array(meta["palette"])
    mats = np.zeros(65536, np.uint8)
    mats[:len(palette)] = palette[:, 3]
    import style
    barks = {tuple(min(255, int(round(v / 4)) * 4) for v in style.hex_rgb(c) if True) if isinstance(c, str) else
             tuple(min(255, int(round(v / 4)) * 4) for v in c) for v_ in style.BARK.values() for c in v_}
    bark = np.zeros(65536, bool)
    for i, e in enumerate(palette):
        if e[3] == 0 and tuple(int(v) for v in e[:3]) in barks:
            bark[i] = True
    lv = meta["tiles"]["levels"][0]
    nx, ny = lv["nx"], lv["ny"]
    bxs, bys = range(-(-nx // BLOCK)), range(-(-ny // BLOCK))
    if a.box:
        x0, y0, x1, y1 = (float(v) for v in a.box.split(","))
        q = N * BLOCK / 2
        bxs, bys = range(int(x0 // q), int(x1 // q) + 1), range(int(y0 // q), int(y1 // q) + 1)
    jobs = [(bx, by, nx, ny, mats, bark, a.min) for by in bys for bx in bxs]
    res = []
    with ProcessPoolExecutor(a.jobs) as ex:
        for i, r in enumerate(ex.map(block, jobs)):
            res.extend(r)
            if i % 50 == 49:
                print(f"  {i + 1}/{len(jobs)} blocks, {len(res)} floating", file=sys.stderr)
    res.sort(key=lambda e: -e["voxels"])
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    json.dump(res, open(a.out, "w"))
    tot = Counter()
    vox = Counter()
    for e in res:
        b = "1" if e["voxels"] == 1 else "2-7" if e["voxels"] < 8 else "8-63" if e["voxels"] < 64 else \
            "64-999" if e["voxels"] < 1000 else "1000+"
        tot[(e["kind"], b)] += 1
        vox[e["kind"]] += e["voxels"]
    print(f"{len(res)} floating components, {sum(vox.values())} voxels -> {a.out}")
    clear = [e for e in res if e["lift"] >= 1 and e["kind"] != "tree"]
    print(f"  clear of everything by 1 m or more, trees aside: {len(clear)} components, "
          f"{sum(e['voxels'] for e in clear)} voxels; of 64 voxels or more: {sum(e['voxels'] >= 64 for e in clear)}")
    for kind in sorted(vox):
        print(f"  {kind:6s} {vox[kind]:9d} voxels  " + "  ".join(
            f"{b}: {tot[(kind, b)]}" for b in ("1", "2-7", "8-63", "64-999", "1000+") if tot[(kind, b)]))
    for e in res[:a.top]:
        rgb = [tuple(int(v) for v in palette[p][:3]) + (int(palette[p][3]),) for p, _ in e["pal"][:2]]
        print(f"  {e['voxels']:7d} {e['kind']:5s} at ({e['x']:.0f}, {e['y']:.0f})  "
              f"{e['x1'] - e['x0']:.1f} x {e['y1'] - e['y0']:.1f} m, z {e['z0']:.1f}-{e['z1']:.1f}, lift {e['lift']:.1f} m, "
              f"hover {e['hover']:.1f} m  {rgb}")


if __name__ == "__main__":
    main()
