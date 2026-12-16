BEGIN;
ALTER TABLE moven_editorial.catalog_cards
 DROP CONSTRAINT catalog_cards_source_check,
 ADD CONSTRAINT catalog_cards_source_check CHECK (source IN ('calendar','history','tmdb'));
COMMIT;
