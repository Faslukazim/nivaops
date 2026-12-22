# StayB owner enquiry notifications

- Only the StayB organization owner can subscribe from Tenants → Enquiry alerts. Browser permissions are per device. On iOS use the Home Screen installed NivaOps app, not an ordinary Safari tab. Existing enquiries form a silent baseline; new enquiries (with or without matches) and newly useful exact/separate-room alternatives create notifications.
- No WhatsApp or resident messages, financial writes, booking reservations, or automatic offer confirmation. The notification body contains only requested bed count/type, date and property/match status, not tenant names or phone numbers.
- Supabase private device rows and VAPID/cron Vault secrets are never exposed to clients. The Edge Function validates owner or cron token. Browser receives only the public VAPID key. A device can be turned off; expired endpoints are removed. Attempts are at most once to avoid duplicate alerts after ambiguous transport failures.
- Production-only scheduler (do not enable in preview or staging; disable the job in restored databases):
  ```sql
  select cron.schedule('stayb-owner-enquiry-push','* * * * *','select nivaops_review.stayb_owner_push_tick()');
  ```
  The DB checks whether any subscribed owner needs an updated snapshot before invoking the Edge Function. If no owner device or no change, no Edge invocation occurs. Remove with `select cron.unschedule('stayb-owner-enquiry-push');`.
- Production verification requires the owner to enable notifications and tap **Send test**; a push provider acceptance is not proof of notification delivery. Check Notification Center on the actual iPhone. The consent button never sends automatically to residents.
