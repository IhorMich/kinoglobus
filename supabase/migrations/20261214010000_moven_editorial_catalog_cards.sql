BEGIN;

CREATE TABLE moven_editorial.catalog_cards (
    media_type text NOT NULL,
    tmdb_id bigint NOT NULL,
    payload jsonb NOT NULL,
    source_date date NOT NULL,
    source text NOT NULL
        CHECK (source IN ('calendar','history')),
    created_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),
    PRIMARY KEY(media_type,tmdb_id),
    FOREIGN KEY(media_type,tmdb_id)
        REFERENCES moven_editorial.editorial_works(
            media_type,tmdb_id
        ) ON DELETE RESTRICT,
    CHECK (jsonb_typeof(payload)='object')
);

ALTER TABLE moven_editorial.catalog_cards
    OWNER TO postgres;

ALTER TABLE moven_editorial.catalog_cards
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON moven_editorial.catalog_cards
FROM PUBLIC,anon,authenticated,service_role,
     moven_editorial_worker;

WITH available AS (
    SELECT media_type,tmdb_id,date,payload,
           'calendar'::text AS source
    FROM moven_editorial.editorial_calendar

    UNION ALL

    SELECT media_type,tmdb_id,date,payload,
           'history'::text AS source
    FROM moven_editorial.editorial_history
),
latest AS (
    SELECT DISTINCT ON (media_type,tmdb_id)
        *
    FROM available
    ORDER BY media_type,tmdb_id,date DESC,source
)
INSERT INTO moven_editorial.catalog_cards(
    media_type,tmdb_id,payload,source_date,source
)
SELECT
    w.media_type,w.tmdb_id,a.payload,a.date,a.source
FROM moven_editorial.editorial_works w
JOIN latest a USING(media_type,tmdb_id)
WHERE jsonb_typeof(w.payload->'detailSnapshot')
          IS DISTINCT FROM 'object'
  AND (
    a.payload->'id'=to_jsonb(w.tmdb_id)
    AND a.payload->'adult'='false'::jsonb
    AND a.payload->>'media_type'=w.media_type
    AND a.payload->>'poster_path' ~ '^/[^/]+$'
    AND a.payload->>'backdrop_path'
        =w.payload->>'backdrop'
    AND a.payload->>'original_title'
        =w.payload->>'originalTitle'
    AND a.payload->>'original_language'
        =w.payload->>'originalLanguage'
    AND a.payload->'genres'=w.payload->'genres'
    AND (
        CASE WHEN w.media_type='movie'
            THEN a.payload->>'release_date'
            ELSE a.payload->>'first_air_date'
        END
    )=w.payload->>'release'
    AND (
        w.media_type='movie'
        OR w.payload->>'contentType'
            IN ('Scripted','Miniseries')
    )
    AND jsonb_typeof(
        a.payload #> '{translations,translations}'
    )='array'
    AND jsonb_array_length(
        a.payload #> '{translations,translations}'
    )=8
    AND (
        SELECT count(DISTINCT t->>'iso_639_1')
        FROM jsonb_array_elements(
            a.payload #> '{translations,translations}'
        ) AS items(t)
        WHERE t->>'iso_639_1' IN (
            'de','en','es','fr','it','pl','ru','uk'
        )
        AND t #>> '{data,overview}' ~ '[^[:space:]]'
        AND t #>> '{data,overview}'
            =w.payload->'localized'
                ->(t->>'iso_639_1')->>'overview'
    )=8
  ) IS TRUE;

ALTER FUNCTION moven_editorial.policy_card_payload(
    jsonb,text,bigint,text,numeric,bigint
)
RENAME TO policy_card_from_snapshot;

CREATE FUNCTION moven_editorial.policy_card_payload(
    w jsonb,
    media text,
    id bigint,
    category text,
    rating numeric,
    votes bigint
)
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $card$
DECLARE
    card jsonb;
BEGIN
    IF jsonb_typeof(w->'detailSnapshot')='object' THEN
        RETURN moven_editorial.policy_card_from_snapshot(
            w,media,id,category,rating,votes
        );
    END IF;

    SELECT c.payload INTO card
    FROM moven_editorial.catalog_cards c
    WHERE c.media_type=media AND c.tmdb_id=id;

    IF card IS NULL THEN
        RAISE EXCEPTION
            'EDITORIAL_METADATA_REQUIRED: % %',
            media,id;
    END IF;

    RETURN card || jsonb_build_object(
        'editorialCategory',category,
        'vote_average',rating,
        'vote_count',votes
    );
END;
$card$;

ALTER FUNCTION moven_editorial.policy_card_payload(
    jsonb,text,bigint,text,numeric,bigint
) OWNER TO postgres;

REVOKE ALL ON FUNCTION moven_editorial.policy_card_payload(
    jsonb,text,bigint,text,numeric,bigint
) FROM PUBLIC,anon,authenticated,service_role,
       moven_editorial_worker;

COMMIT;
