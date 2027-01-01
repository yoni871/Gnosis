import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

import { bundleStatsPlugin } from './bundle-budget-lib.js';
import { DEFAULT_STATS_FILE } from './check-bundle-budgets-paths.js';

// VITE_* variables are public bundle data. Do not inherit deployment settings.
for (const key of Object.keys(process.env)) {
    if (key.startsWith('VITE_')) delete process.env[key];
}
// A production build must never include unpublished History content,
// whatever the caller's environment holds.
delete process.env.HISTORY_INCLUDE_UNPUBLISHED;

// The production build bundles only generated (published-only) History
// content, so generate it first — this entry point bypasses the npm
// prebuild hook.
execFileSync(process.execPath, ['scripts/build-history-content.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: 'inherit',
});
// Likewise the published-only Doctrine study: the page imports only
// the generated file, so it must exist before the build runs.
execFileSync(process.execPath, ['scripts/build-doctrine-content.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: 'inherit',
});
await build({
    root: fileURLToPath(new URL('../', import.meta.url)),
    envDir: false,
    mode: 'production',
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify('https://api.example.invalid/api') },
    // Bundle-size budgets (R7): record the real chunk graph and sizes
    // outside dist/. Attached here only, so `npm run build` (Vercel) is
    // unchanged and nothing extra is deployed.
    plugins: [bundleStatsPlugin({
        statsFile: DEFAULT_STATS_FILE,
        root: fileURLToPath(new URL('../', import.meta.url)),
    })],
});
// After the build, prove the publication gate held: no non-published
// History id may appear in dist/ or the generated manifest.
execFileSync(process.execPath, ['scripts/check-history-gate.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: 'inherit',
});
// And no non-published Doctrine title, date, quotation, explanation,
// or id may appear in the generated study or dist/.
execFileSync(process.execPath, ['scripts/check-doctrine-gate.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: 'inherit',
});
// Bundle budgets are enforced by `npm run build:check` (package.json),
// not here: the security-browser CI job also runs this script, and a
// size overrun must never stop its CSP and proxy tests
// (docs/performance/bundle-budgets.md).
