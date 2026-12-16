BEGIN;
CREATE FUNCTION public.moven_editorial_admin_reserve(
 p_media text,p_date date,p_limit integer DEFAULT 50,p_offset integer DEFAULT 0,
 p_category text DEFAULT NULL,p_available_only boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $reserve$
DECLARE
 d date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
 ver bigint;
 slot_id bigint;
 slot_cat text;
 blocked text;
 result jsonb;
BEGIN
 PERFORM moven_editorial.require_admin();
 IF (p_media IN ('movie','tv') AND p_date BETWEEN d AND d+365
 AND p_limit BETWEEN 1 AND 100 AND p_offset>=0 AND p_available_only IS NOT NULL
 AND (p_category IS NULL OR p_category IN ('E','D'))) IS NOT TRUE THEN
 RAISE EXCEPTION 'EDITORIAL_INVALID_RESERVE_FILTER'; END IF;
 ver:=moven_editorial.active_policy_version();
 SELECT c.tmdb_id,c.category INTO slot_id,slot_cat FROM moven_editorial.editorial_calendar c
 WHERE c.media_type=p_media AND c.date=p_date;
 blocked:=CASE WHEN p_date<d+8 THEN 'PROTECTED'
 WHEN slot_id IS NULL THEN 'NO_POSITION'
 WHEN EXISTS(SELECT FROM moven_editorial.calendar_pins p WHERE p.media_type=p_media AND p.position_date=p_date) THEN 'PINNED' END;
 WITH scores AS MATERIALIZED (SELECT * FROM moven_editorial.classic_scores()),
 ready AS MATERIALIZED (SELECT * FROM moven_editorial.policy_ready_pool(ver)),
 pool AS MATERIALIZED (
 SELECT w.tmdb_id AS id,coalesce(nullif(btrim(w.payload->>'title'),''),w.payload->>'originalTitle') AS title,
 w.category AS stored_category,w.rating AS stored_rating,w.votes AS stored_votes,
 w.release_date AS released,s.rating,s.votes,
 CASE WHEN s.tmdb_id IS NOT NULL THEN moven_editorial.classify_work(p_media,s.rating,s.votes,ver) END AS category,
 (jsonb_typeof(w.payload->'detailSnapshot')='object' OR cc.tmdb_id IS NOT NULL) IS TRUE AS metadata,
 r.tmdb_id IS NOT NULL AS in_pool,
 EXISTS(SELECT FROM moven_editorial.editorial_history h WHERE h.media_type=p_media AND h.tmdb_id=w.tmdb_id AND abs(h.date-p_date)<365) AS recent,
 CASE WHEN s.tmdb_id IS NOT NULL THEN 'OBSERVED'
 WHEN EXISTS(SELECT FROM moven_editorial.editorial_refresh_unavailable u
 JOIN moven_editorial.editorial_refresh_runs f USING(run_id)
 WHERE f.status='succeeded' AND u.media_type=p_media AND u.tmdb_id=w.tmdb_id) THEN 'UNAVAILABLE'
 ELSE 'UNVERIFIED' END AS evidence
 FROM moven_editorial.editorial_works w
 LEFT JOIN scores s USING(media_type,tmdb_id)
 LEFT JOIN ready r USING(media_type,tmdb_id)
 LEFT JOIN moven_editorial.catalog_cards cc USING(media_type,tmdb_id)
 WHERE w.media_type=p_media AND NOT EXISTS(SELECT FROM moven_editorial.editorial_calendar c
 WHERE c.media_type=p_media AND c.tmdb_id=w.tmdb_id)
 ), assessed AS MATERIALIZED (
 SELECT x.*, CASE WHEN evidence<>'OBSERVED' THEN evidence
 WHEN category IS NULL THEN 'BELOW_POLICY'
 WHEN NOT metadata THEN 'MISSING_METADATA'
 WHEN NOT in_pool THEN 'NOT_READY'
 WHEN released IS NULL OR released>d THEN 'UNRELEASED'
 WHEN recent THEN 'REPEAT'
 WHEN moven_editorial.classic_check(p_media,id,category,ver,rating,votes) IS NOT TRUE THEN 'INVALID_CARD'
 END AS issue FROM pool x
 ), items AS MATERIALIZED (
 SELECT a.*,coalesce(issue,blocked,CASE WHEN category IS DISTINCT FROM slot_cat THEN 'CATEGORY_MISMATCH' END) AS reason
 FROM assessed a
 ), filtered AS MATERIALIZED (
 SELECT * FROM items WHERE (p_category IS NULL OR category=p_category)
 AND (NOT p_available_only OR reason IS NULL)
 ), page AS (
 SELECT * FROM filtered ORDER BY (reason IS NULL) DESC,rating DESC NULLS LAST,id LIMIT p_limit OFFSET p_offset
 )
 SELECT jsonb_build_object('media',p_media,'date',p_date,'today',d,'positionId',slot_id,'positionCategory',slot_cat,
 'blocked',blocked,'version',ver,'revision',moven_editorial.policy_revision(ver),
 'reserve',count(*),'missingMetadata',count(*) FILTER(WHERE NOT metadata),
 'unverified',count(*) FILTER(WHERE evidence='UNVERIFIED'),
 'available',count(*) FILTER(WHERE reason IS NULL),
 'eligibleE',count(*) FILTER(WHERE issue IS NULL AND category='E'),
 'eligibleD',count(*) FILTER(WHERE issue IS NULL AND category='D'),
 'quotaE',moven_editorial.policy_quota(p_media,'E'),'quotaD',moven_editorial.policy_quota(p_media,'D'),
 'scheduled365',(SELECT count(*) FROM moven_editorial.editorial_calendar c WHERE c.media_type=p_media AND c.date BETWEEN d+1 AND d+365),
 'filtered',(SELECT count(*) FROM filtered),
 'items',coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY (z.reason IS NULL) DESC,z.rating DESC NULLS LAST,z.id) FROM page z),'[]'::jsonb))
 INTO result FROM items;
 RETURN result;
END;
$reserve$;
ALTER FUNCTION public.moven_editorial_admin_reserve(text,date,integer,integer,text,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.moven_editorial_admin_reserve(text,date,integer,integer,text,boolean)
FROM PUBLIC,anon,authenticated,service_role,moven_editorial_worker;
GRANT EXECUTE ON FUNCTION public.moven_editorial_admin_reserve(text,date,integer,integer,text,boolean) TO authenticated;
COMMIT;
