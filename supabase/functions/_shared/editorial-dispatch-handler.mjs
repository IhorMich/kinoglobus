const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createDispatchHandler({token, start, waitUntil}) {
    if (typeof token !== 'string' || token.length < 32 || /\s/.test(token)) {
        throw new Error('Invalid dispatch configuration');
    }
    const encoder = new TextEncoder();
    const key = crypto.subtle.importKey('raw', encoder.encode(token),
        {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
    const message = encoder.encode('moven-editorial-dispatch');
    const signature = key.then(k => crypto.subtle.sign('HMAC', k, message));
    return async function handle(request) {
        if (request.method !== 'POST') return new Response(null, {status: 405, headers: {Allow: 'POST'}});
        const header = request.headers.get('authorization') || '';
        if (!header.startsWith('Bearer ') || header.length !== token.length + 7) {
            return new Response(null, {status: 401});
        }
        const provided = await crypto.subtle.importKey('raw', encoder.encode(header.slice(7)),
            {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
        if (!await crypto.subtle.verify('HMAC', provided, await signature, message)) {
            return new Response(null, {status: 401});
        }
        const payload = await request.json().catch(() => null);
        if (typeof payload?.dispatchId !== 'string' || !uuid.test(payload.dispatchId)) {
            return new Response(null, {status: 400});
        }
        waitUntil(start(payload.dispatchId));
        return Response.json({dispatchId: payload.dispatchId, accepted: true}, {status: 202});
    };
}
