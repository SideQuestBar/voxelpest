# Budapest in voxels for Meta Quest

The website as an immersive app in the Meta Horizon Store. It is a progressive web app wrapped by Meta's Bubblewrap
(`@meta-quest/bubblewrap-cli`) as a trusted web activity: the APK holds no copy of the site (about 360 KB). It opens
`https://map.side-quest.bar/?quest=1` in the headset's own browser engine, with WebXR, the service worker and "Save for
offline" all working as on the website, and the page goes straight into VR (`questStart` in `web/src/main.ts`; the
tap on the app's icon is the user activation WebXR asks for). The headset stays dark until the city has loaded.

Everything the app shows comes from the published site, so a new site is a new app without a new APK. A new APK is
only needed when this directory's settings change (name, icon, package, start URL) or for a new version number.

## Once: the signing key

```sh
cp quest/quest.env.example ~/.config/voxelpest/quest.env   # and fill in what you want
./bv quest key
```

This makes the key (`~/.config/voxelpest/quest.keystore`, alias `voxelpest-quest`; keytool asks for its passwords
unless quest.env has them) and writes `web/public/.well-known/assetlinks.json` with its SHA-256 fingerprint. Commit
that file and publish the site (`./bv publish-web`): the headset checks it at every launch, and **an immersive app
whose site doesn't vouch for its key doesn't start**. Back the keystore and its passwords up: every update in the store
must be signed with the same key.

## Build, try, upload

```sh
./bv quest build      # -> build/voxelpest-quest-VERSION.apk (signed), about a minute
./bv quest install    # adb install on the headset (USB, developer mode), and start it
./bv quest upload     # to the ALPHA release channel; ./bv quest upload store for the store itself
```

`build` needs a JDK 17 (`QUEST_JDK`, else `/usr/lib/jvm/java-17-openjdk`) and the Android SDK (Android Studio's, with
its command-line tools); it installs `build-tools;34.0.0` and `platforms;android-34` into the SDK if missing, makes the
Android project from `twa-manifest.json` in `build/quest/project` (with what Meta's guide asks: target SDK 34, Maven
Central), and signs it. The version is `quest/package.json`'s (keep it with the others'); the version code
major × 10000 + minor × 100 + patch, or `VERSION_CODE`.

`upload` needs Meta's `ovr-platform-util`
([download](https://developers.meta.com/horizon/resources/publish-reference-platform-command-line-utility/)), the
app's id and secret (or a token) in quest.env, and the app's age group (`QUEST_AGE_GROUP`): without it the build is
uploaded as a draft. Before the first upload the app must exist in the Developer Dashboard, with its store listing,
privacy policy and age group filled in there.

## What is in `twa-manifest.json`

- `packageId` `bar.sidequest.voxelpest.quest`: never change it once published (the phone app is
  `bar.sidequest.voxelpest`).
- `isMetaQuest: true`, `horizonOSAppMode: "immersive"`: the Quest build, launched as a VR app (the
  `com.oculus.intent.category.VR` launcher category and `horizonos.pwa.APP_MODE`).
- `startUrl` `/?quest=1`: what makes the page enter VR at once.
- `minSdkVersion` 29 (every Quest runs Android 10 or later); the host and the URLs are rewritten from `QUEST_HOST` or
  web.env's `WEB_DOMAIN` at build time.

## On the headset

- If the tap's activation has run out before WebXR answers (a slow connection), the page says "Click anywhere to
  enter VR" and the next click does it.
- VR performance: `web/src/vrtune.ts`. In the headset's menu, Settings: VR: detail (low, medium, high), VR: shadows,
  VR: frame rate on the wrist.
- To debug the page inside the app: `chrome://inspect` on the computer, the headset on USB.
