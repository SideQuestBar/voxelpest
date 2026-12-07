// Budapest in voxels as an app: the built site (../web/dist, what ./bv site makes) inside a WebView, served from the
// app's own files, so the whole map is there with no connection. `cap sync` copies it into the two native projects;
// ./bv mobile then moves Android's tiles into the mapdata module (android/app/build.gradle says why).
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'bar.sidequest.voxelpest',
  appName: 'Budapest in voxels',
  webDir: '../web/dist',
  backgroundColor: '#c9d3dc',
  android: {
    // https://localhost: a secure context (module workers, geolocation), no cleartext
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'never',       // the page handles the notch and the home bar itself (viewport-fit=cover)
    scrollEnabled: false,
    backgroundColor: '#c9d3dc',
  },
};

export default config;
