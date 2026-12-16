import {DEFAULT_POLICY} from './editorial-policy.mjs';
import { checkEditorialEvidence, checkManualEditorialEvidence } from './editorial-candidate-policy.mjs';

const API_ORIGIN = 'https://api.themoviedb.org';

export class TmdbError extends Error {
    constructor(code, options = {}) {
        super(code);
        this.name = 'TmdbError';
        this.code = code;
        this.status = options.status ?? null;
        this.retryAfter = options.retryAfter ?? null;
        this.retryable = options.retryable ?? false;
    }
}

function requireMedia(media) {
    if (media !== 'movie' && media !== 'tv') {
        throw new TmdbError('INVALID_MEDIA_TYPE');
    }
    return media;
}

function requireId(id) {
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new TmdbError('INVALID_TMDB_ID');
    }
    return id;
}

function requireDate(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        throw new TmdbError('INVALID_DATE');
    }

    const date = new Date(value + 'T00:00:00Z');

    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
    ) {
        throw new TmdbError('INVALID_DATE');
    }

    return value;
}

function requirePage(page) {
    if (
        !Number.isInteger(page) ||
        page < 1 ||
        page > 500
    ) {
        throw new TmdbError('INVALID_PAGE');
    }
    return page;
}

function requireObject(value) {
    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value)
    ) {
        throw new TmdbError('INVALID_RESPONSE');
    }
    return value;
}

function parseRetryAfter(value) {
    if (!value) return null;

    if (/^\d+$/.test(value.trim())) {
        const seconds = Number(value);

        return Number.isSafeInteger(seconds)
            ? seconds
            : null;
    }

    const date = Date.parse(value);

    if (!Number.isFinite(date)) return null;

    return Math.max(
        0,
        Math.ceil((date - Date.now()) / 1000)
    );
}

export function normalizeObservation(
    media,
    expectedId,
    payload
) {
    requireMedia(media);
    requireId(expectedId);
    requireObject(payload);

    if (payload.id !== expectedId) {
        throw new TmdbError('TMDB_ID_MISMATCH');
    }

    if (
        'media_type' in payload &&
        payload.media_type !== media
    ) {
        throw new TmdbError('TMDB_MEDIA_MISMATCH');
    }

    const rating = payload.vote_average;
    const votes = payload.vote_count;

    if (
        typeof rating !== 'number' ||
        !Number.isFinite(rating) ||
        rating < 0 ||
        rating > 10
    ) {
        throw new TmdbError('INVALID_TMDB_RATING');
    }

    if (
        !Number.isSafeInteger(votes) ||
        votes < 0
    ) {
        throw new TmdbError('INVALID_TMDB_VOTES');
    }

    const dateKey = media === 'movie'
        ? 'release_date'
        : 'first_air_date';

    const rawDate = payload[dateKey];

    const releaseDate =
        rawDate === null ||
        rawDate === undefined ||
        rawDate === ''
            ? null
            : requireDate(rawDate);

    return {
        media_type: media,
        tmdb_id: expectedId,
        rating,
        votes,
        release_date: releaseDate,
        payload
    };
}

