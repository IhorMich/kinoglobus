import {DEFAULT_POLICY, classifyEditorial} from './editorial-policy.mjs';
const REGIONS = Object.freeze({ru: 'RU', en: 'US', uk: 'UA', pl: 'PL', de: 'DE', fr: 'FR', es: 'ES', it: 'IT'});
const text = value => typeof value === 'string' ? value.trim() : '';

export function checkEditorialBasics(observation, referenceDay, policy = DEFAULT_POLICY) {
    const {media_type: media, rating, votes} = observation;
    const category = classifyEditorial(media, rating, votes, policy);
    if (!category) return {status: 'excluded', reason: 'BELOW_ED_THRESHOLD'};

    return checkContentBasics(observation, referenceDay, category);
}

function checkContentBasics(observation, referenceDay, category) {
    const {media_type: media, release_date: released, payload} = observation;
    if (!released || released > referenceDay || payload.adult !== false) {
        return {status: 'excluded', reason: 'UNRELEASED_OR_ADULT'};
    }
    if (!/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(text(payload.backdrop_path))) {
        return {status: 'excluded', reason: 'BACKDROP_MISSING'};
    }
    if (media === 'tv') {
        const type = text(payload.type).toLowerCase();
        if (observation.tmdb_id === 4498 || ['reality', 'talk show', 'news', 'video'].includes(type)) {
            return {status: 'excluded', reason: 'TV_PROGRAMME'};
        }
        const genres = Array.isArray(payload.genres) ? payload.genres.map(genre => genre?.id) : [];
        if (type === 'documentary' || genres.some(id => [99, 10763, 10764, 10767].includes(id))) {
            return {status: 'review', reason: 'TV_TYPE_REVIEW'};
        }
        if (!['scripted', 'miniseries'].includes(type) || !Array.isArray(payload.genres)) {
            return {status: 'review', reason: 'TV_TYPE_UNVERIFIED'};
        }
    }
    return {status: 'pending', category};
}

export function checkEditorialEvidence(observation, referenceDay, policy = DEFAULT_POLICY) {
    const basics = checkEditorialBasics(observation, referenceDay, policy);
    return checkEvidence(observation, basics);
}

export function checkManualEditorialEvidence(
    observation, referenceDay, category
) {
    if (!['E','D'].includes(category)) {
        throw Error('INVALID_MANUAL_CATEGORY');
    }

    if (!['movie','tv'].includes(observation?.media_type) ||
        !Number.isFinite(observation.rating) ||
        observation.rating < 0 ||
        observation.rating > 10 ||
        !Number.isSafeInteger(observation.votes) ||
        observation.votes < 0) {
        throw Error('INVALID_MANUAL_OBSERVATION');
    }

    const basics=checkContentBasics(
        observation,referenceDay,category
    );

    if (basics.status !== 'pending') return basics;

    const payload=observation.payload;

    if (!/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i
        .test(text(payload.poster_path))) {
        return {status:'review',reason:'POSTER_MISSING'};
    }

    if (!text(payload.original_language)) {
        return {
            status:'review',
            reason:'ORIGINAL_LANGUAGE_UNVERIFIED'
        };
    }

    return checkEvidence(observation,basics);
}

function checkEvidence(observation, basics) {
    if (basics.status !== 'pending') return basics;

    const {media_type: media, payload} = observation;
    const translations = payload.translations?.translations;
    const backdrops = payload.images?.backdrops;
    if (!Array.isArray(translations) || !Array.isArray(backdrops)) {
        return {status: 'review', reason: 'TMDB_EVIDENCE_INCOMPLETE'};
    }
    const localized = {};
    const missingLanguages = [];
    const originals = media === 'movie' ? ['title', 'original_title'] : ['name', 'original_name'];
    const originalTitle = text(payload[originals[1]]);
    if (!originalTitle) return {status: 'review', reason: 'ORIGINAL_TITLE_UNVERIFIED'};
    for (const [language, preferredRegion] of Object.entries(REGIONS)) {
        const options = translations.filter(item => item?.iso_639_1 === language)
            .sort((a, b) => Number(b.iso_3166_1 === preferredRegion) - Number(a.iso_3166_1 === preferredRegion));
        const overviewTranslation = options.find(item => text(item.data?.overview));
        const titleTranslation = options.find(item => text(item.data?.[originals[0]]));
        const title = text(titleTranslation?.data?.[originals[0]]) ||
            (payload.original_language === language ? originalTitle : '');
        if (!overviewTranslation) {
            missingLanguages.push(language);
            continue;
        }
        localized[language] = {
            title,
            overview: text(overviewTranslation.data.overview),
            overviewRegion: overviewTranslation.iso_3166_1 ?? null,
            titleRegion: titleTranslation?.iso_3166_1 ?? null
        };
    }
    const image = backdrops.find(item => item?.file_path === payload.backdrop_path &&
        Number.isSafeInteger(item.width) && Number.isSafeInteger(item.height));
    if (missingLanguages.length) return {status: 'review', reason: 'LOCALIZATIONS_INCOMPLETE', missingLanguages};
    if (!image) return {status: 'review', reason: 'HD_DIMENSIONS_UNVERIFIED'};
    if (image.width < 1280 || image.height < 720) {
        return {status: 'excluded', reason: 'BELOW_HD'};
    }
    return {
        status: 'eligible',
        category: basics.category,
        originalTitle,
        localized,
        image: {path: image.file_path, width: image.width, height: image.height, source: 'tmdb'}
    };
}
