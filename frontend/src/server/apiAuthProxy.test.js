// Tests for the same-origin /api/auth proxy (frontend/api/auth/[...path].js).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import handler from '../../api/auth/[...path].js';

function mockReq({ url, method = 'POST', headers = {}, body = '' }) {
    const chunks = body ? [new TextEncoder().encode(body)] : [];
    return {
        url,
        method,
        headers,
        async *[Symbol.asyncIterator]() {
            yield* chunks;
        },
    };
}

function mockRes() {
    const res = {
        statusCode: null,
        headers: null,
        body: null,
        writeHead(status, headers) {
            this.statusCode = status;
            this.headers = headers;
        },
        end(body) {
            this.body = body;
        },
    };
    return res;
}

function upstreamResponse(body, { status = 200, headers = {} } = {}) {
    return new Response(JSON.stringify(body), { status, headers });
}

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.invalid/api');
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

test('refresh forwards the cookie and session header and passes the Set-Cookie through', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse(
        { token: 'renewed' },
        { headers: { 'Set-Cookie': 'gnosisRefresh=abc; Path=/api/auth; HttpOnly; Secure; SameSite=Strict' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const req = mockReq({
        url: '/api/auth/refresh',
        headers: {
            cookie: 'gnosisRefresh=abc',
            'x-gnosis-session': '1',
            origin: 'https://frontend.example.invalid',
            'x-forwarded-for': '203.0.113.7',
            'content-type': 'application/json',
        },
        body: '{}',
    });
    const res = mockRes();
    await handler(req, res);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/refresh');
    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.headers.cookie).toBe('gnosisRefresh=abc');
    expect(init.headers['x-gnosis-session']).toBe('1');
    expect(init.headers.origin).toBe('https://frontend.example.invalid');
    // Package B: raw forwarding headers are stripped, never forwarded;
    // per-IP identity travels only in the signed client-IP assertion.
    expect(init.headers['x-forwarded-for']).toBeUndefined();
    expect(init.body.toString()).toBe('{}');

    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(JSON.parse(res.body.toString())).toEqual({ token: 'renewed' });
    expect(res.headers['Set-Cookie']).toEqual([
        'gnosisRefresh=abc; Path=/api/auth; HttpOnly; Secure; SameSite=Strict',
    ]);
});

test('GNOSIS_API_BASE_URL takes precedence over VITE_API_URL', async () => {
    vi.stubEnv('GNOSIS_API_BASE_URL', 'https://backend.example.invalid');
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await handler(mockReq({ url: '/api/auth/login', body: '{}' }), mockRes());
    expect(fetchMock.mock.calls[0][0]).toBe('https://backend.example.invalid/api/auth/login');
});

test('login forwards the JSON body and content type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ token: 'new-access' }));
    vi.stubGlobal('fetch', fetchMock);

    const body = JSON.stringify({ email: 'reader@example.invalid', password: 'synthetic-password' });
    await handler(mockReq({
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json', 'x-gnosis-session': '1' },
        body,
    }), mockRes());

    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/login');
    expect(fetchMock.mock.calls[0][1].body.toString()).toBe(body);
    expect(fetchMock.mock.calls[0][1].headers['content-type']).toBe('application/json');
});

test('a GET profile request forwards the bearer token with no body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ id: 12 }, {
        headers: { 'Cache-Control': 'public, max-age=3600' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await handler(mockReq({
        url: '/api/auth/profile',
        method: 'GET',
        headers: { authorization: 'Bearer access-token' },
    }), res);

    expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/profile');
    expect(fetchMock.mock.calls[0][1].method).toBe('GET');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer access-token');
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
});

test('hop-by-hop headers and Host are not forwarded upstream', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await handler(mockReq({
        url: '/api/auth/refresh',
        headers: {
            connection: 'keep-alive',
            host: 'frontend.example.invalid',
            'transfer-encoding': 'chunked',
            cookie: 'gnosisRefresh=abc',
        },
        body: '{}',
    }), mockRes());

    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers.connection).toBeUndefined();
    expect(headers.host).toBeUndefined();
    expect(headers['transfer-encoding']).toBeUndefined();
    expect(headers.cookie).toBe('gnosisRefresh=abc');
});

test('multiple Set-Cookie headers pass through intact', async () => {
    const upstream = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: [
            ['Set-Cookie', 'gnosisRefresh=abc; Path=/api/auth; HttpOnly; SameSite=Strict'],
            ['Set-Cookie', 'other=1; Path=/'],
        ],
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(upstream));

    const res = mockRes();
    await handler(mockReq({ url: '/api/auth/login', body: '{}' }), res);
    expect(res.headers['Set-Cookie']).toEqual([
        'gnosisRefresh=abc; Path=/api/auth; HttpOnly; SameSite=Strict',
        'other=1; Path=/',
    ]);
});

