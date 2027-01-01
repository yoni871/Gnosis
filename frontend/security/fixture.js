import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import process from 'node:process';
// This test server must never inherit an application database or environment.
for (const name of Object.keys(process.env)) if (/^(DB_|PG|DATABASE_URL|GNOSIS_.*DATABASE_URL|GNOSIS_SPLIT_REQUIRED|GNOSIS_LOCAL_DEV)/.test(name)) delete process.env[name];
process.env.GNOSIS_TEST_ISOLATION = '1';
const backendRequire = createRequire(new URL('../../backend/package.json', import.meta.url));
const express = backendRequire('express');
const { resolveTrustProxy } = backendRequire('./src/utils/rateLimit');
// securityHeaders.js exports a named object (see backend/src/app.js);
// the middleware itself is the `securityHeaders` property, not the
// whole module.
const { securityHeaders: apiHeaders } = backendRequire('./src/middleware/securityHeaders');
const { isBodyTooLarge, isBodyParseError, CLIENT_AUTH_RESPONSES } = backendRequire('./src/utils/authErrors');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const config = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const headers = Object.fromEntries(config.headers.find(rule => rule.source === '/(.*)').headers.map(h => [h.key, h.value]));
// Test-only allowance: the synthetic API host (api.example.invalid) must
// be reachable or the app cannot load Bible data at all (the reader
// shows "couldn't load the Bible text"). The real connect-src is
// 'self' + https://*.vercel.app; the fixture appends the synthetic host
// so the app's fetches reach the Playwright interceptor. No other CSP
// directive is changed — the header assertions still pin the real
// frame-ancestors, object-src, and script-src values.
if (typeof headers['Content-Security-Policy'] === 'string') {
    headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(
        /(connect-src[^;]*)/, '$1 https://api.example.invalid'
    );
}
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
});
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
export async function startFixture() {
    // Fail fast when dist was not built by scripts/check-build.js: a plain
    // `vite build` bakes the `/api` fallback (src/api/api.js) instead of
    // the synthetic https://api.example.invalid/api origin, so the reader
    // fetches same-origin HTML from this fixture instead of the mocked API
    // and policy.spec.js:23 fails with a misleading 5s timeout that looks
    // exactly like the #79/#109 CSP regression (mocked verse text never
    // renders). The browser suite must run via `npm run
    // test:security-browser`, which builds first; a stale or plain-build
    // dist is an environment error, not a security failure.
    const distAssets = path.join(dist, 'assets');
    let builtForSyntheticApi = false;
    try {
        for (const name of fs.readdirSync(distAssets)) {
            if (!name.endsWith('.js')) continue;
            if (fs.readFileSync(path.join(distAssets, name), 'utf8').includes('api.example.invalid/api')) { builtForSyntheticApi = true; break; }
        }
    } catch { /* Missing/unreadable dist: fall through to the explicit error. */ }
    if (!builtForSyntheticApi) {
        throw new Error('security fixture: frontend/dist was not built by frontend/scripts/check-build.js (expected the synthetic https://api.example.invalid/api origin in the bundle). Run `npm run test:security-browser` from frontend/ instead of `playwright test` against a plain `vite build` dist.');
    }
    const app = express();
    // Trust proxy '1' — the same as production's TRUST_PROXY=1 (#117).
    // The backend trusts exactly one hop and takes the last X-Forwarded-For
    // entry as the client IP, ignoring spoofed earlier entries. (The
    // fixture previously used 'loopback', which trusts any loopback hop —
    // with it the appended real IP 127.0.0.1 is itself a trusted proxy, so
    // the walk continues past it to the spoofed value and the spoof test
    // cannot pass. '1' matches production, where the real client IP is
    // the last entry added by the trusted Vercel edge.)
    app.disable('x-powered-by'); app.set('trust proxy', resolveTrustProxy('1')); app.use(apiHeaders);
    // The mock backend enforces the same 100 KiB JSON body cap as the real
    // backend (#85: express.json({ limit: '100kb' }) in backend/src/app.js),
    // so the body-cap test verifies the real protection. An over-limit body
    // is rejected by the body parser before the auth route handler runs,
    // so `calls` does not increment for it.
    app.use(express.json({ limit: '100kb' }));
    let calls = 0;
    const forwarded = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'x-vercel-forwarded-for', 'cf-connecting-ip', 'true-client-ip', 'x-gnosis-client-ip', 'x-gnosis-client-timestamp', 'x-gnosis-client-signature'];
    app.all('/api/auth/:action', (req, res) => {
        calls++;
        res.set('Cache-Control', 'no-store');
        if (req.params.action === 'refresh') return res.status(401).json({ error: 'No synthetic session.', code: 'SESSION_INVALID' });
        if (req.params.action === 'registration-status') return res.json({ enabled: true });
        res.json({ ip: req.ip, host: req.headers.host, forwarded: Object.fromEntries(forwarded.map(name => [name, req.headers[name] || null])) });
    });
    // Central body-error handler, mirroring backend/src/app.js: an
    // over-limit body becomes the controlled 413, a malformed body the
    // controlled 400. Auth responses are no-store.
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (isBodyTooLarge(error)) {
            const { status, body } = CLIENT_AUTH_RESPONSES.bodyTooLarge;
            res.set('Cache-Control', 'no-store');
            return res.status(status).json(body);
        }
        if (isBodyParseError(error)) {
            const { status, body } = CLIENT_AUTH_RESPONSES.invalidBody;
            res.set('Cache-Control', 'no-store');
            return res.status(status).json(body);
        }
        return next(error);
    });
    const backend = http.createServer(app);
    const target = await listen(backend);
    process.env.GNOSIS_API_BASE_URL = target;
    // Package B: synthetic assertion secret so the proxy mints the
    // signed client-IP assertion in the spoof test (deterministic
    // fixture value, never a real credential).
    process.env.CLIENT_IP_ASSERTION_SECRET =
        backendRequire('node:crypto').createHash('sha256').update('package-b-client-ip-fixture').digest('hex');
    const { default: proxy } = await import('../api/auth/[...path].js');
    const frontend = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, 'http://fixture.invalid');
            if (url.pathname.startsWith('/api/auth/')) {
                // Simulate Vercel's edge: in production the edge
                // overwrites x-forwarded-for / x-real-ip /
                // x-vercel-forwarded-for with the single connecting
                // client address before the request reaches the
                // frontend proxy (Package B). The proxy strips those
                // raw headers and mints a signed client-IP assertion
                // from the platform address instead, so spoofed values
                // never reach the backend. This is test-only; the
                // production proxy is unchanged.
                const clientIp = req.socket?.remoteAddress;
                if (clientIp) {
                    req.headers['x-forwarded-for'] = clientIp;
                    req.headers['x-real-ip'] = clientIp;
                    req.headers['x-vercel-forwarded-for'] = clientIp;
                }
                return await proxy(req, res);
            }
            if (url.pathname === '/__fixture_calls') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ calls })); }
            if (url.pathname === '/__fixture_frame') { res.setHeader('Content-Type', 'text/html'); return res.end('<iframe src="/login"></iframe>'); }
            for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
            const candidate = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
            if (candidate !== path.resolve(dist) && !candidate.startsWith(path.resolve(dist) + path.sep)) { res.writeHead(400); return res.end(); }
            const file = fs.existsSync(candidate) && fs.statSync(candidate).isFile() ? candidate : path.join(dist, 'index.html');
            res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
            res.end(fs.readFileSync(file));
        } catch { if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"Synthetic service failure."}'); } else res.destroy(); }
    });
    try {
        const origin = await listen(frontend);
        // Cross-origin framing probe: the backend target is a different
        // origin from the frontend (different port), so a page served
        // here that frames the app is a genuine cross-origin framer.
        // The app's frame-ancestors 'self' / SAMEORIGIN must refuse it.
        // (Same-origin framing is allowed by main's deliberate 'self'
        // policy — see backend/src/middleware/securityHeaders.js — so
        // the framing test uses this cross-origin parent, not the
        // same-origin /__fixture_frame page.)
        app.get('/__xorigin_frame', (req, res) => {
            // The parent page itself must impose NO framing restriction:
            // the backend middleware sets default-src 'self', which would
            // block this cross-origin iframe on the parent's side and the
            // console message would cite default-src instead of the app's
            // frame-ancestors. Strip the parent's CSP/X-Frame-Options so
            // the only thing that can refuse the frame is the app's own
            // frame-ancestors 'self' / SAMEORIGIN.
            res.removeHeader('Content-Security-Policy');
            res.removeHeader('X-Frame-Options');
            res.set('Content-Type', 'text/html');
            res.end(`<iframe src="${origin}/login"></iframe>`);
        });
        return { origin, target, async close({ endPool = true } = {}) { await close(frontend); await close(backend); if (endPool) await backendRequire('./src/db/db').end(); } };
    } catch (error) { await close(backend); throw error; }
}
