# Vouch mobile backend connection

The Expo app in `artifacts/mobile` now uses the shared Fastify backend for:

- organizer and validator authentication
- assigned-event verification by six-character event code
- organizer event, attendance, staff, and scan-history data
- signed Tick3t QR validation
- validator activation and removal
- live attendance updates over WebSocket
- persistent access and refresh tokens

## Backend URL

Set `EXPO_PUBLIC_API_URL` to the public base URL of the Fastify service:

```sh
EXPO_PUBLIC_API_URL=https://api.example.com
```

On Replit development builds, the app automatically falls back to
`https://$EXPO_PUBLIC_DOMAIN`. Local builds default to `http://localhost:3000`.
An Android emulator may require the host-machine address instead of localhost.

## Run checks

From this directory:

```sh
pnpm --filter @workspace/mobile typecheck
```