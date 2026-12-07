# StayB one-way mirror: manual refresh and private ID links

The owner or manager uses Finance → Settings → Google Sheets mirror → Sync now. The button uses the current NivaOps session, not an extra Google prompt. The hourly automation remains a separate writer. Never merge or deploy a Sheets-to-NivaOps importer as part of this change.

## Configure

- Use a dedicated Google service account solely for the mirror workbook. Do not reuse unrelated WhatsApp or application credentials. Enable the Drive and Sheets APIs for that account. Do not use domain-wide delegation. After approval, grant that account Editor directly on the mirror only. Keep General access Restricted. Do not change which people can access it.
- Set the variables in `.env.example` in the intended Vercel environment. Put the complete dedicated account JSON in the single Vercel sensitive variable `STAYB_MIRROR_GOOGLE_SERVICE_ACCOUNT_JSON`. Never paste the key in a chat, commit or put it in any `VITE_` variable. Enable the UI feature flag only after a protected integration test.
- Update the existing hourly mirror's allowlist in the same rollout to permit the approved service identity, and its tenant tab schema to add the `Open ID in NivaOps` column. Link only when there is an ID on file, with `https://nivaops.vercel.app/?tenant-id=<tenant UUID>`. Do not export files, object keys or signed URLs in either sync. Keep the existing Add Tenants tab untouched.
- Before live rollout, run the button against an isolated workbook and a test organization using synthetic data. Confirm that invalid access, a missing property, or incomplete source reads do not replace the mirror. A successful refresh updates all tabs and Sync Status in one Sheets batch. Verify that both manual and hourly runs preserve the additional ID column and agree on cash-period summary totals.

## Verify access to an ID

Open a test link while already signed in as a verified owner or manager. The app checks workspace membership and obtains the image from private storage using the current session. No Google sign-in is required to view it. A signed-out user gets NivaOps login, and an unrelated NivaOps account sees an unavailable message. Verify both paths without using a real tenant's identity in tests.
