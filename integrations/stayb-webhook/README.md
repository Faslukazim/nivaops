# StayB owner test delivery

Only the existing owner test is eligible. Recipient filtering happens after Meta signature, WABA and sender checks. The delivery endpoint accepts only the production webhook project identity. It stores the highest status per known message ID, timestamp and failure code. Read or delivered overrides failure. No callback sends a test. Unknown IDs cannot unlock retries. Template insights alone cannot identify a failed attempt.

For offline checks supply TEST_OWNER_PHONE locally for the mock recipient check. Run node scripts/test-owner-image.mjs, node scripts/test-delivery-hook.mjs and node --test integrations/stayb-webhook/route.test.mjs from the repo root. All Meta requests are mocked.

## Release checklist

1. Check hosted migration history and constraints. Apply the owner delivery migration once. Existing test becomes attempt 1. Deploy stayb-owner-delivery with gateway JWT verification off only because the function independently verifies Vercel production OIDC.
2. Verify the complete webhook sources against the current standalone stayb-bot-live-webhook deployment before merging changes there. This directory is an overlay. Retain legacy.mjs, package.json, vercel.json and all existing private configuration. Legacy file reference in deployment dpl_C2CotqHQ3eF1E14dg54LY3fFdhUA is af3b89e111a1fa26c4c019ea4a889a88f3849c3e. Never publish the legacy file or secrets. Verify status-only handling before enabling retries.
3. Release stayb-owner-image-test with its existing private recipient module and then the NivaOps UI. Refresh status is read-only. Resolve failure causes first. Only a confirmed owner action after five minutes can claim the next attempt, with two retries maximum. Never clear a pending or ambiguous lock to force a retry.
4. If rollback is needed disable the owner test endpoint and restore the prior webhook. Keep the ledger intact. The previous singleton handler is incompatible with multiple attempts.
