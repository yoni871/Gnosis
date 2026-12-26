// Regression tests for the explicit nested-auth proxy routes
// (frontend/api/auth/sessions/[id].js, frontend/api/auth/passkeys/[id].js,
// frontend/api/auth/passkeys/register/[action].js,
// frontend/api/auth/passkeys/login/[action].js).
//
// Vercel does not route multi-segment paths under /api/auth/ to the
// catch-all [...path].js (the catch-all matches exactly one segment in
// this deployment), so every nested auth endpoint without an explicit
// route file returned Vercel's plain-text 404 ("The page could not be
// found") and the browser's response.json() threw "Unexpected token 'T'".
// PR #175 fixed this for /api/auth/mfa/*; a 2026-12-16 Preview probe found
// the same failure still live for session revoke and every nested passkey
// route. These tests pin that each of those endpoints forwards to the
// backend with the right method, headers, and body, that unknown ceremony
// actions get the backend's JSON 404 without calling fetch, and that proxy
// failures return JSON (502), never plain text.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import sessionRevokeHandler from '../../api/auth/sessions/[id].js';
import passkeyByIdHandler from '../../api/auth/passkeys/[id].js';
import passkeyRegisterHandler from '../../api/auth/passkeys/register/[action].js';
import passkeyLoginHandler from '../../api/auth/passkeys/login/[action].js';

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

// One row per nested auth endpoint that previously 404'd plain-text on
// Preview: handler, request URL, method, and the upstream URL it must
// forward to.
const SESSION_ID = '00000000-0000-4000-8000-000000000001';
const PASSKEY_ID = '00000000-0000-4000-8000-000000000002';
const ROUTES = [
    {
        name: 'session revoke',
        handler: sessionRevokeHandler,
        url: `/api/auth/sessions/${SESSION_ID}`,
        method: 'DELETE',
        upstream: `https://api.example.invalid/api/auth/sessions/${SESSION_ID}`,
        body: '',
    },
    {
        name: 'passkey rename',
        handler: passkeyByIdHandler,
        url: `/api/auth/passkeys/${PASSKEY_ID}`,
        method: 'PATCH',
        upstream: `https://api.example.invalid/api/auth/passkeys/${PASSKEY_ID}`,
        body: JSON.stringify({ label: 'MacBook' }),
    },
    {
        name: 'passkey delete',
        handler: passkeyByIdHandler,
        url: `/api/auth/passkeys/${PASSKEY_ID}`,
        method: 'DELETE',
        upstream: `https://api.example.invalid/api/auth/passkeys/${PASSKEY_ID}`,
        body: JSON.stringify({ password: 'synthetic-password' }),
    },
    {
        name: 'passkey register options',
        handler: passkeyRegisterHandler,
        url: '/api/auth/passkeys/register/options',
        method: 'POST',
        upstream: 'https://api.example.invalid/api/auth/passkeys/register/options',
        body: JSON.stringify({ password: 'synthetic-password' }),
    },
    {
        name: 'passkey register verify',
        handler: passkeyRegisterHandler,
        url: '/api/auth/passkeys/register/verify',
        method: 'POST',
        upstream: 'https://api.example.invalid/api/auth/passkeys/register/verify',
        body: JSON.stringify({ response: { id: 'credential' }, label: 'MacBook' }),
    },
    {
        name: 'passkey login options',
        handler: passkeyLoginHandler,
        url: '/api/auth/passkeys/login/options',
        method: 'POST',
        upstream: 'https://api.example.invalid/api/auth/passkeys/login/options',
        body: JSON.stringify({ email: 'reader@example.invalid' }),
    },
    {
        name: 'passkey login verify',
        handler: passkeyLoginHandler,
        url: '/api/auth/passkeys/login/verify',
        method: 'POST',
        upstream: 'https://api.example.invalid/api/auth/passkeys/login/verify',
        body: JSON.stringify({ response: { id: 'credential' } }),
    },
];

describe('nested auth proxy routes forward to the backend', () => {
    for (const route of ROUTES) {
        test(`${route.name} forwards method, bearer token, and body to ${route.upstream}`, async () => {
            const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
            vi.stubGlobal('fetch', fetchMock);

            const res = mockRes();
            await route.handler(mockReq({
                url: route.url,
                method: route.method,
                headers: {
                    authorization: 'Bearer access-token',
                    'content-type': 'application/json',
                    'x-gnosis-session': '1',
                },
                body: route.body,
            }), res);

            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(fetchMock.mock.calls[0][0]).toBe(route.upstream);
            const init = fetchMock.mock.calls[0][1];
            expect(init.method).toBe(route.method);
            expect(init.redirect).toBe('manual');
            expect(init.headers.authorization).toBe('Bearer access-token');
            expect(init.headers['x-gnosis-session']).toBe('1');
            if (route.body) {
                expect(init.body.toString()).toBe(route.body);
            } else {
                expect(init.body).toBeUndefined();
            }

            expect(res.statusCode).toBe(200);
            expect(res.headers['Cache-Control']).toBe('private, no-store');
            expect(JSON.parse(res.body.toString())).toEqual({ ok: true });
        });
    }
});

test('a percent-encoded session id is forwarded unchanged', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await sessionRevokeHandler(mockReq({
        url: '/api/auth/sessions/abc%20def',
        method: 'DELETE',
        headers: { authorization: 'Bearer access-token' },
    }), res);
    expect(fetchMock.mock.calls[0][0]).toBe(
        'https://api.example.invalid/api/auth/sessions/abc%20def',
    );
    expect(res.statusCode).toBe(200);
});

test('an unknown register action returns the backend JSON 404 without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await passkeyRegisterHandler(mockReq({
        url: '/api/auth/passkeys/register/bogus',
        method: 'POST',
        body: '{}',
    }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
    expect(res.headers['Content-Type']).toBe('application/json');
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Not found.', code: 'NOT_FOUND' });
});

test('an unknown login action returns the backend JSON 404 without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await passkeyLoginHandler(mockReq({
        url: '/api/auth/passkeys/login/bogus',
        method: 'POST',
        body: '{}',
    }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Not found.', code: 'NOT_FOUND' });
});

test('a traversal attempt through the session route is not proxied', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await sessionRevokeHandler(mockReq({
        url: '/api/auth/sessions/../login',
        method: 'DELETE',
    }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({
        error: 'Authentication service unavailable.',
        code: 'UPSTREAM_UNAVAILABLE',
    });
});

test('an unreachable backend returns JSON 502, not a plain-text page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));
    const res = mockRes();
    await passkeyLoginHandler(mockReq({
        url: '/api/auth/passkeys/login/options',
        method: 'POST',
        body: JSON.stringify({ email: 'reader@example.invalid' }),
    }), res);
    expect(res.statusCode).toBe(502);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(res.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(res.body.toString())).toEqual({
        error: 'Authentication service unavailable.',
        code: 'UPSTREAM_UNAVAILABLE',
    });
});

test('a backend error status passes through with its JSON body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(upstreamResponse(
        { error: 'Access token required.', code: 'TOKEN_REQUIRED' },
        { status: 401 },
    )));
    const res = mockRes();
    await sessionRevokeHandler(mockReq({
        url: `/api/auth/sessions/${SESSION_ID}`,
        method: 'DELETE',
    }), res);
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body.toString())).toEqual({
        error: 'Access token required.',
        code: 'TOKEN_REQUIRED',
    });
});
