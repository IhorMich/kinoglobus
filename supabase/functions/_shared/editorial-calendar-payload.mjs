import {DEFAULT_POLICY, classifyEditorial} from './editorial-policy.mjs';
const LANGUAGES = Object.freeze([
    'de','en','es','fr','it','pl','ru','uk'
]);

export function buildCalendarPayload(work, policy = DEFAULT_POLICY) {
    const detail = work.detailSnapshot;

    if (!detail || detail.id !== work.id) {
        throw new Error('DETAIL_SNAPSHOT_REQUIRED');
    }

    if (!['movie','tv'].includes(work.media)) {
        throw new Error('INVALID_MEDIA');
    }

    if (detail.adult !== false || work.adult !== false) {
        throw new Error('ADULT_CONTENT_FORBIDDEN');
    }

    if (!Number.isFinite(detail.vote_average) ||
        detail.vote_average > 10 ||
        !Number.isSafeInteger(detail.vote_count)) {
        throw new Error('INVALID_RATING');
    }

    const category = classifyEditorial(
        work.media, detail.vote_average, detail.vote_count, policy
    );

    if (category !== work.category || !category) {
        throw new Error('CATEGORY_CHANGED_REPLAN_REQUIRED');
    }

    const release = work.media === 'movie'
        ? detail.release_date
        : detail.first_air_date;

    if (release !== work.release) {
        throw new Error('RELEASE_DATE_CHANGED');
    }

    if (work.media === 'tv' &&
        !['Scripted','Miniseries'].includes(detail.type)) {
        throw new Error('TV_TYPE_REVIEW_REQUIRED');
    }

    for (const image of [
        detail.poster_path, work.backdrop
    ]) {
        if (typeof image !== 'string' ||
            !/^\/[^/]+$/.test(image)) {
            throw new Error('IMAGE_PATH_INVALID');
        }
    }

    if (!work.originalTitle?.trim() ||
        !work.originalLanguage?.trim()) {
        throw new Error('ORIGINAL_TITLE_REQUIRED');
    }

    const translations = LANGUAGES.map(language => {
        const value = work.localized?.[language];

        if (!value?.overview?.trim()) {
            throw new Error(
                'LOCALIZATION_MISSING:' + language
            );
        }

        return {
            iso_639_1: language,
            iso_3166_1: value.overviewRegion,
            data: {
                title: value.title || '',
                name: value.title || '',
                overview: value.overview
            }
        };
    });

    const payload = {
        adult: false,
        id: work.id,
        media_type: work.media,
        editorialCategory: category,
        title: work.title,
        original_title: work.originalTitle,
        original_language: work.originalLanguage,
        overview: detail.overview,
        poster_path: detail.poster_path,
        backdrop_path: work.backdrop,
        vote_average: detail.vote_average,
        vote_count: detail.vote_count,
        genres: work.genres,
        genre_ids: work.genres.map(genre => genre.id),
        production_countries:
            detail.production_countries,
        verifiedCountries: work.countries,
        status: detail.status,
        translations: {translations}
    };

    if (work.media === 'movie') {
        payload.release_date = release;
        payload.runtime = detail.runtime ?? null;
    } else {
        payload.first_air_date = release;
        payload.origin_country = detail.origin_country;
        payload.number_of_episodes =
            detail.number_of_episodes ?? null;
        payload.number_of_seasons =
            detail.number_of_seasons ?? null;
    }

    return structuredClone(payload);
}