export function createTmdbClient({
    token,
    fetchImpl = globalThis.fetch,
    timeoutMs = 15000,
    maxRequests = 5000,
    maxPages = 500
} = {}) {
    if (
        typeof token !== 'string' ||
        !token.trim() ||
        /\s/.test(token)
    ) {
        throw new TmdbError('TMDB_TOKEN_MISSING');
    }

    if (typeof fetchImpl !== 'function') {
        throw new TmdbError('FETCH_UNAVAILABLE');
    }

    if (
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > 120000 ||
        !Number.isSafeInteger(maxRequests) ||
        maxRequests < 1 ||
        !Number.isInteger(maxPages) ||
        maxPages < 1 ||
        maxPages > 500
    ) {
        throw new TmdbError('INVALID_CLIENT_CONFIG');
    }

    let requestCount = 0;
    let checkpoint;

    function attachCheckpoint(value) {
        if (requestCount || checkpoint) throw new TmdbError('TMDB_CLIENT_ALREADY_USED');
        checkpoint = value;
    }

    async function request(path, params = {}, project = requireObject) {
        const url = new URL(
            '/3' + path,
            API_ORIGIN
        );

        for (const [key, value] of Object.entries(params)) {
            url.searchParams.set(key, String(value));
        }

        const key = url.pathname + url.search;
        const saved = checkpoint?.responses.get(key);
        if (saved?.status === 404) throw new TmdbError('TMDB_HTTP_404', {status: 404});
        if (saved) return saved.payload;
        if (checkpoint?.shouldPause()) throw new TmdbError('REFRESH_SLICE_COMPLETE');
        if (requestCount >= maxRequests) throw new TmdbError('TMDB_REQUEST_BUDGET_EXHAUSTED');

        const controller = new AbortController();

        const timer = setTimeout(
            () => controller.abort(),
            timeoutMs
        );

        requestCount += 1;

        try {
            const response = await fetchImpl(
                url.toString(),
                {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${token}`,
                        Accept: 'application/json'
                    },
                    signal: controller.signal,
                    redirect: 'error',
                    cache: 'no-store'
                }
            );

            if (!response.ok) {
                const status = response.status;
                if (status === 404 && checkpoint) await checkpoint.save(key, {status});

                throw new TmdbError(
                    'TMDB_HTTP_' + status,
                    {
                        status,
                        retryable:
                            status === 408 ||
                            status === 429 ||
                            status >= 500,
                        retryAfter: parseRetryAfter(
                            response.headers.get(
                                'retry-after'
                            )
                        )
                    }
                );
            }

            let payload;

            try {
                payload = await response.json();
            } catch (error) {
                if (controller.signal.aborted) {
                    throw error;
                }

                throw new TmdbError(
                    'TMDB_INVALID_JSON'
                );
            }

            const valid = project(requireObject(payload));
            if (checkpoint) await checkpoint.save(key, {status: 200, payload: valid});
            return valid;

        } catch (error) {
            if (controller.signal.aborted) {
                throw new TmdbError(
                    'TMDB_TIMEOUT',
                    { retryable: true }
                );
            }

            if (error instanceof TmdbError) {
                throw error;
            }

            throw new TmdbError(
                'TMDB_NETWORK_ERROR',
                { retryable: true }
            );

        } finally {
            clearTimeout(timer);
        }
    }


    async function searchTitles(media, query, page=1, mode='title') {
        requireMedia(media);
        requirePage(page);

        if (typeof query !== 'string' ||
            !query.trim() || query.trim().length > 120 ||
            !['title','id'].includes(mode)) {
            throw new TmdbError('INVALID_SEARCH_QUERY');
        }

        query=query.trim();

        const clean = value =>
            typeof value === 'string' ? value.trim() : '';

        function card(value) {
            requireObject(value);

            if (value.adult !== false) return null;

            requireId(value.id);

            if (value.media_type !== undefined &&
                value.media_type !== media) {
                throw new TmdbError('TMDB_MEDIA_MISMATCH');
            }

            const originalTitle=clean(
                media === 'movie'
                    ? value.original_title
                    : value.original_name
            );

            const title=clean(
                media === 'movie' ? value.title : value.name
            ) || originalTitle;

            if (!title) return null;

            const observation=normalizeObservation(
                media,value.id,value
            );

            const poster=clean(value.poster_path);

            return {
                id:value.id,
                media,
                title,
                originalTitle,
                posterPath:/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i
                    .test(poster) ? poster : null,
                releaseDate:observation.release_date,
                rating:observation.rating,
                votes:observation.votes
            };
        }

        if (mode === 'id') {
            if (page !== 1 || !/^[1-9]\d{0,15}$/.test(query)) {
                throw new TmdbError('INVALID_TMDB_ID');
            }

            const id=requireId(Number(query));

            try {
                const value=await request(
                    `/${media}/${id}`,
                    {language:'ru-RU'}
                );

                if (value.id !== id) {
                    throw new TmdbError('TMDB_ID_MISMATCH');
                }

                const item=card(value);
                const items=item ? [item] : [];

                return {
                    page:1,
                    totalPages:items.length,
                    totalResults:items.length,
                    items
                };
            } catch(error) {
                if (error?.status !== 404) throw error;

                return {
                    page:1,totalPages:0,totalResults:0,items:[]
                };
            }
        }

        const result=await request(`/search/${media}`,{
            query,
            language:'ru-RU',
            include_adult:false,
            page
        });

        if (result.page !== page ||
            !Array.isArray(result.results) ||
            result.results.length > 20 ||
            !Number.isSafeInteger(result.total_pages) ||
            result.total_pages < 0 ||
            !Number.isSafeInteger(result.total_results) ||
            result.total_results < 0) {
            throw new TmdbError('INVALID_SEARCH_RESPONSE');
        }

        const seen=new Set();

        const items=result.results.map(card).filter(item=>{
            if (!item || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
        });

        return {
            page,
            totalPages:Math.min(result.total_pages,500),
            totalResults:result.total_results,
            items
        };
    }

    async function getDetails(media, id) {
        requireMedia(media);
        requireId(id);

        const payload = await request(
            `/${media}/${id}`,
            { language: 'en-US' }
        );

        return normalizeObservation(
            media, id, payload
        );
    }

    async function getEditorialEvidence(media, id, referenceDay, policy = DEFAULT_POLICY) {
        requireMedia(media);
        requireId(id);
        requireDate(referenceDay);
        return request(`/${media}/${id}`, {
            language: 'en-US',
            append_to_response: 'translations,images',
            include_image_language: 'en,null'
        }, payload => {
            const observation = normalizeObservation(media, id, payload);
            return {
                rating: observation.rating,
                votes: observation.votes,
                releaseDate: observation.release_date,
                checkedOn: referenceDay,
                decision: checkEditorialEvidence(observation, referenceDay, policy)
            };
        });
    }


    async function getManualEditorialEvidence(
        media,id,referenceDay,category
    ) {
        requireMedia(media);
        requireId(id);
        requireDate(referenceDay);

        if (!['E','D'].includes(category)) {
            throw new TmdbError('INVALID_MANUAL_CATEGORY');
        }

        return request(`/${media}/${id}`,{
            language:'en-US',
            append_to_response:'translations,images',
            include_image_language:'en,null'
        },payload=>{
            const observation=normalizeObservation(
                media,id,payload
            );

            return {
                observation,
                checkedOn:referenceDay,
                decision:checkManualEditorialEvidence(
                    observation,referenceDay,category
                )
            };
        });
    }

    async function getChanges(
        media,
        startDate,
        endDate,
        page = 1
    ) {
        requireMedia(media);
        requireDate(startDate);
        requireDate(endDate);
        requirePage(page);

        const days = (
            Date.parse(endDate) -
            Date.parse(startDate)
        ) / 86400000;

        if (days < 0 || days > 13) {
            throw new TmdbError(
                'INVALID_CHANGES_WINDOW'
            );
        }

        return request(`/${media}/changes`, {
            start_date: startDate,
            end_date: endDate,
            page
        });
    }

    async function discoverReleases(
        media,
        startDate,
        endDate,
        page = 1
    ) {
        requireMedia(media);
        requireDate(startDate);
        requireDate(endDate);
        requirePage(page);

        if (startDate > endDate) {
            throw new TmdbError(
                'INVALID_RELEASE_WINDOW'
            );
        }

        const field = media === 'movie'
            ? 'primary_release_date'
            : 'first_air_date';

        return request(`/discover/${media}`, {
            language: 'en-US',
            include_adult: false,
            sort_by: 'vote_count.desc',
            [field + '.gte']: startDate,
            [field + '.lte']: endDate,
            page
        });
    }

    async function discoverEligible(
        media,
        {
            minRating,
            minVotes,
            maxVotes = null,
            startDate = null,
            endDate = null
        } = {},
        page = 1
    ) {
        requireMedia(media);
        requirePage(page);

        if (
            typeof minRating !== 'number' ||
            !Number.isFinite(minRating) ||
            minRating < 0 ||
            minRating > 10 ||
            !Number.isSafeInteger(minVotes) ||
            minVotes < 0 ||
            (
                maxVotes !== null &&
                (
                    !Number.isSafeInteger(maxVotes) ||
                    maxVotes < minVotes
                )
            )
        ) {
            throw new TmdbError(
                'INVALID_DISCOVERY_CRITERIA'
            );
        }

        if (startDate !== null) {
            requireDate(startDate);
        }

        if (endDate !== null) {
            requireDate(endDate);
        }

        if (
            startDate !== null &&
            endDate !== null &&
            startDate > endDate
        ) {
            throw new TmdbError(
                'INVALID_RELEASE_WINDOW'
            );
        }

        const field = media === 'movie'
            ? 'primary_release_date'
            : 'first_air_date';

        const params = {
            language: 'en-US',
            include_adult: false,
            sort_by: 'vote_count.desc',
            'vote_average.gte': minRating,
            'vote_count.gte': minVotes,
            page
        };

        if (maxVotes !== null) {
            params['vote_count.lte'] = maxVotes;
        }

        if (startDate !== null) {
            params[field + '.gte'] = startDate;
        }

        if (endDate !== null) {
            params[field + '.lte'] = endDate;
        }

        return request(
            `/discover/${media}`,
            params
        );
    }

    async function* paginate(loadPage) {
        if (typeof loadPage !== 'function') {
            throw new TmdbError(
                'INVALID_PAGE_LOADER'
            );
        }

        let expectedTotal = null;
        let expectedResults = null;
        let receivedResults = 0;
        let hasResultCount = null;

        for (let page = 1; page <= maxPages; page++) {
            const payload = requireObject(
                await loadPage(page)
            );

            if (
                payload.page !== page ||
                !Array.isArray(payload.results) ||
                !Number.isSafeInteger(
                    payload.total_pages
                ) ||
                payload.total_pages < 0
            ) {
                throw new TmdbError(
                    'INVALID_PAGINATION_RESPONSE'
                );
            }

            if (
                payload.total_pages === 0 &&
                payload.results.length !== 0
            ) {
                throw new TmdbError(
                    'INVALID_PAGINATION_RESPONSE'
                );
            }

            if (expectedTotal === null) {
                expectedTotal = payload.total_pages;

                if (
                    expectedTotal > maxPages ||
                    expectedTotal >= 500
                ) {
                    throw new TmdbError(
                        'TMDB_PAGE_BUDGET_EXHAUSTED'
                    );
                }
            }

            if (payload.total_pages !== expectedTotal) {
                throw new TmdbError(
                    'TMDB_PAGINATION_CHANGED',
                    { retryable: true }
                );
            }

            const countPresent =
                Object.prototype.hasOwnProperty.call(
                    payload, 'total_results'
                );

            if (hasResultCount === null) {
                hasResultCount = countPresent;
            }

            if (countPresent !== hasResultCount) {
                throw new TmdbError(
                    'TMDB_PAGINATION_CHANGED',
                    { retryable: true }
                );
            }

            if (countPresent) {
                const count = payload.total_results;

                if (
                    !Number.isSafeInteger(count) ||
                    count < 0
                ) {
                    throw new TmdbError(
                        'INVALID_PAGINATION_RESPONSE'
                    );
                }

                if (expectedResults === null) {
                    expectedResults = count;
                }

                if (count !== expectedResults) {
                    throw new TmdbError(
                        'TMDB_PAGINATION_CHANGED',
                        { retryable: true }
                    );
                }
            }

            if (
                expectedTotal > 0 &&
                payload.results.length === 0 &&
                (
                    page < expectedTotal ||
                    expectedResults !== 0 ||
                    expectedTotal !== 1
                )
            ) {
                throw new TmdbError(
                    'TMDB_INCOMPLETE_PAGE'
                );
            }

            receivedResults += payload.results.length;

            if (
                expectedResults !== null &&
                (
                    receivedResults > expectedResults ||
                    (
                        page >= expectedTotal &&
                        receivedResults !== expectedResults
                    )
                )
            ) {
                throw new TmdbError(
                    'TMDB_INCOMPLETE_PAGE',
                    { retryable: true }
                );
            }

            yield payload.results;

            if (page >= expectedTotal) return;
        }

        throw new TmdbError(
            'TMDB_PAGE_BUDGET_EXHAUSTED'
        );
    }

    return Object.freeze({
        attachCheckpoint,
        getDetails,
        searchTitles,
        getEditorialEvidence,
        getManualEditorialEvidence,
        getChanges,
        discoverReleases,
        discoverEligible,
        paginate,
        getRequestCount: () => requestCount
    });
}
