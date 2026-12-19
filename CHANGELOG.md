# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.2] - 2026-12-19

### Added

- VR: a Meta Quest app for the Meta Horizon Store, which opens straight into the headset (built with `./bv quest`).
- VR: in the settings, VR: detail (low, medium, high: how far the city goes and how fine it stays), VR: shadows, and
  VR: frame rate on the wrist.
- Viewer: on the big map, the name of the place under a controller's cross; the controller hints are more compact,
  and Settings > Controller hints (or `?hints=0`) hides them.

### Changed

- VR: much lighter on a standalone headset such as the Quest: the city ends in fog a few kilometres away (further when
  flying or looking down from high over the map), the map on the table draws only what you can see, tiles change
  their detail without dissolving, the headset gets more memory for tiles, there are no shadows unless asked for, and
  it asks for 72 frames a second. Measured in an emulated Quest, a frame now draws a third to a half of what it did.
- Multiplayer: a fault with one visitor's connection no longer ends everybody's, and visitors are told when the
  server goes down for a restart, so they reconnect.

### Security

- Viewer: Vite 8.4.4, for its dev server's remote code execution advisory; three.js r187.
- Desktop app: Electron 45.8.2; the build tools' vulnerable tar, cross-spawn, semver and minimatch patched.
- Phone app: Capacitor 9.2, and a patched tar in its build tools.

## [1.3.1] - 2026-12-17

### Added

- Viewer: every vehicle and aircraft from the seat, with a cabin of its own: the dashboard with working dials, the
  wheel, yoke or stick that moves, the bonnet or the propeller ahead. C, pressing a controller's right stick, or the button beside the vehicles
  changes between the seat and the view from behind (the drone too).
- Viewer: the map of the city over the whole screen, with the places' and streets' names: a click or tap on the minimap, M,
  the D-pad up on a controller, or the menu. Drag, zoom, press a place and go there over the map, on foot, driving or
  flying.
- Viewer: the minimap and the big map are light by day and dark at night (Settings > Map colours keeps one of them).
- Viewer: tricks in the air: a roll, a loop, the fighter's cobra, the drone's flips, the helicopter's pirouette (X with
  a direction, A with the stick on a controller, or A / D twice for a roll).
- Viewer: flying has sound, made in the browser: engines, wind, afterburner, stall horn, knocks and splashes (N, the
  button beside the aircraft, or the settings switch it off).
- Viewer: vapour off the wing tips in hard turns, spray over the river, dust under the helicopter, sparks and fire.
- VR: a menu in the room (Y on the left controller), worked by pointing: the places, the map, the date, the hour and
  the weather, the modes, vehicles and aircraft, the settings.
- VR: driving and flying from the seat by default, the view fixed to the cabin; pressing the right stick changes to
  the view from behind, with the dials hanging low in front of you. Messages show in the headset too.

### Changed

- VR: the map is moved by hand. A grip held drags the city, both grips stretch and turn it; the trigger goes to the
  place or the spot pointed at, A walks from there, B shows the whole city. Names stand over the places, and
  moving somewhere else happens in the dark rather than with a jump.
- Viewer: the aircraft fly anew. The nose always goes where the aircraft does, the stick part of the way over holds a
  banked turn and all the way over rolls, and let go they keep their climb or level turn to the degree. The plane and
  the fighter turn tighter and answer sooner (the fighter loops in 9 s rather than 19); the helicopter and the drone
  bank round turns instead of sliding through them, and stop in about half the time.
- Viewer: the throttle springs back: let go, an aeroplane holds its cruise; held, it speeds up to the boost or slows to the
  brakes, and pulling with the brakes out is the tightest turn.
- Viewer: flying low is forgiving: the aircraft lift themselves over roofs and duck under bridges (Settings > Flying:
  lifts over what is ahead), skip off the river, bounce off roofs and scrape along walls; a crash puts you back a little
  way before it rather than high above.
- Viewer: a click on the minimap opens the big map (it flew there in map mode, and switched north up elsewhere: that is
  in the settings).

## [1.3.0] - 2026-12-16

### Added

- Map: grown to 9.6 × 8.6 km: 1 km more to the east takes in Zugló behind the Városliget.
- Viewer: the search finds streets and house numbers too (from OpenStreetMap's addresses, searched in the page: nothing
  typed is sent anywhere), flies there and puts a pin on the roof.
