
CREATE SCHEMA moven_history;
REVOKE ALL ON SCHEMA moven_history FROM PUBLIC, anon, authenticated;
CREATE TABLE moven_history.candidates (
 media_type text NOT NULL CHECK (media_type IN ('movie','tv')),
 tmdb_id bigint NOT NULL CHECK (tmdb_id>0),
 release_date date NOT NULL,
 calendar_day text NOT NULL CHECK (calendar_day=to_char(release_date,'MM-DD')),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object' AND payload->'adult' IS NOT DISTINCT FROM 'false'::jsonb),
 PRIMARY KEY(media_type,tmdb_id),
 UNIQUE(media_type,tmdb_id,release_date)
);
CREATE INDEX ON moven_history.candidates(media_type,calendar_day);
CREATE TABLE moven_history.verified (
 media_type text NOT NULL,
 tmdb_id bigint NOT NULL,
 release_date date NOT NULL,
 calendar_day text NOT NULL CHECK (calendar_day=to_char(release_date,'MM-DD')),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object' AND payload->'adult' IS NOT DISTINCT FROM 'false'::jsonb),
 verified_at timestamptz NOT NULL,
 policy_sha256 text NOT NULL CHECK (policy_sha256 ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(media_type,tmdb_id),
 FOREIGN KEY(media_type,tmdb_id,release_date) REFERENCES moven_history.candidates(media_type,tmdb_id,release_date) ON DELETE CASCADE,
 CHECK (CASE WHEN media_type='movie' THEN jsonb_typeof(payload#>'{keywords,keywords}') IS NOT DISTINCT FROM 'array' ELSE jsonb_typeof(payload#>'{keywords,results}') IS NOT DISTINCT FROM 'array' END)
);
CREATE INDEX ON moven_history.verified(media_type,calendar_day);
ALTER TABLE moven_history.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE moven_history.verified ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA moven_history FROM PUBLIC, anon, authenticated;


CREATE FUNCTION public.moven_history_read_verified(
 p_media_type text, p_date date, p_policy_sha256 text
)
RETURNS TABLE (tmdb_id bigint, release_date date, card jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
 SELECT v.tmdb_id, v.release_date,
   jsonb_strip_nulls(jsonb_build_object(
     'id', v.tmdb_id,
     'media_type', v.media_type,
     'adult', v.payload->'adult',
     'title', v.payload->'title',
     'name', v.payload->'name',
     'original_title', v.payload->'original_title',
     'original_name', v.payload->'original_name',
     'original_language', v.payload->'original_language',
     'release_date', v.payload->'release_date',
     'first_air_date', v.payload->'first_air_date',
     'poster_path', v.payload->'poster_path',
     'backdrop_path', v.payload->'backdrop_path',
     'vote_average', v.payload->'vote_average',
     'vote_count', v.payload->'vote_count',
     'genre_ids', v.payload->'genre_ids'
   ))
 FROM moven_history.verified AS v
 WHERE p_media_type IN ('movie','tv')
   AND v.media_type = p_media_type
   AND v.calendar_day = to_char(p_date,'MM-DD')
   AND v.release_date < p_date
   AND v.policy_sha256 = p_policy_sha256
 ORDER BY (v.payload->>'vote_count')::bigint DESC,
          (v.payload->>'vote_average')::numeric DESC,
          v.tmdb_id
 LIMIT 12;
$$;
REVOKE ALL ON FUNCTION public.moven_history_read_verified(text,date,text)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moven_history_read_verified(text,date,text)
 TO service_role;


REVOKE ALL ON SCHEMA moven_history FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;
REVOKE ALL ON ALL TABLES IN SCHEMA moven_history FROM PUBLIC, anon, authenticated, service_role, moven_editorial_worker;
CREATE TABLE moven_history.worker_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 policy_sha256 text NOT NULL CHECK (policy_sha256 ~ '^[0-9a-f]{64}$'),
 lease_token uuid,
 lease_until timestamptz,
 CHECK ((lease_token IS NULL) = (lease_until IS NULL))
);
INSERT INTO moven_history.worker_state(policy_sha256) VALUES ('a503f5461ae49090ca60e31c0dd886cd69de52dec1418b4b40ed7953a0d6c493');
CREATE TABLE moven_history.outcomes (
 media_type text NOT NULL,
 tmdb_id bigint NOT NULL,
 release_date date NOT NULL,
 status text NOT NULL CHECK (status IN ('verified','excluded')),
 verified_at timestamptz NOT NULL,
 policy_sha256 text NOT NULL CHECK (policy_sha256 ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(media_type,tmdb_id),
 FOREIGN KEY(media_type,tmdb_id,release_date) REFERENCES moven_history.candidates(media_type,tmdb_id,release_date) ON DELETE CASCADE
);
INSERT INTO moven_history.outcomes SELECT media_type,tmdb_id,release_date,'verified',verified_at,policy_sha256 FROM moven_history.verified;
ALTER TABLE moven_history.worker_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE moven_history.outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_history.worker_state,moven_history.outcomes FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
CREATE FUNCTION public.moven_history_claim(p_policy text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t uuid;
BEGIN
 UPDATE moven_history.worker_state SET lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '120 seconds'
 WHERE singleton AND policy_sha256=p_policy AND (lease_until IS NULL OR lease_until<=clock_timestamp()) RETURNING lease_token INTO t;
 RETURN t;
END $$;
CREATE FUNCTION public.moven_history_release(p_token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE moven_history.worker_state SET lease_token=NULL,lease_until=NULL WHERE singleton AND lease_token=p_token;
 RETURN FOUND;
END $$;
CREATE FUNCTION public.moven_history_plan(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cfg moven_history.worker_state%ROWTYPE; ts timestamptz; d date; result jsonb;
BEGIN
 SELECT * INTO STRICT cfg FROM moven_history.worker_state WHERE singleton FOR SHARE;
 ts:=clock_timestamp();
 IF p_token IS NULL OR cfg.lease_token IS DISTINCT FROM p_token OR cfg.lease_until<=ts THEN RAISE EXCEPTION 'HISTORY_LEASE_LOST' USING ERRCODE='55000'; END IF;
 d:=(ts AT TIME ZONE 'UTC')::date;
 WITH days AS (SELECT to_char(d+i,'MM-DD') AS day,d+i AS target FROM generate_series(0,13) AS g(i)),
 candidates AS (SELECT c.* FROM moven_history.candidates c JOIN days ON c.calendar_day=days.day AND c.release_date<days.target),
 records AS (SELECT o.* FROM moven_history.outcomes o JOIN candidates c USING(media_type,tmdb_id,release_date))
 SELECT jsonb_build_object('now',ts,'policySha',cfg.policy_sha256,
 'candidates',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM candidates c),'[]'::jsonb),
 'records',coalesce((SELECT jsonb_agg(to_jsonb(o)) FROM records o),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.moven_history_save(p_token uuid,p_record jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cfg moven_history.worker_state%ROWTYPE; c moven_history.candidates%ROWTYPE;
 p jsonb; kw jsonb; s text; ts timestamptz; m text; ident bigint;
BEGIN
 SELECT * INTO STRICT cfg FROM moven_history.worker_state WHERE singleton FOR UPDATE;
 ts:=clock_timestamp();
 IF p_token IS NULL OR cfg.lease_token IS DISTINCT FROM p_token OR cfg.lease_until<=ts THEN RAISE EXCEPTION 'HISTORY_LEASE_LOST' USING ERRCODE='55000'; END IF;
 IF jsonb_typeof(p_record) IS DISTINCT FROM 'object' OR p_record->>'policy_sha256' IS DISTINCT FROM cfg.policy_sha256 THEN RAISE EXCEPTION 'HISTORY_POLICY_MISMATCH'; END IF;
 m:=p_record->>'media_type'; ident:=(p_record->>'tmdb_id')::bigint; s:=p_record->>'status'; p:=p_record->'payload';
 SELECT * INTO STRICT c FROM moven_history.candidates WHERE media_type=m AND tmdb_id=ident FOR SHARE;
 IF (s IN ('verified','excluded')) IS NOT TRUE OR p_record->>'release_date' IS DISTINCT FROM c.release_date::text
 OR p_record->>'calendar_day' IS DISTINCT FROM c.calendar_day OR jsonb_typeof(p) IS DISTINCT FROM 'object'
 OR p->'id' IS DISTINCT FROM to_jsonb(ident) OR jsonb_typeof(p->'adult') IS DISTINCT FROM 'boolean'
 OR (CASE WHEN m='movie' THEN p->>'release_date' ELSE p->>'first_air_date' END) IS DISTINCT FROM c.release_date::text
 THEN RAISE EXCEPTION 'HISTORY_INVALID_IDENTITY'; END IF;
 kw:=CASE WHEN m='movie' THEN p#>'{keywords,keywords}' ELSE p#>'{keywords,results}' END;
 IF jsonb_typeof(kw) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'HISTORY_INVALID_KEYWORDS'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(kw) AS k(v) WHERE jsonb_typeof(k.v->'name') IS DISTINCT FROM 'string') THEN RAISE EXCEPTION 'HISTORY_INVALID_KEYWORDS'; END IF;
 IF s='verified' THEN
   IF p->'adult' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(p->'vote_average') IS DISTINCT FROM 'number'
   OR jsonb_typeof(p->'vote_count') IS DISTINCT FROM 'number' OR jsonb_typeof(p->'poster_path') IS DISTINCT FROM 'string'
   THEN RAISE EXCEPTION 'HISTORY_INVALID_CARD'; END IF;
   IF ((p->>'vote_average')::numeric BETWEEN 7 AND 10 AND (p->>'vote_count')::numeric>=CASE WHEN m='movie' THEN 100 ELSE 50 END
   AND trunc((p->>'vote_count')::numeric)=(p->>'vote_count')::numeric AND p->>'poster_path' ~ '^/[A-Za-z0-9_.-]+$') IS NOT TRUE
   THEN RAISE EXCEPTION 'HISTORY_INVALID_CARD'; END IF;
   INSERT INTO moven_history.verified(media_type,tmdb_id,release_date,calendar_day,payload,verified_at,policy_sha256)
   VALUES(m,ident,c.release_date,c.calendar_day,p,ts,cfg.policy_sha256)
   ON CONFLICT(media_type,tmdb_id) DO UPDATE SET release_date=excluded.release_date,calendar_day=excluded.calendar_day,payload=excluded.payload,verified_at=excluded.verified_at,policy_sha256=excluded.policy_sha256;
 ELSE
   DELETE FROM moven_history.verified WHERE media_type=m AND tmdb_id=ident;
 END IF;
 INSERT INTO moven_history.outcomes(media_type,tmdb_id,release_date,status,verified_at,policy_sha256)
 VALUES(m,ident,c.release_date,s,ts,cfg.policy_sha256)
 ON CONFLICT(media_type,tmdb_id) DO UPDATE SET release_date=excluded.release_date,status=excluded.status,verified_at=excluded.verified_at,policy_sha256=excluded.policy_sha256;
END $$;
REVOKE ALL ON FUNCTION public.moven_history_claim(text),public.moven_history_release(uuid),public.moven_history_plan(uuid),public.moven_history_save(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_history_claim(text),public.moven_history_release(uuid),public.moven_history_plan(uuid),public.moven_history_save(uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.moven_history_read_verified(
 p_media_type text, p_date date, p_policy_sha256 text
)
RETURNS TABLE (tmdb_id bigint, release_date date, card jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
 SELECT v.tmdb_id, v.release_date,
   jsonb_strip_nulls(jsonb_build_object(
     'id', v.tmdb_id,
     'media_type', v.media_type,
     'adult', v.payload->'adult',
     'title', v.payload->'title',
     'name', v.payload->'name',
     'original_title', v.payload->'original_title',
     'original_name', v.payload->'original_name',
     'original_language', v.payload->'original_language',
     'release_date', v.payload->'release_date',
     'first_air_date', v.payload->'first_air_date',
     'poster_path', v.payload->'poster_path',
     'backdrop_path', v.payload->'backdrop_path',
     'vote_average', v.payload->'vote_average',
     'vote_count', v.payload->'vote_count',
     'genre_ids', v.payload->'genre_ids'
   ))
 FROM moven_history.verified AS v
 WHERE p_media_type IN ('movie','tv')
   AND v.media_type = p_media_type
   AND v.calendar_day = to_char(p_date,'MM-DD')
   AND v.release_date < p_date
   AND v.policy_sha256 = p_policy_sha256
   AND v.policy_sha256 = (SELECT policy_sha256 FROM moven_history.worker_state WHERE singleton)
   AND v.verified_at > statement_timestamp()-interval '90 days'
   AND v.verified_at <= statement_timestamp()
 ORDER BY (v.payload->>'vote_count')::bigint DESC,
          (v.payload->>'vote_average')::numeric DESC,
          v.tmdb_id
 LIMIT 12;
$$;
REVOKE ALL ON FUNCTION public.moven_history_read_verified(text,date,text)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moven_history_read_verified(text,date,text)
 TO service_role;


CREATE TABLE moven_history.scheduler_config(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO moven_history.scheduler_config DEFAULT VALUES;
ALTER TABLE moven_history.scheduler_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_history.scheduler_config FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
CREATE FUNCTION moven_history.scheduler_tick() RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u text; t text; req bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM moven_history.scheduler_config WHERE singleton AND enabled FOR SHARE) THEN RETURN NULL; END IF;
 SELECT decrypted_secret INTO STRICT u FROM vault.decrypted_secrets WHERE name='moven_history_refresh_url';
 SELECT decrypted_secret INTO STRICT t FROM vault.decrypted_secrets WHERE name='moven_history_refresh_token';
 IF u IS NULL OR u !~ '^https://[a-zA-Z0-9.-]+/functions/v1/history-refresh$' OR t IS NULL OR length(t)<32 OR t ~ '[[:space:]]' THEN RAISE EXCEPTION 'HISTORY_SCHEDULER_CONFIG_INVALID'; END IF;
 req:=net.http_post(url:=u,body:='{}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||t),timeout_milliseconds:=90000);
 RETURN req;
END $$;
CREATE FUNCTION moven_history.set_scheduler_enabled(p_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'HISTORY_INVALID_ENABLED'; END IF;
 UPDATE moven_history.scheduler_config SET enabled=p_enabled WHERE singleton;
 IF p_enabled THEN
  PERFORM cron.schedule('moven-history-refresh','25,40,55 0 * * *','SELECT moven_history.scheduler_tick();');
 ELSIF EXISTS(SELECT 1 FROM cron.job WHERE jobname='moven-history-refresh' AND username=current_user) THEN
  PERFORM cron.unschedule('moven-history-refresh'::text);
 END IF;
END $$;
REVOKE ALL ON FUNCTION moven_history.scheduler_tick(),moven_history.set_scheduler_enabled(boolean) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;


CREATE TABLE moven_history.expansion_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 month_start date NOT NULL CHECK(month_start >= DATE '2026-01-01' AND extract(day from month_start)=1),
 cycle_end date NOT NULL CHECK(cycle_end >= month_start),
 media_type text NOT NULL CHECK(media_type IN ('movie','tv')),
 page integer NOT NULL CHECK(page BETWEEN 1 AND 500),
 next_at timestamptz NOT NULL
);
INSERT INTO moven_history.expansion_state VALUES(true,DATE '2026-01-01',greatest(DATE '2026-01-01',(clock_timestamp() AT TIME ZONE 'UTC')::date-1),'movie',1,clock_timestamp());
ALTER TABLE moven_history.expansion_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moven_history.expansion_state FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
CREATE FUNCTION public.moven_history_expansion_plan(p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE w moven_history.worker_state%ROWTYPE; s moven_history.expansion_state%ROWTYPE;
BEGIN
 SELECT * INTO STRICT w FROM moven_history.worker_state WHERE singleton FOR SHARE;
 IF p_token IS NULL OR w.lease_token IS DISTINCT FROM p_token OR w.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'HISTORY_LEASE_LOST' USING ERRCODE='55000'; END IF;
 SELECT * INTO STRICT s FROM moven_history.expansion_state WHERE singleton FOR SHARE;
 IF s.next_at>clock_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('media',s.media_type,'start',s.month_start,'end',least(s.cycle_end,(s.month_start+interval '1 month')::date-1),'page',s.page,'cycleEnd',s.cycle_end);
END $$;
CREATE FUNCTION public.moven_history_expansion_apply(p_token uuid,p_cursor jsonb,p_total_pages integer,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE w moven_history.worker_state%ROWTYPE; s moven_history.expansion_state%ROWTYPE; expected jsonb; r jsonb; d date; ident bigint; added integer:=0; n integer; today date;
BEGIN
 SELECT * INTO STRICT w FROM moven_history.worker_state WHERE singleton FOR UPDATE;
 IF p_token IS NULL OR w.lease_token IS DISTINCT FROM p_token OR w.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'HISTORY_LEASE_LOST' USING ERRCODE='55000'; END IF;
 SELECT * INTO STRICT s FROM moven_history.expansion_state WHERE singleton FOR UPDATE;
 expected:=jsonb_build_object('media',s.media_type,'start',s.month_start,'end',least(s.cycle_end,(s.month_start+interval '1 month')::date-1),'page',s.page,'cycleEnd',s.cycle_end);
 IF s.next_at>clock_timestamp() OR p_cursor IS DISTINCT FROM expected THEN RAISE EXCEPTION 'HISTORY_EXPANSION_STALE_CURSOR'; END IF;
 IF p_total_pages IS NULL OR p_total_pages<0 OR p_total_pages>500 OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'HISTORY_EXPANSION_INVALID_PAGE'; END IF;
 IF jsonb_array_length(p_rows)>20 OR ((p_total_pages=0 OR s.page>p_total_pages) AND jsonb_array_length(p_rows)<>0) THEN RAISE EXCEPTION 'HISTORY_EXPANSION_INVALID_PAGE'; END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
   IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR r->'adult' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(r->'id') IS DISTINCT FROM 'number' OR jsonb_typeof(r->'vote_average') IS DISTINCT FROM 'number' OR jsonb_typeof(r->'vote_count') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'HISTORY_EXPANSION_INVALID_ROW'; END IF;
   ident:=(r->>'id')::bigint; d:=(CASE WHEN s.media_type='movie' THEN r->>'release_date' ELSE r->>'first_air_date' END)::date;
   IF (ident BETWEEN 1 AND 9007199254740991 AND d BETWEEN s.month_start AND (expected->>'end')::date AND d<(clock_timestamp() AT TIME ZONE 'UTC')::date AND (r->>'vote_average')::numeric BETWEEN 7 AND 10 AND (r->>'vote_count')::numeric >= CASE WHEN s.media_type='movie' THEN 100 ELSE 50 END AND trunc((r->>'vote_count')::numeric)=(r->>'vote_count')::numeric AND r->>'poster_path' ~ '^/[A-Za-z0-9_.-]+$') IS NOT TRUE THEN RAISE EXCEPTION 'HISTORY_EXPANSION_INVALID_ROW'; END IF;
   INSERT INTO moven_history.candidates(media_type,tmdb_id,release_date,calendar_day,payload) VALUES(s.media_type,ident,d,to_char(d,'MM-DD'),r) ON CONFLICT(media_type,tmdb_id) DO NOTHING;
   GET DIAGNOSTICS n=ROW_COUNT; added:=added+n;
 END LOOP;
 IF s.page<p_total_pages THEN s.page:=s.page+1;
 ELSIF s.media_type='movie' THEN s.media_type:='tv'; s.page:=1;
 ELSIF (s.month_start+interval '1 month')::date<=s.cycle_end THEN s.month_start:=(s.month_start+interval '1 month')::date; s.media_type:='movie'; s.page:=1;
 ELSE
   today:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
   s.cycle_end:=today; s.month_start:=greatest(DATE '2026-01-01',(date_trunc('month',today::timestamp)-interval '11 months')::date); s.media_type:='movie'; s.page:=1; s.next_at:=(today+1)::timestamp AT TIME ZONE 'UTC';
 END IF;
 UPDATE moven_history.expansion_state SET month_start=s.month_start,cycle_end=s.cycle_end,media_type=s.media_type,page=s.page,next_at=s.next_at WHERE singleton;
 RETURN jsonb_build_object('added',added,'received',jsonb_array_length(p_rows));
END $$;
REVOKE ALL ON FUNCTION public.moven_history_expansion_plan(uuid),public.moven_history_expansion_apply(uuid,jsonb,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_history_expansion_plan(uuid),public.moven_history_expansion_apply(uuid,jsonb,integer,jsonb) TO service_role;


-- Only current UTC day's verified localized cards. No private payload or caller-selected policy.
CREATE FUNCTION public.moven_history_today(p_media_type text,p_language text)
RETURNS TABLE(tmdb_id bigint,release_date date,card jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT v.tmdb_id,v.release_date,
   jsonb_strip_nulls(jsonb_build_object(
    'id',v.tmdb_id,'media_type',v.media_type,'adult',false,
    'title',v.payload#>>ARRAY['history_localizations',p_language,'title'],
    'name',CASE WHEN v.media_type='tv' THEN v.payload#>>ARRAY['history_localizations',p_language,'title'] END,
    'title_source',v.payload#>>ARRAY['history_localizations',p_language,'title_source'],
    'original_title',v.payload->'original_title','original_name',v.payload->'original_name',
    'original_language',v.payload->'original_language','release_date',v.payload->'release_date',
    'first_air_date',v.payload->'first_air_date','poster_path',v.payload->'poster_path',
    'vote_average',v.payload->'vote_average','vote_count',v.payload->'vote_count','genre_ids',v.payload->'genre_ids'))
 FROM moven_history.verified v JOIN moven_history.worker_state s ON s.singleton AND s.policy_sha256=v.policy_sha256
 WHERE p_media_type IN ('movie','tv') AND p_language IN ('de','en','es','fr','it','pl','ru','uk')
 AND v.media_type=p_media_type AND v.calendar_day=to_char((statement_timestamp() AT TIME ZONE 'UTC')::date,'MM-DD')
 AND v.release_date<(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND v.verified_at>statement_timestamp()-interval '90 days' AND v.verified_at<=statement_timestamp()
 AND v.payload->'adult'='false'::jsonb AND v.payload->>'poster_path' ~ '^/[A-Za-z0-9_.-]+$'
 AND nullif(btrim(v.payload#>>ARRAY['history_localizations',p_language,'title']),'') IS NOT NULL
 ORDER BY (v.payload->>'vote_count')::bigint DESC,(v.payload->>'vote_average')::numeric DESC,v.tmdb_id LIMIT 12;
$$;
REVOKE ALL ON FUNCTION public.moven_history_today(text,text) FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_history_today(text,text) TO anon,authenticated;
