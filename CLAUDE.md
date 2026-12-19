# Budapest in voxels: notes for Claude Code

A 9.6 × 8.6 km voxel diorama of central Budapest at 0.5 m, from free data (OSM, Copernicus DEM, FABDEM,
GlobalBuildingAtlas, Urban Atlas heights via Átló, Sentinel-2 cloudless, Mapillary map features, Wikidata), shown in
this project's own three.js viewer (map, walk, drive and fly modes, on a screen or in a VR headset, EN/HU, keyboard, touch and game controllers). Inspired by
[warsaw-vibe-voxel](https://github.com/stared/warsaw-vibe-voxel), whose tile format it uses. Thirty-nine landmarks are
hand-built in `scripts/landmarks.py` and the `scripts/landmarks_*.py` modules (table below; the November 2026 modules — hosok, buda, pest, xl, ferenc, ujbuda, vizivaros — are listed in `landmarks.new_modules()`, each with `NAMES`, `DROP`, `KEEP` (outline id, height: still a building to the ground model, trees and green) and `BUILDERS`). `README.md` is the
user-facing description, `docs/landmarks.md` the per-landmark dimensions and photo sources. This file is the working
knowledge needed to pick the work up.

## Commands

`./bv` is the entry point (`./bv help`): setup, unpack/pack, map/voxelize/bench, web/site/check/publish-web,
minecraft/plugin/server/publish-minecraft, multiplayer/publish-multiplayer (the server that lets visitors see each other, `multiplayer/`, below), desktop (the viewer as a Linux AppImage, `desktop/`, below), mobile (the viewer and the whole map as an Android / iOS app, `mobile/`, below), quest (the site as an immersive app for the Meta Horizon Store, `quest/`, below). The web viewer and the Minecraft server are **two separate
deployments**: `scripts/publish_web.sh` (a static site on Cloudflare Pages through wrangler; settings
`~/.config/voxelpest/web.env`, example in `web/deploy/`) and `scripts/publish_minecraft.sh` (`minecraft.env`,
`minecraft/docker-compose.yml`). Nothing in one refers to the other; they share only `web/public/data`. There is no
Docker for the web. The web one also runs from GitHub Actions
(`.github/workflows/deploy-web.yml`) on a version tag (`v*`, the one that releases the desktop app) or by hand: the
same `./bv publish-web` with an empty settings file and the settings in its environment, from the repository's Actions
variables (web.env's names; unset ones take the defaults) and the secret `CLOUDFLARE_API_TOKEN`. The Minecraft server is
only reachable over Tailscale and is published by hand. JavaScript packages and scripts are Bun's, 1.5 or later (`bun.lock` in `web/` and `desktop/`; Node is still what Vite, electron-builder and wrangler run on). `bun audit` checks a package's tree; `desktop/` and `mobile/` carry `overrides` (Dec 2026) that patch what electron-builder and Capacitor's CLI pin exactly: tar 8, cross-spawn 7.1, semver 7.8, and minimatch 11 nested under the two parents already on its new API (Bun 1.5 takes nested overrides). Check `bun pm why <name>` before widening one (glob 7 under `@electron/asar` can't move: its fix is glob 15, another API), and drop them once those tools catch up. Type-checking is `bun check` (Bun's own TypeScript, reads tsconfig.json; no `typescript` package, and no `check` script: one would shadow the built-in); only `mobile/` keeps `typescript`, which Capacitor's CLI needs to read `capacitor.config.ts`. Underneath:

```
sh scripts/build_data.sh                               # fetch (cached in data/raw) + prep + voxelize, 1-1.7 h, ~13 GB
PYTHONPATH=scripts uv run python scripts/voxelize.py   # voxelize only (needs data/prep.npz and data/raw)
BENCH=parliament PYTHONPATH=scripts uv run python scripts/voxelize.py   # one 192 m window -> data/debug/bench_*.npy, ~1 min
uv run python scripts/preview.py data/debug/bench_parliament.npy out.png --az 220 --el 18 --zmin 20
uv run python scripts/elevation.py data/debug/bench_margit.npy out.png --at 2379.6,680.6 --ang 0.6849 --u=-260:20 --v=-60:60
NOTILES=1 ...                                          # everything up to the tile export
cd web && bun install && bun run dev                  # viewer on http://localhost:5173
cd web && bun tools/shot.mjs out.png "view=parliament&hour=14"   # screenshot (Playwright; SWIFTSHADER=1 without a GPU)
cd web && bun check                                    # type-check the viewer (Bun's own tsc, no typescript package)
./bv desktop                                           # the desktop app (Electron) -> build/voxelpest-VERSION-ARCH.AppImage
cd desktop && bun test                                # its scheme's path guard, arguments, link environment
uv run python scripts/minecraft.py                     # the Minecraft world -> build/minecraft (~5 min, 411 MB)
uv run python scripts/minecraft.py --only 4:6,4:6      # a few regions; --landmarks-only: just landmarks.yml/map.yml
cd minecraft/plugin && JAVA_HOME=/opt/jdk25 mvn -q package && cp target/voxelpest.jar ../  # the plugin
PYTHONPATH=scripts uv run python scripts/sidequest.py  # the bar's pin and view into a built meta.json
PYTHONPATH=scripts uv run python scripts/floating.py   # what hangs in the air in the built tiles -> data/debug/floating.json, ~4 min
```

BENCH spots are in `voxelize.py` (`spots`, lon/lat): parliament, chain, basilica, matthias, statue, heroes, market,
city, elisabeth, liberty, castle, synagogue, varosliget, puskas, szell, oktogon, margit, petofi. `BENCH=1` builds all
of them, `BENCH=city,szell` a list, `BENCH_SIZE=1024` a bigger window (default 384 voxels = 192 m). The run ends with the
peak memory. `elevation.py` draws a bench window square-on (orthographic, looking along a frame's +v): the best check
for bridges and facades, since `preview.py`'s splats blur thin lattice work.

Prebuilt tiles ship as `web/public/voxelpest-data.tar.gz.part-*` (19 MB parts, ~384 MB in all, so each part fits
a 20 MB file limit). After a rebuild: `./bv pack`. `./bv unpack` (and every command that needs the data) unpacks
them when `web/public/data` is missing or older than the parts.

## Pipeline

| File | Role |
| --- | --- |
| `aoi.py` | The grid. EOV (EPSG:23700) turned THETA = 41.5° so Pest's street grid lies on voxel faces (`orient.py` measured it). W × D = 9600 × 8576 m (Kelenföld station's track field to Zugló behind the Városliget and the Puskás Aréna, Árpád Bridge and all of Margaret Island to the bottom of Népliget). The site bundles the tiles four to a file (`vite.config.js`), 6 800-odd files where one per tile would be 27 000, over Cloudflare Pages' 20 000. In November 2026 the map grew three times on the left (512 m, 2304 m with 128 m off the right, then 512 m), once at the bottom and once at the top (1024 m): each time every grid x (and with the rows at the top every grid y) moved by what was added and the literal coordinates in the landmark modules were moved with it (`shift.py`-style: every (x, y) pair and `Frame`/`Point`/`ground_m` call, a difference of two constants left alone, and the few loops and comparisons by hand), checked by comparing every landmark solid's bounding box before and after. On 7 December 2026 1024 m went on at the right (W 8576 -> 9600): columns on the right move nothing, so only `aoi.py`, `fetch_all.sh` (Sentinel-2 is fetched again when the map outgrows it; Mapillary too, but only with a token: without one the new strip has OSM's furniture alone), `geo_fit.py` and the build. Since then prep.py merges the two GlobalBuildingAtlas tiles and fetch_fabdem gets N47E018 too. `to_grid` / `to_world`. |
| `fetch_*.py/.sh`, `osm_pbf.py`, `rangezip.py` | Downloads. OSM from BBBike's Budapest extract; GBA and FABDEM read by HTTP range requests out of big zips; Sentinel-2 from EOX's WMTS; Mapillary from its vector tiles. |
| `prep.py` | DSM, FABDEM (`dtm`), GBA and Sentinel-2 (`s2`, uint8 RGB) resampled onto the 1 m grid -> `data/prep.npz`. |
| `osm.py` | OSM JSON -> shapely geometries in grid coordinates (x = column, y = row, metres). |
| `style.py` | Palette (`pal(rgb, material)` -> id) and material ids, matching `web/src/meta.ts` `MAT`. |
| `voxelize.py` | Heights, roofs, ground, bridges on the 1 m analysis grid; `build(r0, r1, c0, c1)` makes the 0.5 m voxels of one window. |
| `trees.py` | Every tree's species (`SPECIES`: class, form, sizes, leaves, bark) from OSM's tags (`RULES`, `species_of`) or a mix per setting (`MIX`), its size and crown (`make_crown`, cached per species / radius / crown height / variant), drawing (`Forest.draw`: wood first, then leaves) and the foliage grid (`Forest.plane`, `check`). Classes are the viewer's seasons' (contract below). |
| `landmarks.py` | `Plan(osm)` says which OSM buildings a landmark replaces (dropped before fusion); `build(ctx)` returns a `Scene` of solids that `build()` draws into each window. |
| `landmarks_more.py` | The third batch: Gellért Hotel and Baths, BME Building K, the National Museum, the Kálvin tér skybridge, the Danube boats (every `building=ship`/`houseboat`, generic hull + decks, A38 and Kossuth special). Same `NAMES` / `drop_ids(osm)` / `BUILDERS` hooks. Helpers: `front_frame` (a frame whose +v faces a direction), `front_profile` (the outline's front line per u: finds projections such as porticos and pavilions), `wall_coord` (the coordinate along the nearest wall, for bays), `pool_basin`, `Hull`, `UProfile` (a solid between two height profiles). |
| `landmarks_kossuth.py` | Kossuth tér: the 33 m flag mast and the flag, the dark granite square on the dome's axis, the main entrance's steps, arches and lions, the Rákóczi and Andrássy horsemen (`horseman`), the Tisza and Kossuth memorials, Attila József. Positions are OSM's nodes; the dome's axis comes from the Parliament's outline. Runs after `parliament`, which leaves its wall ids in `ctx["parl_walls"]`. |
| `landmarks_hilton.py` | The Hilton Budapest on Castle Hill: the Baroque front of the Jesuit college on Hess András tér (bays, pilasters, pedimented windows, the tiled roof), the St Nicholas tower with its 1970s octagon and spire, the 1970s wings as a Field from the outline (fins, bronze glass strips, slate hoods and mansards, `wall_coord` for the bays), the Dominican church's nave as an open court with its ruins. `front(g, theta)` is the frame along the Baroque front; voxelize.py uses it for the `hilton` view. |
| `landmarks_citadella.py` | The Citadella on Gellért Hill as renewed in 2020-26: walls (a Field from the distance to the outline: battered face, parapet, walk, railing), the Rondella with its terrace, court and glass foyer, the reception square, the casemate ranges, the white concrete mouths and east cut, the park, the Liberty Statue's terrace (`statue_frame`: the statue faces down the cut, between its side figures), grass and young trees round the walls, and the 36.3 m mast with its 12 × 6 m flag (`landmarks_kossuth.flag`, the hoist drawn from the mast's voxels). `ground()`, called from voxelize.py's ground model, sets the park (229 m), the square, the Rondella's court, the statue's terrace and the promenades round the walls (FABDEM dug the fortress out; the summit node raised the plaza west of it). Same `NAMES` / `DROP` / `BUILDERS` hooks. |
| `landmarks_matthias.py` | Matthias Church drawn whole (`landmarks.matthias` calls it; `parts(osm)` lists the OSM parts it replaces, all of them): the hall, choir and apse, the cross roofs over the aisle bays, both towers, the west front, the annexes on OSM's part outlines, laid out in the nave's frame (u along the axis, v towards the square). Tile patterns per face: `roof_tiles` (a `Roof`'s long slopes and hipped ends) and `facet_tiles` (an n-gon `Lathe`) give a pattern `f(s, z, h)` the coordinate along each face's eaves; `chevrons`, `rosettes`, `apse_diamonds`, `bela_tiles`. `window` (a recessed traceried lancet), `buttress`, `gable_wall`, `Disc` (a cylinder along u: roses, roundels). |
| `landmarks_erkel.py` | The Erkel Theatre: one `Field` over OSM's outline (a zone and a roof height per 0.5 m cell: front range, end blocks, the auditorium's vault, stage house, wings) and the front on the circle its corners lie on (`front_arc`, also used for the `erkel` view). `Ring` is an annular sector about a frame's axis: the bays, canopy, banners and the ERKEL letters (a 4 x 5 pixel `FONT`) follow the curve. Same `NAMES` / `DROP` / `BUILDERS` hooks, but `DROP` is empty: a dropped outline leaves the ground model free to read its roofs in the 30 m surface model as ground (it lifted the square round the theatre by up to 1 m), so the outline stays and a carve `Field` clears the generic building first. |
| `landmarks_rakoczi.py` | The Rákóczi tér market hall: two crossing naves with aisles, links and four corner pavilions on OSM's outline (`spans`: where a frame line crosses it, for the arms' ends and the pavilions' steps); the main gable (arched window, sign, clock, raking entablature, the city's arms), wings with balustrades and obelisks, simpler gables on the other three sides. Same `NAMES` / `drop_ids(osm)` / `BUILDERS` hooks, and `KEEP_GROUND` (-> `Plan.ground_cover`, see the gotchas). |
| `landmarks_blaha.py` | Blaha Lujza tér: the Corvin Palace (the stone front to the square and its returns, element by element from each corner: `front_layout`, `return_layout`, `stone_face`; the back ranges as a `Field` with rounded corners and a court) and the Europeum (one `Field`: per cell the nearest street front, `fac`, and the coordinate along it give the bays, the corner cut away behind its open frame, the top storeys; the roof sign from `GLYPHS`, a pixel font). `straight_runs` merges an outline's collinear edges into walls, `north_front` finds the front to the square. Same `NAMES` / `DROP` / `BUILDERS` hooks. |
| `landmarks_sidequest.py` | SideQuest Bar inside and out, to walk into: the shopfront, the room, bar, stair, mezzanine and toilets from the owner's photos and the bar's evacuation plan (docs/landmarks.md has the plan as ASCII and what each photo showed). `layout(osm)` puts the frame (u along the street, v inwards, w up from the floor) on the street front from `sidequest.py`'s door, the building's corner and the gateway's entrance node; carves stay a voxel inside the outline (`Within`). Every way people walk lies on whole metres: Minecraft's 1 m blocks give a half-metre wall beside it the whole block, and turn chairs into posts. Fills `INSIDE` for voxelize.py: the `sidequest_inside` view (with `walk`) and a `meta.lamps` entry that lights the room at night. Check walkability on a bench with a BFS under walk.ts's rules (a 0.6 m body, every column under it) and on the 1 m downsample: a first version left the far end, the corridor and the toilet reachable only by jumping off the landing. |
| `landmarks_westend.py` | The WestEnd City Center by Nyugati: the mall, hotel, offices and cinema hall as one `Field` of zones (heights, brick, glass and metal facades, the roof garden's surfaces), the Millennium deck and the car park as fields with columns and decks, the tilted glass canopy as a `Quad` (a parallelogram plate) with its beams as a second `Quad` under it (straight lines on a turned grid), trusses and the steel tree as voxel lines; the entrance front's layout (`PIER`, `GLASS_TO`, `WEDGE`) is across the canopy's frame. Positions are measured from the outline's west corner (`NW0`); `view()` gives voxelize.py its `westend` view. Clears the generated trees inside the complex (`Scene.clear`). |
| `landmarks_hosok.py` | Hősök tere redone (`landmarks.heroes_square` calls `heroes`): the colonnades on one circle round the column, kings at OSM's statue nodes, the groups on the end piers, Gabriel's column standing on the chieftains' plinth, the paving's rectangles and meander bands; the Museum of Fine Arts, the Műcsarnok and Vajdahunyad Castle. Its `kit` is shared by the later modules: `column`, `row`, `temple_front` (a portico, +u outwards), `windows_on`, `side(fr, k)` (k quarter turns: side 1's +v runs along the old -u), `massing` (a hipped block on any outline), `keep(ctx, oid)`. |
| `landmarks_buda.py` | The Sándor Palace (front details on `edge_frame` of OSM's front edge) and the BME CH building (one `Field`: brick wings, the cream south front, the court's hall). |
| `landmarks_pest.py` | Corvin Cinema, Corvin Plaza, the Museum of Applied Arts, Semmelweis's Üllői út 26, the former Slovak Lutheran church with the gateway carved through Rákóczi út 57 along OSM's `building_passage` and the court paved to its door, St Margaret's at Lehel tér, Arena Mall, the MTK Sportpark hall. `block(S, g, fr, b0, top, fn)`: a `Field` over an outline with fn(d, U, V, a, hw) (d inside the outline, U/V in the frame, a = x + y for bays); `axis_frame`; `letters` (a 5 x 7 `GLYPHS` font). |
| `landmarks_kit.py` | Shared pieces for the late-November modules: `painted` (a Field over an outline from per-cell depth `d`, arc length along the outline `s`, grid `X`, `Y` and any extra fields), `styled` (a building in floors and bays with a flat or hipped roof), `compass` (a bearing as a grid vector). |
| `landmarks_ferenc.py` | The Ludovika Arena, Budapest Park (stage, VIP boxes, dance tent, container bars), the Groupama Aréna (stands, roof with FTC in the solar panels, ribbed skin) and the Telekom Campus beside it, the MVM Dome (crossing bands on a leaning oval) and Müpa (the travertine podium, its glass front and canopy, the halls' boxes, the Ludwig Museum's sawtooth). |
| `landmarks_ujbuda.py` | The MOL Campus (tower, crown, terraced podium), the Kelenföld power station (halls, tanks, striped chimney), Bikás Park (the M4 station's shell, the tennis air halls), Kelenföld station (the 1884 building, platform canopies), Etele Plaza, the BME campus building by building (`BME`: style and height per OSM id), Allee (with its glass vault), the Szent Margit Gimnázium; and two fixes: the A38's gangways (their OSM ways in `SKIP_WAYS`, so no road or deck of their own) and Rákóczi Bridge's red lighting masts (OSM maps them as buildings, which stood in the river as blocks). |
| `landmarks_vizivaros.py` | MOM Park, the Reformed church on Szilágyi Dezső tér, St Anne's and the market hall on Batthyány tér, St Teresa of Avila in Terézváros. |
| `landmarks_margit.py` | Margaret Island: the Water Tower and open-air stage, the Palatinus's 1937 block, the Hajós pool (hall, stands, air domes), the Musical Fountain and Centenary Monument, the Premonstratensian chapel, the Bodor well, the Japanese Garden (the footbridge spans the pond's narrowest neck), the Thermal and Grand hotels (`THERMAL`: height per OSM part), Árpád Bridge's girders and piers (a Field from `deck_top` over `ctx["river"]`). |
| `landmarks_var.py` | The Royal Palace's roofs (a carve Field above the eaves, then copper mansards and glazed halls; the dome's drum kept; `PAVILIONS` from the aerial), the Várkert Bazár, the funicular (`Slab`s between the stations), the tunnel's east portal, the Mary Magdalene Tower, the Hospital in the Rock's portal, the Cave Church and Pauline monastery. |
| `landmarks_baths.py` | The Rudas, Király, Lukács and Komjádi, Gül Baba's tomb; `ottoman()` draws a bath dome (drum, dome, crescent). |
| `landmarks_belvaros.py` | The Academy of Sciences, the Gresham, the Vigadó, the Inner City Parish Church and Klotild Palaces, Corvinus, the Párisi udvar, Franciscan and University churches, Szabadság tér's Stock Exchange, National Bank and US Embassy, the Postal Savings Bank, the Liszt Academy, the New York Palace, the Vígszínház. `helm()` (onion, spire, dome or tented cap) and `tower()` for the towers. |
| `landmarks_kulso.py` | Kerepesi Cemetery's mausoleums, arcades and pantheon, the Ludovika, the National Theatre and Ziggurat, the Papp László Sportaréna, the Northern Vehicle Repair Works, the Cistercian church of St Emeric (its OSM parts redrawn), Millenáris and the Mammut malls. |
| `landmarks_xl.py` | The late-November 2026 batch: the zoo's Great Rock (a height field of Gaussian peaks, cliffs and ledges) and Palm House, the House of Music (a Field: the perforated roof with its hills and gold underside on 28 columns over a glass ring), St Elizabeth's on Rózsák tere and the Greek Catholic church beside it, Szent József on Horváth Mihály tér, Déli station (hall, metro rotunda, platform canopies) and the National Athletics Centre (stands, membrane roof on its cable net, inclined compression truss, 48 pairs of columns). |
| `landmarks_city.py` | The second batch (Opera, stations, baths, zoo, museum, Bálna, church, wheel, memorial) on landmarks.py's toolkit: `DROP` and `NAMES` feed `Plan`, `BUILDERS` feeds `build`. Helpers: `base_under`, `facing`, `named_near`, `grid_of`/`dist_in` (Field grids), `windows`, `statue`, `Vault` (barrel vault shell), `Gable` (arched gable wall), `rock` (artificial mountain). |
| `landmarks_statues.py` | Runs last (it reads what the others drew in `S.prims`). `church_windows`: round-headed windows on every church and church part not already painted by a landmark (a paint prim targeting its wall id over its bbox). `statues`: every OSM statue/bust/sculpture node or small area on a pedestal, facing the nearest way (or the river), skipping facades, other levels and spots a landmark already fills (small fill prims within 3 m); `MONUMENTS` (by OSM id) are the curated ones, `gellert`, `turul`, `vorosmarty` custom builders. Both ideas from warsaw-vibe-voxel. |
| `tiles.py` | Export. Each 256 × 256 voxel window is built once: four level-1 tiles are written, compressed downsampled copies are kept for levels 2/4/8/16 and assembled at the end. |
| `sidequest.py` | SideQuest Bar (who made the map) from OSM by its website: the viewer's pin (`meta.sidequest`) and the `sidequest` view. |
| `climate.py` | Budapest's weather per day of the year from Open-Meteo's ERA5 archive (1995-2024, ±10 days): `climate.json`'s `snowy` (any snow in 30 years: none on days 124-285) gates the viewer's Snow, plus the shares of clear / cloudy / rain / snow days and lying snow for a "typical" weather later. `archive()` asks five years at a time and waits out Open-Meteo's per-minute limit (a 30-year request outlasts the proxy). After warsaw-vibe-voxel's. |
| `phenology.py` | `phenology.json` (FOLIAGE-CONTRACT): warsaw-vibe-voxel's per-class leaf-out / colouring / fall table (DWD east of 12.5° E, iNaturalist; vendored in `WARSAW`) moved to Budapest by thermal time from ERA5 daily means (Berlin and Dresden for the DWD region, Budapest's cell): leaf-out where Budapest reaches the region's degree-days over 5 °C, colouring and fall where its smoothed mean temperature falls to the region's; class 15 (Platanus) added; Warsaw's monthly lawn tints normalised to its summer and shifted the same way; `city` medians weighted by foliage.bin's cells when it exists. Both run at the end of `build_data.sh`. |
| `addresses.py` | The viewer's address search: OSM's `addr:street` + `addr:housenumber` and the named streets inside the map -> `web/public/data/addresses.json` (`[name, districts, x, z, [number, x, z, ...]]` per street, grid metres; 34 700 numbers on 2 265 streets, 0.6 MB, 256 KB gzipped). A name's points are clustered (350 m, way points at least every 100 m), clusters sharing a district joined, so a name used in two parts of town is two entries told apart by district (from the postcodes). Needs only `data/raw/osm.json`: seconds, run at the end of `build_data.sh` or by itself. |
| `minecraft.py`, `minecraft_blocks.py` | The tiles as a Minecraft world, and the blocks' colours (minecraft/README.md). |
| `publish_web.sh`, `publish_minecraft.sh` | The two deployments: the viewer to Cloudflare Pages (`wrangler pages deploy`, the project created first), the Minecraft server by rsync + ssh + `docker compose up -d`. |
| `overrides.json` | Hand fixes keyed by OSM id (the palace's height, hipped copper roofs and pale stone; Anker-ház; Vörösmarty n°1) and `add` parts (Anker-ház's two domed towers). |

**Mapillary token.** `fetch_mapillary.py` reads `MAPILLARY_TOKEN` from the environment and never writes it anywhere.
Keep it out of the repo (no `.env` in the project). Its output, `data/raw/mapillary/features.json`, is cached, so
rebuilds don't need the token. Run it with `uv run --with mapbox-vector-tile`.

**Two grids.** Analysis at 1 m (`W, D`; arrays `g`, `G`, `bz*`, `dtop`, `odist`, ...). Rendering at `VOX = 0.5`
(`F = 2`, `WF, DF` = 19200, 17152). In `build()`: footprints, parts and decks are rasterized again at 0.5 m (`fine_buildings`),
the ground (`ground_fine`) and roof distance fields are interpolated, roads (`gcol`) are painted at 0.5 m globally,
cornices are added under pitched eaves, then trees, point voxels (`PV`: lamps, railings, landmark lines) and
`LMS.apply()` (landmark solids). z is in voxels above `BASE` (94 m); `g` (1 m) is in metres.

**Tile format** (Warsaw's): gzip of counts uint16[(N+2)²], ground uint8[(N+2)²] (metres!), runs (z0, len, palette)
uint16, then detail voxels (x, y, z, palette) for levels 2/4/8 (thin things lost by downsampling, drawn at full size).
N = 128 cells per tile, 1-cell apron. Levels 1, 2, 4, 8, 16 voxels per cell.

## landmarks.py

- `Frame(ox, oy, oz, ang)`: origin on the 1 m grid, `oz` metres above BASE, +u at angle `ang` on the grid, +v at
  +90°, +w up. `fr.at(u, v, w, turn)` makes a child frame.
- Solids (`Prim` subclasses): `Box`, `TBox` (tapered), `Lathe` (profile `f(t)` turned about w, round or n-gon;
  `cyl`, `cone`, `dome`, `onion` profiles; `inner` hollows it), `Roof` (pitched, `hip`), `Arch` (round or pointed,
  opening along u), `Ellipsoid`, `Capsule`, `Slab` (between `zf(u)+a` and `zf(u)+b`: decks that follow a road), `Poly`
  (an OSM polygon extruded between absolute heights), `Field` (2D fields precomputed on the 0.5 m grid, e.g.
  distances to OSM rings, plus `fn(fields, w) -> ids`; absolute heights; the Puskás Aréna's bowl, roof and facade).
- Modes: `fill` (default), `carve`, `paint` (recolour only voxels whose palette id is in `targets`: windows on a
  wall), `under` (fill empty voxels only: pilasters that must not cut into a neighbour). `col` can be a function
  `f(u, v, w) -> ids` (0 = leave alone): ribs on domes, Zsolnay tiles (`zsolnay()`), rustication, stripes.
- Long thin things are voxel lines: `S.line`, `S.polyline` (chains, cables, hangers, truss members).
- Solids apply in insertion order; carve after fill. `Scene.apply` only evaluates a solid over its bounding box.
- **Height convention, a past bug:** in a frame standing on a base (`Frame(x, y, b0, ...)`) heights are relative;
  `Poly`, and frames with `oz = 0` (`seg_frame(a, b, n, 0)`, bridges), take absolute heights. Mixing them put the
  market hall's roof 16 m in the air once.
- Bases: `feat_base(ctx, osm_id)` is the median ground under an OSM building, in metres above BASE;
  `ctx["ground_m"](x, y)` is the ground at a point.
- Landmarks depend on hard-coded OSM ids (in `Plan` and each builder). If OSM changes one, that landmark is skipped
  with a log line `landmark X: skipped, OSM feature N missing`, and the rest still build. The Fisherman's Bastion's
  tower positions are lon/lat in `BASTION_TOWERS`.
- Hand-built bridges: add the OSM bridge name to `Plan.bridges` so voxelize.py skips its generic deck and piers (the
  ways on it are not painted either: `deck_col` paints tram, lanes and pavements). Give its geometry to
  `bridge_decks()` too: voxelize.py digs the roads that cross under each deck and keeps its bridgehead out of the lower
  quay. Over land, `approach()` fills solid wherever the headroom would be under 2.5 m and stands the deck on columns
  over the dug roads; `bank_pier()` opens over a road along the bank. Axes come from OSM's piers;
  `wet_extent` finds where the river ends along an axis; `circ_arch` makes a segmental arch; `figure` a simple statue.
  Lamps go through `ctx["lamp_post"]` so they light the night shader.
- Materials: `CLASSIC` (stone, no window grid), `ROOF`, `METAL`, `WINDOW` (21: dark glass, lit at night), `LAMP`
  (glows). Avoid `METAL` for reddish colours: the shader makes red metal glow at night.

## voxelize.py: ground, streets, colours

- **Ground** ("ground: bare earth"): FABDEM, plus a correction where the DSM sees open ground (no buildings or canopy
  within reach, on land): DSM − FABDEM clipped to −6..25 m, spread by normalized convolution (σ 2 and 6 cells of 8 m).
  Open excludes the blur of tall roofs (12 m + 0.8 × height). Then smoothing: gentle ground at σ 4 cells, the Pest bank
  (the land component east of the river, `pest8`) at σ 20 cells within itself. Then OSM `natural=peak` `ele` raises
  (Gaussian σ 40 m). Then OSM's RTK points (`triangulation_point=yes` / `survey_point` / `source=RTK`, not within 12 m
  of a bridge): a Pest-wide pass (σ 600 m, Pest points, applied in `pest8` only), then a local one (σ 150 m). The log
  prints the fit before and after (3.6 m → 0.1 m median) and the ground on named squares (Szent István tér 109, Deák
  tér 106.6, Szent György tér ~160). Without `dtm` in prep.npz it falls back to the old DSM-minus-buildings model.
  A landmark's dropped outline is open ground to this test unless `Plan.ground_keep` lists it (outline, height): the
  Hilton's roofs, read as ground, lifted Hess András tér 6 m.
- **Roads**: `road_profile(tags, kind)` -> lanes, lane width, parking each side, cycle lanes, tram, total width.
  `canyon()` cuts each way into 12 m pieces and narrows each to the room between buildings (`d_bld` − 2 m) and mapped
  sidewalks (`d_sw` − 0.9 m), min half-width 1.6 m. Then parking strips (`parking_lane`), lane lines (`mark`), kerbs.
  `gcol` (0.5 m) holds it all; the road mask must list every road class (asphalt, sett, parking, parking_lane, mark,
  kerb, rail, trambed, ballast).
- **Sentinel-2**: per-building median over the interior (≥3 m from the edge), z-scored over all buildings and mapped
  onto the palette's pitched/flat roof statistics; `f["s2_roof"] = (z, weight)`, used in `fuse()` when no OSM/override
  colour. Unmapped paving that S2 sees as green (≥40 m² patches) becomes garden with trees on a 9 m lattice.
- **Trees**: placed in the "trees" section (OSM nodes and rows, woods, parks, scrub, green courtyards, Sentinel-2 street
  trees, all with one seeded `rng`: one more draw moves every later tree); each tuple carries its source, tags and OSM id.
  Their first sizes only feed `canopy` (the ground model's open-ground test). Species, final sizes and shapes come after
  the ground, in "trees: species, shapes, the foliage grid" (`trees.Forest`), so tree work never moves the ground. The
  setting per tree: Margaret Island (`place=island`), park / wood polygons, Buda (`~pest8`) for the hills' mix, the
  distance to water (4 m blocks) for banks, the distance to buildings (`near_mask`, 10 m) for narrow streets and for
  crowns leaning off facades. Everything per tree is a hash of its position or OSM id (rows: the row's id), no `rng`.
  `Scene.clear` uses the final crown radius. In `build()` the trees near a window (`FOREST.reach` voxels) are drawn in
  index order, wood first (trunk, limbs: bark ids, in `leaf_ids` so the coarse levels skip them as detail), then
  leaves; over road cells (`ROADLUT` on `gcol`) nothing but the trunk is lower than 4.5 m above the trunk's foot (drive
  mode's buses). Crown shapes are cached (~3 400 keys, 35 MB of int8 offsets, ~20 s to make them all).
- **Foliage grid** (the contract with the viewer's seasons: `FOLIAGE-CONTRACT`, classes in trees.py's docstring):
  `foliage.bin` = gzip of two uint8 planes `cols × rows` (2 m cells, `ceil(W/2) × ceil(D/2)` metres): the class of the
  tree whose crown is highest in the cell (from each crown's cached footprint), and a byte of that tree's id (1-255);
  `meta.foliage = {cell: 2, cols, rows}`. Every leaf colour belongs to one class (`style.FOLIAGE`, asserted in trees.py),
  so a leaf voxel's class can be read back from its palette id. A bench writes `bench_<name>_foliage.npy` (the cells over
  the window; `foliage.j0/i0` in its json) and logs the check: the share of tree-leaf columns whose cell has a class and
  has that leaf's class.
- **Mapillary** ("street furniture seen by Mapillary"): last seen after 2019. Dense photo coverage multiplies
  detections (12 700 "lights" in one km² of the Belváros; traffic lights come as -front/-side/-back), so each kind is
  thinned with a KD-tree to a real spacing (lights 18 m, signs 22–30 m, bins 10 m, benches and racks 6 m; most
  recent kept). No traffic lights since Dec 2026 (taken out of `KINDS`; Raf found them irrelevant). Moved to a free cell within 4 m (`blocked` =
  buildings, roads, water, decks) or dropped; lights within 15 m of an OSM lamp are skipped. Zebras not within 12 m of
  an OSM crossing are painted 4 m wide across
  the nearest car road. Utility poles, bollards and catenary poles are in the data but not drawn.

## Minecraft (minecraft/, scripts/minecraft*.py, scripts/publish_minecraft.sh)

Full description in `minecraft/README.md`. Working knowledge:

- **Converter** reads the level-2 tiles (1 m cells, z in metres above BASE), one 512 × 512 region at a time with a
  one-cell apron from the neighbouring tiles. y = metres asl − 36: BASE 94 → y 58, water → y 62. Chunks are written
  in 26.x's layout (`world/dimensions/minecraft/overworld/region`), palette entries as compounds, `isLightOn 0`, no
  heightmaps (the server makes them). `minecraft_blocks.json` (from `minecraft_blocks.py`, which reads the client
  jar's textures) is all it needs from Mojang.
- **Teleports** (`views_to_landmarks`, `standing`, `Ground`): each view becomes a spot on the ground by its subject,
  not the camera's place: from the target towards the camera, the first 3 × 3 level patch under the sky that belongs
  to the streets (a component, steps ≤ 1 block, with `STREET` m² at ground level: courts, roofs and the Puskás pitch
  fail), then up to 12 m back. A second level per column (`low`) only carries connectivity (the deck under a bridge's
  tower, the road under a deck). `AERIAL` (overview) stays in the air; `walk` views stand on their floor.
- Materials map to block families (`FAMILY`); WATER and JET become water. Water once fell through to the generic
  family and the Danube came out as grey terracotta: check the preview's river when touching the mapping.
- **Plugin** (`bar.sidequest.voxelpest`, Paper API 26.3, Java 25): `VoxelpestPlugin` (landmarks, commands, flight,
  bounds, time, the map watcher that restarts the server on a new `map.yml` and reloads `config.yml` when it
  changes), `Protection` (every block-changing event cancelled unless `voxelpest.build`), `StatusServer`
  (`com.sun.net.httpserver` on 8765, counts only). Settings come from `$VOXELPEST_CONFIG` (the uploaded project file)
  with the jar's config.yml as defaults; `MAP_URL`, `BAR_URL`, `MC_ADDRESS` from the environment win.
- **Server**: `itzg/minecraft-server:stable-java25` (`TYPE=PAPER`, settings mapped from minecraft.env to the image's
  names in docker-compose.yml, e.g. `WHITELIST` -> `ENABLE_WHITELIST`: the image's own `WHITELIST` is a player list).
  `server/start.sh` is the entrypoint: it swaps the map, copies the plugin, writes what the image doesn't cover
  (bukkit.yml's allow-end, Geyser's auth-type), chowns what it wrote to `UID` (the image only chowns when /data itself
  isn't owned by it), sets `MODRINTH_PROJECTS` (`geyser:beta`, `viaversion:beta+`, `viabackwards:beta+`: Geyser only
  has betas on Modrinth, `beta+` prefers a release) and `PLUGINS` (Floodgate from GeyserMC: no Paper build on
  Modrinth), then `exec /start`. The status port is bound to 127.0.0.1 unless `STATUS_BIND` is set. `./bv server` runs
  the same compose file on `build/minecraft` + `build/mc-data` (`MC_MAP`, `MC_DATA`; `MC_UID=0` under rootless podman,
  whose root is you, else your uid); `restart: unless-stopped` brings it back when the plugin stops it for a new map.
  Aikar's old `-XX:G1RSetUpdatingPeriodMillis` stops Java 25; the image's `USE_AIKAR_FLAGS` doesn't use it.
- **Geyser** writes `auth-type: online` into its config; start.sh sets `floodgate` on every start.
- **Testing without a client**: mineflayer (`npm i mineflayer`) speaks up to 26.1. Against 26.3 through
  ViaBackwards, a 26.1 or 1.21.x bot gets kicked for "invalid player movement"; `version: '1.20.6'` works (ignore its
  PartialReadErrors). Use `ONLINE_MODE=false` for bots. Run `./bv server` and send console commands with
  `docker exec voxelpest-minecraft rcon-cli <command>`; `forceload add x z` before `execute if block`.
- The publish scripts can be tested without a server: put an `ssh` shim first in PATH that drops the options and
  the host and runs the rest with `sh -c`; rsync then copies locally. `XDG_CONFIG_HOME` points them at test settings.
- Page screenshots with the HTML overlays (`page.screenshot`) time out in SwiftShader while the render loop runs:
  render once, `renderer.setAnimationLoop(null)`, then take it.

## Viewer (web/src): this project's own

- World units are **metres**; tiles are in voxels: `Tiles.group` is scaled by `meta.vox`. three.js axes: x = grid
  column, y = height above `meta.base`, z = grid row. `meta.json`: `W, D, H` in voxels; labels, views, lamps in metres;
  views `[column, height, row]`; `views[k].label_hu`; `views[k].walk` (the camera stands on a floor indoors: walk mode
  goes there instead of to the nearest pavement); `sidequest.door` (the pavement in front of the bar) and `heading`.
- `engine/tiles.ts`: quadtree LOD (split where a cell covers more than `err` px, default 2.2; a tile shows until all
  four children are meshed), a worker pool, tiles unused for 10 s freed. `setFocus(x, z, r)` forces the finest level
  within r m of the walker or car; finest tiles come back with their columns (`columns(x, z)`). The tiles come in
  bundles of the four children of a tile (`tiles/{s}/{x}_{y}.pak`, vite.config.js): `pump()` fetches the bundles of
  the most wanted tiles (six at a time), cuts each tile's gzip out (`cut`) and hands the bytes to a worker; bundles go
  10 s after their last use (`sweep`). Their URLs are absolute (`new URL(..., document.baseURI)`). A tile
  leaving the view (its children or its parent took its place) dissolves over its replacement for 450 ms (`fading`):
  material.ts's eight `fading` copies define `FADE` and drop a growing share of pixels in a screen-space pattern, with
  their own program so the opaque one has no `discard`; drawn last (`renderOrder` 1), casting no shadow. `warm()`
  compiles that program ahead (`compileAsync`) at the start and whenever the sun sets or rises: `sun.visible` changes
  the light count, and three.js then recompiles every lit program. (`compile` where KHR_parallel_shader_compile is
  missing, Firefox: three.js warns otherwise.)
  **Shared buffers**: every tile draws with the same four corners (`position`) and six-entry index; `free()` takes both
  off a geometry before disposing it. `geometry.dispose()` deletes
  the index buffer too, and three.js doesn't rebind it in vertex arrays it thinks unchanged: the vertex array bound at
  the time (the last tile drawn) lost it, and that tile stopped drawing (Firefox: "drawElementsInstanced: Index buffer
  not bound"). (That was the old per-quad index; the rule stands for anything shared.)
  Chromium hides this in a slow SwiftShader run (the bound one is usually a dissolving tile's, not drawn again): to
  test, check `ELEMENT_ARRAY_BUFFER_BINDING` before each draw with a mesh drawn before the stale one.
- `engine/mesher.worker.ts`: faces from the runs (tops/bottoms merged per height where fully lit, sides as uncovered
  stretches merged along rows; AO in the merge key; faces out through the tile edge always drawn, the neighbour may be
  at another level). Every face is one instance of a shared quad, 16 bytes (Nov 2026; four 12-byte vertices before, so a
  third of the memory, at some cost in vertex rate: the shadow pass took twice as long on NVIDIA): `qa` Int16×4 (low
  corner in voxels, palette), `qb` Uint16×2 (size along u, v), `qc` Uint8×4 (face 0-5 | 8 for the other diagonal, the
  four corners' AO, ground m, level); material.ts's `quadCorner` makes the corners, in the depth material too (so
  `tiles.depth` is always set, with or without foliage).
  `job.see` (with foliage: `tiles.see`, 1 for LEAF palette ids): a leaf hides no other voxel's face, so the trunk and
  branches inside a crown and a wall behind a tree are meshed and show when the leaves drop (leaf faces against
  leaves stay culled: a bare crown is a shell of twigs round its branches).
- `engine/material.ts`: MeshStandardMaterial + onBeforeCompile. Procedural detail in voxel steps keyed on the
  material id (style.py): windows/shops on WALL/TENEMENT/CONCRETE (bay and storey from a hash of the palette index,
  faded to the facade average by `fwidth`), curtain walls, WINDOW, water, lamps, snow on up-faces (`look.snow`),
  wet surfaces in the rain (`look.wet`: darker, glossier, puddles on the street that mirror `look.sky` and glint
  under the lamps), lamp pools from `meta.lamps` (one byte a texel: the strength, splatted in JS, `LAMP_GLSL` the colour; 2 m/texel; its
  data and foliage.bin's are dropped once uploaded, `dropData`). No metalness: there is no environment
  map, so glass and water fake their sky reflection with emission. **Seasons** (`look.season`, filled by
  `engine/foliage.ts`; after warsaw-vibe-voxel's voxelMaterial.ts): `uGrass` tints green lawn palettes by month (flowers
  keep theirs); with `FOLIAGE` defined (only when `meta.foliage` exists, so the program without foliage has no
  `discard`), each LEAF voxel reads its 2 m cell's class and per-tree byte (`foliageAt`: that tree's date is the
  class's plus a triangular spread of ±2.45 sd) and is bare (dropped by `discard`, a share kept as dark twigs, more in
  a far tile's coarse blocks: `vS` is the tile level), fresh light green for a month after leaf-out, green, or turned
  to the class's autumn colour voxel by voxel; class 0 (hedges, roof gardens, planting off the tree map) never drops
  and dulls with the lawns; fallen leaves (`litter`) lie on the ground under deciduous crowns from leaf fall to 50 days
  after, thinner on paving. `makeMaterial` also returns `depth`, the shadow pass's material with the same drop
  (`tiles.depth` -> `customDepthMaterial`).
- `engine/sky.ts`: a solar ephemeris for Budapest (`sky.day`, the chosen day of Budapest's year; `instant(hour, day)`
  the slider's clock hour that day, CET/CEST), sky dome, sun
  with a camera-following shadow box (texel-snapped), hemisphere, moon, fog. `set(hour, weather.levels)`: snow makes it
  overcast as before; `cloud` (cloudy, rain) greys the sky (sodium orange at night), weakens the sun and draws it
  towards the zenith, and fades and softens its shadows (`shadow.intensity`, `shadow.radius`: uniforms, no
  recompile; the sun's `visible` never follows the weather), `rain` darkens it and thickens the haze; `deck` and
  `cover` draw the cloud deck (fbm in the dome's shader, only when `uCloud > 0`). `engine/weather.ts`: `Weather`
  (`set(kind, cover?, now?)`, levels eased in `update`), owning `engine/snow.ts` (flakes in a box that wraps round the
  camera) and `engine/rain.ts` (line segments in a 70 m box, the same wrap; fewer on small screens and at a low pixel
  ratio). Ported in spirit from warsaw-vibe-voxel's weather.ts / sky.ts (MIT, credited in the files and README).
- `season.ts`: the day of the year (`budapestDay()`, Budapest's date, not the browser's; `dateOf`, `dayOf`,
  `yearDays`), `parseDay` (`?date=MM-DD`, `YYYY-MM-DD` or a day of the year), `dayName` (Intl, "15 Apr" /
  "ápr. 15."), `snowy(day)` from `data/climate.json` (13 Oct to 3 May without it). main.ts's `setDay(d)` sets
  `sky.day`, `look.season.day` and the card, and turns a manual Snow into Rain on a date it can't snow (live weather
  is what it is). `engine/foliage.ts`: `loadSeasons(meta, season)` reads `phenology.json` (grass, classes) and, when
  `meta.foliage` exists, `foliage.bin` (gzip, DecompressionStream) into an R8 texture (class in the low four bits, four bits of the tree's byte
  above: half the memory), then `season.on`; missing
  files leave the trees (or everything) as they were. `treeColour(day, city)`: the city's trees on a day, for the date
  slider. To develop without the build's foliage.bin, any file in the contract's format will do (a dev-server
  middleware serving it and adding `meta.foliage` to meta.json).
- `live.ts`: live mode, the default. `budapestHour()` (the hour on Budapest's clock), `reading()` (WMO code → clear /
  cloudy / rain / snow: 0-2 clear, with `cloud_cover` drawing some clouds; 3, 45, 48 cloudy; drizzle, rain, showers,
  thunderstorms rain; 71-77, 85, 86 snow), `Live` (Open-Meteo `current=` for Budapest's fixed coordinates, no
  referrer or cookies, every 12 min while live and visible, again on `online`; a failure keeps the last reading for an
  hour, then clear). main.ts: `hour` follows `budapestHour()` every frame while live (`ui.setHour` once a minute,
  and the date at Budapest's midnight); the sliders, a weather button, the menu's Date, Hour and Weather rows and
  `__three.setHour/setDay/setWeather/setSnow` call `manual()`. `?hour=`, `?date=`, `?weather=` (or `?snow=1`) and
  `?live=0` start manual, at today / noon / clear unless given; `tools/shot.mjs` adds `live=0`.
- **Drawing only what changed** (main.ts's `frame`, Nov 2026; other visitors moving in sight, `net.peers.moving`, also draw it): `renderer.shadowMap.autoUpdate` is off; the shadow map is
  redrawn when `sky.follow` says its square or the light moved (in map and walk mode the square moves in steps of a
  64th of its width, the light in steps of 0.05°), when `tiles.changed` (any tile shown, hidden or dissolving) or the
  season did, and every frame in drive and fly mode (the vehicle's shadow). A still map with no input for a second, no
  tiles loading or dissolving and no rain or snow is drawn every `IDLE_MS` (~30 fps). Anything new that casts a shadow
  or animates in map mode must be added to those tests.
- `engine/world.ts`: collision queries on the finest columns (leaves and fountain jets are not solid; water is a floor).
- `controls/fly.ts`: the aircraft (`Flyer`; the flight model is the bullet below; gusts; touchdowns judged in `planeStep`/`rotorStep` (what is under each crash point, up to 0.5 m over it, is not an obstacle: the touchdown decides; water is a crash), crashes against `world.blocked`, the respawn over the last safe spot (`ABOVE`: higher for the plane and the helicopter); the drone's link quality (`link`, from distance and buildings sampled on the way home) and its rare slight glitches (`breakup`); the camera swung round by a drag or zoomed by the wheel (`orbit`, eased back after `IDLE`; never the drone's: `fpv`, it stays first person); the FPV camera tilted up 20° with motor buzz, the chase camera widening, pulling back, leaning and shaking with speed, and `controls/streaks.ts` in the air). `controls/aircraft.ts` their specs and models (drone, plane, heli, jet: the jet's gear folds away, `burner` is its afterburner's flame); `engine/feed.ts` the drone's analogue video feed (the scene drawn to a ~576-line target, then grain, colour bleed, tearing and snow in one pass; `?nofeed` turns it off); `ui/flyhud.ts` the picker and the HUD on a 2D canvas over the map (the OSD for the drone; for the others round instruments whose dials are drawn once per size and cached, with lagging needles; on a landscape phone (under 500 px high) no panel: small bare dials without names (`lean`) in the bottom row, as many as fit between the stick and the pedals (`slot`, measured from the DOM)).
- **Flight model** (`controls/flight.ts`, Dec 2026, fourth version, made livelier on 17 Dec, next bullet; no DOM or scene in it, so `cd web && bun test` (`test/flight.test.ts`) flies it and holds the handling to numbers: run it after any change. The second asked for angles (clunky: no rolls, mode switches), the third bent a real wing's forces by an angle of attack the nose had to find first: measured, 0.8 s to a bank, the bank drifting 40° in a pull, the jet's loop 19 s, the helicopter turning 6° in 2 s of full stick and the drone not at all). `Flight` owns `pos`, `vel`, `q`; fly.ts aliases them, shapes the sticks, judges crashes (`crashed` is only the touchdown's) and owns the cameras. **Aeroplanes** (`wingStep`, `AirSpec.wing`): the stick asks for a load factor, the path bends by it, and the nose is laid on the path with a small angle of attack. `kept` / `path`: the climb angle held with the stick let go, lowered when slow, so it never stalls by itself; `fell` levels it off after a stall. Roll is one law for every input: up to `KEY_ROLL` (0.82, what a held key and the touch stick give) a bank, past it a roll rate all the way round; let go it levels, except while pulled; stick over and pulled, the bank deepens to a level hard turn. A or D twice and held gives 1 (`tap` in fly.ts). Cheats: `turn` (sideways pull × 1.4 / 1.6), `ALONG` (75 % of gravity on the speed). **Rotors** (`rotorStep`, `AirSpec.rotor`): the stick asks for a velocity; fast, sideways is a banked turn and the velocity turns with the nose; slow, it slides. **Chase camera** (`follow`): the aircraft is the pivot, as the car is of chase.ts's. Two angles follow it with a lag (`camYaw` its heading, kept while it points straight up or down; `camPitch` 0.6 of its nose's pitch); the camera sits behind and above by them, level but for a 0.3 lean into the bank, and looks at a point straight over the aircraft (0.6 of the spec's `up`), on the line a drag or a controller's right stick swings it round, so the aircraft stays put on the screen (measured: within 0.05 of the screen in turns, 0.00 in a swing). Before, the camera's offset and the point looked at were eased as points in the world: the camera cut corners, the point looked at hung an eighth of a second of flight behind (15 m for the fighter), and it looked ahead of the aircraft until swung, so starting a swing slid the aircraft a fifth of the screen (Raf: "the pivot point is not right"). A version that rolled with the aircraft and shifted the picture over the panel (`setViewOffset`) he rejected at once. A roll with the stick held is kept on its line (`spin`: what the wing doesn't carry is made up); a controller's stick has some expo. With the instruments off the power bar is not drawn either. Collisions test `AirSpec.hull` points (forward, right, from, to above the base: the Cessna's wingtips at wing height, the helicopter's rotor tips at rotor height); on the ground an aeroplane under 14 m/s that hits something is put back a step and stopped. `edge()` turns aeroplanes back at the map's edge. Where no fine tile is loaded the ground is `farGround` (the relief).
- `engine/relief.ts` (`Relief`): the city from straight above, decoded from the tiles themselves (`tiles.raw(s, tx, ty)`: a tile's gzip out of its bundle; a few flat tones per column as a car game's minimap has them, `TONE`: water, road, track, green, building or deck (the top 3 m over the ground and not a tree's), other ground; a column under a tree takes its ground's tone; the surface kinds are streets.ts's `cls`): the whole map at the coarsest level once the map is up (`load()`, 81 tiles, 2 MB: `overview`, a canvas of 8 m pixels, and `groundAt(x, z)` from the ground bytes) and level-4 tiles on demand (`tile()`, 40 kept). main.ts's `groundAt` is the finest columns, else the relief, else 8.
- **Flying for fun** (17 Dec 2026; measured with a clumsy scripted player at roof height: 5 plane crashes in 100 s before, 0 or 1 after, and it stays low instead of being put back 150 m up). **Lever**: springs back; let go, a governor holds `cruise` (nothing on the ground), the last tenth is the boost (`smoothstep(0.9, 1, power)`), pulled it slows and brakes; pull + brakes is the hardest turn (`hard`). **Look-ahead** (`lookAhead` -> `flight.guard`, `look()` in fly.ts, setting `assist`): samples the columns every 9 m for `LOOK` seconds ahead; `over` lifts it over roofs, `below` keeps it under a bridge's deck when under is the shorter way; off while braking (that is how it lands) and in tricks. **Tricks** (`perform`, `trick`): roll, loop, cobra (jet), flip (drone), spin (heli), by X + direction, A + stick, or A / D twice; they fly their own path and end as they began; one pressed in another waits (`next`). **Touches**: `touch()` skips off water and bounces off roofs unless slow or braking; `against()` in fly.ts brushes past thin things, hops over a ridge, turns along a wall met under `KNOCK` m/s (the walls lie along the grid's axes, so undoing one axis of the step gives the wall's side), else `wreck()`; `respawn` goes back ~2.5 s. Rotors hover over the river on their `wash`. **Effects**: `controls/airfx.ts` (`Ribbon`: the wing tips' vapour; `Puffs`: spray, dust, sparks, fire), unlit, told the daylight. **Sound**: `engine/airsound.ts`, all synthesised (no files); created on the first flight after a press, suspended when nobody flies; setting `sound`, N, `#sound-btn`. The chase camera comes closer when a wall is behind it (`reach`). To test: the numbers in `test/flight.test.ts`; in the page put keys in `car.input.down`, and clear them, or the next aircraft flies with them.
- **From the seat** (Dec 2026): `controls/cabins.ts` builds the insides (dashboard, pillars, wheel or stick, `eye`, `tip` the gaze's rest, `dash` the dials' sheet). The outside stays drawn: its faces are single-sided, so from within the walls and roof vanish and the bonnet, wings and propeller are free. But a car's body outline has a flat waistline that covered the dashboard: `buildModel(k, true)` cuts a `tub` into it and leaves the cyclist's head off. `controls/seat.ts`: `Seat` (the camera and looking round; near plane 0.12, `outside()` puts 0.3 back), `Frame` (the cabin's place, kerbs eased). `car.first` / `flyer.first` are set every frame by main.ts's `seats()` from the settings `seat`, `droneCam` (the drone on a screen) and `vrSeat`. `ui/dash.ts` draws the dials' textures (`FlyHud.board`). `controls/drag.ts`: the one view drag.
- **The big map** (Dec 2026): `ui/mapsheet.ts` draws it (north up, any scale: relief tiles of level 8 / 4 / 2, the views, labels and, under 1.9 m a pixel, addresses.json's street names; `pick`), `ui/bigmap.ts` is the page over the screen (pointer, keys, pad), and the VR menu has a sheet of its own. `relief.ts` keeps what each column *is* (`kinds`), and `setTheme` paints it light or dark: main.ts picks by `sky.night` with some hysteresis, or `settings.mapTone`.
- `ui/minimap.ts`: `#minimap`, a round canvas (a click opens the big map) with the compass on its rim (N at `theta_deg - 90°` as a grid angle). main.ts fills `mini` (x, z, heading, radius, arrow) per mode each frame; it redraws only when its key (pixels moved, angle, relief version) changes. Under 5 m a pixel it draws level-4 tiles over the overview. Its frame is the page's glass (`#minimap`'s padding and border; the canvas draws only a soft inner edge), its place the Layout bullet's; on touch `--mm` on `body.has-minimap` is the room it takes at the top right (the fps panel and the toast stand clear of it).
- `settings.ts`: one JSON in localStorage (`voxelpest-settings`): minimap, northUp, names, speed, instruments (all / basic / off), invert, snapTurn, vignette, others (multiplayer), hints; `setSetting`, `onSetting`. Those in `QUERY` (hints) can come from the address (`?hints=0`, a desktop argument too) for the visit only: `saved` is what is stored, so they are kept only once changed in the menu. The menu's Settings page is main.ts's `settingRows` (a `MenuRow` each; `show()` hides the VR ones without a headset).
- **Layout** (Dec 2026, reworked; `style.css`'s last section, `ui/profile.ts`, `ui/padhints.ts`): one set of pieces laid out for how the page is held, `:root[data-input]` = `mouse` | `pad` | `touch` (`inputProfile`: touch is `pointer: coarse`; a stick moved or a button pressed makes it `pad` until the mouse moves, a key or a finger; `__three.profile.now`). Sizes are rem and the root's font size follows the screen (16 px at 1440 wide, 18.4 at 1920; with a controller 23 at 1920, for a TV across the room; 16 on touch), so nothing in style.css is in px but hairlines and media queries, and canvas code that draws by itself takes the scale (`flyHud.scale`, the minimap's `u`). `#top` is a grid `1fr auto 1fr`: `#brand` (the title, `#maker`: SideQuest Bar's pill with its site and the pin that flies to it, and `#pick-btn`), `#modebar` (`#modes`, and under it `#picker` with `#vehicles` / `#aircraft`), `#tools` (`#online`, `#time-btn`, `#places` the search, `#lang`, `#tut-btn`, `#vr-btn`, `#fs-btn`, `#menu-btn`; their cards open under them, on phones fixed under the row). **There is no bottom bar**: bottom left the minimap (mouse, pad; on touch it is under the tools, top right, the thumbs' corners being the stick's and the pedals'), bottom right the speed and `#credits` (one short line that opens the about box, which has the full list; hidden on touch and with a controller). Names, About, Help and the language are in the menu (the `?` and the language switch also in the tools where there is room). With a controller: no search, language, help or full-screen buttons (the menu has them), `.pk` marks show (View beside the modes, LB / RB at the picker's ends, Menu on the menu button) and `#padhints` bottom right says what the sticks and buttons do in this mode (`PadHints.set(mode, extra)`, strings `T().pad`; two columns filled from the corner, the speedometer over them by `--hints`; off by Settings > Controller hints or `?hints=0`). In the big map the controller's cross has the name under it (`.bm-here`), not in the bar: the centred bar moved with every name. Narrower: labels go one at a time (media queries at the end of style.css); under 900 px wide or 500 high the row of vehicles gives way to `#pick-btn` (`Ui.setPick`, opens `menu.show('pick')`) with the police lights' button under it. **An upright phone** (`max-width: 700px` and portrait): `#modebar` is a tab bar at the bottom (fixed, centred by auto margins: a transform would capture the fixed `#picker` inside it), `--tabs` its room; the stick and pedals stand over it. The flight instruments keep clear of all that through `flyHud.inset` (main.ts's `measure()`: top row, a top-right minimap, a bottom-left one, the tab bar, and `side`, the minimap's or the stick's and pedals' room at the ends of the bottom row, between which the panel shrinks) and tell the page their height (`--dock`: the tiles chip, the credit, the hints and an upright phone's stick stand over it). Checked with screenshots at 1440 × 900, 1024 × 640, 1920 × 1080 with a fake pad, 390 × 844, 844 × 390 and 1024 × 768 touch, 360 and 320 wide.
- **Menu and phones** (Dec 2026): `#menu-btn` (☰, every screen) opens `ui/menu.ts`, which gained Settings, About, Enter VR and, in drive / fly mode, a pick page (`MenuHandlers.pick()`: the vehicles or aircraft as a list). What shows of it on which screen is the Layout bullet's.
- **The map's pivot** (`controls/orbit.ts` `anchor()`): each frame, unless a mouse drag is turning the view, a finger is down, a pad turns or a flight is on, the OrbitControls target slides along the line of sight to where it meets the ground (`floor`, a march then a bisection): the camera doesn't move, only the orbit radius changes. Before, the target kept the height of the last view or of a Q / E move, and the view turned and zoomed about a point in the air or inside a hill.
- **Level camera**: fly.ts leans `camera.up` with the bank; `setMode` and `Flyer.place` set it back to (0, 1, 0).
- **VR** (`vr.ts`, WebXR immersive-vr; the button and the menu item show when `isSessionSupported`; reworked Dec 2026): the modes' controls keep steering the page's `camera`; the headset looks through `vr.camera` inside `vr.rig`, placed after them each frame (`steer()` before the controls, `place()` after, `sync()` after the render copies the head's world pose into `vr.eye` for `tiles.update`, the weather and the sky dome). `ref` / `refYaw` are the head's place and way in the room, taken by `recentre()` (a mode or a seat starting, the menu, and through the session's first half second, `settle`: its first frames have no head). **Map** (`vrmap.ts`, `Giant`): the rig scaled 1..2500; a grip holds the point of the city in that hand, two hold two (scale, turn and place from them); the ray finds a name sprite or marches to the ground (`aimed`); trigger goes there, A `land`s on foot, B the overview; `view(pos, target)` shows a page camera's view at the scale that puts it at the same height. Sprites need `frustumCulled = false` there (see the culling note below). **Walk**: the rig at the feet, `walker.yaw` from the head. **Drive and fly**: in the seat the rig is fixed to `v.frame` at `cabin.eye` (rolls and pitches with the cabin; a fixed cabin is what keeps it comfortable); from behind, and for the drone, level on a lagging heading, the dials (`dials`) low in `front`. Right stick pressed: `vrSeat`. **Menu** (`ui/vrmenu.ts`, Y): one canvas, drawn immediate-mode with its `hits`; pointing and the trigger; the game is paused and the pad muted while it is open, and `latch` keeps the closing trigger from being gas. Jumps go through `leapTo` (dark first), `vr.busy` darkens while a mode loads, `ui.said` shows toasts and hints in the headset. `input.xr` makes the two controllers the pad (`xrPad`: left Y is Menu, left X is the pad's Y). Comfort: snap turns, a vignette mesh on the camera driven by the rig's yaw rate and the speed's change. The wrist board is a CanvasTexture with the minimap's canvas. A headset's browser counts as a phone for quality (`headset` in main.ts). While the rig is scaled (map mode) the tiles are not frustum-culled by three.js (`tiles.setCull`): its XR union camera moves the near plane back by the eyes' distance in world units, so with a scaled rig every tile within ~3 m of the room went undrawn (Dec 2026, found in Chrome with the Immersive Web Emulator extension). **Performance on a standalone headset** (`vrtune.ts`, Dec 2026, after "freezing, lagging, glitching" on a Quest 3S): three.js's WebGL renderer has no multiview, so everything is drawn once per eye. Measured in IWER (Quest 3 profile, triangles a frame for both eyes): the coarsest level alone is the whole map, 3.9 M, and was drawn everywhere; map mode drew every tile, behind you too (culling off, below); the headset had the iPhone's 60 MB, half of it the coarsest level, so `tight` sat at its limit of 6 and tiles were dropped and fetched again as the head turned (which is also why `err` made no difference). Before: map 11-12 M, walk 5-6 M, drive 9.4 M with the shadow map redrawn every frame. Now: a reach (`tiles.reach`: nothing beyond it is shown or asked for; flying and over the map it grows with the height, 3 m a metre) with fog closing in there (density 1.7 / reach) and the far plane at 1.2 × reach; in map mode the tiles culled against each eye's own frustum, widened ~10° (`vr.eyeFrusta`, `tiles.cullTo`: a culled tile is put on no layer); 140 MB of tiles; no dissolve (`tiles.setDissolve`: its screen-space pattern differs between the eyes); shadows off unless Settings > VR: shadows (toggling `sun.castShadow` recompiles every program, so only at the way in and out while dark); 72 Hz (`updateTargetFrameRate`), framebuffer scale 0.85, near 0.1; `compileAsync(scene)` at the way in (a first exhaust puff compiled mid-ride was a long frame). Medium detail: map 3.2-5.3 M, walk 3.7 M, drive 4.3 M, fly 4 M. Settings > VR: detail (low / medium / high: `DETAIL`, reach and `err`) and VR: frame rate on the wrist (fps, the slowest frame, triangles, draws, tile MB). Every knob also from the address (`?vrreach=`, `?vrerr=`, `?vrbudget=`, `?vrcull=0`, `?vrhz=`, `?vrscale=`, `?vrfade=1`, `?vrnear=`: they win over the setting) and live as `window.__three.vrtune`. On the headset: USB in developer mode, `adb reverse tcp:5173 tcp:5173`, the Quest Browser at http://localhost:5173 (WebXR wants localhost or https), `chrome://inspect` for its devtools, Meta's OVR Metrics Tool for fps and GPU load. Untested on a real headset so far. Tested without a headset with IWER (`npm i iwer`; `new IWER.XRDevice(IWER.metaQuest3).installRuntime({ forceInstall: true })` in a Playwright init script: Chromium has a native `navigator.xr` that says no; `xrd.controllers.left.updateAxes('thumbstick', x, y)`, `updateButtonValue('trigger', 1)`); not yet on a real headset.
- `controls/walk.ts`: 0.6 × 1.8 m body, step 0.6 m, gravity, jump, pointer lock; `controls/drive.ts`: the vehicles
  (arcade: wheel heights → pitch/roll, 4 wheels or the bike's 2, which leans by v·ω/g instead; bumper tests across
  the leading end every ≤ 0.6 m, and points along the sides that only count if they were clear before the step, so a
  long bus can't cut a corner yet never sticks; R or water → nearest road; `Car(scene, camera, world, input, canvas,
  weather.levels)`). Speeds are m/s, `kmh` = |speed| × 3.6, and the position moves by speed × dt in world metres:
  measured flat out on Andrássy út, distance / integrated speedometer = 1.0000 (main.ts clamps dt to 0.1 s, so only
  below 10 fps does the world run slow). The wheels turn at most 0.42 of the rim's symmetry (`Model.period`) a frame,
  past which the wagon-wheel effect made them seem still or turning backwards at 50-90 km/h; `Model.blur`, discs over
  the rims sharing the wheels' instance matrices, fades in instead. `controls/chase.ts`: the chase camera (it owns
  `camera.fov` in drive mode): orbits round a pivot at the look height, `yaw` (positive: the camera to the vehicle's
  left) and `pitch` added to the spec's elevation, from a mouse drag on the canvas, a touch drag on the canvas or a
  `.label` (not the stick, pedals or buttons: their pointerdown targets differ) or the right stick (the left one
  steers); 1.5 s after the last input it eases back (faster when moving). Its heading lags the vehicle's; speed adds
  `feel.fov` degrees (6 more with the boost), comes 13 % closer and 22 % lower, `lag` hangs back with the acceleration,
  `feel.shake` near the top speed. A march from the pivot through `world.blocked` brings it in front of walls at once
  and lets it out slowly; `floor` keeps it 0.9 m over the ground. `controls/exhaust.ts`: puffs from `spec.exhaust`
  (the pipe's end and direction in the model's frame, `smoke` two-stroke / petrol / diesel), CPU-simulated in a pool
  (220, 90 on touch screens) and drawn as one instanced camera-facing quad set with a ShaderMaterial: no three.js
  lights, it finds the scene's hemisphere and directional lights once and sums them into `uLight`, plus the city's
  night glow and the tail lamps' red (`uTail`); the road's height per puff softens where it meets the road. `cold`
  is the month's (`WINTER`) or snow. `controls/streaks.ts`: streaks in a box that wraps round the camera (the rain's
  way), each the trail a still point leaves in a 0.09 s exposure, drawn as a quad 2 CSS px wide at its head (GL lines
  are 1 device pixel: invisible on a phone), faded towards the screen's middle; above 12 m/s. `controls/vehicles.ts`: `SPECS` (real
  sizes, axles, wheel radius, top speed, acceleration, turning radius, camera, `feel`, `exhaust`, `ground` 'road' |
  'bike' for where R puts it and where it starts: main.ts's `streetSpot`), `?vehicle=` > `voxelpest-vehicle` > taxi. `controls/models.ts` builds
  the five models with `controls/kit.ts` (vertex-coloured boxes, cylinders, tubes, extruded side outlines with arches
  cut by `archedBottom`, flat panels; `build()` merges per material, so a vehicle is 7-10 draw calls; six vehicles since Dec 2026 (the picker's order is `KINDS` and index.html's buttons: taxi, trabant, police, super, bubi, bus), the `super` one a 315 km/h wedge, for which drive.ts moves in steps of 0.7 m at most; **drifting** (drive.ts): `course` is the way the car moves, the heading only the way it points; they are the same (`bite`) except while `sliding`, which the handbrake starts in a turn above 6 m/s and the handbrake or the throttle keeps going: the car then yaws 1.8 times as fast, the course follows at no more than `slip` m/s² of sideways push (never over 70° apart), and going sideways scrubs speed; `car.drift` is the angle, for tests; shared
  materials in `mats()`, whose `lamp` / `tail` glow with the night, `tail` brighter while braking; wheels are one
  InstancedMesh, the rider's legs
  and cranks another (two-bone IK to the pedals); lettering on one CanvasTexture `Atlas` per vehicle, alpha-tested,
  the bus displays emissive: route `ROUTE` (7, to `DEST`), the destination beside it on the front and side). Decals and flat panels must stay inside the extrusion's flat face (outline minus the
  bevel), or they float over the rounded edge. Police lights are emissive only (a new light would recompile every
  program). `ui/vehicles.ts`: the picker (`#vehicles`, a `.seg` shown in drive mode under the modes; V / Shift+V, C the seat (main.ts),
  L lights, pad RB / LB / X via `poll()` in the drive frame).
- `engine/streets.ts` (`main.ts`'s `streetSpot(x, z, kind, R = 80)`, kind `'foot' | 'road' | 'bike'`; `findSpot` calls
  it): where to start. Per 0.5 m column, the footing: a run's top within 2 m of the ground byte with 1.8 m of headroom
  (under decks and arcades too; no roofs, no building insides, no water). A start: the surface within 1.2 m of the
  ground, a kind's surface by palette class (style.py's colours, rounded to 4 like Python: carriageway, cycle lane,
  track, soft ground, anything else hard is pavement), the same flat surface round it (±0.5 m on foot, ±1.5 m of road
  for a car), the nearest by distance plus a penalty (a walker prefers pavement to road by 4 m; anything overhead, an arcade or
  a deck, adds 25 m: the Parliament's riverside arcade was the nearest footing to its middle). Then it must lead
  out: a 4-way flood over footings (steps ≤ 0.6 m; cars: carriageway and tracks, ≤ 0.75 m) has to cover 5000 m²
  (cars 3000) or meet unloaded tiles 30 m away; Pest's inner courts are paved like pavements, at street level, and fail
  this (the Parliament's courts are 150-600 m²). Components are cached per call. Needs the finest tiles loaded round
  the point (`groundLoaded`); `setMode` tries 200 m if nothing turns up within the first radius (the river).
- `controls/orbit.ts`: OrbitControls for the mouse only (`ctl.touches` are null); touch is its own: pointer events on
  the window (so a drag may start on a `.label` or `#sq-pin`, which have `touch-action: none`), applied once a frame in
  `update()`. One finger: the ground-plane point (the pivot's height) under the finger stays under it, a flick glides
  (`glide`); two fingers: classified once they move 8 px, `tilt` (both vertical, same way, barely spreading) or
  `free` (zoom by the spread and turn by the angle round the point between them, then carry that point under the
  fingers' centre); double-tap zooms in, a two-finger tap out (`flyTo(..., arc = false)`). `bounds` keeps the pivot
  within 400 m of the map, for every input. Limits are OrbitControls' (distance 8-9000 m, polar ≤ 0.49π).
- `controls/input.ts`: keys, touch sticks and the Gamepad API (`poll()` once a frame, `pressed(b)` for a button's
  edge, `move()` for keys / touch stick / left stick together; `PAD` names the standard layout's buttons). Space and the
  arrows never reach the page (no scrolling, and Space after clicking a button jumps rather than pressing it again),
  except Space on a button reached with Tab (`:focus-visible`). `mute()` hides the controller from everything after it
  in this frame (sticks, triggers, buttons) without a held button counting as a new press once it ends. main.ts's
  `padButtons()` handles View (mode) and Menu (the menu); while the menu or the help box is open they get the pad and
  then mute it. Outside the menu the D-pad's up opens the big map; A is the trick button when flying; the right stick pressed changes the seat (drive, fly).
- `ui/menu.ts` (`Menu`, the `#app-menu` dialog, website and desktop app alike): while it is open nobody walks, drives or flies on (main.ts's `paused`: the mode's `update` is skipped; the picture, sky and weather go on; not in VR, where it never opens); Resume, Places and Time & weather
  (submenus), SideQuest Bar, Help (the tutorial), Full screen (`ui/fullscreen.ts`'s API where `#fs-btn` shows, the
  bridge's in the app), Quit (app only). The pad's Menu button opens and closes it; Esc opens it only in the desktop
  app (a capture listener: not when a card or dialog is open or the pointer is locked), and goes back or closes it
  everywhere (keydown default prevented, so a submenu's Esc doesn't close the dialog). D-pad or left stick ▲▼ (held:
  380 ms, then every 110 ms; a direction held across a page change waits to be let go), A or ▶ opens / chooses, B or
  ◀ goes back, LB / RB jump 8; mouse hover focuses, the ◀ ▶ glyphs of a row step. Time & weather is built from
  main.ts's `timeRows` (`MenuRow`: label, value, `step(d)`, `press()`, `on()` for a switch): a new row is one entry.
  A website full screen from the pad's A is refused by browsers (no user activation): a note says so in the menu.
- Mode switches: from the map, walk and drive start on the street nearest to the point the map looks at (`mapStart`;
  from more than 1.5 km out, at the bar: `atBar(m)`); between walk and drive the position is kept (`here()`); a place
  chosen while walking or driving goes in front of the view (`towards`), the Parliament and Kossuth tér to `meta.spawn` (the square by the flag, facing the Parliament; also the Minecraft spawn).
  `camera.updateMatrixWorld()` runs before labels and the pin are projected (they shook while the map turned: they
  used the previous frame's matrices whenever `tiles.update` skipped its own update).
- `i18n.ts`: EN/HU strings; `?lang=` > localStorage > `navigator.languages`. Place names: OSM `name` (Hungarian)
  vs `name:en`. The loading screen's inline script repeats the detection and its three HU words (it runs first).
- **Loading screen** (`index.html`, inline CSS and script so it shows before the bundle): a 64 × 26 block skyline
  (`ART`) drawn on a canvas block by block (placed blocks baked to an offscreen canvas), paced in time rather than
  frames (1.5 s for the whole skyline at most, 0.45 s for the rest once done: SwiftShader's 2 s frames once held the
  fade back for a minute). `window.bvLoader.progress(p, text)` from main.ts: 0.12 code running, 0.2 meta.json in,
  then 0.2 + 0.8 × meshed / (meshed + loading) (`tiles.meshed` counts every tile meshed); `done(then)` once
  `__ready`, finishes the skyline, fades, removes itself and calls `then` (the tutorial); `fail(text)` if meta.json or
  WebGL fails.
- **Full screen on phones**: `viewport-fit=cover`; `body` fixed at `100dvh` (fill-available before that), no
  scroll, `touch-action: manipulation`, `gesturestart` prevented (iOS ignores user-scalable=no). The renderer is sized
  from `#app` (ResizeObserver; `setSize(w, h, false)`, the canvas is 100 % by CSS), and the labels, the pin and the
  LOD use those `vw, vh`, not `innerWidth/innerHeight`. Every fixed element adds `--sat/--sar/--sab/--sal` (from
  `env(safe-area-inset-*)` on `:root`; a test can set them on `<html>` to emulate a notch). Where everything goes per screen and input is the Layout bullet's; on a landscape phone everything at the bottom sits `--by` from the edge (beside the home indicator).
- `ui/fullscreen.ts`: `#fs-btn` in the top row's tools (Fullscreen API or webkit's; the icon follows
  `fullscreenchange`, Esc included). Hidden without the API (iPhone Safari) and in the home-screen app;
  `fullscreenButton()` returns `{ on, toggle }` for the menu then, else null.
- **Address search** (`addresses.ts`, Dec 2026): the Places box also finds streets and house numbers, from `data/addresses.json` (scripts/addresses.py), fetched on the box's first focus and searched in the page (nothing typed is sent anywhere; `track('address', { house })` says only that one was chosen). `searchAddresses(q)`: folded accents, `u.` / `krt` / `rkp` spelled out, a leading postcode and "Budapest" dropped, the number last or first, also tried as part of the name (Október 6. utca); a number matches itself, a range that holds it on its side of the street (16 in 14-20), then as a prefix; a number OSM lacks gives the street. `Ui.list` shows them under the views, `main.ts`'s `goAddress` flies the map there (walk / drive / fly: `setMode` to the nearest street) and sets `ui/pin.ts`'s `#addr-pin` over the roof (the finest column's top once its tile is in); the pin's name walks from there, its cross removes it. Without the file (an older map) the box works as before. Not in the pad's menu (no text entry).
- `ui/locate.ts` (touch only, map mode): `#locate` over Places calls `geolocation.getCurrentPosition` when pressed,
  never before; `geo.ts` (`wgsToGrid`, a quadratic in lon/lat fitted to pyproj's EPSG:4326 -> 23700 turned by THETA by
  `scripts/geo_fit.py`, under 1 mm off; rerun it if `aoi.py` changes) puts it on the grid; inside the map a `#me-pin`
  dot and a translucent accuracy disc, and the map flies over; tapping the dot walks from the nearest street. Toasts
  for outside the map, denied and failed. Test with Playwright's `context.setGeolocation` and
  `grantPermissions(['geolocation'])`.
- `ui/time.ts`: the date and time card behind `#time-btn` (`data-w`: the weather's icon, sun or moon by the sun's
  height when clear; `#time-date` when the date isn't today, hidden under 480 px; then the time). `#live` in the card's
  head is an `aria-pressed` pill (red dot when on). `#date` and `#hour` are `role="slider"` divs styled as a `.seg`
  whose thumb is the pressed button with the value on it (`slide()`: pointer and keys for both; `--f` the fraction,
  ticks at `--d` / `--h`; the same calc in CSS and in `slide()`; a tick the thumb covers, or nearly, gets `.hid`).
  The date's ticks are month initials (`T().months`) mid-month, its thumb a leaf in `treeColour` (a twig when the
  city's trees are bare), its strip the trees through the year (`setCity` with phenology's city dates); keys ±1 day,
  Shift ±7, PageUp/Down a month, Home/End. The hour's strip is that day's daylight (`daylight(day)` from `sunAt`);
  arrows ±15 min (stopPropagation, or they fly the map), Shift/PageUp ±1 h, Home/End. `#weather` is a four-button
  `.seg` (icon over name, `data-w`); `offerSnow` disables Snow on dates it can't fall. Closes on a pointerdown outside
  or Esc; `peek()` shows it for 1.6 s (unused since the D-pad's keys went into the menu).
- `pwa.ts` (website only, not the desktop app): registers `public/sw.js` in production builds (the page and hashed bundles for a quick or offline start); `offline.ts`: "Save for offline" in the About box puts the shell and the whole map (the build's `offline.json`, written by vite.config.js's `writeOffline`, ~127 MB) into the `voxelpest-map` cache, resumable, then `data/offline-done.json` marks it complete; sw.js serves tiles from it first and meta.json etc. network-first, falling back to it, so its meta.json always matches its tiles. Only offline.ts writes that cache; tested by saving, killing the server and reloading with `context.setOffline(true)` and shows `#install-btn` in the About box when the browser fires `beforeinstallprompt`. `manifest.webmanifest`: display fullscreen, the desktop app's icon (`desktop/icons/icon.png` resized to `icon-512/192/180.png`; `favicon-16/32/48.png` and `favicon.ico` are the same picture with rounded corners). `_headers` keeps `sw.js` uncached. Bump `CACHE` in sw.js if the shell's caching rules change.
- `analytics.ts`: Umami, off unless `VITE_UMAMI_URL` and `VITE_UMAMI_ID` are set at build time (`UMAMI_URL`, `UMAMI_ID` in web.env through ./bv site and publish_web.sh; the dev server only with `UMAMI_DEV=1`). `initAnalytics()` adds Umami's script (no query string, no hash, Do Not Track respected) once the map is ready; `track(name, data)` / `trackSoon` (sliders: the last value after 2.5 s) send events: start, mode, vehicle, place, bar (flying there), bar-site (the card's link), time, date, weather, live, names, lang, help, menu, fullscreen, controller, minecraft, locate (the outcome only). `clean()` drops any value that isn't a short word, a whole number up to 1000 or a boolean, so no coordinate can be sent; never pass positions to it anyway.
- **Vehicles at night**: `kit.lampLit(lamps)` patches the vehicles' materials to add the city's lamp-pool texture (`makeMaterial().lamps`) to what they give back, as on the voxels (no lights: one would light and recompile the whole city); `underShadow` in models.ts is a soft dark patch under each vehicle (the sun's shadow map is coarse and there is none at night). The bicycle (`bubi` in the code and in `?vehicle=`; it carries no MOL Bubi name or logo since Nov 2026, and the picker calls it Bicycle / Kerékpár) has a rider modelled after the mayor (glasses, navy jacket, white shirt).
- **Phones' memory** (iOS kills a page that holds too much: random reloads, then "a problem repeatedly occurred"): tiles.ts drops each geometry's arrays once uploaded (`onUpload`; they doubled the map's memory, so nothing may read a tile's attributes later), counts `bytes` (16 per quad, plus the finest tiles' columns) and on touch screens keeps them under `budget` (60 MB; a phone's overview is 50): over it, tiles nobody asked for this pass go at once and `tight` scales `err` up until it fits, easing back under 85 %. Two mesher workers on touch, the lamp texture at 4 m per texel. Measure with `__three.tiles.bytes` / `.tight` per view. Since the arrays are gone, a lost WebGL context can't be rebuilt: main.ts stops the loop on `webglcontextlost` (event `contextlost`) and reloads on `webglcontextrestored`.
- **Version**: the about box shows `v` + the version (`#version`): `web/package.json`'s on the website (vite.config.js defines `__APP_VERSION__`), `desktop/package.json`'s in the app (`app.getVersion()` over the bridge's `version()`; `appVersion()` in ui/desktop.ts). Bump them together, with `mobile/package.json` and `quest/package.json`.
- **Crash recovery** (`recover.ts`): a note in localStorage (`voxelpest-alive`: mode, tile MB, seconds), refreshed every 3 s while the page is visible and removed when it is hidden or left; a start that finds it knows the last one died, sends a `crash` event (level, mode, mb, secs, tiles), and, on touch screens only, shows a toast and starts one level lighter, kept in `voxelpest-lite-2` with its date (a day without a crash and it tries one level up; a computer only reports) (0-3: pixel ratio, shadow map size or none, tile budget, `err`; `LEVELS`). `?lite=N` forces a level (`?lite=0` to compare), `?dpr=`, `?shadow=` (0: none), `?budget=` (MB), `?err=` try one thing at a time; `?fps=1` shows the tiles' MB, the level and what the last crash note said. What the iPhone's log showed (Console.app on a Mac, the phone selected, filter `WebKit`: WebContent's "memory usage statistics" lines): `phys_footprint_mb` 1266 ten seconds after loading with 95 MB of geometry, most of it compressed garbage outside the main heap: the mesher workers' typed arrays (grown outputs, slices of the tile's bytes), which Safari collects late. mesher.worker.ts now keeps one output between tiles and reads the tile through views, and on touch screens tiles.ts replaces a worker after 16 tiles (`recycle`): terminating it frees its heap.
- **Taps on phones**: the top row's buttons are ~30 px, so on touch screens a `::after` takes taps 10 px above and below them; controls have `touch-action: none` and main.ts's touchmove guard leaves `button, a` alone (a cancelled touchmove can cost iOS the click); `:hover` on `.seg` only where there is hover. A mode button shows `.going` from the tap until the mode is in. And a real hang behind "press it several times": `tiles.ready()`'s tiles went back from queued to new after 1.5 s unseen, so after one frame longer than that (a busy phone, SwiftShader) walk and drive never started; tiles with waiters now stay queued, and `setFocus`'s reach is measured on the ground (it used the camera's height, so from high up no tile was ever near).
- **A car sinking after a crash** (and the page reloading on an iPhone): `world.floor` answers -50 for a column that is solid past the step height (a post and the ground are one run), and a wheel gets onto a post's column when the car clips it between two side points; the wheel heights then dragged the car through the street, `rescue()` searched for a street (two floods of columns) every frame while it fell, and the page died. drive.ts: a wheel inside something solid keeps the car's height, and no wheel hangs more than 1.2 m under the highest; main.ts: `rescue()` at most once a second, and `onReset` / the walker go back where they last stood if no street is found. tiles.ts also keeps the finest tiles inside the focus (`held`): loaded ahead by `ready()`, they were freed after `keepMs` (4 s on phones) if their parents weren't in yet, and the car stood on nothing.
- **Bar and help (Nov 2026)**: (the bottom bar is gone: Layout, above); the help box has three tabs (map, on foot, vehicles: `Tutorial.show(tab)`, the walk and drive tabs list the `helpWalk` / `helpDrive` family split at ` · `), `first(tab)` opens a mode's tab on its first use (`voxelpest-tutorial-walk` / `-drive`), a pad's D-pad ◀▶ or LB / RB change tabs. `#fs-btn` sits beside the language switch. main.ts's `rescue()`: under `FELL` (6 m below the base) a walker goes back to the street nearest to where it last stood, a vehicle through `car.onReset`.
- `ui/tutorial.ts`: a `<dialog>` (showModal: Esc and the backdrop close it); tiles of a city patch (`.mw`, a CSS
  transform between `--a` and `--b` from one `tv-go` keyframes) under fingers / a mouse / keycaps / a controller (SVG).
  The set follows `isTouch()` and `input.pad.on`. Closing stores `voxelpest-tutorial=1` (in `close()`, and on
  the dialog's `close` event for Esc); `?tutorial=1` forces it,
  `?tutorial=0` and `?ui=0` skip it, and it only opens by itself when starting in map mode. A or B on a pad closes it
  (its button shows the A). Under the tiles, walking and driving in a line each (the `helpWalk` / `helpDrive` family
  of strings, also the website's help line; the `helpPad*` ones without "Controller:" and "View: mode", which ui.ts
  adds for the line); the footer's text follows the input and the desktop app (Esc / Menu: menu).
- `Ui.tiles(loading, meshed)`: `body.tiles-loading` (the `#status` chip at the bottom in the middle, over the flight
  instruments by `--dock` and an upright phone's tab bar by `--tabs`, with the `#tilebar` line along its edge) while `lod.loading > 0`,
  off after 400 ms idle; the bar is the share of this batch meshed. `?fps=1`: `ui/stats.ts` (fps, mean and worst
  frame ms, `renderer.info` draws and triangles, tiles), top right under the switches, or under the bar's card on
  phones narrower than 480 px.
- `ui/promo.ts`: the SideQuest Bar card and pin, and the "Play in Minecraft" card behind a feature flag
  (`minecraftEnabled()`: `?minecraft=1/0`, else `VITE_MINECRAFT`; off by default, and then no status requests). Its
  count from `VITE_MC_STATUS`, `api/minecraft` in dev (Vite's proxy to a local server), then api.mcstatus.io.
  `?promo=0` hides the overlays, `?ui=0` (`false`, `off`; `ui=0` as a desktop argument) everything over the picture:
  `body.noui`, which also covers the touch controls, hints, toasts and the fps panel; the menu still opens.
- Hosting (Cloudflare Pages): `public/404.html` must stay (without it Pages answers a missing tile with
  `index.html` and a 200, which the worker can't read; a 404 is an empty tile), `public/_headers` sets the caching,
  `vite.config.js` drops the map's tarball parts from `dist` and bundles the tiles: the four children of a tile in one `tiles/{s}/{x}_{y}.pak` (eight uint32 of offsets and lengths, then their gzips), which `engine/tiles.ts` fetches once and cuts up for the meshers; the dev server bundles `public/data` on the fly, and `public/data` keeps one file per tile for `minecraft.py`. Limits: 20 000 files, 25 MiB each (the map is ~6 000 bundles of under 1 MB).
  **Tile caching**: tile URLs are the same for every map, and map.side-quest.bar's Cloudflare zone turned Pages'
  `max-age=0` into 4 hours for `.bin` (its Browser Cache TTL), so a phone kept the old map's tiles under the new
  meta.json. The build (`versionTiles` in vite.config.js) writes a hash of every tile's path and bytes into dist's
  `meta.json` as `tiles.v`; tiles.ts asks for `...bin?v=<hash>`, `_headers` caches `/data/tiles/*` for a year, and
  `loadMeta` fetches with `cache: 'no-cache'`. `bun run dev` has no `v` (public/ is untouched). Check the live headers
  with `curl -sI` on both `voxelpest.pages.dev` and the custom domain: the zone only touches the latter.
- **Link previews**: index.html's Open Graph / Twitter tags, canonical link and JSON-LD use `%SITE%`, which vite.config.js's `siteUrl` replaces with `VITE_SITE_URL` (`https://$WEB_DOMAIN` through ./bv site and publish_web.sh; map.side-quest.bar without it). The image is `public/og.jpg`, 1200 × 630, cut from `docs/banner.jpg` (`magick docs/banner.jpg -resize 1200x630^ -gravity center -extent 1200x630 -strip -quality 84`).
- `window.__three` exposes `lod` (loading/shown/update), `render()`, `setMode`, `goBar`, `map` (MapControls), `tutorial`, `menu`,
  `weather`, `live`, `setHour`, `setDay(day of year)`, `day()`, `season` (the shader's season uniforms), `setWeather(kind, now)`, `setLive`, `car` (`setKind`, `update(dt)`, `chase.yaw/pitch`),
  `vehicles` (the picker) for `tools/shot.mjs` and tests (mock Open-Meteo with `page.route('https://api.open-meteo.com/**')`);
  `window.__ready` turns true once the coarse map is in (the loading screen then fades).
- Testing touch: Playwright with `hasTouch`/`isMobile` (Chromium then matches `pointer: coarse`) and CDP
  `Input.dispatchTouchEvent` with two `touchPoints` for pinch / twist / tilt. Drive mode: stop the loop
  (`renderer.setAnimationLoop(null)`) and step `car.update(1 / 30)` by hand with keys in `car.input.down`; a controller
  is an init script whose `navigator.getGamepads` returns a fake standard pad (`input.poll()` reads it). Vite keeps its dependency cache in
  `node_modules/.vite`: in a worktree whose node_modules is a symlink, run it with a config whose `cacheDir` is
  elsewhere, or it rewrites the main tree's cache.

## Multiplayer (multiplayer/, web/src/net/; Dec 2026)

Visitors on foot, in vehicles and in aircraft see each other; everybody connected is counted. A third deployment
(`scripts/publish_multiplayer.sh`, `multiplayer.env`, `multiplayer/docker-compose.yml`: Bun's image running the one
bundled file `build/multiplayer/server.js`), on its own host and subdomain; the viewer only has its address
(`VITE_MULTIPLAYER_URL` from `MULTIPLAYER_URL` in web.env / the Actions variable; none: no multiplayer, `net` is null in
main.ts). Or as an image: `multiplayer/Dockerfile` (context: the repository's root, `Dockerfile.dockerignore` sends
`server.ts` and `protocol.ts` only; the bundle is made on the build platform, so no emulation for arm64), built,
smoke-tested and pushed to `ghcr.io/sidequestbar/voxelpest-multiplayer` by `.github/workflows/multiplayer.yml`, run
on Coolify from `multiplayer/docker-compose.coolify.yml` (`SERVICE_FQDN_MULTIPLAYER_8787`, `ALLOWED_ORIGINS`
required; optional redeploy webhook: variable `COOLIFY_WEBHOOK`, secret `COOLIFY_TOKEN`). Podman builds it too, but
drops the HEALTHCHECK (OCI format). `multiplayer/README.md` is the description (hosting, proxy lines, Coolify, how it
works). Working knowledge:

- **Protocol** (`web/src/net/protocol.ts`, imported by the server too: `../web/src/net/protocol`, so it must stay free of
  DOM and three.js): binary, little-endian. STATE is 36 bytes up (kind, flags, aux, the sender's clock `t` in ms u32,
  f32 position, i16 quaternion, i16 velocity in cm/s, u16 `tag`: the nickname and colour, below) and 38 down (the same bytes + u16 id); HELLO, LEAVE, COUNT; WHO (the viewer asks) and ROSTER (id, tag, kind of
  everybody connected who has sent a state; answered once a second at most).
  `KINDS` is the wire's numbering (watch, walk, the six vehicles, the four aircraft): add at the end only, and bump
  `VERSION` if a layout changes (a viewer told another version stays by itself). Flags: brake, lights, LOW (gear down /
  swimming), and a 4-bit jump counter in the high bits.
- **Server** (`multiplayer/server.ts`, Bun.serve): a relay with no tick and no clock: each state is checked (size,
  finite numbers, kind), stored as the sender's last, and published at once to its 1024 m square's topic; a socket
  subscribes to its square and the eight round it (`move()`, 64 m of hysteresis) and is sent the stored states of the
  squares it newly hears. Kind 0 (map mode) is a watcher: counted, subscribed round what the map looks at, never
  relayed; it also subscribes to `far`, where every body's state goes at most every `FAR_MS` (200 ms; at once on a
  change of kind or a jump), and is sent everybody's last state on becoming one (`watch()`, `bodies`). A watcher near
  somebody gets their states on both topics: peers.ts drops a state no newer than the last, and LEAVE twice is harmless. COUNT goes to the `all` topic at most once a second. Limits: 64-byte messages, 64 a second (three such
  seconds close), `MAX_CLIENTS`, `MAX_PER_IP`, `ALLOWED_ORIGINS`, close on 96 KB of backpressure. `GET /status`.
  `bun test` in `multiplayer/` starts it on a spare port and talks to it with real WebSockets.
- **Viewer**: `net/link.ts` (the socket: reconnects with backoff, drops a minute after the page is hidden, never
  queues a state behind unsent ones), `net/multiplayer.ts` (`Multiplayer`: `frame(now, dt, me, night, eye)` once a
  frame from main.ts, which fills `me` in `tellMe()`; sends on the frame nearest to 1/30 s while anything changed,
  once a second otherwise; a jump is detected from the distance covered against the speed), `net/peers.ts` (the
  others' states buffered and played back), `net/avatars.ts` (their models).
- **Playback** (peers.ts; the comment at its top is the full account): states are kept in the sender's time; `base` is
  the smallest (arrival − sent) seen (creeping up 1 ms/s), `late` / `dev` the mean lateness and deviation against it,
  `delay` = half an interval + late + 3 dev + 2 ms, changed only when clearly off (`tuning`, eased: a first version
  re-tuned every frame and that playback-speed flutter was most of the jitter measured). Between states a cubic
  Hermite on x, z (y linear for walkers and vehicles) and a slerp; past the newest, velocity + acceleration + turning
  for ≤ 250 ms, the error eased out (`err`) when the next state lands; silences (> 250 ms between states) are not
  glided through; jumps snap. Measured with two headless pages (one driving with keys in `car.input.down`, the other
  wrapping `net.peers.update` to record the avatar per frame; network jitter simulated by delaying `peers.state`
  with setTimeout, in order): frame-to-frame speed change p95 0.35 m/s against the sender's own 0.13-0.23, the same
  with 40 ms of injected jitter (the delay then ~65-85 ms instead of ~25-35).
- **Avatars**: the first `Model` / `Craft` of a kind is built once and never shown; everybody's is `Model.copy()` /
  `copyCraft()`: the same geometry and materials (no new program), but its own tail-lamp and blue-light materials
  (`lit(x.clone())`: `Material.clone` doesn't carry `onBeforeCompile`), wheels and rider. `controls/person.ts` is
  somebody on foot: the bicycle's rider standing (models.ts's `RIDER` colours and `riderHead`), `kit.ts`'s `Limbs`
  (the instanced boxes the rider pedals with) walking by the speed, the head pitched as its owner looks. **Copies cast
  no shadow**: the shadow map is only redrawn when this visitor's own view changes (below), and a moving caster would
  leave its shadow behind; each has the soft patch under it. A new avatar is shown once `compileAsync` is done
  (`ready`). `peers.moving` joins main.ts's tests for drawing a still map every frame. No lights of their own.
- **Nicknames and colours** (`net/names.ts`): a random u16 kept in localStorage (`voxelpest-nick`), sent as the
  state's `tag`: 6 bits a thing (`THING`: Lángos, Pothole, Wrong Turn), 6 a title (`TITLE`: Granny, DJ, Saint), 4 a colour (`COLOURS`); no text on the
  wire, so nothing to moderate; never reorder the lists. `Multiplayer.rename()` draws another (Settings > Your
  nickname). peers.ts: `Label` (a canvas-texture sprite per visitor, `sizeAttenuation: false`, no depth test: over the
  head of whoever is within `NAME_M`, over the pin from the map) and `Pins` (one `Points` with a small shader, a
  dot in each visitor's colour with a white rim, on them; only in map mode, `update(..., pins)`). Sizes are CSS px (`unit`
  from the camera's fov and the canvas height).
- **UI**: `#online` in the top row's tools (hidden while not connected): this visitor's colour and, from 1600 px wide, nickname (`Ui.setNick`) and the count (`Ui.setOnline`); the chip is a button: `ui/players.ts` (`Players`, the
  `#players-card` over it) lists the server's roster (`net.who()` every 2 s while open, `net.onRoster`), this visitor
  first, then those out in the city, then those over the map; in map mode a row of somebody out in the city flies
  the map to where peers.ts has them (main.ts's `players`); dots in the visitors' colours on the minimap
  (`minimap.update(view, dots)`, x, z, colour number each); Settings > Other people (`settings.others`); `?multiplayer=0`; in dev also
  `?multiplayer=ws://host:port`. `?fps=1` shows online / near / ms behind.
- **Testing**: `./bv multiplayer` (port 8787) and `VITE_MULTIPLAYER_URL=ws://localhost:8787 bun run dev`; two
  Playwright contexts in one headless Chromium both get frames. `window.__three.net` (`online`, `peers.all`,
  `peers.lag`). To stop the local server from a script kill by port (`fuser -k 8787/tcp`): `pkill -f 'bun server.ts'`
  matches the shell running it.
- Not done: chosen names, chat, collisions between visitors, seeing where the far ones are outside map mode (the
  minimap's dots are then only the near ones), the pins and names in VR untested, exhaust and headlamp beams on the others' vehicles.

## Desktop app (desktop/)

Electron (45, Chromium 156) for WebGPU: Chromium has it on Linux, on Vulkan; WebKitGTK (Tauri, the first version,
Nov 2026) has none. Linux AppImage only, by electron-builder (config in `desktop/package.json`). `./bv desktop`: runs
`./bv site` (same env as publish-web), `bun test` (`site.test.mjs`, written for node:test, which Bun runs), `electron-builder`, then
copies `desktop/out/voxelpest-VERSION-x86_64.AppImage` to `build/` (~20 s). `./bv desktop dev [ARG=VALUE...]` loads
the dev server in a window (`VOXELPEST_DEV_URL`; reuses a Vite already on 5173, else starts `./bv web` in a session
of its own and stops it after), F12 for devtools. `cd desktop && bun run start ARGS` runs the release path from the
source tree (`../web/dist`). Files: `main.mjs` (main process), `preload.cjs` (the bridge), `site.mjs` (plain logic,
tested). Electron's binary comes on first use (`electron --version` fetches it).

- **Serving**: `web/dist` is an extra resource (`resources/web`, outside the asar), served from disk by the app's own
  `voxelpest://` scheme (`protocol.handle`, privileged as standard + secure + fetch + CORS: an origin of its own,
  module workers, a secure context for WebGPU). A missing file is a real 404 (the worker reads it as an empty tile);
  `resolve` decodes, then refuses `..`, `\` and NUL.
- **The bridge**: `preload.cjs` (sandboxed, context-isolated) exposes `window.voxelpestDesktop` (`quit()`,
  `fullscreen(on?)`) over `ipcMain.handle`, which only answers frames on the app's origin (or the dev URL).
  `web/src/ui/desktop.ts` reads it; with it the menu (`ui/menu.ts`, the website's too) adds Full screen and Quit: Esc (a capture listener: not when a card or
  dialog is open or the pointer is locked, so that Esc keeps closing those first) and the pad's Menu button open it;
  F11 toggles full screen. Keys inside it stop at the dialog, and main.ts mutes the pad while it is open. In the
  app the bottom bar has no help line (`#help`, the website's) and no full-screen button (`#fs-btn`, the website's
  Fullscreen API one) but the data sources (`#credits`); the help box (`ui/tutorial.ts`) carries the walk and drive
  help instead. `Menu.setApplicationMenu(null)`: no menu bar and none of its shortcuts (reload, zoom, devtools).
- **Arguments**: `key=value` ones become the page's query string; `--` ones are Chromium's/Electron's
  (`--remote-debugging-port=9333`, `--ozone-platform=x11`). Kiosk ones are read by both sides (`parseArgs` in
  site.mjs, `fullscreenAlways` / `noLinks` in desktop.ts): `fullscreen=always` (no menu item, no F11, the
  `fullscreen` handler won't leave it, and `leave-full-screen` puts it back) and `nolink=true` (`stripLinks`: every
  `a[href]` off the page's origin loses its href, kept so by a MutationObserver as the page rewrites them; the app
  opens nothing for a blocked navigation or `window.open`). Quit stays in the menu.
- **Links** (`will-navigate`, `setWindowOpenHandler`; http, https, mailto, minecraft only) go to `xdg-open` in
  `linkEnv`'s environment: the AppImage's (`APPDIR` and every variable pointing into the mount, `OWD` as the
  directory) and Chromium's own (`CHROME_DESKTOP`, `NO_AT_BRIDGE`, `FC_FONTATIONS`, `EGL_PLATFORM`,
  `ORIGINAL_XDG_CURRENT_DESKTOP`) undone.
- **Updates** (`update()` in main.mjs, electron-updater; `build.publish` is this GitHub repo): the packaged AppImage
  (`APPIMAGE` set) checks the latest release's `latest-linux.yml` on start, downloads in the background and swaps its
  file on quit; silent, failures to stderr, `update=false` (parseArgs) turns it off. `.github/workflows/desktop.yml`
  runs `./bv desktop` on a `v*` tag (which must equal both package.json versions) and makes the release with `gh`
  (the AppImage + `latest-linux.yml`; electron-builder itself stays `--publish never`); `workflow_dispatch` builds an
  artifact only. The map's LFS objects are cached by the pointer files' hash; the site's settings are Actions
  variables. To test without GitHub: two builds with `--config` copies of `build` whose `publish` is
  `{provider: generic, url: http://127.0.0.1:PORT}` (a `-c.publish.provider` override fails validation), the newer
  with `-c.extraMetadata.version`, its AppImage and yml served from a directory, the older run with
  `--ozone-platform=headless` until stderr says "installs on quit", then SIGTERM: the file is replaced.
- **WebGPU**: `--enable-unsafe-webgpu` only. Not `--enable-features=Vulkan` as often quoted: that is Vulkan for
  compositing, which native Wayland refuses ("'--ozone-platform=wayland' is not compatible with Vulkan") and the GPU
  process crashed in a loop. On the hybrid laptop: `requestAdapter` gives the Intel Iris Xe (gen-12lp) for
  low-power, the RTX 3070 Ti (ampere) for high-performance; WebGL (ANGLE, GL ES) runs on the NVIDIA.
- **Wayland**: native by default (Electron's `--ozone-platform-hint=auto`). In the nested headless KWin below,
  Chromium's frames stall (rAF fires a few times, then never; tiles stop) unless that KWin composites on the NVIDIA
  (`__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json` for both) or the app runs on
  XWayland (`--ozone-platform=x11`, with `kwin_wayland --xwayland`): both 60 fps. In software (no `KWIN_COMPOSE=O2`)
  it always stalls. A test compositor's limit, most likely; if the app ever stays on the loading screen on a real
  desktop, `--ozone-platform=x11` is the way round.
- **Testing**: off the user's screen, in a nested headless KWin, always focused: `KWIN_COMPOSE=O2 dbus-run-session
  -- kwin_wayland --virtual --width 1440 --height 900 --socket voxeltest --exit-with-session script.sh` (the script
  runs the app with `--remote-debugging-port=9333` and a CDP client: `Runtime.evaluate`, `Input.dispatchKeyEvent`
  for trusted Esc and F11, `Page.captureScreenshot` with the overlays). A window behind the lock screen (or fully
  covered) is suspended on KDE Wayland: no frames, no tiles. Gamepads: Chromium and WebKit give input only to the
  focused window, after a first button press. A virtual pad tests the real path: python-evdev's `UInput` with the
  Xbox controller's ids (045e:0b12, USB), keys and axes (D-pad: ABS_HAT0X/Y); /dev/uinput and the real pad are the
  user's only while the session is active (logind's uaccess), so not while it is locked.

## Phone app (mobile/)

Capacitor 9 (Dec 2026; Tauri was weighed: it compiles the frontend into the binary, which a 380 MB map is not for).
`mobile/README.md` is the description; working knowledge:

- `webDir` is `../web/dist`: `./bv mobile ...` runs `./bv site`, then `bunx cap sync <platform>`, which copies the
  site into `android/app/src/main/assets/public` or `ios/App/App/public` (git-ignored). `android/` and `ios/` are
  Capacitor's generated projects, committed, with our changes: `MainActivity.java` (immersive, screen on),
  the manifest's location permissions, `app/build.gradle` (version from package.json, `noCompress` for pak / bin,
  signing from `VOXELPEST_KEYSTORE*`, the map's module), `Info.plist`, `App.swift` (no status bar). iOS uses Swift
  packages, no CocoaPods.
- **The tiles on Android** are moved by bv from the app's assets to `android/mapdata/src/main/assets/public/data/tiles`:
  an install-time asset pack in a bundle (`./bv mobile android aab`; Play's base limit is 200 MB), part of the APK
  with `-PmapInApp` (`debug`, `apk`). Either way the WebView sees `https://localhost/data/tiles/...`.
- The page detects the app with `window.Capacitor.isNativePlatform()` (`mobileApp`, ui/desktop.ts; `body.in-app`).
- **`./bv site` unpacks the map when the parts are newer than `data/meta.json`, deleting `web/public/data` first**: not
  while a build is writing there. `cd web && bunx vite build` builds the site without that, and
  `./bv mobile android --no-build` then packages it (2 min, a 376 MB APK).
- Not yet tried: the app on a phone or the emulator (an AVD, Pixel_10, is on Raf's machine), the bundle, and
  anything on iOS (no Mac here: the Xcode project has never been built). `.github/workflows/mobile.yml` is likewise
  unrun.

## Quest app (quest/; Dec 2026)

The published site as an immersive PWA for the Meta Horizon Store, wrapped by Meta's Bubblewrap (`@meta-quest/bubblewrap-cli`, pinned in `quest/package.json`) as a trusted web activity: a ~360 KB APK with no copy of the site, opening `https://HOST/?quest=1` in the headset's browser engine. `quest/README.md` is the description. Working knowledge:

- `./bv quest key` (the keystore, `~/.config/voxelpest/quest.keystore`, alias `voxelpest-quest`, and `web/public/.well-known/assetlinks.json` from its SHA-256; **an immersive app whose site doesn't serve a matching assetlinks.json doesn't start**), `build`, `install`, `upload [CHANNEL]` (`ovr-platform-util upload-quest-build`; without `QUEST_AGE_GROUP` a draft). Settings in `~/.config/voxelpest/quest.env` (`quest/quest.env.example`). Not yet done with the real key: no assetlinks.json is committed.
- `twa-manifest.json` is committed; `build` writes this build's copy to `build/quest/` (version from `quest/package.json`, the key, the host from `QUEST_HOST` or web.env's `WEB_DOMAIN`) and runs Bubblewrap there non-interactively: `update --skipVersionUpgrade` then `build` (it skips regenerating when `manifest-checksum.txt` matches, so the Gradle patches in between stay: target and compile SDK 34, `mavenCentral()`, as Meta's guide asks), passwords through `BUBBLEWRAP_KEYSTORE_PASSWORD` / `BUBBLEWRAP_KEY_PASSWORD`, JDK and SDK through `--config=build/quest/bubblewrap.json` (never `~/.bubblewrap`).
- Bubblewrap's gotchas: the version name's key in the file is `appVersion` (`appVersionName` only in memory: it came out empty); it wants an SDK whose root has the command-line tools' `bin/` (`quest_sdk` links one up in `build/quest/sdk` from Android Studio's SDK) and `build-tools;34.0.0` exactly; it runs Gradle on JDK 17; `update` downloads the icon from the live site.
- The page (`main.ts`, `questStart`): `?quest=1` enters VR as soon as `isSessionSupported` answers (the tap on the icon is the activation, Meta says, if still fresh; else "Click anywhere to enter VR" and the next click or key), and `vr.busy` keeps the headset dark until `shown`. Tested in IWER (in VR after 1.7 s, before the map); the APK's manifest checked with aapt2 (`horizonos.pwa.APP_MODE` immersive, `com.oculus.intent.category.VR`, min SDK 29, target 34) and its signature with apksigner, with a throwaway key; not yet on a headset.

## Gotchas learned the hard way

- **Bridges in the surface model.** FABDEM removes buildings and trees, not bridges, and the DSM sees a deck over land
  as open ground: both lifted the streets under the bridgeheads to the deck ("merged" over/underpasses). The ground
  step now masks the bridges (`br8`) and fills under them from around. If a bridgehead looks merged again, check
  that first (`scratchpad`-style tools: a vertical slice of a bench window along the bridge, a height map of the
  first free voxel per column).
- **A hand-built deck under the ground** shows as steps, loose balustrades and trenches: voxelize.py digs the ways
  crossing it down for headroom and bares the buried deck. Margaret's Pest bank pier was set from the water while
  Jászai Mari tér stands 2.5 m higher (painting the deck onto the ground hid it). Print the voxel runs per column along
  the axis: the deck must be the top run everywhere past the bank.
- **A dropped outline is free ground to everything before the landmarks**: Sentinel-2 green (a grey-green roof reads
  as a courtyard garden and gets trees), tree placement (one more random draw shifts every later tree), street lamps
  and furniture, and the ground model's open ground (`cov`; the roof in the surface model lifts FABDEM round it). The
  Rákóczi hall did all of these. `Plan.ground_cover` (a module's `KEEP_GROUND`) feeds voxelize.py's `held` mask, which
  stands in for `bmask` there; only the Rákóczi hall is in it so far.
- **OSM parts inside a replaced outline** keep drawing unless dropped: Keleti's head facade is a separate 31 m part
  that hid the hand-built gable; Nyugati's entrance canopy (`building=roof`) hid the glass front. `Plan` drops the
  parts inside the Opera's and the baths' outlines; the stations list theirs in `landmarks_city.DROP`.

- **Discard before fwidth**: the dissolving tiles' `discard` ran early in the fragment shader (at clipping), and the surface code after it uses `fwidth()`; with some pixels of a quad discarded the derivatives are undefined, and on NVIDIA every pixel the dissolve kept came out black (a dark dithered square over each tile changing level). SwiftShader drew them right. The discard now comes last (after `dithering_fragment`). Found by reading pixels from the live site in Raf's Chrome (`readPixels` right after `__three.render()`, the fading copy on every shown tile).
- **Hashes in the shader**: `hash3`'s `fract(sin(dot(...)))` of voxel coordinates (thousands of voxels) came out
  exactly 0 for about one voxel in six in SwiftShader, so a "hash > leaf" test kept those leaves in January. Decisions
  that must be uniform (which leaves drop, which turn first, fallen leaves) use `ihash` (integer hashing, material.ts);
  the older `hash3` uses (colour jitter, window lights) are left as they were.
- **Memory**: the full build peaked near 5 GB on the 4.6 km map and takes ~13 GB (a bench too: the prelude is the whole map's) and an hour or more on the 9.6 × 8.6 km one; a container with 7 GB OOM-kills it if headless Chromium (SwiftShader)
  runs at the same time. Don't render screenshots during a full build.
- Screenshots in a cloud container run in SwiftShader: minutes each. Use `shadow=1024` and a small viewport.
  `tools/shot.mjs` renders synchronously before reading the canvas, and calls `gl.finish()` first: in headless Chromium on the NVIDIA laptop `toDataURL` right after `render()` read an unfinished frame in about half the runs (the sky alone, drawn first; the page itself showed the city, and readPixels or finish() before it fixed it). Anything else that reads the canvas in a test does the same. Every new three.js program (and a change in the
  light count, the sun setting or rising, recompiles them all) holds SwiftShader's GPU process for a minute or more
  when other jobs load the CPU: `page.screenshot` and even `page.goto` then time out. Keep browser tests in daylight
  unless night is the point, and wait for two animation frames before a screenshot. Playwright from Node: `require('playwright')` in a
  `.cjs` file (an ESM import doesn't find the global install).
- **Things in the air** (Dec 2026; `scripts/floating.py` labels the level-1 tiles' solid voxels, leaves aside, and lists
  every component with no way down to the ground: 3 666 of them, 641 000 voxels, before; 405 and 31 000 after). The
  causes, by size: OSM's `building=roof` (a block from 3 m up to a measured height, on nothing: now a 1 m plate under
  its roof, and where no standing building holds it, posts from `POSTS` drawn in `build()`); tree limbs cut off over
  roads and crowns' loose twigs, bare in winter (`Forest.draw` keeps only the wood joined to the trunk, decided
  before the window's cut, so `draw` takes a road lookup for the whole map); lamp posts whose foot ended in the air
  (`LAMP_POSTS`, set down in `build()` after the landmarks and carves); and landmarks: anything placed from an
  outline's bounding rectangle or a literal coordinate can miss the outline (the Gresham's and the Exchange's corner
  domes, the Academy's statues, a Széchenyi dome over the street, two palace pavilions: `landmarks_belvaros.inward`
  and the baths' `dome_at` now snap into the outline), a `Box` thinner than 0.5 m can miss every voxel centre
  (WestEnd's solar panels' posts), stepped or sawtooth roofs need their risers (National Theatre, the repair works).
  Buildings are shells (hollow inside), so a cap one voxel over its walls counts as floating: `lift` is the smallest
  gap under a component, `hover` the median; lift ≥ 1 m is what shows. Left: a few canopies beside a taller building
  (the 1 m "held" test takes the neighbour for a support), four generic viaduct pieces over railways, spire tips.
- **Floating buildings on slopes** came from the lower-wall band: `bl` (a part's lower wall) defaulted to the median
  ground, and its colour is 0 for outlines, so the band from the downhill ground to the median was empty. `bl` now
  equals the bottom unless a part has a real lower wall. `data/debug` gap checks: count columns with a building voxel
  over an empty gap above the ground (only cornices should remain).
- **Lower quays**: only Pest's trams seed the low quay (line 2 runs down there); Buda's run on the upper quay. Seeding
  them sank Szent Gellért tér and left Liberty Bridge's Buda end in a dip.
- To check tile data independently of the viewer, decode a tile in Python (counts / ground / runs as in
  `engine/mesher.worker.ts`: offsets are the cumulative counts, runs are (z0, length, palette) in cells of s voxels).
- **Aerial references**: Esri's World Imagery tiles (`server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/
  MapServer/tile/{z}/{y}/{x}`) answer from the container; resampled onto the grid (x right, y down) they line up with a
  bench window's top view (colour of each column's top voxel). For reference only: nothing derived from them goes
  into the data, except hand decisions (which Parliament parts are copper, where the Gellért's terraces are). Tall
  things lean in them: about (-0.063, -0.35) grid metres per metre of height round the centre (from the Parliament's
  dome), so a roof's outline must be shifted by its height before its colour is read.
- Reference photos: Wikimedia (commons API, upload.wikimedia.org) answers 429 from shared IPs. The Openverse API
  (`api.openverse.org/v1/images/?q=...`) with Flickr image URLs worked. Credits are in `docs/landmarks.md`.
- Hungarian Wikipedia pages fail through WebFetch; the Chain Bridge page worked, the others didn't.
- Wikimedia and Flickr image downloads can both answer 429. Mapillary's graph API (`graph.mapillary.com/images?bbox=`,
  then `/{id}?fields=thumb_2048_url,computed_compass_angle`) gives street-level photos with the token; panoramas are
  equirectangular with the compass angle at the centre column, so crop round the bearing to the subject.
- Sentinel-2 cloudless: EOX's tiles are JPEG at zoom 15 (~3 m pixels, 10 m real). A real orthophoto would plug into
  the same `s2` slot in prep.py (any RGB raster with a CRS).
- **After changing `aoi.py`, run `fetch_all.sh` again before voxelizing.** Downloads are cached, but the per-AOI
  filters (Átló heights, the OSM cut, Wikidata) must rerun. A stale `atlo_heights.json` once left the new areas'
  buildings at default heights.
- Builds are memory-bound: the 1 m rasters plus 0.5 m road colours fit in 7 GB. Don't make more global 0.5 m arrays;
  do 0.5 m work per window in `build()`.

## State and next steps

Done:
- 0.5 m pipeline and viewer.
- Thirty-nine landmarks: Parliament (with Kossuth tér's monuments and flag in landmarks_kossuth.py), Chain / Liberty / Elisabeth / Margaret / Petőfi bridges, Fisherman's Bastion,
  Matthias Church, Basilica (with its west front), Buda Castle dome, Liberty Statue, Heroes' Square, Great Market
  Hall, Dohány Street Synagogue, Puskás Aréna; in landmarks_city.py the Opera, Keleti and Nyugati stations, the
  Széchenyi Baths, the Museum of Ethnography, the Zoo (Great Rock, Elephant House, gate), the Bálna, the Ferencváros
  church, the Budapest Eye and the Soviet War Memorial; in landmarks_more.py the Gellért Hotel and Baths, BME
  Building K, the National Museum, the Kálvin tér skybridge and the Danube boats. Each in its own module (Nov 2026): Matthias Church
  (rebuilt whole), the Hilton, the Citadella with its flag (and the Liberty Statue turned to face down the east cut),
  the Erkel Theatre, the Rákóczi tér market hall, the Corvin Palace and the Europeum on Blaha Lujza tér, the WestEnd
  City Center, and SideQuest Bar inside and out.
- Ported from warsaw-vibe-voxel (Nov 2026): no lane lines in junctions, granite for paving-stone carriageways
  (`road_paving`), service roads taking their square's surface, `area:highway` carriageway values, the centreline check
  (`carriageway_cut` in report.json); pedestrian underpasses (`underpasses`, `carve_underpasses` in voxelize.py:
  footways at layer -1 outside buildings, floor 4 m under the smoothed street, stairs `level=-1;0` as open stairwells
  with a parapet); church windows and statues (landmarks_statues.py).
- City pass against street photos (Nov 2026, Mapillary poses in the scratchpad's `refs/street/poses.jsonl` style:
  x, y, yaw on the grid, shot with walk mode at the same spot): lighter facade palette (`WALLS`), lighter grey posts,
  street trees from Sentinel-2 ("street trees from Sentinel-2" in the log), Anker-ház's ochre and domed towers and
  Vörösmarty n°1's pale glass (overrides.json). Monuments clear the trees round them (`Scene.clear`).
- Bridge ends on two levels: bridges left out of the ground model, lower quays kept low under the bridgeheads, roads
  under hand-built decks dug for headroom, tunnels and covered ways near the river carved (docs/landmarks.md).
- Pink: violet and magenta building colours become a dusty rose (`style.tame`), satellite roof colours that drift
  pink become terracotta; flowerbeds are mostly foliage with two hashed bloom colours.
- Map extended to Széll Kálmán tér, the whole Városliget and the Puskás Aréna; FABDEM ground (Castle Hill fixed);
  street widths from lanes/parking within the street canyon; Sentinel-2 roof colours and green courtyards; Mapillary
  street furniture.
- Views: overview, parliament, kossuth, castle, chainbridge, chainarch, basilica, gellert, heroes, fishermans, matthias,
  liberty, elisabeth, market, rakoczi, synagogue, statue, citadella, varosliget, szechenyi, puskas, szell, margaret,
  petofi, opera, erkel, keleti, nyugati, westend, ethnography, balna, zoo, eye, gellerthotel, bme, museum, a38, hilton,
  blaha, sidequest, sidequest_inside (each with `label_hu`; `walk: true` starts walk mode where the view stands).
- The viewer rewritten as this project's own code (2026-11): map / walk / drive, time of day with the real sun, snow,
  EN/HU. Minecraft `/bar` teleports to the bar's door (`bar` landmark from `meta.sidequest.door`).
- Seasons (Nov 2026, after warsaw-vibe-voxel): a date slider in the time card (live: Budapest's date), the sun on
  that date, the trees through the year per class (phenology.py: Warsaw's DWD/iNaturalist table moved to Budapest by
  thermal time; plane trees added), fallen leaves, lawns by month, snow only around dates it can fall (climate.py).
  The trees' classes come from the tree build's `foliage.bin` (FOLIAGE-CONTRACT); tested on a provisional one made
  from the tiles' leaf columns.
- Desktop app (Nov 2026): the viewer as a Linux AppImage (`./bv desktop`), first in Tauri, then in Electron for
  WebGPU; full screen, with a menu (Esc, the pad's Menu button) to leave full screen, go to the bar or quit, and kiosk
  arguments. Electron tested in a nested KWin (WebGPU adapters, menu, kiosk, links, the AppImage); its controller
  path and native Wayland on the real desktop not yet (see Desktop app).
- Minecraft server (mc.side-quest.bar): converter, protected Paper server with landmark teleports and flight, Java and
  Bedrock, published on its own (`./bv publish-minecraft`), separately from the viewer (`./bv publish-web`); the
  viewer's SideQuest Bar card and the Minecraft card (feature flag, off by default). Tested locally end to end (start.sh, plugin, map swap on update, sync to a local target);
  not yet run on the real server.

Known weak spots, roughly by how much they show:

1. **Ground** away from OSM's survey points can be a few metres off (FABDEM is 30 m). Better DEM data (Lechner DFM,
   or the city's 2016 survey) would fix it.
2. **Parliament.** The courts' facades and the interior halls aren't drawn; the statues are simple figures.
3. **Synagogue**: its facade details and rose window are missing.
4. **Street level**: posts (lamps, signs) are a 0.5 m voxel thick, so they look chunky up close.
5. **Approximations**: the Bastion's towers are approximate, the Matthias roofs' Zsolnay patterns are coarser than
   the tiles (V rows, diamonds and rosettes at 0.5 m), and the bridges' sculptures are simple figures.
6. **Downsampling**: for levels ≥ 4, window glass gives way to wall (`low_ids` in `tiles.downsample`), so distant
   landmarks lose their painted windows (the shader's procedural windows on plain walls don't depend on the level).
7. **Walk/drive** collide only with the finest tiles' columns; a tile still loading stops you rather than letting you
   fall.

Workflow for a landmark:
1. Edit its builder.
2. `BENCH=<spot>`, then `preview.py`.
3. Run the full build (an hour or more).
4. Look at it with `./bv web`, `?view=...`.
5. Compare with the photos linked in `docs/landmarks.md`.
