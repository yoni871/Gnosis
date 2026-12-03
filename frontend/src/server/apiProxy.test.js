// Tests for the same-origin /api proxies added by the D1 fix
// (frontend/api/bible/*, books, translations, commentaries, search, notes,
// bookmarks, highlights, original-language, reading-state).
//
// Mirrors frontend/src/server/apiAuthProxy.test.js: the browser calls the
// frontend's own /api/* (same origin) and each function forwards the
// request to the Express API via the shared helper in
// frontend/api/auth/_proxy.js. Every forwarding assertion pins the exact
// upstream URL so a routing regression (Vercel 404, trailing slash,
// dropped query string) fails loudly here instead of in the browser.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import bibleHandler from '../../api/bible/[...path].js';
import booksHandler from '../../api/books.js';
import booksCatchAllHandler from '../../api/books/[...path].js';
import translationsHandler from '../../api/translations.js';
import commentariesHandler from '../../api/commentaries.js';
import searchHandler from '../../api/search/[...path].js';
import notesHandler from '../../api/notes.js';
import notesCatchAllHandler from '../../api/notes/[...path].js';
import bookmarksHandler from '../../api/bookmarks.js';
import bookmarksCatchAllHandler from '../../api/bookmarks/[...path].js';
import highlightsHandler from '../../api/highlights.js';
import highlightsCatchAllHandler from '../../api/highlights/[...path].js';
import originalLanguageHandler from '../../api/original-language/[...path].js';
import readingStateHandler from '../../api/reading-state.js';
import { subPathFor } from '../../api/auth/_proxy.js';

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

// One forwarding case per route file (all 14), each pinning the exact
// upstream URL — including bare paths with no trailing slash and query
// strings carried through.
const FORWARD_CASES = [
    // [name, handler, method, url, expected upstream URL, body]
    ['bible chapter', bibleHandler, 'GET', '/api/bible/Genesis/1/ESV', 'https://api.example.invalid/api/bible/Genesis/1/ESV', ''],
    ['books list (bare)', booksHandler, 'GET', '/api/books', 'https://api.example.invalid/api/books', ''],
    ['book chapters', booksCatchAllHandler, 'GET', '/api/books/Genesis/chapters', 'https://api.example.invalid/api/books/Genesis/chapters', ''],
    ['chapter commentaries with query', booksCatchAllHandler, 'GET', '/api/books/Genesis/chapters/1/commentaries?commentaryId=abc', 'https://api.example.invalid/api/books/Genesis/chapters/1/commentaries?commentaryId=abc', ''],
    ['translations (bare)', translationsHandler, 'GET', '/api/translations', 'https://api.example.invalid/api/translations', ''],
    ['commentaries (bare)', commentariesHandler, 'GET', '/api/commentaries', 'https://api.example.invalid/api/commentaries', ''],
    ['search with query', searchHandler, 'GET', '/api/search/bible?q=grace', 'https://api.example.invalid/api/search/bible?q=grace', ''],
    ['notes list with query', notesHandler, 'GET', '/api/notes?limit=20', 'https://api.example.invalid/api/notes?limit=20', ''],
    ['notes create', notesHandler, 'POST', '/api/notes', 'https://api.example.invalid/api/notes', '{"text":"a note"}'],
    ['notes update', notesCatchAllHandler, 'PATCH', '/api/notes/42', 'https://api.example.invalid/api/notes/42', '{"text":"edited"}'],
    ['notes delete', notesCatchAllHandler, 'DELETE', '/api/notes/42', 'https://api.example.invalid/api/notes/42', ''],
    ['bookmarks create', bookmarksHandler, 'POST', '/api/bookmarks', 'https://api.example.invalid/api/bookmarks', '{"bookId":"Genesis"}'],
    ['bookmarks update', bookmarksCatchAllHandler, 'PUT', '/api/bookmarks/7', 'https://api.example.invalid/api/bookmarks/7', '{"chapter":1}'],
    ['bookmarks delete', bookmarksCatchAllHandler, 'DELETE', '/api/bookmarks/7', 'https://api.example.invalid/api/bookmarks/7', ''],
    ['highlights list', highlightsHandler, 'GET', '/api/highlights?limit=50', 'https://api.example.invalid/api/highlights?limit=50', ''],
    ['highlights create', highlightsHandler, 'POST', '/api/highlights', 'https://api.example.invalid/api/highlights', '{"passage":"Genesis 1:1"}'],
    ['highlights passage delete', highlightsCatchAllHandler, 'DELETE', '/api/highlights/passage', 'https://api.example.invalid/api/highlights/passage', ''],
    ['original-language chapter with query', originalLanguageHandler, 'GET', '/api/original-language/Genesis/1?startVerse=1&endVerse=3', 'https://api.example.invalid/api/original-language/Genesis/1?startVerse=1&endVerse=3', ''],
    ['original-language word', originalLanguageHandler, 'GET', '/api/original-language/words/123', 'https://api.example.invalid/api/original-language/words/123', ''],
    ['original-language lemma occurrences', originalLanguageHandler, 'GET', '/api/original-language/lemmas/H1234/occurrences?match=exact&limit=10&offset=0', 'https://api.example.invalid/api/original-language/lemmas/H1234/occurrences?match=exact&limit=10&offset=0', ''],
    ['reading-state read', readingStateHandler, 'GET', '/api/reading-state', 'https://api.example.invalid/api/reading-state', ''],
    ['reading-state write', readingStateHandler, 'PUT', '/api/reading-state', 'https://api.example.invalid/api/reading-state', '{"bookId":"Genesis","chapter":1}'],
];

