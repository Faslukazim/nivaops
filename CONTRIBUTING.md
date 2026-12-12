# Working on NivaOps

1. In GitHub Desktop select develop and click Fetch origin, then Pull origin if offered.
2. Create a branch from develop called feature/short-name or fix/short-name. Tell the other person which screen or table you are editing.
3. Run npm ci and npm run dev. Use only the staging project's URL and publishable key in .env.local as VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. Never commit credentials or resident data.
4. Run npm run lint and npm run build. Commit and publish your branch. Open a pull request with develop as the base. Describe what changed and how to test it.
5. Have the other person review the diff and test the latest Vercel preview with fictional records. Confirm it uses staging first. Older previews may still use production.
6. After review merge into develop. For release open a separate PR from develop into main. Abid coordinates release after review and checks the live app. Merge this release with a merge commit so develop shares the history.

## Database changes

Keep new SQL in timestamped supabase/migrations files. Check migration history and schema before applying individual changes to staging. Do not assume this folder contains the full database history. Include rollback instructions. Never reset a shared database. Production migrations require Abid's approval. The rent-day migration 20261212123820 is already live.
