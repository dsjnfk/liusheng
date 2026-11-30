import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.privatejournal.app',
  appName: '留声',
  webDir: 'dist-mobile',
  android: { backgroundColor: '#f6f4ee', allowMixedContent: false },
  server: { androidScheme: 'https' },
};
export default config;
