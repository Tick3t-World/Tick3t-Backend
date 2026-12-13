# Tick3t central backend migration

Updated 13 December 2026. The code is in three draft PRs. Production cutover and verification are outstanding.

## Resume in a new chat

> Continue the Tick3t-World web and mobile backend migration. Read docs/central-backend-handover.md from Tick3t-Backend PR #9, then refresh the heads and checks of all three linked PRs. Keep username work deferred. Continue on the existing review branches, verify changes and update this file before handing over. Begin with the first unchecked item you can complete without production access.

| Repository | Review | Checkpoint |
| --- | --- | --- |
| Tick3t-Backend | [#9](https://github.com/Tick3t-World/Tick3t-Backend/pull/9) | TON changes are in [ce750da](https://github.com/Tick3t-World/Tick3t-Backend/commit/ce750da3558733e4eafc81173e39fd73917ebb44). The wallet and organiser code landed in [407fd89](https://github.com/Tick3t-World/Tick3t-Backend/commit/407fd89fc78f126184d86bd22fdaad04c653aa3e). |
| tick3t-website | [#11](https://github.com/Tick3t-World/tick3t-website/pull/11) | [3fc5316](https://github.com/Tick3t-World/tick3t-website/commit/3fc5316ec438a0ab5e08f8d9221c989da72ee0c5) |
| Tick3t-App | [#5](https://github.com/Tick3t-World/Tick3t-App/pull/5) | [8a88328](https://github.com/Tick3t-World/Tick3t-App/commit/8a883280ed4b4e00641985f276108bcd03fa7d66) |

All three use `codex/central-backend-cutover` based on `codex/integration-readiness`. Check the base PRs and intervening changes before merging. Fetch current GitHub heads even if local clones exist. Compare Git trees if commit metadata differs. Preserve concurrent work and push fast-forward updates only. The user authorised continuing review work. No production deployment, real payments or transfers were performed in this checkpoint.

## Implemented on the branches

- Discovery, sessions, saved events, follows, waitlists, Party Animals sharing, Vault, free claims, transfers, organiser event drafts, publishing, inventory and reports use central APIs. Start at web `artifacts/tick3rt/src/App.tsx` and mobile `artifacts/tick3t/app` plus `context/AppContext.tsx`. Eleven unused web prototypes were removed. The old mock-auth storage key is only deleted.
- Category tiles use published event counts and artwork. Web city options use catalogue cities. Mobile discovery, event details and resale share the nine backend categories in context/eventCategories.ts. Mobile distinguishes loading, empty and failed requests and has a retry control. Browse Events and See All Events now show the primary catalogue. Both clients use the existing mobile threshold of at most 30% inventory remaining to label low stock.
- Apply migration `20261213050000_featured_events`. An administrator can PUT `{"featured":true}` or `{"featured":false}` to `/admin/events/:id/featured`. Only upcoming published events can be newly featured. Both home pages already consume this flag. No real events were promoted. A separate Command Center UI control was outside these three repositories.
- Hosted Smile&Pay sandbox checkout covers primary tickets, resale including accepted offers, retail gifts, paid vouchers and scoped gift cards with scheduled delivery. Covered and partial ticket orders debit gifts and vouchers. Test failure recovery, repeated callbacks, inventory and credential rotation again in staging. Sandbox success must never fund real payouts.
- Web organiser applications submit the business name to `POST /organizers/apply`. Upcoming figures count published future events and their distinct organisers. Pro interest uses authenticated GET and PUT at `/organizers/me/pro-interest` with a reversible waitlist. Migration `20261213040000_organizer_pro_interest` is required. The waitlist grants no paid entitlement and sends no launch notification.
- Apple and Google Wallet share ownership, eligibility and admission credentials in `src/services/wallet-ticket.ts`. The QR response advertises configured providers. Web Vault offers both, mobile ticket detail uses Apple on iOS and Google on Android. Google issuance uses an approved class, a single-holder object and signed object reference. Rechecks ownership after provider calls. See the two wallet integration tests. Already-saved passes have no automatic push updates here.
- NFT metadata omits missing art, seat and venue. TON payout requests and approvals fail closed without an explicit positive TON_PER_USD rate. The rate is operator supplied at approval and has no automated freshness check. Keep disabled pending live quote, reconciliation and concurrency review.

## Next work in order

- [ ] Start with marketplace failure states in mobile context/AppContext.tsx, event creation payment selectors in web components/pricing and the server-side list of accepted methods. Check which selections actually reach checkout, exercise failure and retry, and fix any unsupported claims.
- [ ] Trace every reachable web and mobile screen against the backend, including empty, offline, signed-out and failed-request states. Record route, endpoint and evidence. Inspect static numbers, fallback images, local feature state, seed scripts and build outputs. A keyword scan alone cannot certify production. Keep username work out of scope.
- [ ] Check the complete stack against current integration branches. Test fresh and existing databases separately. Review migration history before release because railway.toml still runs prisma db push. Use a dedicated staging database with no demo seed. Verify the web proxy and mobile API target before any test write. Web vercel.json targets api.tick3t.club and mobile defaults there unless EXPO_PUBLIC_API_URL is overridden.
- [ ] Verify Apple installation on iPhone with a real Pass Type ID, signing certificate, matching private key, WWDR chain and HTTPS API_BASE_URL. Test Google with issuer access, a service account, HTTPS FRONTEND_URL and GOOGLE_WALLET_ENABLED. See .env.example for names. Confirm provider approval, button assets, save, duplicate save, transfer, cancellation, used tickets and offline Vouch reconciliation. Keep keys in environment secrets only.
- [ ] Exercise Smile&Pay with merchant sandbox credentials and HTTPS callback URLs in isolation. Inspect src/lib/smilepay.ts and src/routes/payments and gifts. Production rejects the sandbox adapter. Complete and test live settlement, merchant redemption, refunds, reconciliation and payout safeguards before enabling real money. Never bypass the production guard.
- [ ] Confirm product rules and implement outstanding ticket pools with reliable release or refund support, social-platform gating with real partner verification, and paid organiser Pro entitlements if offered. Do not treat the waitlist as a paid plan. Report missing external dependencies separately from runnable engineering work.
- [ ] Obtain release approval for deployment. Verify backend first, then web and mobile against it. Check public pages and authenticated roles on real devices and record release SHAs and rollback instructions.

## Reproduce the checkpoint

Use Node 22, installed workspace dependencies and disposable PostgreSQL. Set NODE_ENV=test, SESSION_SECRET to a test-only value and DATABASE_URL to the isolated database. Never run integration tests against production.

- Backend root ran `npm run db:generate`, `npm run db:migrate`, `npm run typecheck`, `npm run build` and `node --import tsx --test --test-force-exit tests/*.test.ts`. All 47 tests passed on a fresh database. Apple used fixture certificates. Google used local RSA signing and a test transport. No provider or on-chain transaction was attempted.
- Web root ran `node_modules/.bin/tsc -p artifacts/tick3rt/tsconfig.json --noEmit`. In `artifacts/tick3rt` run `node_modules/.bin/vite build --config vite.config.ts`. Both passed with a bundle size warning. Check GitHub separately since the draft had no web workflow run.
- Mobile root ran `node_modules/.bin/tsc -p artifacts/tick3t/tsconfig.json --noEmit`. In `artifacts/tick3t` run `node --test context/*.test.mjs` and `CI=1 node_modules/.bin/expo export --platform android --output-dir /tmp/tick3t-android`. Eleven tests passed. The latest export used --platform all and produced Android, iOS and web bundles.

Update this file and all three PR descriptions when scope, results or blockers change. Do not include credentials, QR values, wallet links or session tokens.
