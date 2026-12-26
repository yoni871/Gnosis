// Tests for the consolidated same-origin /api proxy
// (frontend/api/[...path].js), which replaces the 14 per-prefix route
// files added by PR #406 with a single catch-all so the frontend Preview
// deployment fits Vercel's Hobby-plan limit of 12 Serverless Functions
// (11 auth + this 1 = 12, exactly at the limit).
//
// Mirrors frontend/src/server/apiAuthProxy.test.js: the browser calls the
// frontend's own /api/* (same origin) and the function forwards the
// request to the Express API via the shared helper in
// frontend/api/auth/_proxy.js. Every forwarding assertion pins the exact
// upstream URL so a routing regression (Vercel 404, trailing slash,
// dropped query string) fails loudly here instead of in the browser.
//
// The auth-delegation tests prove the defensive guard: if this catch-all
// ever sees an /api/auth/* request (Vercel routes those to the more
// specific frontend/api/auth/[...path].js instead), it delegates to the
// auth handler, so the behaviour is byte-identical to the auth function.
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import catchAllHandler from '../../api/[...path].js';
import { MAX_PROXY_BODY_BYTES, subPathFor } from '../../api/auth/_proxy.js';

function mockReq({ url, method = 'GET', headers = {}, body = '' }) {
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

// One forwarding case per route the 14 deleted files served (all 14),
// each pinning the exact upstream URL — including bare paths with no
// trailing slash and query strings carried through. The handler is the
// catch-all for every case now; the expected URLs are unchanged from
// the per-prefix files.
const FORWARD_CASES = [
    // [name, method, url, expected upstream URL, body]
    ['bible chapter', 'GET', '/api/bible/Genesis/1/ESV', 'https://api.example.invalid/api/bible/Genesis/1/ESV', ''],
    ['books list (bare)', 'GET', '/api/books', 'https://api.example.invalid/api/books', ''],
    ['book chapters', 'GET', '/api/books/Genesis/chapters', 'https://api.example.invalid/api/books/Genesis/chapters', ''],
    ['chapter commentaries with query', 'GET', '/api/books/Genesis/chapters/1/commentaries?commentaryId=abc', 'https://api.example.invalid/api/books/Genesis/chapters/1/commentaries?commentaryId=abc', ''],
    ['translations (bare)', 'GET', '/api/translations', 'https://api.example.invalid/api/translations', ''],
    ['commentaries (bare)', 'GET', '/api/commentaries', 'https://api.example.invalid/api/commentaries', ''],
    ['search with query', 'GET', '/api/search/bible?q=grace', 'https://api.example.invalid/api/search/bible?q=grace', ''],
    ['notes list with query', 'GET', '/api/notes?limit=20', 'https://api.example.invalid/api/notes?limit=20', ''],
    ['notes create', 'POST', '/api/notes', 'https://api.example.invalid/api/notes', '{"text":"a note"}'],
    ['notes update', 'PATCH', '/api/notes/42', 'https://api.example.invalid/api/notes/42', '{"text":"edited"}'],
    ['notes delete', 'DELETE', '/api/notes/42', 'https://api.example.invalid/api/notes/42', ''],
    ['bookmarks create', 'POST', '/api/bookmarks', 'https://api.example.invalid/api/bookmarks', '{"bookId":"Genesis"}'],
    ['bookmarks update', 'PUT', '/api/bookmarks/7', 'https://api.example.invalid/api/bookmarks/7', '{"chapter":1}'],
    ['bookmarks delete', 'DELETE', '/api/bookmarks/7', 'https://api.example.invalid/api/bookmarks/7', ''],
    ['highlights list', 'GET', '/api/highlights?limit=50', 'https://api.example.invalid/api/highlights?limit=50', ''],
    ['highlights create', 'POST', '/api/highlights', 'https://api.example.invalid/api/highlights', '{"passage":"Genesis 1:1"}'],
    ['highlights passage delete', 'DELETE', '/api/highlights/passage', 'https://api.example.invalid/api/highlights/passage', ''],
    ['original-language chapter with query', 'GET', '/api/original-language/Genesis/1?startVerse=1&endVerse=3', 'https://api.example.invalid/api/original-language/Genesis/1?startVerse=1&endVerse=3', ''],
    ['original-language word', 'GET', '/api/original-language/words/123', 'https://api.example.invalid/api/original-language/words/123', ''],
    ['original-language lemma occurrences', 'GET', '/api/original-language/lemmas/H1234/occurrences?match=exact&limit=10&offset=0', 'https://api.example.invalid/api/original-language/lemmas/H1234/occurrences?match=exact&limit=10&offset=0', ''],
    ['reading-state read', 'GET', '/api/reading-state', 'https://api.example.invalid/api/reading-state', ''],
    ['reading-state write', 'PUT', '/api/reading-state', 'https://api.example.invalid/api/reading-state', '{"bookId":"Genesis","chapter":1}'],
];

describe.each(FORWARD_CASES)('%s forwards to the right upstream URL', (_name, method, url, expected, body) => {
    test('forwards method, headers, query, and body', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);

        const res = mockRes();
        await catchAllHandler(mockReq({ url, method, headers: { 'content-type': 'application/json', authorization: 'Bearer <redacted>' }, body }), res);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toBe(expected);
        const init = fetchMock.mock.calls[0][1];
        expect(init.method).toBe(method);
        expect(init.redirect).toBe('manual');
        expect(init.headers.authorization).toBe('Bearer <redacted>');
        if (body) {
            expect(init.body.toString()).toBe(body);
        } else {
            expect(init.body).toBeUndefined();
        }
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body.toString())).toEqual({ ok: true });
    });
});

