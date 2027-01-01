// Live Preview smoke + synthetic-account test for Gnosis soak checkpoints.
//
// Runs HTTP checks against a DEPLOYED Preview backend (never a database
// directly). Originally written for the Phase 3 Neon-split cutover; updated
// for the Phase 9 frozen-head soak (readiness packet 2026-12-23): public
// registration is DISABLED, so this script never registers an account, and
// the authenticated section uses the existing synthetic test account.
//
// Usage (explicit --api is REQUIRED; there is no env fallback for the
// target origin -- a silently inherited origin caused the Nov soak T+24h
// abort):
//   GNOSIS_PREVIEW_TEST_EMAIL=<synthetic> GNOSIS_PREVIEW_TEST_PASSWORD=<...> \
//     node backend/scripts/test-preview-live.js --full \
//     --api https://gnosis-api-<hash>-gnosis9.vercel.app \
//     [--web https://<preview-web-origin>] [--checkpoint T+0] \
//     [--timeout-ms 60000] [--json]
//   node backend/scripts/test-preview-live.js --smoke --api <origin> [...]
//   node backend/scripts/test-preview-live.js --print-expect --api <origin>
//
//   --smoke (default): read-only probes S1-S17. No writes, no account.
//     Includes S16 registration-status must report enabled:false and
//     S17 data-integrity health must refuse unauthenticated callers (403).
//   --full: smoke + F1 registration-disabled expectation + authenticated
//     synthetic section (login, profile, MFA status, passkey list, session
//     list, notes/bookmarks/highlights CRUD with cleanup verification,
//     reading state, forgot-password generic, licensed chapter, pooling
//     burst, logout-all). Credentials come ONLY from
//     GNOSIS_PREVIEW_TEST_EMAIL / GNOSIS_PREVIEW_TEST_PASSWORD env vars --
//     never hardcode them, never pass them as CLI args. If credentials are
//     absent the authenticated checks report SKIP (not PASS) and --full
//     exits 1: a soak checkpoint without the synthetic section is not green.
//   --print-expect: read-only baseline capture. Prints the EXPECT_* values
//     observed on the target right now, as shell-export lines. Run this at
//     T+0 against the frozen head, record the output in the soak log, and
//     export those values for every later checkpoint. The built-in EXPECT
//     defaults below are the Nov 2026 baseline and MUST NOT be silently
//     trusted at a new frozen head (counts drift as books publish).
//   --timeout-ms defaults to 60000 (cold-wake bound; Nov checkpoints saw
//     60-180s stalls at a 15000ms timeout). Pass it explicitly in soak logs.
//
// Safety:
//   - Refuses production hosts outright. Preview origins are *.vercel.app
//     (or loopback for the local mock tests).
//   - --full writes only as the synthetic account, on the target origin,
//     and deletes everything it creates (cleanup is verified, F3f).
//   - Exit code: 0 = all PASS (smoke SKIP allowed), 1 = any FAIL or a
//     --full run whose authenticated section was skipped, 2 = usage/config.
//
// Soak checkpoints (Phase 9 packet): T+0/1h/4h/12h/24h, same --api and
// EXPECT exports every time; alias/commit + registration-status verified
// each checkpoint; zero unexplained 5xx; cold-wake probe after >=30min
// idle at T+4/12/24h (wake <=60s and green on <=1 retry = pass-with-note).
// STOP conditions: checkpoint FAIL reproducing twice, any unexplained
// 5xx, registration enabled anywhere, wrong-project data, head drift
// unapproved, >180s hang or 2 consecutive aborts. A soak PASS does not
// authorize promotion or opening registration.
//
// EXPECT overrides (fixture/mock runs and frozen-head baselines):
//   EXPECT_BOOKS EXPECT_GEN1_VERSES EXPECT_GEN1_KJV_VERSES EXPECT_LORD_TOTAL
//   EXPECT_FAITH_BIBLE_TOTAL EXPECT_OL_GEN1 EXPECT_OL_GEN1_VERSE1
//   EXPECT_OL_PHIL3 EXPECT_OL_GEN2_AVAILABLE EXPECT_COMMENTARIES
//   EXPECT_COMMENTARY_FAITH_MIN EXPECT_ESV_OBADIAH_VERSES EXPECT_COMMENTARY_ID
//
// Local validation (no live soak): backend/test/application/
// previewLiveScript.test.js runs this script against a loopback mock.

const args = process.argv.slice(2);
const MODE = args.includes('--full') ? 'full' : 'smoke';
const JSON_OUT = args.includes('--json');
const checkpointIdx = args.indexOf('--checkpoint');
const CHECKPOINT = checkpointIdx >= 0 ? args[checkpointIdx + 1] : null;
const timeoutIdx = args.indexOf('--timeout-ms');
const TIMEOUT_MS = timeoutIdx >= 0 ? Number(args[timeoutIdx + 1]) : 60000;
const PRINT_EXPECT = args.includes('--print-expect');
const apiIdx = args.indexOf('--api');
const webIdx = args.indexOf('--web');

const API = (apiIdx >= 0 ? args[apiIdx + 1] || '' : '').replace(/\/$/, '');
const WEB = (webIdx >= 0 ? args[webIdx + 1] || '' : '').replace(/\/$/, '');
const TEST_EMAIL = process.env.GNOSIS_PREVIEW_TEST_EMAIL || '';
const TEST_PASSWORD = process.env.GNOSIS_PREVIEW_TEST_PASSWORD || '';