- Multiplayer: visitors on foot, in vehicles and in aircraft see each other, also from the map and as dots on the
  minimap, and a chip in the bar counts everybody connected. Somebody on foot is the bicycle's rider, walking. Everybody
  has a random nickname and colour (shown over them, and their own in the bar); from the map everybody out in the
  city shows as a dot in their colour, wherever they are, and the chip opens the list of who is here: pressing
  somebody flies the map to them. A small
  Bun server relays the positions (`multiplayer/`, `./bv multiplayer`, `./bv publish-multiplayer`); the viewer joins it
  when its build has `MULTIPLAYER_URL`, and Settings > Other people turns it off.
- Multiplayer: the server as a self-contained Docker image, tested and pushed to GitHub's registry
  (`ghcr.io/sidequestbar/voxelpest-multiplayer`) by a workflow, with a compose file to run it on Coolify.
- Phone app: the viewer and the whole map as an Android and iOS app (Capacitor, `mobile/`, `./bv mobile`), with a
  workflow that builds both.
- Viewer: VR mode (WebXR). A giant over the city in map mode, scaling down to street level; walking, driving and
  flying with a level horizon, turning in steps, a comfort vignette, the controllers as a game controller, and the
  minimap on the left wrist.
- Viewer: a minimap with a compass, in a few flat tones (roads, buildings, green, water), turning with the view or
  north up; a click on it in map mode flies there.
- Viewer: a fighter jet (after the Gripen, in Hungarian colours) and a supercar.
- Viewer: the game stands still while the menu is open.
- Viewer: the aeroplanes fly anew: the stick asks for g, so turns are level and as tight as the speed allows, loops
  and rolls work, a hard turn costs speed, and holding the stick back with no speed left stalls (a shake, then the
  nose and a wing drop). With a controller the stick rolls all the way round, X and B are the rudder, the right
  stick swings the camera, and the controller shakes in the stall.
- Viewer: the aircraft's camera turns about the aircraft: it stays put on the screen in turns, at any speed and
  while the camera is swung round it.
- Viewer: the cars drift: the handbrake in a turn at speed breaks the rear loose, the throttle holds the slide.
- Viewer: a menu behind a ☰ button with Settings kept on the device (language, minimap, place names, speedometer,
  flight instruments, pitch direction, VR comfort). On phones the vehicles, the language, help and about moved into it.

### Changed