test('GNOSIS_API_BASE_URL takes precedence over VITE_API_URL', async () => {
    vi.stubEnv('GNOSIS_API_BASE_URL', 'https://backend.example.invalid');
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await catchAllHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), mockRes());
    expect(fetchMock.mock.calls[0][0]).toBe('https://backend.example.invalid/api/bible/Genesis/1/ESV');
});

test('hop-by-hop headers and Host are not forwarded upstream', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await catchAllHandler(mockReq({
        url: '/api/bible/Genesis/1/ESV',
        headers: {
            connection: 'keep-alive',
            host: 'frontend.example.invalid',
            'transfer-encoding': 'chunked',
            authorization: 'Bearer <redacted>',
        },
    }), mockRes());

    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers.connection).toBeUndefined();
    expect(headers.host).toBeUndefined();
    expect(headers['transfer-encoding']).toBeUndefined();
    expect(headers.authorization).toBe('Bearer <redacted>');
});

test('upstream status, headers, and body pass through unchanged', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse(
        [{ book: 'Genesis' }],
        { status: 200, headers: { 'cache-control': 'public, max-age=3600' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api/books' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(JSON.parse(res.body.toString())).toEqual([{ book: 'Genesis' }]);
});

describe('private prefixes force no-store', () => {
    // The known-private non-auth prefixes (notes, bookmarks, highlights,
    // reading-state) carry per-user data and must never be cached. The
    // upstream sends a cacheable Cache-Control in every case; the proxy
    // must override it with private, no-store.
    const PRIVATE_CASES = [
        // [name, method, url, body]
        ['notes list', 'GET', '/api/notes?limit=20', ''],
        ['notes single', 'GET', '/api/notes/42', ''],
        ['bookmarks list', 'GET', '/api/bookmarks', ''],
        ['bookmarks single', 'GET', '/api/bookmarks/7', ''],
        ['highlights list', 'GET', '/api/highlights?limit=50', ''],
        ['highlights passage delete', 'DELETE', '/api/highlights/passage', ''],
        ['reading-state read', 'GET', '/api/reading-state', ''],
        ['reading-state write', 'PUT', '/api/reading-state', '{"bookId":"Genesis","chapter":1}'],
    ];

    describe.each(PRIVATE_CASES)('%s forces private, no-store', (_name, method, url, body) => {
        test('overrides upstream Cache-Control', async () => {
            const fetchMock = vi.fn().mockResolvedValue(upstreamResponse(
                { ok: true },
                { headers: { 'cache-control': 'public, max-age=3600' } },
            ));
            vi.stubGlobal('fetch', fetchMock);

            const res = mockRes();
            await catchAllHandler(mockReq({ url, method, headers: { 'content-type': 'application/json' }, body }), res);
            expect(res.statusCode).toBe(200);
            expect(res.headers['Cache-Control']).toBe('private, no-store');
        });
    });
});

describe('non-private prefixes pass upstream caching through', () => {
    // The #354 regression: a no-store change must not strip caching from
    // public reference data. One representative request per non-private
    // prefix (books is already covered by the passthrough test above);
    // upstream sends a cacheable Cache-Control and it must pass through
    // unchanged.
    const PUBLIC_CASES = [
        // [name, method, url, body]
        ['bible chapter', 'GET', '/api/bible/Genesis/1/ESV', ''],
        ['translations (bare)', 'GET', '/api/translations', ''],
        ['commentaries (bare)', 'GET', '/api/commentaries', ''],
        ['search with query', 'GET', '/api/search/bible?q=grace', ''],
        ['original-language word', 'GET', '/api/original-language/words/123', ''],
    ];

    describe.each(PUBLIC_CASES)('%s passes upstream Cache-Control through', (_name, method, url, body) => {
        test('passes upstream Cache-Control through', async () => {
            const fetchMock = vi.fn().mockResolvedValue(upstreamResponse(
                { ok: true },
                { headers: { 'cache-control': 'public, max-age=3600' } },
            ));
            vi.stubGlobal('fetch', fetchMock);

            const res = mockRes();
            await catchAllHandler(mockReq({ url, method, headers: { 'content-type': 'application/json' }, body }), res);
            expect(res.statusCode).toBe(200);
            expect(res.headers['cache-control']).toBe('public, max-age=3600');
        });
    });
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
    await catchAllHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), res);
    expect(res.headers['Set-Cookie']).toEqual([
        'gnosisRefresh=abc; Path=/api/auth; HttpOnly; SameSite=Strict',
        'other=1; Path=/',
    ]);
});

