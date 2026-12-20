// Requires an explicit target before loading any tests or database configuration.
const { spawnSync } = require('node:child_process');
if (process.argv.slice(2).join(' ') !== '--target test') {
    console.error('Use npm run test:migrations -- --target test.');
    process.exitCode = 1;
} else {
    const result = // Serial: integration and legal-evidence suites share one disposable
    // migration database and reset its schema between tests.
    spawnSync(process.execPath, ['--test', '--test-concurrency=1', 'test/migrations/config.test.js',
        'test/migrations/lateHistory.test.js',
        'test/migrations/integration.test.js', 'test/migrations/legalEvidence.test.js', 'test/migrations/purgeExpired.test.js',
        'test/migrations/permissionFindings.test.js'], {cwd:require('node:path').resolve(__dirname,'..'),
        env:{...process.env, GNOSIS_MIGRATION_TEST_TARGET:'test'}, stdio:'inherit'});
    process.exitCode = result.status ?? 1;
}