test('a path escaping /api/auth is not proxied', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await handler(mockReq({ url: '/api/auth/../admin' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
});

test('no backend origin configured returns 502 without calling fetch', async () => {
    vi.stubEnv('VITE_API_URL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await handler(mockReq({ url: '/api/auth/refresh', body: '{}' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Authentication service unavailable.', code: 'UPSTREAM_UNAVAILABLE' });
});

test('production refuses an HTTP backend before forwarding auth credentials', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GNOSIS_API_BASE_URL', 'http://backend.example.invalid');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await handler(mockReq({ url: '/api/auth/refresh', headers: {
        cookie: 'gnosisRefresh=synthetic', 'x-gnosis-session': '1',
    } }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
});

test('an unreachable backend returns 502', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));

    const res = mockRes();
    await handler(mockReq({ url: '/api/auth/refresh', body: '{}' }), res);
    expect(res.statusCode).toBe(502);
});

// Step 7 PR B: signed geo assertion minting/stripping.
import { createHash, createHmac } from 'node:crypto';

const GEO_SECRET = createHash('sha256').update('gnosis-public-test-geo-assertion').digest('hex');

test('register mints a signed geo assertion from the platform country header', async () => {
    vi.stubEnv('REGISTRATION_GEO_ASSERTION_SECRET', GEO_SECRET);
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ email: 'new@example.com' }));
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await handler(mockReq({
        url: '/api/auth/register',
        headers: {
            'content-type': 'application/json',
            'x-vercel-ip-country': 'DE',
            // Client-supplied assertion headers must be replaced, never forwarded.
            'x-gnosis-geo-country': 'US',
            'x-gnosis-geo-timestamp': '1',
            'x-gnosis-geo-signature': '0'.repeat(64),
        },
        body: '{}',
    }), res);
    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers['x-gnosis-geo-country']).toBe('DE');
    expect(headers['x-vercel-ip-country']).toBeUndefined();
    const timestamp = Number(headers['x-gnosis-geo-timestamp']);
    expect(Math.abs(Math.floor(Date.now() / 1000) - timestamp)).toBeLessThanOrEqual(5);
    const expected = createHmac('sha256', GEO_SECRET)
        .update(`v1.DE.${timestamp}`).digest('hex');
    expect(headers['x-gnosis-geo-signature']).toBe(expected);
});

test('no assertion is minted without the secret, a valid country, or a register POST', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => upstreamResponse({}));
    vi.stubGlobal('fetch', fetchMock);

    // Secret unset: fail closed downstream, nothing minted.
    let res = mockRes();
    await handler(mockReq({
        url: '/api/auth/register',
        headers: { 'x-vercel-ip-country': 'US' },
        body: '{}',
    }), res);
    let headers = fetchMock.mock.calls.at(-1)[1].headers;
    expect(headers['x-gnosis-geo-country']).toBeUndefined();
    expect(headers['x-vercel-ip-country']).toBeUndefined();

    // Malformed platform country: nothing minted.
    vi.stubEnv('REGISTRATION_GEO_ASSERTION_SECRET', GEO_SECRET);
    res = mockRes();
    await handler(mockReq({
        url: '/api/auth/register',
        headers: { 'x-vercel-ip-country': 'USA' },
        body: '{}',
    }), res);
    headers = fetchMock.mock.calls.at(-1)[1].headers;
    expect(headers['x-gnosis-geo-country']).toBeUndefined();

    // Non-register auth routes: client assertion headers stripped, none minted.
    res = mockRes();
    await handler(mockReq({
        url: '/api/auth/login',
        headers: {
            'x-vercel-ip-country': 'US',
            'x-gnosis-geo-country': 'US',
            'x-gnosis-geo-signature': '0'.repeat(64),
        },
        body: '{}',
    }), res);
    headers = fetchMock.mock.calls.at(-1)[1].headers;
    expect(headers['x-gnosis-geo-country']).toBeUndefined();
    expect(headers['x-gnosis-geo-signature']).toBeUndefined();
    expect(headers['x-vercel-ip-country']).toBeUndefined();
});

// Package B: signed client-IP assertion minting/stripping.
const CLIENT_IP_SECRET = createHash('sha256').update('package-b-client-ip-fixture').digest('hex');

