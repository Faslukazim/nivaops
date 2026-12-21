# StayB short-stay Drive provider (draft / default off)

This branch adds preview plumbing for the **reusable short-stay request only**. It does not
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
- Before activation, finish an **orphan recovery job**: resolve expired reservations
  by stable upload ID (no caller-supplied Drive id), reconcile under lock, and trash
  only confirmed unreferenced uploads; purge old reservation metadata after the
  agreed retention period. Instrument quota failures without collecting file bytes,
  names or phone numbers in logs. Keep storage off until this job and stale-commit
  tests pass. Test actual signed upload/download/trash with the 5 MB upper bound,
  Drive permission drift, staff boundaries, retries and WhatsApp preservation.
- At cutover, retire the old public **new short-stay ID-byte write** RPC after the
  new build is verified and stale cached clients are addressed. Preserve legacy
  ID reads and authorized removals. The opt-in flag is for safe non-production tests,
  not a one-click storage-policy toggle. Verify deletion of a request with a Drive
  attachment explicitly; the reference foreign key blocks silent orphaning.
- The old opt-in, expiring invitation, direct tenant/ID-link and day-guest paths
  still need separate end-to-end changes. Do not report an all-flow Drive switch
  from this branch or replace historical document references.
