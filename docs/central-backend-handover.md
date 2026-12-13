# Tick3t central backend migration

Updated 13 December 2026. The code is in three draft PRs. Production cutover and verification are outstanding.

## Resume in a new chat

> Continue the Tick3t-World web and mobile backend migration. Read docs/central-backend-handover.md from Tick3t-Backend PR #9, then refresh the heads and checks of all three linked PRs. Keep username work deferred. Continue on the existing review branches, verify changes and update this file before handing over. Begin with the first unchecked item you can complete without production access.

| Repository | Review | Checkpoint |
| --- | --- | --- |
| Tick3t-Backend | [#9](https://github.com/Tick3t-World/Tick3t-Backend/pull/9) | TON changes are in [ce750da](https://github.com/Tick3t-World/Tick3t-Backend/commit/ce750da3558733e4eafc81173e39fd73917ebb44). The wallet and organiser code landed in [407fd89](https://github.com/Tick3t-World/Tick3t-Backend/commit/407fd89fc78f126184d86bd22fdaad04c653aa3e). |
| tick3t-website | [#11](https://github.com/Tick3t-World/tick3t-website/pull/11) | [d39bf00](https://github.com/Tick3t-World/tick3t-website/commit/d39bf007850b28984c2240ca9fe6eb1945530659) |
| Tick3t-App | [#5](https://github.com/Tick3t-World/Tick3t-App/pull/5) | [5252c60](https://github.com/Tick3t-World/Tick3t-App/commit/5252c60186dcb9d7ef18632b770f721459c8b491) |

All three use `codex/central-backend-cutover` based on `codex/integration-readiness`. Check the base PRs and intervening changes before merging. Fetch current GitHub heads even if local clones exist. Compare Git trees if commit metadata differs. Preserve concurrent work and push fast-forward updates only. The user authorised continuing review work. No production deployment, real payments or transfers were performed in this checkpoint.

## Implemented on the branches

- Discovery, sessions, saved events, follows, waitlists, Party Animals sharing, Vault, free claims, transfers, organiser event drafts, publishing, inventory and reports use central APIs. Start at web `artifacts/tick3rt/src/App.tsx` and mobile `artifacts/tick3t/app` plus `context/AppContext.tsx`. Eleven unused web prototypes were removed. The old mock-auth storage key is only deleted.
- Category tiles use published event counts and artwork. Web city options use catalogue cities. Mobile discovery, event details and resale share the nine backend categories in context/eventCategories.ts. Mobile distinguishes loading, empty and failed requests and has a retry control. Browse Events and See All Events now show the primary catalogue. Both clients use the existing mobile threshold of at most 30% inventory remaining to label low stock.
- Apply migration `20261213050000_featured_events`. An administrator can PUT `{"featured":true}` or `{"featured":false}` to `/admin/events/:id/featured`. Only upcoming published events can be newly featured. Both home pages already consume this flag. No real events were promoted. A separate Command Center UI control was outside these three repositories.
- Hosted Smile&Pay sandbox checkout covers primary tickets, resale including accepted offers, retail gifts, paid vouchers and scoped gift cards with scheduled delivery. Covered and partial ticket orders debit gifts and vouchers. Test failure recovery, repeated callbacks, inventory and credential rotation again in staging. Sandbox success must never fund real payouts.
- Web organiser applications submit the business name to `POST /organizers/apply`. Upcoming figures count published future events and their distinct organisers. Pro interest uses authenticated GET and PUT at `/organizers/me/pro-interest` with a reversible waitlist. Migration `20261213040000_organizer_pro_interest` is required. The waitlist grants no paid entitlement and sends no launch notification.
- Apple and Google Wallet share ownership, eligibility and admission credentials in `src/services/wallet-ticket.ts`. The QR response advertises configured providers. Web Vault offers both, mobile ticket detail uses Apple on iOS and Google on Android. Google issuance uses an approved class, a single-holder object and signed object reference. Rechecks ownership after provider calls. See the two wallet integration tests. Already-saved passes have no automatic push updates here.
- NFT metadata omits missing art, seat and venue. TON payout requests and approvals fail closed without an explicit positive TON_PER_USD rate. The rate is operator supplied at approval and has no automated freshness check. Keep disabled pending live quote, reconciliation and concurrency review.

## Marketplace and event publication checkpoint

- Backend listing category searches now match event categories. Verification comes from the seller's organiser profile. Mobile aggregates distinct verified sellers, discards partial results, distinguishes load failures and allows retry. No fabricated rating or permanent live badge.
- GET /payments/ticket-options supplies web checkout availability. The wizard rechecks on publish. Free claims work without a provider. Paid USD publication from the web requires configured Smile&Pay sandbox checkout. There is no live merchant processing in this change.
- General admission, custom tiers and early-bird quantities are additive. Each early-bird allocation expires at its deadline without rollover. Server-side sale window checks cover public tiers, displayed inventory, free claims and paid checkout. No new database migration for this checkpoint.
- Transfer cooldown is fixed when published. It runs from issue or the last completed acquisition and applies to listing and gifting. The Vault returns transferUnlockAt. The purchaser count ignores replaced credentials. Legacy resale fulfillment rotates the QR secret.
- Organiser-only POST /organizers/me/event-artwork uses the existing Cloudinary settings. The new wizard sends multipart PNG, JPEG or WebP up to 2 MB and waits for a hosted URL. Access control and invalid input were tested. No live upload was performed.

## Ticket design and Vault balance checkpoint

- Apply migration `20261213060000_event_ticket_design` before deploying the backend. All 43 migrations applied on a fresh PostgreSQL database. The application uses Node 22 or later for PNG checksum validation.
- POST /events/publish stores one 1120 × 480 static PNG and the editor settings per designed event inside the publication transaction. GET /organizers/me/events/:id/ticket-design restricts settings to the publishing account. GET /events/:id/ticket-artwork.png returns only the public artwork of published events. Never embed buyer data or credentials in it.
- The web review screen captures the template and layers without the editor grid. The web and mobile Vault show artwork independently of live admission codes. Earlier events remain usable without art. Animations are static on issued tickets. Changes to dates or venues after publication do not regenerate the image. Check the event update flow before release.
- Local Chromium rendered 17 templates and four custom layouts with a text layer. All 21 outputs passed backend PNG validation and filled the canvas. Integration coverage includes malformed image rejection with draft retention, owner access, buyer Vault, independent QR authorization and organiser attribution. Test live hosted backgrounds and real devices separately.
- Web and mobile Vault read earned, pending and available amounts from GET /account/balance. Pending includes USD payouts in pending or processing status. Completed payouts remain reserved but do not count toward pending. Failed reads allow retry. The web Vault disables payout submission while a request is in progress. The account endpoint rejects fractional cents and requires bank details for bank transfers. POST /account/payouts submits a request only. No money was moved.

## Marketplace expiry checkpoint

- Public listings now include eventStartsAt. Vault returns only the current owner's active or reserved listing. An expired active listing disappears on read. A relist or gift closes it and rejects pending offers in the same transaction. No scheduler or new migration is required. Time alone never clears an existing payment reservation. Accepted offers without a checkout can still be released by the seller.
- Web and mobile filter out rows at expiry or event start. The open marketplace and Vault check for changes every 30 seconds while visible and on focus or resume. Allow for network latency. Revisit polling cost before a large rollout because both clients paginate the entire marketplace. The backend validates availability when actions run.
- Fresh PostgreSQL tests cover expired listing visibility, stale offers, expiry during a reservation, transfer after expiry and concurrent relist versus gift. An isolated Chromium run against the web production build used test-only HTTP responses with a three-second expiry. The open catalog and Vault removed expired active rows and kept the reservation without a removal button. Mobile tests checked deadline filtering. Still verify foreground and background transitions on devices with staging data.

## Paid publication checkpoint

- `src/services/ticket-options.ts` supplies the same checkout configuration to the payments API and event publication. Direct publication and draft release reject paid tiers without a configured checkout. Free events remain available. Organisers may save paid drafts. Published tier additions and price changes also enforce availability. Tier writes and draft release lock the event, and deleting the last published tier is blocked.
- Paid publication remains unavailable in production until a live adapter is implemented. Do not enable sandbox payments in production. Existing paid events were not modified. Review existing inventory and legacy payment routes during staging verification. The test suite supplies isolated configuration values without provider requests.
- Event detail resale totals exclude unpublished and started events as well as expired listings. No new migration is needed for these changes.

## Next work in order

- [ ] Check withdrawal requests for duplicate submissions, stale balances and account isolation, including retries after a lost response.
- [ ] Verify Cloudinary success on staging, legacy inline images, abandoned uploads, edited event dates and ticket artwork over the real web proxy. Keep buyer QR and event details authoritative. Test mobile retry and background resume.
- [ ] Implement outstanding organiser capabilities before exposing controls again. Old drafts may contain batch generation, incremental releases, biometric or geographic checks, multisig, Merkle proofs, royalty rates, rewards or VIP early access. The prior UI did not enforce them. Only on-demand issuance, account limits, transfer cooldowns and configured admission checks are offered here. Confirm royalty and payout rules before real settlement.
- [ ] Trace every reachable web and mobile screen against the backend, including empty, offline, signed-out and failed-request states. Record route, endpoint and evidence. Inspect static numbers, fallback images, local feature state, seed scripts and build outputs. A keyword scan alone cannot certify production. Keep username work out of scope.
- [ ] Check the complete stack against current integration branches. Test fresh and existing databases separately. Review migration history before release because railway.toml still runs prisma db push. Use a dedicated staging database with no demo seed. Verify the web proxy and mobile API target before any test write. Web vercel.json targets api.tick3t.club and mobile defaults there unless EXPO_PUBLIC_API_URL is overridden.
- [ ] Verify Apple installation on iPhone with a real Pass Type ID, signing certificate, matching private key, WWDR chain and HTTPS API_BASE_URL. Test Google with issuer access, a service account, HTTPS FRONTEND_URL and GOOGLE_WALLET_ENABLED. See .env.example for names. Confirm provider approval, button assets, save, duplicate save, transfer, cancellation, used tickets and offline Vouch reconciliation. Keep keys in environment secrets only.
- [ ] Exercise Smile&Pay with merchant sandbox credentials and HTTPS callback URLs in isolation. Inspect src/lib/smilepay.ts and src/routes/payments and gifts. Production rejects the sandbox adapter. Complete and test live settlement, merchant redemption, refunds, reconciliation and payout safeguards before enabling real money. Never bypass the production guard.
- [ ] Confirm product rules and implement outstanding ticket pools with reliable release or refund support, social-platform gating with real partner verification, and paid organiser Pro entitlements if offered. Do not treat the waitlist as a paid plan. Report missing external dependencies separately from runnable engineering work.
- [ ] Obtain release approval for deployment. Verify backend first, then web and mobile against it. Check public pages and authenticated roles on real devices and record release SHAs and rollback instructions.

## Reproduce the checkpoint

This checkpoint ran locally with Node 24. Use Node 22 or later, installed workspace dependencies and disposable PostgreSQL. Set NODE_ENV=test, SESSION_SECRET to a test-only value and DATABASE_URL to the isolated database. Never run integration tests against production.

- Backend root ran `npm run db:generate`, `npm run db:migrate`, `npm run typecheck`, `npm run build` and `node --import tsx --test --test-force-exit tests/*.test.ts`. All 51 tests passed on a fresh database. Apple used fixture certificates. Google used local RSA signing and a test transport. No provider or on-chain transaction was attempted.
- Web root ran `node_modules/.bin/tsc -p artifacts/tick3rt/tsconfig.json --noEmit`. In `artifacts/tick3rt` run `node_modules/.bin/vite build --config vite.config.ts`. Both passed with a bundle size warning. Three pricing tests passed with `node --test src/lib/eventPricing.test.mjs` from artifacts/tick3rt. Check GitHub separately since the draft had no web workflow run.
- Mobile root ran `node_modules/.bin/tsc -p artifacts/tick3t/tsconfig.json --noEmit`. In `artifacts/tick3t` run `node --test context/*.test.mjs` and `CI=1 node_modules/.bin/expo export --platform android --output-dir /tmp/tick3t-android`. Fourteen tests passed. The latest export used --platform all and produced Android, iOS and web bundles.

Update this file and all three PR descriptions when scope, results or blockers change. Do not include credentials, QR values, wallet links or session tokens.