const num = (name, fallback) => {
    const v = process.env[name];
    return v === undefined || v === '' ? fallback : Number(v);
};
const EXPECT = {
    books: num('EXPECT_BOOKS', 66),
    gen1Verses: num('EXPECT_GEN1_VERSES', 31),
    gen1KjvVerses: num('EXPECT_GEN1_KJV_VERSES', 31),
    lordTotal: num('EXPECT_LORD_TOTAL', 6489),
    faithBibleTotal: num('EXPECT_FAITH_BIBLE_TOTAL', 391),
    olGen1: num('EXPECT_OL_GEN1', 434),
    olGen1Verse1: num('EXPECT_OL_GEN1_VERSE1', 7),
    olPhil3: num('EXPECT_OL_PHIL3', 340),
    olGen2Available: num('EXPECT_OL_GEN2_AVAILABLE', 1) === 1,
    commentaries: num('EXPECT_COMMENTARIES', 26),
    commentaryFaithMin: num('EXPECT_COMMENTARY_FAITH_MIN', 1),
    esvObadiah: num('EXPECT_ESV_OBADIAH_VERSES', 21),
    commentaryId: num('EXPECT_COMMENTARY_ID', 3),
};

const PRODUCTION_HOSTS = ['studygnosis.com', 'gnosis-api-liard.vercel.app', 'www.studygnosis.com'];

function failUsage(message) {
    console.error(`usage: ${message}`);
    console.error('  node backend/scripts/test-preview-live.js [--smoke|--full|--print-expect] --api https://<preview-api-origin> [--timeout-ms 60000]');
    process.exit(2);
}
if (!API) failUsage('explicit --api URL is required (no env fallback).');
let apiHost;
try { apiHost = new URL(API).host; } catch { failUsage(`--api value is not a URL: ${API}`); }
if (PRODUCTION_HOSTS.includes(apiHost)) {
    failUsage(`refusing production host ${apiHost}: this script is preview-only.`);
}
if (!apiHost.endsWith('.vercel.app') && !['127.0.0.1', 'localhost'].includes(apiHost.split(':')[0])) {
    failUsage(`refusing non-preview host ${apiHost}: expected *.vercel.app or loopback.`);
}
if (!Number.isInteger(TIMEOUT_MS) || TIMEOUT_MS < 1000) failUsage('--timeout-ms must be an integer >= 1000.');

const results = [];
let failures = 0;
let skips = 0;
function record(id, name, status, detail = '') {
    results.push({ id, name, status, detail, at: new Date().toISOString() });
    if (status === 'FAIL') failures += 1;
    if (status === 'SKIP') skips += 1;
    if (!JSON_OUT) {
        const mark = status === 'PASS' ? 'PASS' : status === 'FAIL' ? 'FAIL' : 'SKIP';
        console.log(`${mark} ${id} ${name}${detail ? ` — ${detail}` : ''}`);
    }
}
function pass(id, name, detail) { record(id, name, 'PASS', detail); }
function fail(id, name, detail) { record(id, name, 'FAIL', detail); }
function skip(id, name, detail) { record(id, name, 'SKIP', detail); }

async function request(path, options = {}) {
    const { headers, ...rest } = options;
    const started = Date.now();
    const response = await fetch(`${API}${path}`, {
        ...rest,
        headers: { Connection: 'close', ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
    return { status: response.status, headers: response.headers, text, json, ms: Date.now() - started };
}
const get = (path, token) => request(path, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
const post = (path, body, token) => request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
});
const patch = (path, body, token) => request(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
});
const put = (path, body, token) => request(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
});
const del = (path, token) => request(path, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });

function countOlWords(passage) {
    if (!passage || !Array.isArray(passage.verses)) return 0;
    return passage.verses.flatMap(v => v.words || []).length;
}
function totalOlWords(passage) {
    return countOlWords(passage) + (passage.title ? (passage.title.words || []).length : 0);
}