describe.each(FORWARD_CASES)('%s forwards to the right upstream URL', (_name, handler, method, url, expected, body) => {
    test('forwards method, headers, query, and body', async () => {
        const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
        vi.stubGlobal('fetch', fetchMock);

        const res = mockRes();
        await handler(mockReq({ url, method, headers: { 'content-type': 'application/json', authorization: 'Bearer <redacted>' }, body }), res);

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

    await bibleHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), mockRes());
    expect(fetchMock.mock.calls[0][0]).toBe('https://backend.example.invalid/api/bible/Genesis/1/ESV');
});

test('hop-by-hop headers and Host are not forwarded upstream', async () => {
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await bibleHandler(mockReq({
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
    await booksHandler(mockReq({ url: '/api/books' }), res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(JSON.parse(res.body.toString())).toEqual([{ book: 'Genesis' }]);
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
    await bibleHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), res);
    expect(res.headers['Set-Cookie']).toEqual([
        'gnosisRefresh=abc; Path=/api/auth; HttpOnly; SameSite=Strict',
        'other=1; Path=/',
    ]);
});

test('a path escaping /api/bible is not proxied', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await bibleHandler(mockReq({ url: '/api/bible/../../auth/login' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Service unavailable.' });
});

test('no backend origin configured returns 502 without calling fetch', async () => {
    vi.stubEnv('VITE_API_URL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = mockRes();
    await bibleHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), res);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Service unavailable.' });
});

test('an unreachable backend returns JSON 502, not a plain-text page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED')));

    const res = mockRes();
    await bibleHandler(mockReq({ url: '/api/bible/Genesis/1/ESV' }), res);
    expect(res.statusCode).toBe(502);
    expect(JSON.parse(res.body.toString())).toEqual({ error: 'Service unavailable.' });
});

describe('subPathFor', () => {
    test('returns the sub-path after the prefix', () => {
        expect(subPathFor('bible', '/api/bible/Genesis/1/ESV')).toBe('Genesis/1/ESV');
        expect(subPathFor('books', '/api/books/Genesis/chapters')).toBe('Genesis/chapters');
    });

    test('returns null for a bare path (handled by the bare route file)', () => {
        expect(subPathFor('books', '/api/books')).toBeNull();
    });

    test('returns null for a path outside the prefix', () => {
        expect(subPathFor('bible', '/api/auth/login')).toBeNull();
    });

    test('returns null for a traversal attempt', () => {
        expect(subPathFor('bible', '/api/bible/../../auth/login')).toBeNull();
    });
});
