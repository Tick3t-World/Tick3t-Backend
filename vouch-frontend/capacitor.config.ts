import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.lovable.25594cce69124847a6b91a3c021c55d3',
  appName: 'vouch-ticket-guardian-83',
  webDir: 'dist',
  // Hot-reload from the Lovable sandbox during development.
  // Remove the `server` block before producing a Play Store / App Store build
  // and run `npx cap sync` so the bundled web assets are used instead.
  server: {
    url: 'https://25594cce-6912-4847-a6b9-1a3c021c55d3.lovableproject.com?forceHideBadge=true',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