- Viewer: the page is laid out anew, for a mouse, a controller or fingers. The modes are top centre with the vehicles
  or aircraft under them; the clock, the people online, the search, help and the menu top right; the bottom bar is
  gone (names and About are in the menu, the data's credit is a line bottom right that opens the about box). The
  minimap, in a frame like the buttons', sits bottom left as in a game, or under the clock on touch screens. With a
  controller everything is bigger, for a TV, and the page shows what the controller's buttons do. On an upright phone
  the modes are a tab bar at the bottom and the vehicle or aircraft is a chip that opens the list. Sizes follow the
  screen's.
- Viewer: flying is easier and more forgiving. The plane banks to where the stick asks and levels when let go, holds
  its nose through turns, slows down quickly with the throttle shut (flaps, airbrakes, wheel brakes) and lands on
  kerbs and steps; the helicopter and the drone hold their height and slow down by themselves.
- Viewer: the throttle or rotor power shows on a bar beside the instruments on every screen, landscape phones included.

- Map: no more traffic lights.

### Fixed

- Map: far fewer things hang in the air: roofs mapped on their own (`building=roof`) stand on posts, tree limbs cut
  off over roads and loose twigs are gone, lamp posts reach the ground, and landmarks' domes, statues and solar panels'
  posts that missed their buildings are set on them.
- Viewer: in a VR headset, the tiles near the room were not drawn while the map was scaled up.
- Phone app: on Android the overlays kept clear of the screen's rounded corners.
- Viewer: the help box's A, B, X and Y buttons were white on white.
- Viewer: the plane could no longer be pushed nose down once it flew slowly with its nose high, and looped backwards.
- Viewer: the camera stayed tilted after switching from a banked aircraft to the map or to another aircraft.
- Viewer: the map turned and zoomed about a point above or below the ground after moving or zooming; the pivot now
  stays on the ground in the middle of the picture.

## [1.2.0] - 2026-11-26

### Added

- Map: grown to 8.6 × 8.6 km: 1 km more at the top takes in all of Margaret Island up to Árpád Bridge, Újlipótváros and
  Rózsadomb, and 0.5 km more on the left the whole track field of Kelenföld station and the M4 depot. A `margitsziget`
  view.
- Map: 32 more landmarks modelled in detail: Margaret Island (Water Tower and stage, Palatinus, Hajós pool, Musical
  Fountain, chapel, Bodor well, Japanese Garden, Thermal and Grand hotels, Árpád Bridge's girders), the Royal Palace's
  roofs, the Várkert Bazár, the funicular and tunnel portal, the Mary Magdalene Tower, the Hospital in the Rock and
  the Cave Church, the Rudas, Király, Lukács and Komjádi baths and Gül Baba's tomb, the Academy of Sciences, Gresham,
  Vigadó, Inner City Parish Church, Klotild Palaces, Corvinus, Párisi udvar, Franciscan and University churches, the
  Stock Exchange, National Bank, US Embassy, Postal Savings Bank, Liszt Academy, New York Palace, Vígszínház, Kerepesi
  Cemetery's mausoleums, the Ludovika, the National Theatre, Papp László Sportaréna, the Northern Vehicle Repair
  Works, St Emeric's on Villányi út, Millenáris and the Mammut.
- Website: published to Cloudflare Pages from GitHub Actions on a version tag, alongside the desktop app's release.

### Changed

- Viewer: the site's map tiles come four to a file (the four that share a parent, which the viewer always asks for
  together): the same bytes in a quarter of the requests, and ~6 000 files instead of ~24 000, under Cloudflare Pages'
  20 000.

### Fixed

- Map: a row of the WestEnd roof garden's deck furniture stood 2.3 km south of it since the map grew on 22 November.
- Map: St Stephen's Basilica follows OpenStreetMap's new outline of it (it was skipped with the fresh data).
- Map: the build asks Wikidata again when its answer stops short, instead of failing.

## [1.1.1] - 2026-11-26

### Changed

- Viewer: the FPV drone always stays first person: a drag or the wheel no longer swings its camera round.

### Fixed

- Viewer: on a phone held sideways the plane's and the helicopter's instruments covered the aircraft; they are now
  small dials in the bottom row, between the bar and Places.

## [1.1.0] - 2026-11-26

### Added

- Map: Heroes' Square redone, and the Museum of Fine Arts, Műcsarnok and Vajdahunyad Castle modelled.
- Map: Sándor Palace and the BME CH building modelled.
- Map: Corvin Cinema, Corvin Plaza, the Museum of Applied Arts, Semmelweis University, the Slovak Lutheran church,
  St Margaret's Church, Arena Mall and the MTK Sportpark modelled.
- Map: extended 0.5 km west and 1.5 km south, taking in Déli station, more of Ferencváros and the National Athletics
  Centre.
- Map: extended a further 2.3 km west and 1 km south, taking in Kelenföld station and Etele tér, Lágymányos, Sas-hegy
  and the whole of Népliget.
- Map: the Ludovika Arena, Budapest Park, the Groupama Aréna, the Telekom Campus, the MVM Dome, Müpa, the MOL Campus,
  the Kelenföld power station, Bikás Park, Kelenföld station, Etele Plaza, the BME campus, Allee, the Szent Margit
  Gimnázium, MOM Park, the Szilágyi Dezső tér church, Batthyány tér (St Anne's and the market hall) and St Teresa of
  Avila modelled, with views for them.
- Map: the zoo's Great Rock and Palm House, the House of Music, St Elizabeth's and the Greek Catholic church on Rózsák
  tere, Szent József on Horváth Mihály tér, Déli station and the National Athletics Centre modelled.
- Viewer: fly mode, with an FPV drone, a small plane and a helicopter, and their OSD and instruments.
- Viewer: the changelog, opened from the version in the About box.

### Fixed

- Map: the Gellért baths' garden round the pools is paved and planted.
- Map: Bartók Béla út lowered to the level of Szent Gellért tér.

### Changed

- Viewer: in fly mode a drag swings the camera round the aircraft and the wheel zooms; swung round, the drone is seen
  from outside. It swings back behind on its own.
- Viewer: the aircraft can land: a touchdown on anything flat and dry is a landing if gentle and a crash if too hard
  (or on the river). Before, touching the ground at all counted as a crash.
- Viewer: after a crash the plane and the helicopter come back well above where they last flew clear.
- Viewer: the plane holds its attitude when the stick is let go, so the attitude sets its speed; it can be slowed for a
  landing.
- Viewer: the drone's video feed only glitches slightly now and then, instead of breaking up with distance and buildings.
- Viewer: fly mode reworked on real flight physics. The plane flies on lift, drag and angle of attack and holds a
  trimmed speed; the helicopter trades height for speed as it leans, with translational lift and a collective that stays
  put, and is quicker (about 145 kt flat out); the drone has thrust along its body and no height hold. Vertical speed
  now comes from the physics, as on a real aircraft.
- Viewer: the drone is seen through an analogue video feed that grains, tears and snows as its link weakens; its
  low-battery warning is gone.
- Viewer: a sense of speed in the air: the chase camera widens, pulls back, leans and shakes with speed, and streaks
  flow past.
- Viewer: the plane's and the helicopter's instruments redrawn like real ones, with a turn coordinator, a three-hand
  altimeter, a lagging vertical speed indicator, and a tachometer or torque and rotor rpm.
- Viewer: the map takes about a third of the memory it did (each voxel face is 16 bytes instead of 48, and the lamp
  and tree maps are smaller), so phones hold more of it in detail.
- Viewer: only what changed is drawn: shadows are redrawn when the sun, the view or the tiles change, and a still map
  is drawn about 30 times a second, which spares the battery.
- Docs: the README covers fly mode.
- Docs: the new landmark modules and the two map fixes documented.
- Map: the A38's gangways rebuilt as covered steel footbridges from the quay down to the ship.
- Map: Rákóczi Bridge's red lighting masts stand on the deck, leaning over the road, instead of blocks in the river.
- Map: the grid starts 2816 m further west, and ends 128 m short of where it did in the east; the landmark modules' coordinates moved with it.

## [1.0.6] - 2026-11-11

### Fixed

- Dissolving tiles no longer turn black on NVIDIA GPUs (the discard now happens after `fwidth()`).

## [1.0.5] - 2026-11-11

### Added

- Full offline mode for the web version.
- Admin command on the Minecraft server to set the time of day.

### Fixed

- The MOL Bubi mention removed from the bicycle texture and the screenshot.

### Changed

- Docs: the option to hide the UI documented.

## [1.0.4] - 2026-11-10

### Added

- Better Open Graph tags and a GitHub link.

### Fixed

- Link autofocus in the about modal.
- The cursor is hidden in fullscreen when a gamepad is in use.

## [1.0.3] - 2026-11-10

### Added

- The desktop app is built on GitHub Actions and updates itself from GitHub releases.
- License.

### Changed

- README updated with screenshots and a banner.

## 1.0.2 - 2026-11-10

### Added

- Minecraft players are teleported onto the ground beside each landmark.
- The Minecraft server can run under a deployment tool, with configurable mount paths.

### Fixed

- The mode buttons respond to taps on phones, and walking and driving no longer hang on slow frames.
- The current plugin config is always copied into the local Minecraft server.
- Vehicles no longer sink through the street after clipping a post, and fall rescues are throttled.

### Changed

- README trimmed, with the detailed sections moved into `docs/`.

## 1.0.1 - 2026-11-10

### Fixed

- Crash recovery and lower memory use, for stability on iOS.

## 1.0.0 - 2026-11-10

### Added

- Initial release.
- Version numbers on the about page.

[Unreleased]: https://github.com/SideQuestBar/voxelpest/compare/v1.3.2...HEAD
[1.3.2]: https://github.com/SideQuestBar/voxelpest/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/SideQuestBar/voxelpest/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/SideQuestBar/voxelpest/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/SideQuestBar/voxelpest/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/SideQuestBar/voxelpest/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/SideQuestBar/voxelpest/compare/v1.0.6...v1.1.0
[1.0.6]: https://github.com/SideQuestBar/voxelpest/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/SideQuestBar/voxelpest/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/SideQuestBar/voxelpest/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/SideQuestBar/voxelpest/releases/tag/v1.0.3
