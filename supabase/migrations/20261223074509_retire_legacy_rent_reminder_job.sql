-- Retire the unauthenticated legacy SMS/Razorpay reminder job without touching new monthly billing.
-- The retired edge handler must remain fail-closed; rollback must not restore its legacy sender.
DO $$
DECLARE target_job bigint;
BEGIN
  SELECT jobid INTO target_job FROM cron.job WHERE jobid=1 AND jobname='daily-rent-reminders' AND username='postgres';
  IF target_job IS NULL THEN
    RAISE EXCEPTION 'Legacy reminder job identity changed; verify before disabling';
  END IF;
  PERFORM cron.alter_job(target_job, active := false);
END $$;
