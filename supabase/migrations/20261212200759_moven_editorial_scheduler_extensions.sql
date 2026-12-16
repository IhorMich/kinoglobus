BEGIN;

-- Scheduler infrastructure only.
-- No scheduled jobs or HTTP requests are created.
-- Refresh state remains disabled.

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;


-- Restrict scheduler infrastructure to trusted
-- administrative execution.
-- Application and editorial worker roles must
-- use protected APIs instead of raw HTTP/Cron APIs.

REVOKE ALL ON SCHEMA cron, net
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cron, net
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

REVOKE ALL ON ALL TABLES IN SCHEMA cron, net
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA cron, net
FROM PUBLIC, anon, authenticated,
     service_role, moven_editorial_worker;

COMMIT;
