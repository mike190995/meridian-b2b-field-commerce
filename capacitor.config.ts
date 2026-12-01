import type { CapacitorConfig } from '@capacitor/cli';

const isRelease =
  process.env.CAP_ENV === 'production' || process.env.NODE_ENV === 'production';

const config: CapacitorConfig = {
  appId: 'com.senmizu.meridian',
  appName: 'Meridian B2B Wholesale',
  webDir: 'dist',
  server: isRelease
    ? {
        cleartext: false,
        androidScheme: 'https'
      }
    : {
        cleartext: true,
        androidScheme: 'http'
      },
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'LIGHT'
    },
    Keyboard: {
      resize: 'body'
    }
  }
};

export default config;
