# StayB ID Drive provider (draft / default off)

This branch adds preview plumbing for the StayB intake paths listed below. It does not
enable, replace, or migrate any live ID upload path. The private Apps Script project
previously passed an editor dummy-upload check and a separately archived, single-use
server probe. This draft is not that archived endpoint.

- Target an owner-only folder created by the same Apps Script project; Drive's per-file
  permission does not automatically cover a folder created by a separate app. Do not
  change existing sharing or move historical files to make this work.
- Use the included manifest with Drive v3 and `drive.file` plus Apps Script's external
  request permission for authenticated streaming back from Google's Drive API. The
  latter permission is new and must be reviewed before activating the reader.
- Set the project properties `NIVAOPS_GUEST_ID_FOLDER`, `NIVAOPS_UPLOAD_KEY` and
  `NIVAOPS_ALLOW_GUEST_IDS` using private operator access. Generate 32 random bytes
  as a 64-character lowercase hex secret. Don't put the key in the source, the client,
  build output, repository or logs. Keep `NIVAOPS_ALLOW_GUEST_IDS` unset until tested.
- The Edge function requires `STAYB_DRIVE_ENDPOINT`, `STAYB_DRIVE_HMAC_KEY` and
  `STAYB_DRIVE_SHORT_STAY_ENABLED`. For staging, explicitly authorize the staging
  portal and app origins; never expand CORS to all domains. The frontend flag
  `VITE_STAYB_SHORT_DRIVE_PREVIEW` is off by default. For the guest endpoint gateway
  configuration, allow the existing anonymous submit flow; the function itself checks
  the origin, reserves a bounded attempt and authenticates staff reads/removals with
  the caller's verified Supabase identity and the existing StayB manager predicate.
  An origin check is not authentication; monitor abuse independently.
- The service-only migration records no document bytes. It serializes attempts,
  enforces the existing date/terms/rate limits, reserves a stable UUID and creates the
  actual request only after the private Drive write. The existing manager path
  continues to read historical Supabase IDs. When enabled, a failed new upload is
  shown as an error rather than writing the ID to Supabase silently.
- Run prepareStayBProduction from the private editor to initialize a distinct
  folder and key once. It preserves existing properties and checks the folder marker.
  Apply stayb_drive_recovery once after verifying migration history by name.
  Install a time-driven trigger for recoverStayBUpload every five minutes.
  Verify its execution history and monitor overdue retired rows by count.
  The signed trigger supplies no file selector. The service claims one expired
  pending upload under lock after one hour (one hour past expiry for invitations).
  The same registry serializes finalization and rejects late transactions.
  Historical uploads and committed files never enter the queue. Only a unique,
  private, marked file matching the upload UUID and digest can move to Trash.
  Failed acknowledgements retry after one hour. Retain registry tombstones.
  Run verify-edge-flow.mjs with PGlite to rehearse rollback and stale commits.
  Keep storage off until hosted checks pass. Test signed upload/download/trash with the 5 MB upper bound,
  Drive permission drift, staff boundaries, retries and WhatsApp preservation.
- Before cutover, verify deletion of a short-stay request with a Drive attachment
  explicitly; the reference foreign key blocks silent orphaning. Do not delete
  historical document references as part of the cutover.

## Additional StayB intake paths (default-off)
- Reusable form, one-use short-stay invite, tenant add/edit and both Day Guest entries are routed to the same Drive transport when explicitly enabled. Staff writes require authenticated StayB owner/manager access; finance attachment and entry finalize atomically and retry on the same ID. Past Supabase file reads are preserved. No migration or deletion of guest files is part of rollout.
- New branded monthly admission is not present yet. If built later it must use the Drive route, rather than adding a parallel Supabase file store.
- After the current clients and live private folder pass synthetic checks, the optional `drive_cutover` flag blocks legacy ID writes so stale browser/app bundles cannot silently save new StayB ID bytes to Supabase. Keep it off during preparation and do not flip it on before confirming the refreshed clients work. Non-StayB workspaces are unchanged.
- For a timed-out or abandoned upload, reconcile by the stable upload ID. Do not delete or trash a file based only on elapsed time or a client error; first verify the authoritative committed reference in production. A scheduled reconciliation mechanism and a recovery rehearsal remain prerequisites before unrestricted live rollout.
