# Tick3t Client Integration Packages

This directory contains ready-to-integrate API service layers for all three client
repos. Each package replaces mock data with real calls to the Tick3t backend.

## Backend URL

Set the backend base URL as an environment variable in each client:

| Client | Env var | File |
|---|---|---|
| Tick3t mobile (Expo) | `EXPO_PUBLIC_API_URL` | `.env` / `app.config.js` |
| Vouch mobile (Expo) | `EXPO_PUBLIC_API_URL` | `.env` / `app.config.js` |
| digital-event-key-74 (Vite) | `VITE_API_URL` | `.env` |

**Development**: `http://localhost:3000` (or the Replit dev domain)  
**Production**: your deployed backend URL (see the deployment skill)

---

## 1. Tick3t Mobile (`Tick3t-App/artifacts/tick3t/`)

### Files to add

| Source | Destination in repo |
|---|---|
| `shared/api-base.ts` | `lib/api-base.ts` |
| `tick3t-mobile/api.ts` | `lib/api.ts` |
| `tick3t-mobile/AuthContext.tsx` | `context/AuthContext.tsx` |

### What to change

1. **`context/AuthContext.tsx`** — replace entirely with the provided file.
   The new context has the same `signIn` / `signUp` / `signOut` shape the existing
   screens already call.

2. **`context/AppContext.tsx`** — replace the mock data functions:
   - `fetchEvents()` → `events.list()`
   - `fetchEventById(id)` → `events.get(id)`
   - `fetchUserTickets()` → `tickets.getVault()`
   - `fetchMarketplace()` → `marketplace.list()`
   - `addMarketplaceListing(...)` → `marketplace.createListing(...)`
   - `fetchNotifications()` → `notifications.list()`
   - `markNotificationRead(id)` → `notifications.markRead(id)`
   - `markAllRead()` → `notifications.markAllRead()`

3. **`app/(tabs)/marketplace.tsx`** — for the "buy" flow, the backend initiates a
   PayNow payment. After calling `marketplace.buy(listingId)`, redirect the user to
   `result.redirectUrl` using `Linking.openURL(result.redirectUrl)`.

4. **`app/ticket/[id].tsx`** — call `tickets.getQr(ticket.id)` to get the QR
   `dataUrl` for display.

---

## 2. Vouch Mobile (`Vouch-mobile/artifacts/mobile/`)

### Files to add

| Source | Destination in repo |
|---|---|
| `shared/api-base.ts` | `lib/api-base.ts` |
| `vouch-mobile/api.ts` | `lib/api.ts` |
| `vouch-mobile/AuthContext.tsx` | `context/AuthContext.tsx` |

### What to change

1. **`context/AuthContext.tsx`** — replace entirely with the provided file.
   - `MOCK_EVENTS` → replaced by `vouchEvents.list()` (real data from `/vouch/events`)
   - `MOCK_VALIDATORS` → replaced by `validators.list(eventId)` (real staff per event)
   - `MOCK_SCAN_HISTORY` → replaced by `vouchEvents.getActivity(eventId)` (real scan log)
   - `login()` now calls the real backend; `validatorCode` is passed through for
     validators so the backend can return their `staffContext`.

2. **`app/organizer/scan.tsx`** — replace the mock scan with:
   ```ts
   const result = await scanner.validate({
     payload: scannedQrText,
     eventId: currentEvent.id,
     gateLocation: 'Gate A',
   });
   // result.result === 'valid' | 'invalid' | 'suspicious'
   ```

3. **`app/organizer/index.tsx`** — for real-time stats, open a WebSocket:
   ```ts
   useEffect(() => {
     const cleanup = scanner.openWebSocket(eventId, {
       onStats: (stats) => setStats(stats),
     });
     return cleanup;
   }, [eventId]);
   ```