async function smoke() {
    // S1 — root health.
    const root = await get('/');
    if (root.status === 200 && root.json && /Bible commentary API is running/.test(root.json.message || '')) {
        pass('S1', 'root health', `${root.status} in ${root.ms}ms`);
    } else {
        fail('S1', 'root health', `status ${root.status}: ${root.text.slice(0, 160)}`);
    }

    // S2 — 66 books (Bible pool).
    const books = await get('/api/books');
    const genesis = Array.isArray(books.json) ? books.json.find(b => b.name === 'Genesis') : null;
    if (books.status === 200 && Array.isArray(books.json) && books.json.length === EXPECT.books && genesis) {
        pass('S2', 'books list', `${books.json.length} books, Genesis id ${genesis.id}`);
    } else {
        fail('S2', 'books list', `status ${books.status}, count ${Array.isArray(books.json) ? books.json.length : 'n/a'} (want ${EXPECT.books})`);
    }
    const genesisId = genesis ? genesis.id : 1;

    // S3 — Genesis 1 in BSB and KJV. The chapter route REQUIRES the
    // translation segment (/bible/:book/:chapter/:translation); there is no
    // default-translation or ?translation= form — those 404.
    for (const [label, path, want] of [
        ['S3a', '/api/bible/Genesis/1/BSB', EXPECT.gen1Verses],
        ['S3b', '/api/bible/Genesis/1/KJV', EXPECT.gen1KjvVerses],
    ]) {
        const ch = await get(path);
        const verses = ch.json && Array.isArray(ch.json.verses) ? ch.json.verses : (Array.isArray(ch.json) ? ch.json : null);
        if (ch.status === 200 && verses && verses.length === want) {
            pass(label, `Genesis 1 (${path})`, `${verses.length} verses in ${ch.ms}ms`);
        } else {
            fail(label, `Genesis 1 (${path})`, `status ${ch.status}, verses ${verses ? verses.length : 'n/a'} (want ${want})`);
        }
    }

    // S4 — chapter commentaries (Commentary pool). The /study endpoint is
    // shadowed and 404s (pre-existing, not a split failure) — never use it.
    const comm = await get(`/api/books/${genesisId}/chapters/1/commentaries?commentaryId=${EXPECT.commentaryId}`);
    const entries = Array.isArray(comm.json) ? comm.json : (comm.json && Array.isArray(comm.json.entries) ? comm.json.entries : null);
    if (comm.status === 200 && entries && entries.length > 0) {
        pass('S4', 'Matthew Henry on Genesis 1', `${entries.length} entries (Commentary pool)`);
    } else {
        fail('S4', 'Matthew Henry on Genesis 1', `status ${comm.status}: ${comm.text.slice(0, 160)}`);
    }

    // S5 — Bible search (Bible pool), paginated. hasMore is true exactly
    // when more rows exist beyond this page.
    const search = await get('/api/search/bible?q=Lord&translation=BSB');
    if (search.status === 200 && search.json && search.json.total === EXPECT.lordTotal
        && Array.isArray(search.json.results) && search.json.results.length <= 100
        && search.json.hasMore === (search.json.total > search.json.results.length)) {
        pass('S5', "Bible search 'Lord'", `total ${search.json.total}, page ${search.json.results.length}, hasMore=${search.json.hasMore} in ${search.ms}ms`);
    } else {
        fail('S5', "Bible search 'Lord'", `status ${search.status}, total ${search.json && search.json.total} (want ${EXPECT.lordTotal})`);
    }

    // S5b — Bible search 'faith' (the 391-verse check from the CORS retest).
    const faith = await get('/api/search/bible?q=faith&translation=BSB');
    if (faith.status === 200 && faith.json && faith.json.total === EXPECT.faithBibleTotal) {
        pass('S5b', "Bible search 'faith'", `total ${faith.json.total}`);
    } else {
        fail('S5b', "Bible search 'faith'", `status ${faith.status}, total ${faith.json && faith.json.total} (want ${EXPECT.faithBibleTotal})`);
    }

    // S6 — commentary search (Commentary pool). Returns a bare array.
    const csearch = await get('/api/search/commentary?q=faith');
    const crows = Array.isArray(csearch.json) ? csearch.json : (csearch.json && Array.isArray(csearch.json.results) ? csearch.json.results : null);
    if (csearch.status === 200 && crows && crows.length >= EXPECT.commentaryFaithMin
        && crows.every(r => r.excerpt && r.excerpt.length > 0)) {
        pass('S6', "commentary search 'faith'", `${crows.length} results with excerpts`);
    } else {
        fail('S6', "commentary search 'faith'", `status ${csearch.status}, rows ${crows ? crows.length : 'n/a'} (want >= ${EXPECT.commentaryFaithMin})`);
    }

    // S7/S8 — Original Language (Bible pool, ol_* tables). The endpoint
    // defaults to ONE verse when no range is given (endVerse defaults to
    // startVerse), so full-chapter totals need an explicit range
    // (max 50 verses per request). S7c pins the bare-endpoint default.
    const gen1 = await get('/api/original-language/Genesis/1?startVerse=1&endVerse=31');
    const gen1Words = totalOlWords(gen1.json);
    if (gen1.status === 200 && gen1.json && gen1.json.available === true && gen1Words === EXPECT.olGen1) {
        pass('S7', 'Original Language Genesis 1 (vv 1–31)', `${gen1Words} words, ${gen1.json.language}`);
    } else {
        fail('S7', 'Original Language Genesis 1 (vv 1–31)', `status ${gen1.status}, available ${gen1.json && gen1.json.available}, words ${gen1Words} (want ${EXPECT.olGen1})`);
    }
    const gen1v1 = await get('/api/original-language/Genesis/1');
    const gen1v1Words = totalOlWords(gen1v1.json);
    if (gen1v1.status === 200 && gen1v1.json && gen1v1.json.available === true
        && Array.isArray(gen1v1.json.verses) && gen1v1.json.verses.length === 1 && gen1v1Words === EXPECT.olGen1Verse1) {
        pass('S7c', 'Original Language bare endpoint = verse 1 only', `${gen1v1Words} words`);
    } else {
        fail('S7c', 'Original Language bare endpoint = verse 1 only', `status ${gen1v1.status}, verses ${gen1v1.json && gen1v1.json.verses && gen1v1.json.verses.length}, words ${gen1v1Words} (want 1 verse, ${EXPECT.olGen1Verse1} words)`);
    }
    const phil3 = await get('/api/original-language/Philippians/3?startVerse=1&endVerse=21');
    const phil3Words = totalOlWords(phil3.json);
    if (phil3.status === 200 && phil3.json && phil3.json.available === true && phil3Words === EXPECT.olPhil3) {
        pass('S8', 'Original Language Philippians 3 (vv 1–21)', `${phil3Words} words, ${phil3.json.language}`);
    } else {
        fail('S8', 'Original Language Philippians 3 (vv 1–21)', `status ${phil3.status}, available ${phil3.json && phil3.json.available}, words ${phil3Words} (want ${EXPECT.olPhil3})`);
    }

    // S8b — Genesis 2: available after the Phase 2 full import (PR #68);
    // fixtures (Phase 1 scope) report available:false.
    const gen2 = await get('/api/original-language/Genesis/2');
    if (gen2.status === 200 && gen2.json && gen2.json.available === EXPECT.olGen2Available) {
        pass('S8b', 'Original Language Genesis 2 availability', `available=${gen2.json.available} as expected`);
    } else {
        fail('S8b', 'Original Language Genesis 2 availability', `status ${gen2.status}, available ${gen2.json && gen2.json.available} (want ${EXPECT.olGen2Available})`);
    }

    // S9 — translations list (Bible pool).
    const tr = await get('/api/translations');
    const abbrs = Array.isArray(tr.json) ? tr.json.map(t => t.abbreviation || t.code || t.name) : [];
    if (tr.status === 200 && ['BSB', 'WEB', 'ASV', 'KJV'].every(a => abbrs.includes(a))) {
        pass('S9', 'translations list', abbrs.join(', '));
    } else {
        fail('S9', 'translations list', `status ${tr.status}: ${tr.text.slice(0, 160)}`);
    }

    // S10 — unauthenticated reading-state is 401 (App pool answers).
    const rs = await get('/api/reading-state');
    if (rs.status === 401) {
        pass('S10', 'reading-state unauthenticated', '401 as expected');
    } else {
        fail('S10', 'reading-state unauthenticated', `status ${rs.status} (want 401)`);
    }

    // S11 — ESV single-chapter book (PR #57 merged: Obadiah must be 21 verses).
    // Licensed chapters return a bare array; an unconfigured provider is 503
    // LICENSED_UNAVAILABLE, which is a SKIP, not a failure. The translation
    // is a path segment, not a query param.
    const ob = await get('/api/bible/Obadiah/1/ESV');
    const obVerses = ob.json && Array.isArray(ob.json.verses) ? ob.json.verses : (Array.isArray(ob.json) ? ob.json : null);
    if (ob.status === 200 && obVerses && obVerses.length === EXPECT.esvObadiah) {
        pass('S11', 'ESV Obadiah 1', `${obVerses.length} verses`);
    } else if (ob.status === 503 && ob.json && ob.json.code === 'LICENSED_UNAVAILABLE') {
        skip('S11', 'ESV Obadiah 1', 'ESV provider not configured on this deployment');
    } else if (ob.status === 200 && obVerses && obVerses.length === 1) {
        fail('S11', 'ESV Obadiah 1', '1 verse — the pre-#57 bug is back, or ESV is not configured');
    } else {
        fail('S11', 'ESV Obadiah 1', `status ${ob.status}: ${ob.text.slice(0, 160)}`);
    }

    // S12 — commentary catalogue (Commentary pool).
    const clist = await get('/api/commentaries');
    const ccount = Array.isArray(clist.json) ? clist.json.length : (clist.json && clist.json.total);
    if (clist.status === 200 && ccount === EXPECT.commentaries) {
        pass('S12', 'commentary catalogue', `${ccount} commentaries`);
    } else {
        fail('S12', 'commentary catalogue', `status ${clist.status}, count ${ccount} (want ${EXPECT.commentaries})`);
    }

    // S13/S14 — negatives: unknown book 404s, never 500s.
    const noBook = await get('/api/bible/NoSuchBook/1/BSB');
    if (noBook.status === 404) pass('S13', 'unknown book 404', '404 as expected');
    else fail('S13', 'unknown book 404', `status ${noBook.status} (want 404)`);
    const noOl = await get('/api/original-language/NoSuchBook/1');
    if (noOl.status === 404) pass('S14', 'unknown OL book 404', '404 as expected');
    else fail('S14', 'unknown OL book 404', `status ${noOl.status} (want 404)`);

    // S15 — landing page (frontend origin) renders, when a web origin is given.
    if (WEB) {
        try {
            const web = await fetch(`${WEB}/`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
            const body = await web.text();
            if (web.status === 200 && body.length > 1000) pass('S15', 'frontend landing page', `${web.status}, ${body.length} bytes`);
            else fail('S15', 'frontend landing page', `status ${web.status}, ${body.length} bytes`);
        } catch (error) {
            fail('S15', 'frontend landing page', error.message);
        }
    } else {
        skip('S15', 'frontend landing page', 'no --web origin given');
    }
    // S16 — public registration must stay DISABLED for the whole soak.
    // enabled:true anywhere is a stop condition, not a warning.
    const regStatus = await get('/api/auth/registration-status');
    if (regStatus.status === 200 && regStatus.json && regStatus.json.enabled === false) {
        pass('S16', 'registration disabled', `enabled:false${regStatus.json.inviteOnly ? ' (inviteOnly)' : ''}`);
    } else {
        fail('S16', 'registration disabled', `status ${regStatus.status}, enabled ${regStatus.json && regStatus.json.enabled} (want false)`);
    }

    // S17 — internal health endpoints refuse unauthenticated callers.
    const health = await get('/api/internal/data-integrity/health');
    if (health.status === 403) pass('S17', 'data-integrity health unauthenticated', '403 as expected');
    else fail('S17', 'data-integrity health unauthenticated', `status ${health.status} (want 403)`);
    return genesisId;
}

async function licensedCheck() {
    const esv = await get('/api/bible/Genesis/1/ESV');
    const esvVerses = esv.json && Array.isArray(esv.json.verses) ? esv.json.verses : (Array.isArray(esv.json) ? esv.json : null);
    if (esv.status === 200 && esvVerses && esvVerses.length === EXPECT.gen1Verses) {
        pass('F8', 'licensed ESV Genesis 1', `${esvVerses.length} verses`);
    } else if (esv.status === 503 && esv.json && esv.json.code === 'LICENSED_UNAVAILABLE') {
        skip('F8', 'licensed ESV Genesis 1', 'ESV provider not configured on this deployment');
    } else {
        fail('F8', 'licensed ESV Genesis 1', `status ${esv.status}: ${esv.text.slice(0, 160)}`);
    }
}

async function burstCheck(genesisId, token) {
    const paths = [
        get('/api/books'), get('/api/bible/Genesis/1/BSB'), get('/api/search/bible?q=Lord&translation=BSB'),
        get('/api/search/commentary?q=faith'), get('/api/original-language/Genesis/1'),
        get(`/api/books/${genesisId}/chapters/1/commentaries?commentaryId=${EXPECT.commentaryId}`),
        get('/api/translations'), get('/api/commentaries'),
    ];
    if (token) paths.push(get('/api/reading-state', token), get('/api/notes', token));
    const burst = await Promise.allSettled(paths);
    const statuses = burst.map(r => (r.status === 'fulfilled' ? r.value.status : 'ERR'));
    const worst = Math.max(...burst.map(r => (r.status === 'fulfilled' ? r.value.ms : 0)));
    if (statuses.every(s => s === 200 || s === 401)) {
        pass('F9', `pooling burst ${paths.length} concurrent`, `statuses ${statuses.join(',')}, slowest ${worst}ms, zero 5xx`);
    } else {
        fail('F9', `pooling burst ${paths.length} concurrent`, `statuses ${statuses.join(',')}`);
    }
}

async function full(genesisId) {
    let token = null;
    let email = TEST_EMAIL;

    // F1 — registration-disabled expectation. Registration is closed:
    // status must report enabled:false and NO throwaway account is ever
    // registered (the Nov script accumulated throwaways; that path is
    // gone). enabled:true fails the checkpoint -- stop condition.
    const regStatus = await get('/api/auth/registration-status');
    if (regStatus.status === 200 && regStatus.json && regStatus.json.enabled === false) {
        pass('F1', 'registration disabled (no throwaway registered)', `enabled:false${regStatus.json.inviteOnly ? ' (inviteOnly)' : ''}`);
    } else {
        fail('F1', 'registration disabled (no throwaway registered)', `status ${regStatus.status}, enabled ${regStatus.json && regStatus.json.enabled} (want false)`);
    }

    // F2 — login as the existing synthetic account (env credentials only).
    if (TEST_EMAIL && TEST_PASSWORD) {
        const login = await post('/api/auth/login', { email: TEST_EMAIL, password: TEST_PASSWORD });
        if (login.status === 200 && login.json && login.json.token) {
            token = login.json.token;
            email = TEST_EMAIL;
            pass('F2', 'login synthetic account', '200, token issued');
        } else if (login.json && (['MFA_REQUIRED','STEP_UP_REQUIRED'].includes(login.json.code) || login.json.mfaRequired)) {
            fail('F2', 'login synthetic account', 'MFA/step-up challenge returned; synthetic account must be usable for soak checkpoints or the operator must complete the challenge out of band');
        } else {
            fail('F2', 'login synthetic account', `status ${login.status}: ${login.text.slice(0, 200)}`);
        }
        const wrong = await post('/api/auth/login', { email: TEST_EMAIL, password: 'wrong-password-1' });
        if (wrong.status === 401 && wrong.json && /Invalid email or password/.test(wrong.json.message || wrong.json.error || '')) {
            pass('F2b', 'wrong password is generic', '401 Invalid email or password.');
        } else {
            fail('F2b', 'wrong password is generic', `status ${wrong.status}: ${wrong.text.slice(0, 200)}`);
        }
    } else {
        skip('F2', 'login synthetic account', 'SKIP: set GNOSIS_PREVIEW_TEST_EMAIL/PASSWORD -- authenticated section NOT run, checkpoint is not green');
        skip('F2b', 'wrong password is generic', 'SKIP: needs synthetic credentials');
    }

    if (!token) {
        for (const [id, name] of [['F2d', 'profile'], ['F2e', 'MFA status'], ['F2f', 'passkey list'],
            ['F2g', 'session list'], ['F3', 'notes CRUD'], ['F4', 'bookmarks CRUD'], ['F5', 'highlights CRUD'],
            ['F6', 'reading state'], ['F10', 'logout-all revokes session']]) {
            skip(id, name, 'SKIP: needs synthetic account login (F2)');
        }
        // The checks below need no auth, so they still run.
        const forgotUnknown = await post('/api/auth/forgot-password', { email: 'nobody@example.invalid' });
        if (forgotUnknown.status === 200) pass('F7', 'forgot-password unknown address generic', '200 generic response');
        else fail('F7', 'forgot-password unknown address generic', `status ${forgotUnknown.status}: ${forgotUnknown.text.slice(0, 160)}`);
        await licensedCheck();
        await burstCheck(genesisId, null);
        return false;
    }

    // F2d-F2g — synthetic account surface (packet checkpoint list).
    const profile = await get('/api/auth/profile', token);
    if (profile.status === 200 && profile.json && profile.json.email === email) pass('F2d', 'profile', '200, synthetic profile');
    else fail('F2d', 'profile', `status ${profile.status}`);
    const totp = await get('/api/auth/mfa/status', token);
    if (totp.status === 200 && totp.json && typeof totp.json === 'object') pass('F2e', 'MFA status', `200, enabled=${Boolean(totp.json.enabled)}`);
    else fail('F2e', 'MFA status', `status ${totp.status}`);
    const passkeys = await get('/api/auth/passkeys', token);
    const pkRows = Array.isArray(passkeys.json) ? passkeys.json : (passkeys.json && Array.isArray(passkeys.json.passkeys) ? passkeys.json.passkeys : null);
    if (passkeys.status === 200 && pkRows) pass('F2f', 'passkey list', `${pkRows.length} passkeys`);
    else fail('F2f', 'passkey list', `status ${passkeys.status}: ${passkeys.text.slice(0, 160)}`);
    const sessions = await get('/api/auth/sessions', token);
    const sessRows = Array.isArray(sessions.json) ? sessions.json : (sessions.json && Array.isArray(sessions.json.sessions) ? sessions.json.sessions : null);
    if (sessions.status === 200 && sessRows && sessRows.length >= 1) pass('F2g', 'session list', `${sessRows.length} sessions`);
    else fail('F2g', 'session list', `status ${sessions.status}, rows ${sessRows ? sessRows.length : 'n/a'}`);

    // F3 — notes CRUD + cross-project negative (unknown book must 400, nothing written).
    const note = await post('/api/notes', { bookId: genesisId, startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 2, content: 'Preview smoke note' }, token);
    const noteId = note.json && (note.json.id || (note.json.note && note.json.note.id));
    if ((note.status === 200 || note.status === 201) && noteId) {
        pass('F3', 'notes create', `id ${noteId}`);
        const bad = await post('/api/notes', { bookId: 999, startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 2, content: 'must fail' }, token);
        if (bad.status === 400) pass('F3b', 'notes unknown book 400', '400 Unknown book.');
        else fail('F3b', 'notes unknown book 400', `status ${bad.status}: ${bad.text.slice(0, 160)}`);
        const listed = await get('/api/notes', token);
        const found = Array.isArray(listed.json) ? listed.json.some(n => n.id === noteId) : false;
        if (listed.status === 200 && found) pass('F3c', 'notes list contains new note', '');
        else fail('F3c', 'notes list contains new note', `status ${listed.status}`);
        const updated = await patch(`/api/notes/${noteId}`, { content: 'Preview smoke note, edited' }, token);
        if (updated.status === 200) pass('F3d', 'notes update', '');
        else fail('F3d', 'notes update', `status ${updated.status}: ${updated.text.slice(0, 160)}`);
        const removed = await del(`/api/notes/${noteId}`, token);
        if (removed.status === 200 || removed.status === 204) pass('F3e', 'notes delete', '');
        else fail('F3e', 'notes delete', `status ${removed.status}: ${removed.text.slice(0, 160)}`);
        const afterDelete = await get('/api/notes', token);
        const stillThere = Array.isArray(afterDelete.json) && afterDelete.json.some(n => n.id === noteId);
        if (afterDelete.status === 200 && !stillThere) pass('F3f', 'notes cleanup verified', 'created note absent after delete');
        else fail('F3f', 'notes cleanup verified', `status ${afterDelete.status}, still present=${stillThere}`);
    } else {
        fail('F3', 'notes create', `status ${note.status}: ${note.text.slice(0, 200)}`);
    }

    // F4 — bookmarks CRUD.
    const bm = await post('/api/bookmarks', { bookId: genesisId, startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 2 }, token);
    const bmId = bm.json && (bm.json.id || (bm.json.bookmark && bm.json.bookmark.id));
    if ((bm.status === 200 || bm.status === 201) && bmId) {
        pass('F4', 'bookmarks create', `id ${bmId}`);
        const read = await get(`/api/bookmarks/${bmId}`, token);
        if (read.status === 200) pass('F4b', 'bookmarks read', '');
        else fail('F4b', 'bookmarks read', `status ${read.status}`);
        const bad = await post('/api/bookmarks', { bookId: 999, startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 2 }, token);
        if (bad.status === 400) pass('F4c', 'bookmarks unknown book 400', '');
        else fail('F4c', 'bookmarks unknown book 400', `status ${bad.status}: ${bad.text.slice(0, 160)}`);
        const removed = await del(`/api/bookmarks/${bmId}`, token);
        if (removed.status === 200 || removed.status === 204) pass('F4d', 'bookmarks delete', '');
        else fail('F4d', 'bookmarks delete', `status ${removed.status}: ${removed.text.slice(0, 160)}`);
    } else {
        fail('F4', 'bookmarks create', `status ${bm.status}: ${bm.text.slice(0, 200)}`);
    }

    // F5 — highlights: POST { bookId, verses: [{chapter, verse}], color }
    // returns 200 with an ARRAY of created highlights; delete per id.
    const hl = await post('/api/highlights', { bookId: genesisId, verses: [{ chapter: 1, verse: 1 }, { chapter: 1, verse: 2 }], color: '#FFD54F' }, token);
    if (hl.status === 200 && Array.isArray(hl.json) && hl.json.length === 2) {
        pass('F5', 'highlights create', `${hl.json.length} highlights`);
        const badVerse = await post('/api/highlights', { bookId: genesisId, verses: [{ chapter: 1, verse: 99 }], color: '#FFD54F' }, token);
        if (badVerse.status === 400) pass('F5b', 'highlights bad verse 400', 'One or more selected verses do not exist.');
        else fail('F5b', 'highlights bad verse 400', `status ${badVerse.status}: ${badVerse.text.slice(0, 160)}`);
        const badBook = await post('/api/highlights', { bookId: 999, verses: [{ chapter: 1, verse: 1 }], color: '#FFD54F' }, token);
        if (badBook.status === 400) pass('F5c', 'highlights unknown book 400', 'Unknown book.');
        else fail('F5c', 'highlights unknown book 400', `status ${badBook.status}: ${badBook.text.slice(0, 160)}`);
        let deleted = 0;
        for (const row of hl.json) {
            const removed = await del(`/api/highlights/${row.id}`, token);
            if (removed.status === 200) deleted += 1;
        }
        if (deleted === hl.json.length) pass('F5d', 'highlights delete', `${deleted} deleted`);
        else fail('F5d', 'highlights delete', `deleted ${deleted} of ${hl.json.length}`);
    } else {
        fail('F5', 'highlights create', `status ${hl.status}: ${hl.text.slice(0, 200)}`);
    }

    // F6 — reading state is PUT /api/reading-state; GET returns the book
    // name and chapter_number.
    const saved = await put('/api/reading-state', { bookId: genesisId, chapter: 1, translation: 'BSB', commentaryId: EXPECT.commentaryId, verse: 5 }, token);
    if (saved.status === 200) {
        pass('F6', 'reading-state save', '');
        const got = await get('/api/reading-state', token);
        if (got.status === 200 && got.json && got.json.book === 'Genesis' && got.json.chapter_number === 1) {
            pass('F6b', 'reading-state read back', `Genesis 1, ${got.json.translation}`);
        } else {
            fail('F6b', 'reading-state read back', `status ${got.status}: ${got.text.slice(0, 160)}`);
        }
    } else {
        fail('F6', 'reading-state save', `status ${saved.status}: ${saved.text.slice(0, 200)}`);
    }
    const badRs = await put('/api/reading-state', { bookId: 999, chapter: 1, translation: 'BSB' }, token);
    if (badRs.status === 400) pass('F6c', 'reading-state unknown book 400', 'The book does not exist.');
    else fail('F6c', 'reading-state unknown book 400', `status ${badRs.status}: ${badRs.text.slice(0, 160)}`);
    const badTr = await put('/api/reading-state', { bookId: genesisId, chapter: 1, translation: 'NOPE' }, token);
    if (badTr.status === 400) pass('F6d', 'reading-state unknown translation 400', 'The translation does not exist.');
    else fail('F6d', 'reading-state unknown translation 400', `status ${badTr.status}: ${badTr.text.slice(0, 160)}`);

    // F7 — forgot-password is generic for known and unknown addresses alike.
    const forgot = await post('/api/auth/forgot-password', { email });
    const forgotUnknown = await post('/api/auth/forgot-password', { email: 'nobody@example.invalid' });
    if (forgot.status === 200 && forgotUnknown.status === 200 && forgot.text === forgotUnknown.text) {
        pass('F7', 'forgot-password generic (known == unknown)', 'identical generic responses');
    } else {
        fail('F7', 'forgot-password generic (known == unknown)', `known ${forgot.status}, unknown ${forgotUnknown.status}`);
    }

    // F8 — licensed ESV chapter (no auth needed). Licensed chapters return a
    // bare array; an unconfigured provider is 503 LICENSED_UNAVAILABLE.
    await licensedCheck();

    // F9 — pooling burst: 10 concurrent mixed requests, zero 5xx.
    await burstCheck(genesisId, token);

    // F10 — logout-all revokes the session. A revoked token answers 403
    // TOKEN_INVALID (the pre-existing revoked-token behavior); a missing
    // token answers 401. Either proves the session is dead.
    const logout = await post('/api/auth/logout-all', {}, token);
    if (logout.status === 204 || logout.status === 200) {
        const after = await get('/api/reading-state', token);
        if (after.status === 401 || after.status === 403) pass('F10', 'logout-all revokes session', `${logout.status} then ${after.status}`);
        else fail('F10', 'logout-all revokes session', `after logout: ${after.status} (want 401 or 403)`);
    } else {
        fail('F10', 'logout-all revokes session', `status ${logout.status}: ${logout.text.slice(0, 160)}`);
    }
    return true;
}

// Baseline capture: read-only probes printing observed EXPECT_* values.
// Run at T+0 on the frozen head; export the output for later checkpoints.
async function printExpect() {
    const out = [];
    const need = async (label, promise, extract) => {
        const r = await promise;
        const v = extract(r);
        if (v === null || v === undefined) throw new Error(`${label}: status ${r.status}: ${r.text.slice(0, 160)}`);
        return v;
    };
    const verses = r => (r.json && Array.isArray(r.json.verses) ? r.json.verses : (Array.isArray(r.json) ? r.json : null));
    out.push(['EXPECT_BOOKS', await need('books', get('/api/books'), r => (Array.isArray(r.json) ? r.json.length : null))]);
    out.push(['EXPECT_GEN1_VERSES', await need('gen1 BSB', get('/api/bible/Genesis/1/BSB'), r => (verses(r) || []).length || null)]);
    out.push(['EXPECT_GEN1_KJV_VERSES', await need('gen1 KJV', get('/api/bible/Genesis/1/KJV'), r => (verses(r) || []).length || null)]);
    out.push(['EXPECT_LORD_TOTAL', await need('search Lord', get('/api/search/bible?q=Lord&translation=BSB'), r => r.json && r.json.total)]);
    out.push(['EXPECT_FAITH_BIBLE_TOTAL', await need('search faith', get('/api/search/bible?q=faith&translation=BSB'), r => r.json && r.json.total)]);
    out.push(['EXPECT_OL_GEN1', await need('OL gen1', get('/api/original-language/Genesis/1?startVerse=1&endVerse=31'), r => totalOlWords(r.json) || null)]);
    out.push(['EXPECT_OL_GEN1_VERSE1', await need('OL gen1v1', get('/api/original-language/Genesis/1'), r => totalOlWords(r.json) || null)]);
    out.push(['EXPECT_OL_PHIL3', await need('OL phil3', get('/api/original-language/Philippians/3?startVerse=1&endVerse=21'), r => totalOlWords(r.json) || null)]);
    out.push(['EXPECT_OL_GEN2_AVAILABLE', await need('OL gen2', get('/api/original-language/Genesis/2'), r => (r.json && typeof r.json.available === 'boolean' ? (r.json.available ? 1 : 0) : null))]);
    out.push(['EXPECT_COMMENTARIES', await need('commentaries', get('/api/commentaries'), r => (Array.isArray(r.json) ? r.json.length : r.json && r.json.total))]);
    const ob = await get('/api/bible/Obadiah/1/ESV');
    if (ob.status === 200 && verses(ob)) out.push(['EXPECT_ESV_OBADIAH_VERSES', verses(ob).length]);
    else console.log(`# EXPECT_ESV_OBADIAH_VERSES not captured (status ${ob.status}); S11 will SKIP if provider unconfigured`);
    console.log(`# EXPECT baseline captured ${new Date().toISOString()} from ${API} -- record in soak log, export for every checkpoint`);
    for (const [k, v] of out) console.log(`export ${k}=${v}`);
}

async function main() {
    if (!JSON_OUT) {
        console.log(`Gnosis preview live test — ${MODE} — ${API}${CHECKPOINT ? ` — checkpoint ${CHECKPOINT}` : ''}`);
        console.log(`started ${new Date().toISOString()}`);
    }
    if (PRINT_EXPECT) { await printExpect(); return; }
    if (!Object.keys(process.env).some(k => k.startsWith('EXPECT_')) && !JSON_OUT) {
        console.log('NOTE: no EXPECT_* overrides set -- built-in defaults are the Nov 2026 baseline. Re-derive at the frozen head with --print-expect before trusting a soak checkpoint.');
    }
    const genesisId = await smoke();
    let authRan = true;
    if (MODE === 'full') authRan = await full(genesisId);
    const passed = results.filter(r => r.status === 'PASS').length;
    if (JSON_OUT) {
        console.log(JSON.stringify({ api: API, mode: MODE, checkpoint: CHECKPOINT, at: new Date().toISOString(), passed, failed: failures, skipped: skips, results }, null, 2));
    } else {
        console.log(`\n${passed} passed, ${failures} failed, ${skips} skipped.`);
        if (MODE === 'full' && !authRan) {
            console.log('AUTHENTICATED SECTION SKIPPED -- this checkpoint is NOT green. Provide GNOSIS_PREVIEW_TEST_EMAIL/PASSWORD (synthetic account) and re-run.');
        }
        if (MODE === 'full') {
            console.log('OPERATOR STEPS (not automated):');
            console.log('  1. Verify alias/commit still point at the frozen head; record Neon storage/CU at T+12h/T+24h.');
            console.log('  2. Browser at T+0/T+24h: landing, reader, commentary flows.');
            console.log('  3. Rollback-rehearsal decision recorded (run config-only on Preview or explicit owner exclusion).');
        }
    }
    process.exitCode = failures > 0 || (MODE === 'full' && !authRan) ? 1 : 0;
}

main().catch(error => {
    console.error(`FATAL ${error.message}`);
    process.exitCode = 1;
});
