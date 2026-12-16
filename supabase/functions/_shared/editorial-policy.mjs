export const DEFAULT_POLICY = Object.freeze({
    version: 1,
    movie: Object.freeze({
        E: Object.freeze({rating:8,votes:3000,percent:40,slots:146}),
        D: Object.freeze({rating:7.5,votes:2000,percent:60,slots:219})
    }),
    tv: Object.freeze({
        E: Object.freeze({rating:8,votes:1500,percent:55,slots:201}),
        D: Object.freeze({rating:7.5,votes:1000,percent:45,slots:164})
    })
});

export function validatePolicy(policy) {
    if (!policy || !Number.isSafeInteger(policy.version) ||
        policy.version < 1) {
        throw new Error('INVALID_POLICY_VERSION');
    }

    for (const media of ['movie','tv']) {
        const {E,D} = policy[media] ?? {};

        for (const level of [E,D]) {
            if (!level ||
                !Number.isFinite(level.rating) ||
                level.rating < 0 || level.rating > 10 ||
                !Number.isSafeInteger(level.votes) ||
                level.votes < 0 ||
                !Number.isSafeInteger(level.percent) ||
                level.percent < 1 || level.percent > 99 ||
                !Number.isSafeInteger(level.slots)) {
                throw new Error('INVALID_POLICY_CRITERIA');
            }
        }

        if (E.rating < D.rating ||
            E.votes < D.votes ||
            (E.rating === D.rating && E.votes === D.votes) ||
            E.percent + D.percent !== 100 ||
            E.slots !== Math.round(365*E.percent/100) ||
            E.slots + D.slots !== 365) {
            throw new Error('INVALID_POLICY_BALANCE');
        }
    }

    return policy;
}

export function classifyEditorial(
    media, rating, votes, policy = DEFAULT_POLICY
) {
    validatePolicy(policy);

    if (!['movie','tv'].includes(media) ||
        !Number.isFinite(rating) ||
        rating < 0 || rating > 10 ||
        !Number.isSafeInteger(votes) || votes < 0) {
        return undefined;
    }

    return ['E','D'].find(level =>
        rating >= policy[media][level].rating &&
        votes >= policy[media][level].votes
    );
}

export function policyQuota(media, policy = DEFAULT_POLICY) {
    validatePolicy(policy);
    if (!['movie','tv'].includes(media)) {
        throw new Error('INVALID_MEDIA');
    }
    return {
        E:policy[media].E.slots,
        D:policy[media].D.slots
    };
}

export function discoveryCriteria(media, policy = DEFAULT_POLICY) {
    validatePolicy(policy);
    if (!['movie','tv'].includes(media)) {
        throw new Error('INVALID_MEDIA');
    }
    return {
        minRating:policy[media].D.rating,
        minVotes:policy[media].D.votes
    };
}