describe('auth delegation (defensive guard)', () => {
    test('login via the catch-all forwards to the auth endpoint with its body', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ token: 'new-access' }));
        vi.stubGlobal('fetch', fetchMock);

        const body = JSON.stringify({ email: 'reader@example.invalid', password: 'synthetic-password' });
        await catchAllHandler(mockReq({
            url: '/api/auth/login',
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-gnosis-session': '1' },
            body,
        }), mockRes());

        expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/login');
        expect(fetchMock.mock.calls[0][1].body.toString()).toBe(body);
        expect(fetchMock.mock.calls[0][1].headers['content-type']).toBe('application/json');
    });

    test('profile via the catch-all forwards the bearer <redacted> with no body', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ id: 12 }));
        vi.stubGlobal('fetch', fetchMock);

        const res = mockRes();
        await catchAllHandler(mockReq({
            url: '/api/auth/profile',
            method: 'GET',
            headers: { authorization: 'Bearer <redacted>' },
        }), res);

        expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/profile');
        expect(fetchMock.mock.calls[0][1].method).toBe('GET');
        expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer <redacted>');
        expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
        expect(res.statusCode).toBe(200);
    });

    test('MFA status via the catch-all forwards to the MFA endpoint', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ enrolled: false }));
        vi.stubGlobal('fetch', fetchMock);

        await catchAllHandler(mockReq({
            url: '/api/auth/mfa/status',
            method: 'GET',
            headers: { authorization: 'Bearer <redacted>' },
        }), mockRes());

        expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/mfa/status');
    });

    test('refresh via the catch-all forwards the cookie and passes the Set-Cookie through', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse(
            { token: 'renewed' },
            { headers: { 'Set-Cookie': 'gnosisRefresh=abc; Path=/api/auth; HttpOnly; Secure; SameSite=Strict' } },
        ));
        vi.stubGlobal('fetch', fetchMock);

        const res = mockRes();
        await catchAllHandler(mockReq({
            url: '/api/auth/refresh',
            method: 'POST',
            headers: {
                cookie: 'gnosisRefresh=abc',
                'x-gnosis-session': '1',
                origin: 'https://frontend.example.invalid',
                'x-forwarded-for': '203.0.113.7',
                'content-type': 'application/json',
            },
            body: '{}',
        }), res);

        expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.invalid/api/auth/refresh');
        const init = fetchMock.mock.calls[0][1];
        expect(init.headers.cookie).toBe('gnosisRefresh=abc');
        expect(init.headers['x-gnosis-session']).toBe('1');
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.body.toString())).toEqual({ token: 'renewed' });
        expect(res.headers['Set-Cookie']).toEqual([
            'gnosisRefresh=abc; Path=/api/auth; HttpOnly; Secure; SameSite=Strict',
        ]);
    });

    test('an unreachable auth backend via the catch-all returns the auth 502 message', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));

        const res = mockRes();
        await catchAllHandler(mockReq({ url: '/api/auth/refresh', method: 'POST', body: '{}' }), res);
        expect(res.statusCode).toBe(502);
        expect(JSON.parse(res.body.toString())).toEqual({ error: 'Authentication service unavailable.', code: 'UPSTREAM_UNAVAILABLE' });
    });
});

