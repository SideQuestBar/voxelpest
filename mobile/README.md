# The phone app

The viewer and the whole map as an Android and an iOS app, made with [Capacitor](https://capacitorjs.com): the site
that `./bv site` builds (`web/dist`), inside the system's WebView, served from the app's own files. Nothing is
downloaded when it runs; only the live weather asks the network. About 380 MB installed.

```
./bv mobile android        # a debug APK with everything in it -> build/voxelpest-VERSION-debug.apk
./bv mobile run            # install it on the phone or emulator adb sees, and start it
./bv mobile android apk    # the release APK, the map inside (to hand out directly)
./bv mobile android aab    # the bundle for Google Play
./bv mobile ios            # fills in mobile/ios; on a Mac, the archive (and the .ipa with IOS_TEAM set)
```

`--no-build` after the kind reuses `web/dist`. Android needs the Android SDK (`ANDROID_HOME`, or `~/Android/Sdk`) and
a JDK (Android Studio's is found by itself); iOS needs a Mac with Xcode. `.github/workflows/mobile.yml` builds both
on a version tag or by hand.

## How it is put together

- `capacitor.config.ts`: the app's id (`bar.sidequest.voxelpest`) and name; `webDir` is `../web/dist`, so there is no
  second copy of the site. `bunx cap sync` copies it into `android/app/src/main/assets/public` and
  `ios/App/App/public` (both ignored by git).
- **The map on Android.** Google Play takes no more than 200 MB in an app's base, and the tiles are ~380 MB. So
  `./bv mobile` moves them out of the app's assets into the `android/mapdata` module. In a bundle (`aab`) that module
  is an install-time asset pack: Play delivers it with the app, and Android shows its files to the app as ordinary
  assets, so the viewer finds `data/tiles/...` where it always does. For an APK (`debug`, `apk`) Gradle is run with
  `-PmapInApp`, which puts the same folder into the APK itself. The tiles are gzip already and are stored
  uncompressed (`noCompress`), so the WebView reads them straight from the package.
- **The map on iOS** is plain files in the app's bundle.
- The page knows it is in the app (`mobileApp` in `web/src/ui/desktop.ts`, from `window.Capacitor`): no service
  worker, no "Save for offline", no install or full-screen button. Both apps fill the screen (no status bar) and keep
  it on; "where am I" asks for the location when its button is pressed.
- The version is `package.json`'s here (keep it with `web/` and `desktop/`). The build number (`versionCode`,
  `CFBundleVersion`) is `VERSION_CODE`, or major × 10000 + minor × 100 + patch.
- Icons and launch pictures: `sh tools/icons.sh` makes them from `desktop/icons/icon.png`; they are committed.

## Signing

Settings in `~/.config/voxelpest/mobile.env` (or the environment):

```
VOXELPEST_KEYSTORE=/path/to/voxelpest.keystore     # Android: without it the release APK and bundle are unsigned
VOXELPEST_KEYSTORE_PASSWORD=...
VOXELPEST_KEY_ALIAS=voxelpest
VOXELPEST_KEY_PASSWORD=...                         # the keystore's password if left out
IOS_TEAM=ABCDE12345                                # iOS: the Apple developer team; without it the archive is unsigned
IOS_EXPORT=app-store-connect                       # or release-testing, debugging
```

A keystore is made once with
`keytool -genkeypair -v -keystore voxelpest.keystore -alias voxelpest -keyalg RSA -keysize 4096 -validity 10000`;
keep it safe, Play ties the app to it. The workflow's header lists the secrets it reads for the same.

## State

Built and checked on Linux: the debug APK (the site and all 6 755 tile bundles inside, uncompressed). Not yet done:
a run on a real phone, the bundle through Play, and anything on iOS (the project is generated and configured, but
has never been through Xcode).
