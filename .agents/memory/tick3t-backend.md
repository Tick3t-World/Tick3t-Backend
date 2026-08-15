---
name: Tick3t backend architecture
description: Key design decisions, environment setup, and non-obvious constraints for the Tick3t-Backend project
---

## JWT secrets
JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be Replit Secrets, NOT env vars (they'd appear in .replit plaintext). If neither is set, config derives them from SESSION_SECRET with domain prefixes `tick3t.access.v1.` and `tick3t.refresh.v1.`. Set explicit secrets in production.

**Why:** setEnvVars writes to [userenv.shared] in .replit which is committed to the repo. requestSecrets stores values as proper encrypted Replit Secrets.

## DATABASE_URL
Runtime-managed by Replit. Config uses `optional()` with a fallback so server boots without a DB (useful for health checks before DB is provisioned). Task #2 covers provisioning.

## Resale payment flow
Two metadata types: `resale` (direct buy at asking price) and `resale_offer` (buyer pays after seller accepts offer). Both handled by `completeResalePurchase()`. The `processing` enum value was added to PaymentStatus after initial schema for the idempotency guard.

## Google OAuth callback
Uses one-time codes (src/lib/onetimecode.ts) instead of URL tokens. Flow: callback → createOtc() → redirect with ?code=OTC → frontend POSTs to /auth/exchange → consumeOtc() → tokens. Codes expire in 60s, single-use.

## Scan validation atomicity
validateTicket uses `updateMany(WHERE status='valid')` to claim the ticket. count=0 means concurrent scan already consumed it — returns invalid + auto-flags.

## Inventory atomicity
issueTickets uses `updateMany(WHERE remainingSupply >= quantity)` inside tx. count=0 → throws 409 (no oversell).

## Event code join security
joinEventAsValidator checks event.status — draft and cancelled events reject join attempts.

## Deployment
Railway uses `prisma db push` (not migrate deploy) — no pre-created migration files needed. Local dev: `npm run db:migrate:dev`.