test('a path escaping /api/bible is not proxied', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api/bible/../../auth/login' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Service unavailable.', code: 'UPSTREAM_UNAVAILABLE' });
});

test('a path escaping /api/auth is not proxied', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api/auth/../bible/Genesis/1/ESV' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Authentication service unavailable.', code: 'UPSTREAM_UNAVAILABLE' });
});

test('no backend origin configured returns 502 without calling fetch', async () => {
    vi.stubEnv('VITE_API_URL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Service unavailable.', code: 'UPSTREAM_UNAVAILABLE' });
});

test('an unreachable backend returns JSON 502, not a plain-text page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), res);
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Service unavailable.', code: 'UPSTREAM_UNAVAILABLE' });
});

test('an unknown /api prefix returns the backend JSON 404 without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api/unknown' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Not found.', code: 'NOT_FOUND' });
});

test('bare /api returns the backend JSON 404 without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await catchAllHandler(mockReq({ url: '/api' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Not found.', code: 'NOT_FOUND' });
});

describe('subPathFor', () => {
    test('returns the sub-path after the prefix', () => {
        expect(subPathFor('bible', '/api/bible/Genesis/1/ESV')).toBe('Genesis/1/ESV');
        expect(subPathFor('books', '/api/books/Genesis/chapters')).toBe('Genesis/chapters');
    });

    test('returns null for a bare path (handled by the empty sub-path)', () => {
        expect(subPathFor('books', '/api/books')).toBeNull();
    });

    test('returns null for a path outside the prefix', () => {
        expect(subPathFor('bible', '/api/auth/login')).toBeNull();
    });

    test('returns null for a traversal attempt', () => {
        expect(subPathFor('bible', '/api/bible/../../auth/login')).toBeNull();
    });
});

describe('Serverless Function count (Hobby-plan limit: 12)', () => {
    function listFunctionFiles(dir, root = dir, out = []) {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) {
                listFunctionFiles(full, root, out);
            } else if (entry.endsWith('.js') && !entry.startsWith('_')) {
                out.push(relative(root, full).split(sep).join('/'));
            }
        }
        return out.sort();
    }

    test('frontend/api holds at most 12 Serverless Functions', () => {
        // Resolve frontend/api from this test file's own path. Do NOT use
        // `new URL('../../api', import.meta.url)`: under the repo's vitest
        // config (jsdom) Vite rewrites that pattern so the base becomes
        // the dev-server origin (http://localhost:3000), and
        // fileURLToPath then throws "The URL must be of scheme file"
        // (CI, "Frontend tests and build", PR #412). Bare import.meta.url
        // is a file: URL, so dirname() navigation works in both the
        // standalone proxy-suite run and the full-suite run.
        const apiDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'api');
        const functions = listFunctionFiles(apiDir);
        // The exact expected set: the 11 auth functions plus this
        // catch-all — exactly the Hobby-plan limit of 12. The nested
        // sessions/passkeys routes need explicit files for the same reason
        // the MFA routes do (the auth catch-all matches one segment only);
        // adding another nested auth route requires consolidating existing
        // files first.
        expect(functions).toEqual([
            '[...path].js',
            'auth/[...path].js',
            'auth/mfa/disable.js',
            'auth/mfa/enroll.js',
            'auth/mfa/enroll/confirm.js',
            'auth/mfa/recovery-codes/regenerate.js',
            'auth/mfa/status.js',
            'auth/mfa/verify.js',
            'auth/passkeys/[id].js',
            'auth/passkeys/login/[action].js',
            'auth/passkeys/register/[action].js',
            'auth/sessions/[id].js',
        ]);
        expect(functions.length).toBeLessThanOrEqual(12);
    });
});

