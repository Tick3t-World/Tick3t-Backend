---
name: Three-client integration
description: State of the three client repos and how the backend serves them; response shaping decisions.
---

# Three-Client Integration

## Client Repos

| Client | Repo | Framework | Status |
|---|---|---|---|
| Tick3t mobile | chibhanzi/Tick3t-App (artifacts/tick3t/) | React Native Expo | Fully mocked, no real API calls |
| Web organizer | chibhanzi/digital-event-key-74 | React/Vite (Lovable origin) | Fully mocked, was Supabase |
| Vouch mobile | workspace `vouch-mobile/artifacts/mobile/` | React Native Expo | Connected directly to the Fastify backend |

The checked-in Vouch Expo app is the active source of truth. It uses real JWT
sessions, assigned events, signed QR validation, scan history, staff management,
and live WebSocket attendance updates. Do not replace this with the older
drop-in template.

**Why:** An earlier integration covered only reusable templates and was mistaken
for a connection to the actual Expo app.

**How to apply:** Make future Vouch changes in the checked-in Expo source and
verify both its typecheck and the Fastify test suite.

## Backend Integration Packages

`client-integrations/` in this workspace contains drop-in files for each repo:
- `shared/api-base.ts` — shared HTTP client with JWT refresh and token storage
- `tick3t-mobile/api.ts` + `AuthContext.tsx`
- `vouch-mobile/api.ts` + `AuthContext.tsx`
- `digital-event-key/api.ts` + `AuthContext.tsx`
- `README.md` — complete integration guide with per-repo instructions and full API reference

## Response Shape Decisions

**Why**: All three clients have specific TypeScript type expectations that differ from raw Prisma field names. Rather than modifying client types, we added a response-shaping layer.

**How**: `src/lib/formatters.ts` — `formatEvent`, `formatVouchEvent`, `formatPurchasedTicket`, `formatMarketplaceListing` transform Prisma objects into API shapes. Applied in event service `listEvents`/`getEvent`, ticket service `getUserVault`, and marketplace service `listMarketplace`/`getListing`.

Key field mappings:
- `coverImageUrl` → `image` (Tick3t mobile)
- `startsAt` → `date` (human-readable) + `time` (12h) (Tick3t mobile)
- `organizer.businessName` → `organizer` string (Tick3t mobile)
- `perksJson` → `perks` array (both mobile clients)
- `title` → `name` (Vouch mobile)
- `venueName`/`locationCity` → `venue` (Vouch mobile)

Both raw Prisma fields AND computed aliases are returned — original names preserved for server-to-server consumers.

## Bug Fixes Applied

- `GET /events/:id/analytics` was calling `getOrganizerAnalytics(userId)` (ignoring `:id`). Fixed: now calls `getEventAnalytics(eventId, organizerId)` which returns event-scoped stats.

## New Endpoints Added

- `POST /marketplace/listings` — create listing directly (Tick3t mobile alias for `POST /tickets/:id/list`)
- `GET /vouch/events` — organizer's events in Vouch format with real ticketsSold/ticketsValidated counts
- `POST /auth/login` — now accepts optional `validatorCode` and `role`; returns `staffContext` for validators

## CORS

Dev: `origin: true` (all origins, for Expo Go / Metro / Vite dev servers).
Prod: restricted to `config.frontendUrl`, `config.vouchUrl`, known Replit domains.

## Vouch Validator Login Flow

Validators log in with `{ email, password, role: 'validator', validatorCode: '<6-char code>' }`.
Backend returns `staffContext: { eventId, event: { title, ... }, role, status }`.
Client uses `staffContext.eventId` to navigate to the scan screen.
