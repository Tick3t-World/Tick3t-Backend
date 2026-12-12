# Merchant gifting development checkpoint
Updated 2026-12-11. Source implementation is not production readiness. Verify current branch heads and CI before relying on this checkpoint.

## Scope and branches
All repositories exclusively Tick3t-World. Branch feature/merchant-gifting in each.
- Backend PR https://github.com/Tick3t-World/Tick3t-Backend/pull/6
- Web PR https://github.com/Tick3t-World/tick3t-website/pull/4
- App PR https://github.com/Tick3t-World/Tick3t-App/pull/3
- Vouch PR https://github.com/Tick3t-World/Vouch-mobile/pull/2
- Command Center PR https://github.com/Tick3t-World/Tick3t-Command-Center/pull/2 (stacked on feat/command-center-foundation, not main).
All draft. No production merge or activation.

## Rules
Preserve unrelated work; inspect source not README. Merchant administration and Brand Studio web-only; consumer parity web/mobile. Preserve Vouch event scanning and offline ticket validation; retail financial redemption online only. Backend authoritative. No live financial activation without verified provider integration and approval. Smile&Pay and crypto intended commercial providers; PayNow test adapter only. Do not fabricate tests or completion. Update this checkpoint at meaningful milestones.

## Current implementation
Merchant registry, branches, staff, artwork, Brand Studio, product catalogue, multi-store gifts, branded gift snapshots, paid and promotional voucher entitlements, campaign limits, customer wallets and QR presentation, independently authenticated redemption requests and approval, atomic debit and settlement, Vouch merchant mode, combined earnings reporting, test-only checkout preparation. All have source implementations; latest changes largely unverified. Earlier backend CI passed gift commission/migration and redemption tests before later changes. Re-run current heads. Checkout transport is injected sandbox only; no live provider. Vouch reauthenticates per operation and uses hardcoded API base; navigation and actual staging connectivity need verification. Command Center read-only temporary-token foundation.

## Last checkpoint
Backend merchant-retail-payout.service.ts commit b1cc1f1e2293b3e1dcdebbba3a0e43829354da89: owner-scoped balance, serializable reservation, admin approval/rejection, private history. Internal and untested. Next expose authenticated payout balance/history/request and admin list/review routes, then web merchant and Command Center controls. Keep test-only mutation gate.

## Remaining work and release gates
1. Payout API/UI, independently verified transfer confirmation and reconciliation; actual cash availability, refund/chargeback/reserve policy, payout destination verification, audit history and commercial provider integration. Never mark paid on unverified client evidence.
2. Command Center merchant status and fee configuration, payout review, audit controls; preserve foundation branch and verify actual API response shapes.
3. Checkout status/recovery and durable idempotency; real sandbox adapter and tests, provider URL allowlist, exact authenticated evidence, refund handling; no live payment until provider and regulatory prerequisites met.
4. Verify voucher campaign publishing, expiry, claims, redemption, financial reconciliation; remove or isolate duplicate internal redemption paths. Verify wallet refresh, recipient notification, authorization and merchant artwork retention.
5. Audit all five branches for compile errors, source/API contracts, auth and role boundaries, mock sessions, route navigation, environment configuration, race conditions and regression. Run actual migrations including new tables: existing gift-checks rebuild drop order likely needs updating for voucher/payout/checkout foreign keys. Test concurrency, replay, wrong account/branch, expiry, rollback, idempotency, provider callback, payout overcommit. Verify UI and devices; do not claim passed without results.
6. Review latest PR diffs and CI, resolve conflicts with unrelated development, report external blockers. Keep drafts until genuinely review-ready. No production activation or merge of unverified changes.

## Latest milestone
Merchant owner payout balance, history and test-only reservation routes now committed in src/routes/merchants/index.ts. Next admin list/review and web payout UI. Latest changes untested.

## Latest milestone — payout interfaces
Admin payout list/review API e069bd4e01ae5db691f2b13915977413542a7275; web payout UI 7b039fe2c15c7f43d9f617c6b1e614e1a499a196; Command Center payout UI 044293962dc6c85a40c5b9ee49618942e0b2fef3. Expanded migration CI 6d60da7c1aa60107fd4eb7bb0689ea57100ba2f3. All unverified. Next inspect current CI failures, merchant status/fee controls, checkout recovery and verified transfer adapter. No live transfers.

## Latest milestone — checkout tracking and administration
Backend CI 48841288187 passed at c8b2965477c5f94a8e6a30d2af2fac5d38f4efcb. Later checkout status API bea1381ac9170df91534f29256b0b47cb8361229, web tracking e9760761088c888c505380173e4324e5fce17bf3, mobile tracking 1445fa2d6daf0c90c98ce4ce813a0d2393ee2879 and Command Center merchant controls d87a3ca97e6d39ea9b1ab479bd0b9a31ca880382 remain unverified. Next prioritize current CI and dedicated voucher/payout tests, durable checkout recovery, verified transfer adapter and provider prerequisites. No production activation.

## Verification milestone — all five targeted workflows passed
Backend 48848777676 (checkout, voucher and payout integration tests and migrations); Web 48842574554; App 48850615643; Vouch 48849424049; Command Center 48849435369. Mobile checks target actual apps and Android exports, not unrelated campaign/mockup workspaces with existing type errors. Command Center uses npm install because lockfile absent. Purchase history interfaces completed. Sandbox payout confirmation internal only. Remaining: review actual PR heads/diffs, end-to-end staging/device tests, durable retry keys, commercial provider and verified payout destination integration, refunds/reserves and release approval. Keep drafts and financial gates closed; CI success is not production readiness.

## Web merge resolution
Web PR #4 now mergeable at cc5d1f3ee9320845e54fc7e5bc38128b4dbc4749; incorporated main d8a960f1818af049625ddf26678ae14bd62f366a preserving GiftPass branding. Fresh Gift UI workflow 48852572887 passed. Remaining release blockers unchanged: staging/device verification, durable checkout retry keys, authenticated commercial provider and payout destination, refunds/reserves. No production merges.

## Latest financial safeguards and verification
Persistent checkout recovery and failed-order release implemented on both clients. Funding holds, audit history, test-only admin dispute UI, reserve calculation, sandbox payout destination verification and enforcement implemented. Latest backend tests include dispute, reserve and destination cases. Backend correction 141af99407df121d1b994e93c033376e07319743 fixes Prisma card relation; workflow 48861496694 running. Web 48861269745 passed; App 48856523132 passed; Vouch 48849424049 passed; Command Center 48860085978 passed. All five PRs last confirmed mergeable. Remaining: confirm backend CI, review release gates, staging/device tests and commercial provider integration. Do not claim production readiness. Checkout failed release relies on trusted terminal status; pending/no-record recovery remains conservative. Reserve defaults to zero pending commercial policy. No live transfers or production merges.