// Phase 4: the shared proxy buffers the inbound body before forwarding;
// it must enforce the backend's 100 KiB limit during buffering so an
// oversized body never fully lands in function memory and never
// reaches the upstream.
describe('proxy request-body byte limit (Phase 4)', () => {
    function chunkedReq({ url, method = 'POST', headers = {}, chunks }) {
        return {
            url,
            method,
            headers,
            destroyed: false,
            destroy() { this.destroyed = true; },
            async *[Symbol.asyncIterator]() {
                yield* chunks;
            },
        };
    }

    test('a body exactly at the 100 KiB cap still forwards', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);
        const body = 'x'.repeat(MAX_PROXY_BODY_BYTES);
        const res = mockRes();
        await catchAllHandler(
            chunkedReq({ url: '/api/notes', headers: { 'content-type': 'application/json' }, chunks: [Buffer.from(body)] }),
            res,
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][1].body.length).toBe(MAX_PROXY_BODY_BYTES);
        expect(res.statusCode).toBe(200);
    });

    test('a body one byte over the cap gets the backend 413 shape and never forwards', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);
        const req = chunkedReq({
            url: '/api/notes',
            headers: { 'content-type': 'application/json' },
            chunks: [Buffer.alloc(MAX_PROXY_BODY_BYTES + 1)],
        });
        const res = mockRes();
        await catchAllHandler(req, res);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(req.destroyed).toBe(false); // destroyed only after 413 flushes (real-socket ordering)
        expect(res.statusCode).toBe(413);
        expect(JSON.parse(res.body.toString())).toEqual({
            error: 'Request body too large.',
            code: 'BODY_TOO_LARGE',
        });
    });

    test('buffering stops as soon as streamed chunks cross the cap', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);
        let pulled = 0;
        const req = {
            url: '/api/auth/login',
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            destroyed: false,
            destroy() { this.destroyed = true; },
            async *[Symbol.asyncIterator]() {
                // Each chunk is under the cap alone; together they cross
                // it on the second chunk, so the third must never be read.
                for (let i = 0; i < 3; i += 1) {
                    pulled += 1;
                    yield Buffer.alloc(60 * 1024);
                }
            },
        };
        const res = mockRes();
        await catchAllHandler(req, res);
        expect(pulled).toBe(2);
        expect(req.destroyed).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(413);
    });

    test('a declared Content-Length over the cap is rejected before buffering', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);
        let pulled = 0;
        const req = {
            url: '/api/notes',
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'content-length': String(MAX_PROXY_BODY_BYTES + 1),
            },
            destroyed: false,
            destroy() { this.destroyed = true; },
            async *[Symbol.asyncIterator]() {
                pulled += 1;
                yield Buffer.alloc(16);
            },
        };
        const res = mockRes();
        await catchAllHandler(req, res);
        expect(pulled).toBe(0);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(413);
    });

    test('413 is sent before the request stream is destroyed (no ECONNRESET)', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);
        const order = [];
        let finishHandler = null;
        const req = chunkedReq({
            url: '/api/notes',
            headers: { 'content-type': 'application/json' },
            chunks: [Buffer.alloc(MAX_PROXY_BODY_BYTES + 1)],
        });
        req.destroy = () => { order.push('destroy'); };
        const res = mockRes();
        res.once = (event, handler) => { if (event === 'finish') finishHandler = handler; };
        const originalEnd = res.end.bind(res);
        res.end = (body) => { order.push('end'); originalEnd(body); };
        await catchAllHandler(req, res);
        expect(res.statusCode).toBe(413);
        expect(res.headers.Connection).toBe('close');
        expect(order).toEqual(['end']); // not destroyed yet
        finishHandler();
        expect(order).toEqual(['end', 'destroy']);
    });

});

// Package B: the client-IP assertion mints on the auth prefix only.
// Non-auth prefixes strip client-supplied assertion and raw platform
// IP headers and mint nothing (search keeps req.ip identity).
test('non-auth prefix strips assertion/IP headers and mints nothing', async () => {
    vi.stubEnv('CLIENT_IP_ASSERTION_SECRET', 'a'.repeat(64));
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const res = mockRes();
    await catchAllHandler(mockReq({
        url: '/api/search/bible?q=grace',
        headers: {
            'x-vercel-forwarded-for': '192.0.2.1',
            'x-forwarded-for': '192.0.2.1',
            'x-real-ip': '192.0.2.1',
            'x-gnosis-client-ip': '192.0.2.1',
            'x-gnosis-client-timestamp': '1',
            'x-gnosis-client-signature': '0'.repeat(64),
        },
    }), res);
    const headers = fetchMock.mock.calls[0][1].headers;
    expect(headers['x-gnosis-client-ip']).toBeUndefined();
    expect(headers['x-gnosis-client-timestamp']).toBeUndefined();
    expect(headers['x-gnosis-client-signature']).toBeUndefined();
    expect(headers['x-vercel-forwarded-for']).toBeUndefined();
    expect(headers['x-forwarded-for']).toBeUndefined();
    expect(headers['x-real-ip']).toBeUndefined();
    expect(res.statusCode).toBe(200);
});
