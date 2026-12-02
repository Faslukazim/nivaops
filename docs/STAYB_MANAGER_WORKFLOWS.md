# StayB manager workflows

## Phone navigation

| Screen | Daily work |
| --- | --- |
| Home | Check rent due, add a paid expense, review arrivals and departures, open supplier bills or follow up on enquiries. |
| Rooms | See each bed’s physical status and any future booking. Reserve an available bed, or reserve against a recorded future departure and confirm the handover before check-in. |
| Tenants | Search current or previous stays. Open rent history, update contacts, move beds, record notice, confirm actual departure or settle a held deposit. |
| Finance | Collect and correct specific rent bills. Record paid expenses and open supplier bills, recurring obligations, cash and operating results, or settings from More. |
| Enquiries | Record the source, property or room preference and follow-up date. Call or open WhatsApp manually and reuse contact details when reserving a bed. |

Use the property selector for room and resident work. Shared supplier costs appear in both properties’ task views and count once in consolidated reports. Finance can show all properties together.

## Financial rules

- Each rent bill identifies a single occupancy and service period, with the end date excluded. The billing day is separate from the join date. For a short month, use the last calendar day and restore the original anchor in the next month. The date boundary is Asia/Kolkata.
- The rent queue groups overdue, today and the next two days across month boundaries. Confirm the actual receipt date, amount, method and reference. Unpaid bills persist after move-out. A documented approved deduction can reduce the amount required. Payment history shows the original transaction and any dated reversing entries.
- Preview a billing change before saving. A ₹7,500 stay bridging 25 November to 1 December owes six days at ₹250, then the regular ₹7,500 bill on 1 December. Round the total bridge to paise. Preserve previous payments and bill coverage.
- A ₹3,750 booking advance stays held until applied. At arrival the ₹4,750 balance includes the rest of the ₹7,500 rent, ₹500 admission and ₹500 deposit. Cancellation records the actual refund or approved retention. Move-out records physical departure. Deposit settlement uses its own date and reason, with the notice result as guidance for the manager. An approved rent refund is a separate dated cash outflow and reduction of income. The original settled bill remains in history.
- Earned rent is spread over its service dates through the reporting date. Admission and approved retentions are recognized separately. Deposits and unapplied advances stay liabilities. Supplier invoices contribute to operating costs on the bill date. Their settlements contribute to cash on the actual payment date. Linking a statement groups existing bills without another charge. A single statement payment can settle multiple invoices, starting with the oldest. Owner drawings and loan principal affect cash, financing cost is separate, and internal transfers are separate from consolidated cash and operating results. Have the owner and accountant review these classifications before live use.
- Enter three separately labelled building rent schedules due by the 15th, plus salary due by the 10th, with verified values and scopes. Generating a month creates each active obligation once. Record each actual settlement independently. The reports show movement and ledger balances, so compare actual bank balances against the private bank statements during handover.

## Opening records

Use Finance → More → Settings → Manager setup. Download the CSV template and use the property, bed, stay and booking IDs exposed in setup. Dates use `YYYY-MM-DD`. Enter all monetary values as integer paise. For each row fill `kind`, `property_id`, `as_of` and an internal source reference. Keep the exported worksheet and references private.

| Kind | Fields |
| --- | --- |
| `stay` | Existing `occupancy_id`, or `bed_id`, name, phone and join date for a missing stay. Supply verified `anchor_day` and `next_due_on`. Include `rent_paise` to set the verified agreement. |
| `rent` | `occupancy_id` or `stay_key`, plus `starts_on`, `ends_before`, `due_on` and `amount_paise`. Include each unpaid period due before the snapshot and keep its coverage separate from the first scheduled period. |
| `deposit` | `occupancy_id` or `stay_key` and `amount_paise` for a held deposit, including deposits still held after departure. |
| `advance` | Pending `booking_id`, held `amount_paise` and verified monthly `rent_paise`. |

Rows with the same `stay_key` go together, with the stay first. Preview balances, verify row counts, and import in batches of at most 500 rows. Retries of an identical reviewed batch return its original result. Opening rent and liabilities carry no new cash. Enter verified pre-existing unpaid supplier invoices with their original bill dates. Preserve the existing transactions and freeze the current spreadsheets as read-only once both records reconcile.

## Release order

1. Reconcile committed migration history against a sanitized export of the actual Supabase schema. Take a backup and test restoration in an isolated environment. The sample SQL schema used by the automated tests is an upgrade contract fixture.
2. Apply the manager migrations in order on staging. Install the updated edge functions, then verify legacy jobs skip manual workspaces and demos. Check any previously generated payment links and reconcile received credits separately. Verify storage access and expiry with real signed URLs on staging. Revoke the previously public demo login and review any old samples in deployed data and Git history through the repository owner’s incident process. New samples use synthetic records in an owner-controlled workspace.
3. Reconcile the physical bed count, active roster, pre-existing arrears, liabilities and supplier balances for both properties against the private worksheets. Run the last December and first January collections in parallel with the sheets. Review short-month and bridge rounding, notice terms, and operating classifications. Have the owner approve the balances before switching.
4. Exercise manager access on the actual installed phone app. Test two separate sessions competing for the same bed and a receipt retry after a dropped response. Check WhatsApp opens with the configured property UPI. Confirm the approved handover and production release separately. After live transactions exist, preserve those entries and reconcile them before a schema or feature rollback.

Staff-level purchasing access, kitchen and cleaning routines, and the maintenance directory are later work. During the initial manager-only flow the owner or manager records the warden’s supplied bills. The legacy stack remains available for pre-cutover lookups and other organizations.

## Local verification

```sh
npm run test:manager
npm run test:finance
npm run test:manager:ui
npm run lint
npm run build
```

The manager ledger tests execute PostgreSQL routines against an isolated synthetic upgrade fixture. The browser tests use Chromium with a mocked Supabase session and transactions at 320, 390 and 1024 pixels. Set `BROWSER_PATH` if the browser is installed somewhere other than `/usr/bin/chromium`. The separate-session bed and receipt races were also checked in a disposable local PostgreSQL instance. Actual Supabase migration history, storage expiry, installed iPhone behavior, and private balances require the staging release checks above.
