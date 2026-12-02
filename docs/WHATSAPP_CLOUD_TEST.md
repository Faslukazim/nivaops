# WhatsApp Cloud API test setup

Use the WhatsApp use case in **StayB Bot - Test1** under the **StayB Hostels** business portfolio. Review the existing **StayB Bot** app read-only. Keep the existing production sender, its registration, its Webhooks configuration and the resident records separate from this test.

The NivaOps callback is `/api/whatsapp/webhook`. It is disabled by default and serves only Vercel Preview or Development with test configuration. It returns the Meta verification challenge and checks event signatures over the original request bytes. Only events belonging to both the configured test WhatsApp Business Account (WABA) and test Phone Number ID are observed. Logs contain message and delivery status counts. Real messages, contact details and resident records are never stored by this callback. It sends no replies and does not record payments. The existing manual WhatsApp links stay available.

## Prepare the test assets

1. Sign in to [Meta for Developers](https://developers.facebook.com/apps/) as someone who already has access to the test app. In **StayB Bot - Test1**, open the WhatsApp use case and **API Setup**. Confirm the sender is the Meta-provided test number. Record its test Phone Number ID, test WABA ID, displayed test number, app ID and the Graph API version shown in the dashboard example. Inspect the existing app’s product and webhook setup without editing it.
2. Use a stable HTTPS callback on the test branch. Meta must be able to reach both verification GET and delivery POST without browser login. If Vercel Deployment Protection intercepts the preview, use an approved isolated test hostname or deployment that exposes only the callback. Keep production and unrelated preview protection in place.
3. Set these variables for the `stayb/whatsapp-cloud-test` Vercel Preview branch, then rebuild its preview. Use the secret settings for the verify token and app secret. Generate the verify token with a password manager or a local secure generator and enter the same value directly in Vercel and Meta.

| Variable | Value |
| --- | --- |
| `WHATSAPP_WEBHOOK_MODE` | `test` |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | A new random test-only value |
| `WHATSAPP_APP_SECRET` | App Secret from **StayB Bot - Test1** |
| `WHATSAPP_TEST_WABA_ID` | WABA ID of the Meta-provided test sender |
| `WHATSAPP_TEST_PHONE_NUMBER_ID` | Phone Number ID of that same test sender |

4. In the test app's WhatsApp **Configuration** or **Webhooks** section, enter the callback URL and verification token. Subscribe to the `messages` field for `whatsapp_business_account`. Confirm the test app is subscribed to the sandbox WABA. Check whether the dashboard already subscribed it before changing the subscription. If Meta prompts for a new sensitive permission, stop for the app owner's approval. [Meta webhook verification](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/) [Test WABA subscribed apps](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/subscribed_apps/)
5. Verify the callback with a test sender that matches the configured IDs. A generic dashboard sample may contain placeholder IDs and return success with no matching delivery logged. For an actual delivery and reply test, use the Meta test number and a recipient approved by the owner. A successful Graph response ID confirms acceptance. A signed status webhook confirms delivery status. Use a reply from that approved recipient to verify inbound delivery. [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)

## Verify without sending a message

Run `npm run test:whatsapp` to exercise the callback with synthetic signed requests. To check Meta directly, set the values below through a secure local environment and run `npm run check:whatsapp:test`. The command makes only authenticated Graph GET requests and prints verification status. It does not send messages or register phone numbers.

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_GRAPH_VERSION` | Graph API version shown in API Setup, including the `v` prefix |
| `WHATSAPP_TEST_ACCESS_TOKEN` | Temporary token for the test app and sandbox assets |
| `WHATSAPP_TEST_PHONE_NUMBER_ID` | Test Phone Number ID |
| `WHATSAPP_TEST_DISPLAY_NUMBER` | Digits of the Meta-provided display number as independently shown in API Setup |
| `WHATSAPP_EXCLUDED_BUSINESS_NUMBER` | Existing business number with country code, entered locally so it can be excluded |

After subscribing, add `WHATSAPP_TEST_WABA_ID` and `WHATSAPP_TEST_APP_ID` and run `npm run check:whatsapp:test -- --check-subscription` to confirm the app appears on the sandbox WABA. If Meta denies the read, check the existing access and use the dashboard confirmation or ask the owner to approve any additional permission. Keep temporary tokens, app secrets and the verification token out of Git, frontend environment variables, chat and logs.

## Scope after the test

This callback proves delivery to NivaOps before connecting a business workflow. Adding a resident inbox or sending rent reminders through Cloud API would require a separately approved production identity and messaging flow. Before adding processing, persist minimal authorized events with a unique provider event key and acknowledge them only after a durable handoff so delivery retries do not repeat an action.
