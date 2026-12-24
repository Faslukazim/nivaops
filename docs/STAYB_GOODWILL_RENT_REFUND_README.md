# Owner-approved goodwill rent refund — release boundary

Scope is a standalone post-checkout refund, not a checkout action or bank transfer. Record only money actually paid. Past tenants → expand ended stay → Goodwill rent refund. Only StayB owner may select an eligible paid rent bill and enter actual amount/date/method/outgoing reference, approval reason, and explicit confirmation. Current held/released deposit remains separate. A single actual combined ₹2,000 transfer may be split into deposit ₹500 and goodwill ₹1,500 **only** if it was actually paid and both parts are explicitly recorded; the linked deposit record and goodwill record may share the same transfer reference for this one stay. No real refund is seeded.

## Accounting

One cash record in `expenses` with the dedicated `goodwill_rent_refund` category (not a generic expense action), private audited metadata links exact ended stay + paid rent source + owner/actual transfer. `refund_stay` remains NULL because the existing linked-refund field is exclusively for deposits and would change liability/refund status. No original rent, tenant, occupancy, deposit or payment row is rewritten by recording the goodwill refund. Earned rent/profit decreases by the absolute paid refund amount once in its actual payment month, not in the original closed bill month. Cash outflow includes the amount once. Never deduct it again as a running cost. Current month example: actual rent paid ₹7,500 and goodwill ₹1,500 → ₹6,000 earned rent before operating costs; deposit ₹500 refund affects only cash, not profit. Recorded cash outflows total ₹2,000. Cash source key `expense:<uuid>` remains stable for account assignment. Existing monthly expense comparison and exportable raw expense data retain the category. No custom finance export implementation exists in this codebase; admission-only backup, historical finance sheet mirror and external financial records are untouched.

Cap: only a fully paid same-stay/same-property recorded bill with explicit collected amount and paid timestamp plus reconciled recorded installments. If the receipt method is missing, the owner must explicitly verify the original payment and record the evidence or accepted historical verification in the immutable refund audit; no change to the original receipt or incoming cash. Cap to cash actually received (not nominal bill), at most monthly rent; conservatively subtract all admission and deposit amounts from a move-in receipt. Prior active goodwill refunds reduce remaining cap. Unverified paid stamps without collected amount, unresolved mixed fees, partial/unpaid or relocated historical-property receipts are not guessed; reconcile evidence first.

The private audit row and cash expense insert commit atomically. Stable request UUID exact retry; duplicate outgoing reference rejected except separately linked deposit of this stay. Owner-only reviewed void of incorrect recording (not bank recovery) keeps original audit and expense row with reversal data; original closure and expense-period lock apply. A source paid receipt that has active refund cannot be changed/reversed, and ended stay cannot be reopened with active goodwill. Generic cash category creation/edit/reverse and direct audit table access are blocked. No automatic transfer, tenant message, bulk refund, automatic unused-month prorate, or related checkout mutation.

## Verification

Offline synthetic PostgreSQL fixture runs the exact candidate, original deposit link trigger, expense audit and period lock, current production `finance_period`, actual `money_sources` and `money_balance` code. Synthetic tests exercise owner/manager/anon boundary, source receipt paid rent cap incl installment and mixed move-in evidence, duplicate/retry, original deposited amount separate, source guards, closed month, rollback on forced expense insert failure, refund month vs source month, bank account allocation source once, and audited void. Uses no production tenant data. Run:

```
node --test scripts/test-goodwill-refund-reporting.mjs
node scripts/test-financial-engine.js
PGLITE_ENTRY=/path/to/pglite/dist/index.js node scripts/test-stayb-goodwill-refund.mjs
npm run build
```

Register exact `docs/stayb_goodwill_rent_refund.sql` migration only after deployment preview and schema verification; verify existing record fingerprints unchanged. New client requires reload to see correct dedicated classification; an older cached client may describe goodwill under operating expenses (total profit/cash still decreases once); underlying generic edits are rejected server-side. Never record Ziyan's proposed refund from the example without actual payment evidence.
