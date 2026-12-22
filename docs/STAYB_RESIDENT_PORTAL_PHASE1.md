# My StayB resident portal — Phase 1 foundation

## Current verified behavior
- My StayB and StayB Kitchen share the meal portal. A hashed 30-day bearer link is scoped to an occupancy (or the kitchen). The meal RPC uses active occupancy from `stayb_roster`, included food, and stay dates; actual checkout blocks all further meal requests.
- Existing meal links cannot be upgraded silently to profile access. Meal eligibility should not determine a resident's access to basic stay details.
- Admission submission is not a confirmed tenancy. The owner/manager confirms the assignment and payment in NivaOps; only then can they issue a resident invite.

## Proposed first release
1. On successful monthly assignment, **Copy portal welcome** creates one new private 30-day invite for that occupancy. Owner/manager pastes it in the verified guest's WhatsApp manually. No automatic messages or automatic link creation on form submission.
2. My StayB Home displays the authenticated resident's name, assigned property, room, bed, joining date, and Meals if their plan includes food. A direct support link is available. No false promises, no sample data in production, no access to other residents, ID/photo files, address, medical data, emergency contact, or rent ledger in phase 1.
3. Current Meals & portal access menu gets a compact Resident portal entry where owner/manager can issue a link to any active resident, including no-food residents; replace/revoke explicitly. No new top-level navigation.
4. Actual checkout revokes both resident and meal tokens immediately. A scheduled notice does not revoke the home invite. Undoing checkout requires new invite. Expired/invalid links show a contact-management state. No long-lived browser storage, tokens removed from the address bar, no token logging. Old meal tokens remain restricted to meals.
5. Meal and kitchen policies, timing, food review and short-stay workflow are unchanged.

## Database / security
- The owner-approved migration is `supabase/migrations/20261222192117_stayb_resident_portal_foundation.sql`.
- Separate private RLS-enabled table with only hashed token and occupancy, expiry and revocation time; no direct grants to guests. Owner/manager-only admin RPC. Guest RPC verifies a single bearer token and active occupancy, returns allowlisted own basic data. Old meal tokens cannot enter new home. Existing meal RPC accepts new resident tokens only through its existing included-food and service-date safeguards. Checkout trigger revokes invite and old meal token in the same transaction.
- Issue locks the active occupancy during token creation; revoke/replace/expiry are enforced server-side on every read. Conditional UI is not the security boundary.
- A private link is a bearer credential: share only in the intended resident's individual WhatsApp, never in a group. For later financial records, review stronger identity verification first. Future access to rent, requests and receipts requires an explicit new scope, no assumptions.

## Verification before production
- Validate with synthetic active monthly occupancies with and without meals. For valid new invite, verify only its own profile and room; invalid, expired and replaced tokens rejected; another tenant ID cannot be passed to guest RPC.
- Confirm actual checkout immediately invalidates both link types, scheduled notice does not, undo checkout does not revive a token. Old meal link and kitchen access remain functional; no-food guest can enter home but cannot change meals. Confirm owner/manager access and staff/anonymous denial of admin actions.
- Check mobile layout 320px / 390px, focus/scroll behavior, network failure, return to home, refresh, logout and invite copy; browser URL contains no credential after opening. No real residents' records or WhatsApp messages in synthetic tests.
- Owner approved release on 23 December 2026 IST. Production schema migration applied; frontend release pending.

## Later phases
- Rent summary: clearly separate saved charge, amount received, outstanding and due date; read-only first, verify ledger logic and identity protection before release.
- Tenant service requests and notices (maintenance, room change); separate status and management resolution. Do not grant resident write access to occupancy or finance data.
- Better admission handoff: welcome and group invite after assignment; consider login/recovery/verification and longer-term access management before broad rollout.

## Preview verification result (23 December 2026, IST)
- Vercel preview build passed. Owner approved release and production schema migration applied.
- Dedicated synthetic staging transaction passed own-profile switching, old meal pass not accessing new home, food-included new and old access, no-food resident home and meals denied, scheduled notice continuing access, checkout invalidating both passes, undo not reviving them, expiry, no anonymous table access, admin denied without membership, owner issue/replace/revoke, staff denied. The test transaction and all synthetic rows/schema were rolled back; no table remained.
- Production verification: zero resident invites issued, guest table read/admin grants denied, guest home RPC available, checkout trigger enabled. Actual mobile browser interaction remains a post-release smoke test. No production link issued or sent.
