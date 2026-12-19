# Budapest in voxels

![The Danube from above Margaret Bridge: the Parliament, the Chain Bridge and Gellért Hill](docs/banner.jpg)

A 9.6 × 8.6 km diorama of central Budapest in 0.5 m voxels, built only from free data, with over a hundred landmarks built
by hand. Look down on it, walk its streets, drive through it or fly over it in a small plane, a fighter jet, a helicopter or
an FPV drone, on a screen or in a VR headset, in Budapest's live time and weather or any day and hour of the year, in
English or Hungarian, alone or among the other visitors, who show on foot, in their vehicles and aircraft. It also runs
as a Minecraft server. Made by [SideQuest Bar](https://side-quest.bar);
inspired by Piotr Migdał's [warsaw-vibe-voxel](https://github.com/stared/warsaw-vibe-voxel), whose tile format it uses.

The map runs from Kelenföld station, Déli and Castle Hill to Keleti, the Városliget and the Puskás Aréna, and from
Árpád Bridge and the whole of Margaret Island past Rákóczi Bridge to the National Athletics Centre and the whole of Népliget.

## Screenshots

| | |
| --- | --- |
| ![The Chain Bridge and Buda Castle on a June morning](docs/screenshot2.jpg) The Chain Bridge and Buda Castle in June | ![The inner city in autumn rain](docs/screenshot1.jpg) The inner city in autumn rain |
| ![Heroes' Square and the Városliget under snow](docs/screenshot3.jpg) Heroes' Square and the Városliget in December snow | ![A police car on Blaha Lujza tér](docs/screenshot5.jpg) Drive mode: a police car on Blaha Lujza tér |

![Riding a bike in drive mode](docs/screenshot4.jpg)

Drive mode on a bike.

## Quick start

Everything goes through `./bv` (`./bv help` lists it all). Needs [uv](https://docs.astral.sh/uv/), Node 22+ and
[Bun](https://bun.sh); for the Minecraft server also Docker or podman, and JDK 25 with Maven to rebuild its plugin.

```
./bv setup               # checks the tools, installs the dependencies, unpacks the shipped map
./bv web                 # the viewer at http://localhost:5173
./bv server              # the Minecraft server on this machine (asks once about the Minecraft EULA)
./bv multiplayer         # the multiplayer server on this machine (MULTIPLAYER_URL=ws://localhost:8787 ./bv web joins it)
```

After changing the map:

```
./bv voxelize            # rebuild the map from the cached sources (~25 min; ./bv map downloads them first)
./bv pack                # pack it into the shipped 19 MB parts, for git
./bv minecraft           # rebuild the Minecraft world from it (~5 min); ./bv server picks it up and restarts
./bv publish-web         # publish the viewer to Cloudflare Pages (~/.config/voxelpest/web.env)
./bv publish-minecraft   # publish the Minecraft server   (~/.config/voxelpest/minecraft.env)
./bv publish-multiplayer # publish the multiplayer server (~/.config/voxelpest/multiplayer.env)
./bv desktop             # the viewer as a Linux desktop app: build/voxelpest-VERSION-x86_64.AppImage
./bv quest build         # the site as a Meta Quest app (Horizon Store): build/voxelpest-quest-VERSION.apk
```

The prebuilt tiles come as 19 MB parts (`web/public/voxelpest-data.tar.gz.part-*`), which `./bv unpack` unpacks to
`web/public/data/`.

## Controls

| Mode | |
| --- | --- |
| **Map** | drag to turn, right-drag to move, scroll to zoom; W A S D fly. Click a name to fly there |
| **Walk** | click to look with the mouse; W A S D walk, Shift runs, Space jumps |
| **Drive** | W / S gas and brake, A / D steer, Shift boost, Space handbrake (in a turn at speed it starts a drift: keep the throttle on to hold it, steer the other way or lift off to catch it), V changes vehicle (taxi, Trabant, police car, supercar, bicycle, bus), R back on the road |
| **Fly** | V picks the aircraft: an FPV drone, a small plane, a helicopter or a fighter jet. W / S pitch, A / D turn (twice: a roll), X with a direction: a trick, Q / E yaw, Space / Shift faster and slower (or up and down), T back in the air, N the sound |

The aircraft are made to be flown low and hard. The plane and the fighter hold their cruise by themselves: Space speeds
them up (all the way is the boost: the fighter does 670 km/h), Shift slows them and then brakes, and S with Shift is the
tightest turn there is. A / D bank into a turn that stays level, W / S dive and climb, and let go they keep the climb
or the level they had. The helicopter and the drone go where the stick is pushed, bank round turns when they fly fast,
and stop and hover when you let go; Space / Shift climb and sink.

**Tricks**: A or D twice is a roll; X with a direction held is a roll, a loop, the fighter's cobra, the drone's flips or
the helicopter's pirouette.

They lift themselves over what is ahead, or duck under a bridge (Settings can turn that off), skip off the river and
scrape along a wall met at a slant. Only hitting something hard or square on is a crash, and a second later you are back
in the air a little way before it. To land, hold Shift all the way down onto anything flat and dry. Held back with
no speed left, the plane and the fighter stall until you let go. Flying has sound (N switches it, or the button beside the
aircraft). The drone is seen through its analogue video feed, the others have panels of round instruments with the
power on a bar beside them. Drag to swing the camera round the aircraft, the wheel to zoom.

A round **minimap** with a compass (the N on its rim) shows where you are, light by day and dark at night: it turns with
your view, or keeps north up (Settings). A click or a tap on it, M, or the D-pad up on a controller opens the **map of
the city** over the whole screen: drag and zoom it, press a place or any spot, and go there. Driving and flying, C (or
pressing the right stick, or the wheel button) changes between the seat and the view from behind. The **☰ menu** has the places, the date, time and
weather, the vehicle or aircraft, help, and **Settings** (kept on the device): language, minimap, place names,
speedometer, how many flight instruments, the pitch stick's direction, VR comfort. The page lays itself out for a mouse, a
controller (bigger, for a TV, with the buttons' names on screen) or touch (on an upright phone the modes are a tab bar
at the bottom); what doesn't fit lives in that menu.

**VR**: with a headset (WebXR, e.g. the Quest's browser) a VR button appears at the top and in the menu. In map mode
you stand over the city as a giant and move it by hand: hold a grip to drag it, both to stretch and turn it. Point at a
place's name or at the ground and pull the trigger to go there; A walks from the spot pointed at, B shows the whole
city; the sticks move, turn and zoom. Walking, the left stick walks the way you look. Driving and flying you sit in
the cabin; pressing the right stick changes to the view from behind, with a level horizon. Triggers are gas and brake (or
up and down), the grips change vehicle, X puts you back on the road or in the air. **Y opens the menu**: the places, the
map, the date, the hour and the weather, the modes and vehicles, the settings. Turning is in steps and the view narrows
while the world turns or speeds up; both can be switched off. The left wrist carries the minimap, the clock and what the
buttons do.

Keys 1, 2, 3, 4 switch modes. Touch screens and controllers are supported; the **?** button shows the controls for the
device in hand.

## Documentation

- [mobile/README.md](mobile/README.md): the Android and iOS app (`./bv mobile`)
- [quest/README.md](quest/README.md): the Meta Quest app for the Horizon Store (`./bv quest`)
- [docs/viewer.md](docs/viewer.md): the viewer in detail: controls, vehicles, seasons and weather, URL parameters, code layout
- [docs/data.md](docs/data.md): building the map: sources, build steps, how the data is fused, known limits
- [docs/landmarks.md](docs/landmarks.md): the hand-built landmarks, their dimensions and photo sources
- [docs/publishing.md](docs/publishing.md): the web deployment, the Minecraft server, analytics, the desktop app
- [minecraft/README.md](minecraft/README.md): the Minecraft server's setup, commands and conversion
- [multiplayer/README.md](multiplayer/README.md): the multiplayer server: hosting it, and how visitors are kept in step

## Licences and credits

- **Code**: [MIT](LICENSE), © 2026 Rafael Keramidas (SideQuest Bar). Inspired by [warsaw-vibe-voxel](https://github.com/stared/warsaw-vibe-voxel) by Piotr Migdał
  (MIT, © 2026): this project uses its tile format (`scripts/tiles.py`, read by `web/src/engine/mesher.worker.ts`), and
  `scripts/tiles.py`, `scripts/osm.py`, `scripts/osm_pbf.py` and `scripts/style.py` (`parse_colour`, the ground palette)
  started from its scripts. The viewer (`web/src/`) is this project's own code; it uses three.js's OrbitControls. Its
  rain streaks (`engine/rain.ts`), the cloud deck's noise (`engine/sky.ts`) and the wet streets (`engine/material.ts`)
  follow warsaw-vibe-voxel's `weather.ts`, `sky.ts` and voxel material; the seasons (`scripts/phenology.py`,
  `scripts/climate.py`, `engine/foliage.ts`, the trees and lawns in `engine/material.ts`) follow its phenology, climate,
  foliage and voxel material, and use its phenology table (DWD and iNaturalist dates, autumn colours and lawns from
  Commons photos).
- **Weather**: [Open-Meteo](https://open-meteo.com) (CC BY 4.0), asked for Budapest's current weather in live mode;
  its historical archive (ERA5, Copernicus Climate Change Service) for the climate and the phenology's shift.
- **Phenology**: Deutscher Wetterdienst, Climate Data Center (phenological observations, via warsaw-vibe-voxel);
  iNaturalist leaf annotations.
- **Data**:
  - © OpenStreetMap contributors (ODbL)
  - Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS
    by the European Union and ESA
  - FABDEM V1-2 (Hawker et al. 2022, University of Bristol, CC BY-NC-SA 4.0)
  - Sentinel-2 cloudless – https://s2maps.eu by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2023,
    CC BY-NC-SA 4.0)
  - Mapillary map features (CC BY-SA 4.0)
  - GlobalBuildingAtlas (Zhu et al. 2025, TUM, CC BY-NC 4.0)
  - Copernicus Urban Atlas Building Height 2012, as joined by Átló (atlo.team/boda)
  - Wikidata (CC0)
  - BKK GTFS

The generated tiles inherit the data's non-commercial, share-alike terms (GlobalBuildingAtlas, FABDEM, Sentinel-2
cloudless, Mapillary): check them before publishing.