test('login mints a signed client-IP assertion from the platform address', async () => {
    vi.stubEnv('CLIENT_IP_ASSERTION_SECRET', CLIENT_IP_SECRET);
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await handler(mockReq({
        url: '/api/auth/login',
        headers: {
            'content-type': 'application/json',
            'x-vercel-forwarded-for': '::ffff:192.0.2.1',
            'x-forwarded-for': '198.51.100.9',
            'x-real-ip': '198.51.100.9',
            // Client-supplied assertion headers must be replaced, never forwarded.
            'x-gnosis-client-ip': '198.51.100.9',
            'x-gnosis-client-timestamp': '1',
            'x-gnosis-client-signature': '0'.repeat(64),
        },
        body: '{}',
    }), res);
    const headers = fetchMock.mock.calls[0][1].headers;
    // IPv4-mapped form canonicalizes to the dotted quad (backend contract).
    expect(headers['x-gnosis-client-ip']).toBe('192.0.2.1');
    const timestamp = Number(headers['x-gnosis-client-timestamp']);
    expect(Math.abs(Math.floor(Date.now() / 1000) - timestamp)).toBeLessThanOrEqual(5);
    const expected = createHmac('sha256', CLIENT_IP_SECRET)
        .update(`v1.192.0.2.1.${timestamp}`).digest('hex');
    expect(headers['x-gnosis-client-signature']).toBe(expected);
    // Raw platform IP headers are never forwarded.
    expect(headers['x-vercel-forwarded-for']).toBeUndefined();
    expect(headers['x-forwarded-for']).toBeUndefined();
    expect(headers['x-real-ip']).toBeUndefined();
});

test('assertion mints on every auth route class, IPv6 canonicalized', async () => {
    vi.stubEnv('CLIENT_IP_ASSERTION_SECRET', CLIENT_IP_SECRET);
    const fetchMock = vi.fn().mockImplementation(async () => upstreamResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    for (const url of ['/api/auth/register', '/api/auth/forgot-password',
        '/api/auth/resend-verification', '/api/auth/refresh',
        '/api/auth/mfa/verify', '/api/auth/passkeys/login/options']) {
        const res = mockRes();
        await handler(mockReq({
            url,
            headers: { 'x-vercel-forwarded-for': '2001:0DB8:0000:0000:0000:0000:0000:0001' },
            body: '{}',
        }), res);
        const headers = fetchMock.mock.calls.at(-1)[1].headers;
        expect(headers['x-gnosis-client-ip'], url).toBe('2001:db8::1');
        expect(headers['x-gnosis-client-signature'], url).toMatch(/^[a-f0-9]{64}$/);
    }
});

test('no assertion is minted without the secret or a single platform address', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => upstreamResponse({}));
    vi.stubGlobal('fetch', fetchMock);
    const attempt = async (headers) => {
        const res = mockRes();
        await handler(mockReq({ url: '/api/auth/login', headers, body: '{}' }), res);
        return fetchMock.mock.calls.at(-1)[1].headers;
    };

    // Secret unset: nothing minted, client copies still stripped.
    let headers = await attempt({
        'x-vercel-forwarded-for': '192.0.2.1',
        'x-gnosis-client-ip': '198.51.100.9',
        'x-gnosis-client-signature': '0'.repeat(64),
    });
    expect(headers['x-gnosis-client-ip']).toBeUndefined();
    expect(headers['x-gnosis-client-signature']).toBeUndefined();
    expect(headers['x-vercel-forwarded-for']).toBeUndefined();

    vi.stubEnv('CLIENT_IP_ASSERTION_SECRET', CLIENT_IP_SECRET);
    // Chain / duplicate / malformed platform values mint nothing.
    for (const value of ['192.0.2.1, 198.51.100.9', 'not-an-ip', 'fe80::1%eth0', '']) {
        headers = await attempt({ 'x-vercel-forwarded-for': value });
        expect(headers['x-gnosis-client-ip'], value).toBeUndefined();
    }
    headers = await attempt({ 'x-vercel-forwarded-for': ['192.0.2.1', '198.51.100.9'] });
    expect(headers['x-gnosis-client-ip']).toBeUndefined();
    // A malformed preferred header never falls through to a weaker one.
    headers = await attempt({
        'x-vercel-forwarded-for': 'not-an-ip',
        'x-real-ip': '192.0.2.1',
    });
    expect(headers['x-gnosis-client-ip']).toBeUndefined();
    // No platform address at all: nothing minted.
    headers = await attempt({});
    expect(headers['x-gnosis-client-ip']).toBeUndefined();
});
