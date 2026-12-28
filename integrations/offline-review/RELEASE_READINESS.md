# Independent extension payment release candidate, Dec 28 2026

Base: exact production main 23f8d81b8f89cac809b1c9ae8bec522775caa685 (background WhatsApp live). Do not overwrite or reapply that feature. This is a private code checkpoint, **not deployed**. No real resident data, secrets, provider requests, cash changes, refunds or WhatsApp sends.

## Verified
- 17 isolated synthetic PostgreSQL/PGlite scenarios, plus six supporting test files, passed (7 test files total). Actual-date receipt, duplicate references and same request replay, provisional/renewal/extension accounting, owner-only correction, immutable audit, actual refund evidence and negative cash accounting, exact current checkout function, earlier physical departure revision, renewal booking guard, provider recovery correlation, cross-org/role/period gates, unreadable projection fail-closed.
- Independent Vite build with VITE_STAYB_EARLY_RECEIPTS=true passed. No unrelated temporary placement or onboarding code included.
- Actual production finance_period, money_sources and checkout_stay definitions were read-only checked; current checkout definition matches 20261225042905_stayb_atomic_checkout_renewal_settlement.sql. Local test calls that exact checkout function on synthetic schema.
- Future adjustment UI now directs on-notice requests into verified extension workflow rather than generic payment. Zero-balance unposted settlement stays in review, not paid.
- Provider claim has durable unique reference and read-only lookup retry; no second create/SMS on an uncertain claim. Tests use synthetic payloads only.

## Gates before deployment
1. Real isolated PostgreSQL multi-session and current full-schema rehearsal. Debian PostgreSQL 17.12 binaries downloaded and SHA256 verified; initdb succeeded, but launch on isolated UNIX socket with TCP disabled denied by cloud environment even after permitted escalation attempt. Do not workaround this restriction. Use Kazi laptop Docker/WSL when online, existing isolated catalog rehearsal. No production synthetic writes.
2. Audit all actual production triggers/ACL and exact provider Edge cutover. Provider unknown outcome with no matching reference remains intentionally blocked for reconciliation, not retried blindly. No real provider test link or SMS. Correction after posted settlement or allocated cash intentionally blocked for separate audited review; do not imply unrestricted undo. Further date extension and incoming bed reallocation remain a distinct temporary-placement decision. Earlier departure is audited before posting.
3. Package exact migration(s) once tests pass using Supabase CLI or canonical migration records. Current candidate SQL: early-receipt.sql then money-sources-candidate.sql then finance-period-extension.sql. Default gate false. Use correct release order with provider Edge + frontend, VITE_STAYB_EARLY_RECEIPTS enabled only when backend verified, final controlled gate enable. Verify live without synthetic tenant or money mutations. No paid upgrade. User authorized needed verified production changes, small coherent independent launches. Do not ship inactive/incompatible partial feature as completed.
4. Actual Deepak R owner-confirmed 4000 UPI remains pending; after verified live workflow and checking no receipt already exists, use exact actual date/mode, keep the notice and deposit unchanged, no assumed renewal or checkout.

## Laptop verification on 23f8d81

The isolated Docker rehearsal used the reconstructed schema and synthetic data. Production metadata matched the five core database function bodies and 28 related triggers. The rehearsal caught a bed and finance lock inversion, now fixed. The two booking race orders, duplicate receipt and refund, checkout, renewal, service-role link persistence, closed month, finance totals, and mobile extension component passed locally. The Edge handler test mocks all provider requests. Eight test files and the production-mode bundle passed.

Run scripts/test-payment-catalog.mjs only on the isolated fixture container. Set PAYMENT_UI_DRIVER to a local Playwright Core ES module URL for the optional 360px component check. The migration must match the three reviewed SQL sources. Do not automatically apply other migrations. Verify effective access and disabled initial gate before Edge and frontend cutover. Keep real receipts, refunds and messages out of release verification.
