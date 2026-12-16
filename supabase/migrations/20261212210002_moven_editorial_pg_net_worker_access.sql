BEGIN;
-- pg_net.username is postgres in the MOVEN local cluster.
GRANT USAGE ON SCHEMA net TO postgres;
GRANT SELECT, DELETE ON net.http_request_queue TO postgres;
GRANT SELECT, INSERT, DELETE ON net._http_response TO postgres;
COMMIT;