4. **`app/organizer/validators.tsx`** — list / add / remove validators:
   ```ts
   const staff = await validators.list(eventId);
   await validators.add(eventId, { email, role: 'validator', gateAssignment: 'Gate A' });
   await validators.remove(eventId, staffId);
   ```

5. **Validator login flow** — on the login screen, when role = 'validator':
   - Show a "Validator Code" text field (the 6-char event join code)
   - Pass `validatorCode` to `login()` — the backend will find their staff record
     and return `staffContext.eventId` in the response
   - Use `staffContext.eventId` to navigate to the scan screen for that event

---

## 3. digital-event-key-74

### Files to add

| Source | Destination in repo |
|---|---|
| `digital-event-key/api.ts` | `src/lib/api.ts` |
| `digital-event-key/AuthContext.tsx` | `src/context/AuthContext.tsx` |

### What to change

1. **`src/context/AuthContext.tsx`** — replace entirely with the provided file.
   - `user` object has same shape; `isLoading` works the same.
   - Google OAuth: call `signInWithGoogle()` to redirect to Google;
     on `/auth/callback?code=OTC` page, call `exchangeOtc(code)`.

2. **`src/pages/Auth.tsx`** — wire to `signIn()` / `signUp()` / `signInWithGoogle()`.

3. **`src/pages/Events.tsx`** — replace mock data with `events.list()`.

4. **`src/pages/OrganizerDashboard.tsx`** — wire each tab:
   - **Overview** → `organizer.getAnalytics(30)`
   - **Events** → `events.list()` (scoped to organizer via JWT)
   - **Attendees** → `events.getAttendees(eventId)`
   - **Revenue** → `organizer.getRevenue()`
   - **Analytics** → `events.getAnalytics(eventId)` (now event-scoped and correct)
   - **Settings** → `organizer.updateProfile()`

5. **`src/pages/CreateEvent.tsx`** → `events.create(...)` then `events.createTier(...)`.

6. **`src/pages/Marketplace.tsx`** → `marketplace.list()` / `marketplace.buy()`.

7. **`src/pages/DeveloperPortal.tsx`** → `developer.getApiKeys()` / `developer.getWebhooks()`.

8. **Google OAuth callback page** — add `/auth/callback` route that reads `?code` from
   the URL and calls `exchangeOtc(code)`:
   ```tsx
   // src/pages/AuthCallback.tsx
   import { useEffect } from 'react';
   import { useNavigate, useSearchParams } from 'react-router-dom';
   import { useAuth } from '@/context/AuthContext';

   export default function AuthCallback() {
     const [params] = useSearchParams();
     const { exchangeOtc } = useAuth();
     const navigate = useNavigate();
     useEffect(() => {
       const code = params.get('code');
       if (code) exchangeOtc(code).then(() => navigate('/'));
     }, []);
     return <div>Signing you in…</div>;
   }
   ```

---

## API Reference (backend endpoints)

### Auth
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/auth/register` | No | Register (user or organizer) |
| POST | `/auth/login` | No | Login; pass `validatorCode` for Vouch validators |
| POST | `/auth/refresh` | No | Refresh access token |
| POST | `/auth/logout` | Yes | Logout |
| GET | `/auth/google` | No | Start Google OAuth |
| GET | `/auth/google/callback` | No | Google callback → redirects with OTC |
| POST | `/auth/exchange` | No | Exchange OTC for tokens |

### Events
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/events` | Optional | List published events (with mobile-friendly fields) |
| GET | `/events/:id` | Optional | Get single event |
| POST | `/events` | Organizer | Create event |
| PUT | `/events/:id` | Organizer | Update event |
| POST | `/events/:id/publish` | Organizer | Publish event |
| POST | `/events/:id/cancel` | Organizer | Cancel event |
| GET | `/events/:id/attendees` | Organizer | List attendees |
| GET | `/events/:id/analytics` | Organizer | Event-scoped analytics |
| GET | `/events/:id/tiers` | Public | List ticket tiers |
| POST | `/events/:id/tiers` | Organizer | Add tier |
| PUT | `/events/:id/tiers/:tierId` | Organizer | Update tier |
| DELETE | `/events/:id/tiers/:tierId` | Organizer | Delete tier |

