# NivaOps project context

NivaOps supports accommodation operators. StayB is the primary production user targeted for a January 2027 cutover. The owner-manager will use the installed web app from a phone for rent, bed assignments, arrivals, departures and expenses.

## StayB setup

StayB operates two accommodation properties with 26 rooms and 103 rentable beds. The handover worksheet records 44 and 59 beds, with 42 and 58 occupied at the snapshot. Use those numbers to reconcile inventory and take a fresh occupancy count at cutover. The shared kitchen, dining and staff house has no rentable beds. Record shared costs once under shared scope.

Use verified resident agreements, debit and credit entries, and supplier invoices as source records. Keep real records and opening figures in the private workspace. Set room rent, admission fee, deposit, advance and qualifying notice defaults from the approved StayB policies.

## Architecture

React, Vite and Tailwind provide the responsive web app. Supabase provides authentication, PostgreSQL and private storage. The existing Home, Rooms, Tenants and Finance navigation and visual tokens apply to both operating modes.

The StayB manager workspace uses the same organization, property, room, bed, resident, occupancy and booking records. Its dated rent bills, ledger and supplier records live in additive tables. A scoped database command applies each operation in a transaction and records the actor and request. Owners enable the mode per organization after reconciling opening records. Other organizations continue on their existing workflow.

## Operating priorities

1. Collect and reconcile rent against explicit dated bills, including arrears and approved deductions. Send WhatsApp reminders manually and verify credits before recording them.
2. Reserve and hand over beds, confirm physical departures and settle deposits with separate dates and decisions.
3. Track paid expenses, shared costs, supplier statements and liabilities. Review cash movement and operating results separately.
4. Follow up on enquiries and convert them into bookings without re-entering contact details.
5. Review staff purchasing access, kitchen and cleaning routines, and maintenance contacts after core operations have passed the handover checks.

[Manager workflows, tests and cutover](docs/STAYB_MANAGER_WORKFLOWS.md)
