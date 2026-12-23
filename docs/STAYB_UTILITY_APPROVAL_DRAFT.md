# StayB future WhatsApp approvals — isolated draft, not deployed

Prepared for owner review. This draft submits fixed Meta template definitions only; it has no resident-message endpoint. Existing image template registration remains unchanged.

## Owner path after later reviewed release
1. Sign into NivaOps as the organization owner → Tenants → Announcements.
2. Tap **Check bot template access**. This verifies the correct StayB notification WABA owns the configured phone sender; do not select any other number/account. The utility status list must be complete.
3. Expand **Review template wording and sample fields**. Tap **Submit utility templates for approval** once and accept the explicit registration confirmation. This requests approval for missing templates only, with fixed fictional samples. Existing exact names/locale are checked individually; no edits, deletion or duplicate on repeat. If submission is unknown, check access again; Meta's result is authoritative.
4. Check each actual category/status later. Require exact category UTILITY and APPROVED; if Meta classifies/rejects it, review before changing / sending. Pending approval is not approval. Existing poster and greeting templates remain pending and are not re-submitted by this button.

## Activation boundaries (future work, not this patch)
- Confirm scope and resolution of existing WhatsApp broadcast restriction; verify account quality/messaging limit, opt-in/recipient eligibility, and billing/charge before any real send. Not a workaround around public number restriction.
- Booking confirmation: only confirmed, verified reservation; not unverified payment/hold or lead. Use stable booking reference.
- Welcome: only after actual completed monthly check-in, owner/private invite issued to correct resident. Button opens static https://my.staybhostels.in/ only; it carries no bearer token and does not claim to issue/activate access. Existing private invite must be delivered separately until secure verified account binding or a reviewed private link flow is ready. Never log private invite or share publicly. Do not include Wi-Fi password, credentials, ID or sensitive occupancy data in template/external approval. No Wi-Fi/meal feature promises beyond current portal capabilities.
- Receipt: only actual nonzero verified payment recorded, using stable receipt identifier, correct payment date and allocated bill period; never imply tax invoice.
- Reminder: only verified outstanding balance and due period at send time, not current occupancy status alone; dedupe by bill + reminder stage, don't send if settled or already sent.
- Checkout: only recorded actual checkout, no automatic promise of deposit refund.
- Existing resident_service_image handles service notice. No new overlapping service template; greeting remains non-utility.
- Delivery activation requires separately reviewed event-specific idempotency, recipient validation, enabled setting, retry/no double-send ledger, policy/consent, and user authorization. Existing WhatsApp drafts are unchanged. No activation or real messages now.

Meta official template API docs: https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/
Dynamic URL button behavior: https://developers.facebook.com/docs/whatsapp/api/messages/message-templates/interactive-message-templates/
Meta docs show static URL and dynamic suffix, but do not establish dynamic fragment support for our current #resident invite. This draft deliberately uses the static button without token or example; invite binding is deferred. Do not replace with query token exposing private URL secret. Actual utility categorization cannot be asserted until submitted; retain manual welcome draft if rejected. No tests make any actual Meta call.