### Tickets
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/tickets/vault` | User | My ticket collection (PurchasedTicket shape) |
| GET | `/tickets/:id/qr` | User | QR code for a ticket |
| POST | `/tickets/:id/list` | User | List ticket on marketplace |
| POST | `/tickets/:id/transfer` | User | Gift transfer to another user |

### Marketplace
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/marketplace` | Optional | Browse listings (MarketplaceListing shape) |
| GET | `/marketplace/:listingId` | Optional | Single listing |
| POST | `/marketplace/listings` | User | Create listing (mobile-friendly alias) |
| DELETE | `/marketplace/:listingId` | User | Cancel listing |
| POST | `/marketplace/:listingId/buy` | User | Initiate PayNow purchase |
| POST | `/marketplace/:listingId/offer` | User | Make offer |
| PATCH | `/marketplace/:listingId/offers/:offerId` | User | Accept / reject offer |

### Vouch (scanner app)
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/vouch/events` | Organizer | Organizer's events (Vouch format) |
| GET | `/vouch/events/by-code/:code` | Any | Event info by join code |
| POST | `/vouch/events/join` | Any | Join event as validator |
| POST | `/vouch/validate` | Staff | Validate a ticket QR |
| POST | `/vouch/sync` | Staff | Batch sync offline scans |
| GET | `/vouch/events/:eventId/stats` | Staff/Organizer | Scan statistics |
| GET | `/vouch/events/:eventId/staff` | Staff/Organizer | List staff |
| POST | `/vouch/events/:eventId/staff` | Organizer | Add staff member |
| DELETE | `/vouch/events/:eventId/staff/:staffId` | Organizer | Remove staff |
| GET | `/vouch/events/:eventId/activity` | Staff/Organizer | Scan activity log |
| GET | `/vouch/events/:eventId/flagged` | Supervisor+ | Flagged tickets |
| POST | `/vouch/tickets/:ticketId/flag` | Staff | Flag a ticket |
| PATCH | `/vouch/flagged/:flagId/resolve` | Supervisor+ | Resolve flag |
| GET | `/vouch/events/:eventId/report` | Organizer | CSV attendance report |
| WS | `/ws/vouch/:eventId?token=JWT` | Staff | Real-time scan stream |

### Notifications
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/users/me/notifications` | User | My notifications |
| PATCH | `/users/me/notifications/:id/read` | User | Mark one read |
| POST | `/users/me/notifications/read-all` | User | Mark all read |

### Organizer
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/organizers/apply` | User | Apply for organizer role |
| GET | `/organizers/me/profile` | Organizer | My organizer profile |
| PUT | `/organizers/me/profile` | Organizer | Update organizer profile |
| GET | `/organizers/me/analytics` | Organizer | Aggregate analytics |
| GET | `/organizers/me/revenue` | Organizer | Revenue summary |
| POST | `/organizers/me/payouts/request` | Organizer | Request payout |

### Payments
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/payments/paynow/initiate` | User | Initiate PayNow |
| GET | `/payments/:id/status` | User | Poll payment status |
| POST | `/payments/paynow/webhook` | No | PayNow webhook callback |
| POST | `/payments/crypto/verify` | User | Verify TON payment |

### Developer portal
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/developer/api-keys` | User | List API keys |
| POST | `/developer/api-keys` | User | Create API key |
| DELETE | `/developer/api-keys/:id` | User | Revoke API key |
| GET | `/developer/webhooks` | User | List webhooks |
| POST | `/developer/webhooks` | User | Register webhook |
| PUT | `/developer/webhooks/:id` | User | Update webhook |
| DELETE | `/developer/webhooks/:id` | User | Remove webhook |
| GET | `/developer/webhooks/:id/deliveries` | User | Delivery history |
