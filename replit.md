# Tick3t Backend

**Single-source-of-truth API** serving three client apps:
- **Tick3t mobile** — React Native Expo ticketing marketplace (`chibhanzi/Tick3t-App`)
- **digital-event-key-74** — React/Vite organizer + user web dashboard (`chibhanzi/digital-event-key-74`)
- **Vouch mobile** — React Native Expo ticket validator / scanner app (`chibhanzi/Vouch-mobile`)

Vouch mobile is connected directly to this backend from the verified checkout at
`vouch-mobile/artifacts/mobile/`. Tick3t mobile and the organizer web app still
have reusable integration packages in `client-integrations/` but remain mocked.

## Architecture Overview

- **Framework**: Fastify 4 + TypeScript
- **ORM**: Prisma 5 on PostgreSQL
- **Auth**: JWT (access + refresh rotation) + Google OAuth + Telegram Login Widget
- **Payments**: Zimbabwe PayNow (USD via paynow.co.zw) + TON crypto
- **NFT**: TEP-62 standard on TON blockchain (not custom contract)
- **Queue**: BullMQ + Redis for async jobs (TON minting, emails, webhooks)
- **Real-time**: Fastify WebSocket for live Vouch scan dashboard
- **Storage**: Cloudinary for event covers and ticket assets
- **Email**: Nodemailer (SMTP)
- **Deployment target**: Railway

## Project Structure

```
src/
  server.ts          # Entry point
  app.ts             # Fastify app factory with all plugins and routes
  config/            # Type-safe environment variable config
  lib/               # External integrations (prisma, redis, queue, paynow, ton, email, storage, qrcode)
  middleware/        # authenticate, requireRole, apiKey
  services/          # Business logic (auth, user, event, ticket, marketplace, payment, vouch, developer, admin)
  routes/            # HTTP route handlers (auth, users, organizers, events, tickets, marketplace, payments, ton, vouch, developer, admin)
vouch-mobile/
  artifacts/mobile/  # Verified Expo checkout from github.com/chibhanzi/Vouch-mobile
prisma/
  schema.prisma      # Full 26-table schema
  seed.ts            # Demo data seeder
```

## Running the Project

```bash
npm install
cp .env.example .env
# Edit .env — minimum: DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
npm run db:migrate:dev
npm run db:seed
npm run dev
```

Server at `http://localhost:3000`. Docs at `http://localhost:3000/docs`.

## User Preferences

- Platform fee: 5% on all transactions
- Currency: USD (Zimbabwe PayNow in USD)
- Organizer upgrade price: $29 USD
- TON network: mainnet (testnet during dev if TON_NETWORK=testnet)
- Event code length: 6 characters (uppercase alphanumeric, no O/0/I/1 confusion)
- Offline scan support: required — Vouch must work in poor-connectivity environments
