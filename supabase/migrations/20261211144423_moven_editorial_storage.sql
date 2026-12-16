create schema if not exists moven_editorial;

revoke all on schema moven_editorial
from public, anon, authenticated;

create table moven_editorial.editorial_works (
    media_type text not null
        check (media_type in ('movie', 'tv')),
    tmdb_id bigint not null
        check (tmdb_id > 0),
    category text not null
        check (category in ('E', 'D')),
    rating numeric not null
        check (rating between 0 and 10),
    votes bigint not null
        check (votes >= 0),
    release_date date not null,
    payload jsonb not null
        check (jsonb_typeof(payload) = 'object'),
    image_evidence jsonb not null
        check (jsonb_typeof(image_evidence) = 'object'),
    source_sha256 text not null
        check (source_sha256 ~ '^[0-9a-f]{64}$'),
    created_at timestamptz not null default now(),
    primary key (media_type, tmdb_id)
);

create index editorial_works_pool_idx
on moven_editorial.editorial_works
(media_type, category, rating, votes);

create table moven_editorial.editorial_calendar (
    date date not null,
    media_type text not null
        check (media_type in ('movie', 'tv')),
    tmdb_id bigint not null,
    category text not null
        check (category in ('E', 'D')),
    payload jsonb not null
        check (jsonb_typeof(payload) = 'object'),
    primary key (date, media_type),
    foreign key (media_type, tmdb_id)
        references moven_editorial.editorial_works
        (media_type, tmdb_id)
        on delete restrict
);

create index editorial_calendar_work_idx
on moven_editorial.editorial_calendar
(media_type, tmdb_id, date);

create table moven_editorial.editorial_history (
    date date not null,
    media_type text not null
        check (media_type in ('movie', 'tv')),
    tmdb_id bigint not null
        check (tmdb_id > 0),
    payload jsonb not null
        check (jsonb_typeof(payload) = 'object'),
    recorded_at timestamptz not null default now(),
    primary key (date, media_type)
);

create index editorial_history_work_idx
on moven_editorial.editorial_history
(media_type, tmdb_id, date);

create view moven_editorial.editorial_reserve
with (security_invoker = true)
as
select w.*
from moven_editorial.editorial_works w
where not exists (
    select 1
    from moven_editorial.editorial_calendar c
    where c.media_type = w.media_type
      and c.tmdb_id = w.tmdb_id
);

alter table moven_editorial.editorial_works
enable row level security;

alter table moven_editorial.editorial_calendar
enable row level security;

alter table moven_editorial.editorial_history
enable row level security;

revoke all on all tables in schema moven_editorial
from public, anon, authenticated;
