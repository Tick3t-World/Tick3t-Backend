# Tick3t Backend

> Single-source-of-truth API server for the **Tick3t** event ticketing marketplace and the **Vouch** ticket validator app.

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20+ |
| Framework | Fastify 4 (TypeScript) |
| ORM | Prisma 5 + PostgreSQL |
| Auth | JWT (access + refresh rotation), Google OAuth, Telegram Login |
| Payments | Zimbabwe PayNow (USD), TON crypto |
| NFT | TEP-62 NFT standard on TON blockchain |
| Queue | BullMQ + Redis |
| Real-time | Fastify WebSocket |
| Storage | Cloudinary |
| Email | Nodemailer (SMTP) |
| Deployment | Railway |

## Architecture

```
Tick3t Frontend (React) ──┐
                           ├──► Tick3t Backend (this repo)
Vouch App (Capacitor) ────┘           │
                                      ├── PostgreSQL
                                      ├── Redis / BullMQ
                                      └── TON Blockchain
```

## API Modules

| Prefix | Description |
|---|---|
| `/auth` | Register, login, Google OAuth, Telegram, refresh, reset |
| `/users` | Profile, notifications, avatar |
| `/organizers` | Profile, analytics, revenue, payouts |
| `/events` | CRUD, ticket tiers, reviews, waitlist |
| `/tickets` | Vault, QR codes, transfers |
| `/marketplace` | Browse, list, offer, buy tickets |
| `/payments` | PayNow initiate/webhook, status, TON verify |
| `/ton` | NFT metadata, ownership verification |
| `/vouch` | Join event, scan, offline sync, stats, staff, flags |
| `/developer` | API keys, webhooks, webhook deliveries |
| `/admin` | Users, roles, organizer verification, stats |
| `/ws/vouch/:eventId` | WebSocket real-time scan feed |
| `/docs` | Swagger UI |
| `/health` | Health check |

## Getting Started

### 1. Clone & install

```bash
git clone https://github.com/your-org/tick3t-backend.git
cd tick3t-backend
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env with your values
```

**Minimum required for local dev:**
- `DATABASE_URL` — PostgreSQL connection string
- `JWT_ACCESS_SECRET` — min 32 chars random string
- `JWT_REFRESH_SECRET` — min 32 chars random string

Everything else (PayNow, TON, Google, Telegram, Cloudinary) can be left blank during development — the server starts and routes that require those will return descriptive errors.

### 3. Set up database

```bash
# Run migrations
npm run db:migrate:dev

# Seed with demo data
npm run db:seed
```

### 4. Start dev server

```bash
npm run dev
```

Server starts at `http://localhost:3000`.
API docs available at `http://localhost:3000/docs`.

## Demo Credentials (after seed)

| Role | Email | Password |
|---|---|---|
| Admin | admin@tick3t.co | Admin@123456 |
| Organizer | organizer@demo.com | Organizer@123456 |
| User | user@demo.com | User@123456 |

## Database Schema

26 tables across 8 domains:

- **Auth**: users, profiles, user_roles, organizer_profiles, refresh_tokens, password_reset_tokens
- **Events**: events, ticket_tiers
- **Tickets**: tickets, ticket_transfers
- **Marketplace**: marketplace_listings, marketplace_offers
- **Payments**: payments, payouts
- **Vouch**: event_staff, scan_logs, flagged_tickets, team_activities, offline_scan_queue
- **Developer**: api_keys, webhooks, webhook_deliveries
- **Social**: event_reviews, waitlist_entries, notifications

## Vouch Integration

Vouch connects to this backend for all data. The flow:

1. Organizer creates event → generates 6-char `eventCode`
2. Validators open Vouch → enter event code → `POST /vouch/events/join`
3. Validators scan QR/NFC → `POST /vouch/validate`
4. If offline → queue locally → `POST /vouch/sync` when back online
5. Real-time dashboard → WebSocket `ws://host/ws/vouch/:eventId?token=<jwt>`

## TON NFT Minting

When a ticket is purchased:
1. Payment confirmed → ticket issued in DB with `status: valid`
2. If buyer has a TON wallet → `mintTicketNft` job queued in BullMQ
3. Worker mints a TEP-62 NFT → updates `tickets.ton_nft_address`
4. NFT metadata served at `GET /ton/metadata/:ticketId`

## Payment Flow (PayNow Zimbabwe)

```
Client → POST /payments/paynow/initiate
       ← { redirectUrl, pollUrl, paymentId }
Client → Redirect user to redirectUrl
PayNow → POST /payments/paynow/webhook (result URL)
       → tickets issued automatically
Client → GET /payments/:id/status (polling fallback)
```

## Deployment (Railway)

```bash
# Set environment variables in Railway dashboard
# Then deploy:
railway up
```

The `railway.toml` handles build + migrate + start automatically.

## Environment Variables

See `.env.example` for the full list with descriptions.

Key groups:
- **JWT_ACCESS_SECRET / JWT_REFRESH_SECRET** — keep these long and random
- **PAYNOW_INTEGRATION_ID / KEY** — from paynow.co.zw merchant dashboard
- **TON_MINTER_MNEMONIC** — 24-word mnemonic for the minting wallet
- **TON_COLLECTION_ADDRESS** — your deployed TEP-62 collection
- **GOOGLE_CLIENT_ID / SECRET** — from Google Cloud Console
- **TELEGRAM_BOT_TOKEN** — from @BotFather
- **RESEND_API_KEY / EMAIL_FROM** — use a verified Resend sending domain. Set `REDIS_URL` for the email worker. Leave the Resend key empty to use SMTP.
- **FRONTEND_URL** — the website origin used for browser sessions and email links.
- **COMMAND_CENTER_URL / COMMAND_CENTER_STAFF_IDS** — authorized console origin and comma-separated administrator user IDs for Command Center management reads.

Set `TICK3T_BACKEND_URL` on the website API server and `EXPO_PUBLIC_API_URL` in both mobile builds to point to this backend. For the hosted Command Center, set `VITE_API_BASE_URL` at build time. In website development, set `TICK3T_WEB_GATEWAY_URL` if the local website API server uses a port other than 8080.
