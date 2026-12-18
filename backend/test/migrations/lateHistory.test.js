const test = require('node:test');
const assert = require('node:assert/strict');
const { validateHistoryRows, PREVIEW_LATE_MIGRATIONS } = require('../../scripts/migrations/runner');

// Canonical app migration file order at the time of the Phase 3
// Step 4 review. The approved hosted Preview state is every name
// except PREVIEW_LATE_MIGRATIONS, applied in this order.
const NAMES = [
    '20261023000000_baseline',
    '20261103010729_add-auth-rate-limiting',
    '20261104021959_add-email-verification',
    '20261105231211_add-password-reset',
    '20261106144711_add-licensed-translations-cache',
    '20261106190359_add-user-reading-state',
    '20261106210000_add-sessions',
    '20261107005916_add-licensed-cache-verse-count-index',
    '20261107010016_add-licensed-ip-limits-window-index',
    '20261109150000_add-totp-mfa',
    '20261109194138_add-security-events',
    '20261109200233_add-known-login-devices',
    '20261109215600_add-passkeys',
    '20261109220000_add-row-level-security',
    '20261112130000_make-note-passage-optional',
    '20261112180000_add-mfa-key-version',
    '20261112210000_add-note-titles',
    '20261113000000_mfa-session-assurance',
    '20261217000000_add-user-terms-acceptances',
];
const PREVIEW_APPLIED = NAMES.filter(name => !PREVIEW_LATE_MIGRATIONS.includes(name));
// Exact hosted Preview history (verified live 2026-12-18): the MFA
// pair was applied after note titles, before session assurance, and
// the three Preview-late migrations are still missing — both late
// shapes at once, which neither single-shape path accepts.
const MFA_LATE = ['20261109150000_add-totp-mfa', '20261112180000_add-mfa-key-version'];
const COMBINED_APPLIED = [
    ...NAMES.filter(name => !PREVIEW_LATE_MIGRATIONS.includes(name)
        && !MFA_LATE.includes(name)
        && name !== '20261113000000_mfa-session-assurance'),
    ...MFA_LATE,
    '20261113000000_mfa-session-assurance',
];
const BOTH = { mfaCompatibility: true, previewCompatibility: true };
const refused = rows => assert.throws(
    () => validateHistoryRows(rows, NAMES, BOTH), /does not match/);

test('canonical prefixes need no compatibility', () => {
    for (const rows of [[], NAMES.slice(0, 1), NAMES.slice(0, 12), NAMES]) {
        const applied = validateHistoryRows(rows, NAMES, {});
        assert.deepEqual(applied, rows);
        assert.equal(applied.lateHistory, undefined);
        assert.equal(applied.mfaLate, undefined);
    }
});

test('approved Preview state is accepted only with hash-pinned compatibility', () => {
    assert.equal(PREVIEW_APPLIED.length, 16);
    const applied = validateHistoryRows(PREVIEW_APPLIED, NAMES, BOTH);
    assert.deepEqual(applied, PREVIEW_APPLIED);
    assert.equal(applied.lateHistory, true);
    // Pending derivation stays in dependency (file) order.
    assert.deepEqual(NAMES.filter(name => !applied.includes(name)), PREVIEW_LATE_MIGRATIONS);
    // Without compatibility (e.g. a pinned file changed) it fails closed.
    assert.throws(() => validateHistoryRows(PREVIEW_APPLIED, NAMES, { mfaCompatibility: true }), /does not match/);
    assert.throws(() => validateHistoryRows(PREVIEW_APPLIED, NAMES, {}), /does not match/);
});

test('partial and completed late application remain valid and idempotent', () => {
    for (const count of [1, 2, 3]) {
        const rows = [...PREVIEW_APPLIED, ...PREVIEW_LATE_MIGRATIONS.slice(0, count)];
        const applied = validateHistoryRows(rows, NAMES, BOTH);
        assert.deepEqual(applied, [...rows].sort((a, b) => NAMES.indexOf(a) - NAMES.indexOf(b)));
        assert.equal(applied.lateHistory, true);
        assert.deepEqual(NAMES.filter(name => !applied.includes(name)),
            PREVIEW_LATE_MIGRATIONS.slice(count));
    }
});

test('later ordinary migrations after the late block stay valid', () => {
    const names = [...NAMES, '20270101000000_future'];
    const rows = [...PREVIEW_APPLIED, ...PREVIEW_LATE_MIGRATIONS, '20270101000000_future'];
    const applied = validateHistoryRows(rows, names, BOTH);
    assert.deepEqual(applied, names);
    assert.equal(applied.lateHistory, true);
});

test('invalid histories fail closed', () => {
    const [passkeys, rls, terms] = PREVIEW_LATE_MIGRATIONS;
    // Unknown and duplicate rows.
    refused([...PREVIEW_APPLIED, '20270101000000_unknown']);
    refused([...PREVIEW_APPLIED, PREVIEW_APPLIED.at(-1)]);
    refused([...PREVIEW_APPLIED, passkeys, passkeys]);
    // A missing ordinary migration is an unreviewed gap.
    refused(PREVIEW_APPLIED.filter(name => name !== '20261112210000_add-note-titles'));
    refused(PREVIEW_APPLIED.filter(name => name !== '20261113000000_mfa-session-assurance'));
    // Ordinary history reordered.
    const reordered = [...PREVIEW_APPLIED];
    [reordered[3], reordered[4]] = [reordered[4], reordered[3]];
    refused(reordered);
    // Late migrations out of dependency order or without predecessors.
    refused([...PREVIEW_APPLIED, rls]);
    refused([...PREVIEW_APPLIED, terms]);
    refused([...PREVIEW_APPLIED, rls, passkeys, terms]);
    refused([...PREVIEW_APPLIED, passkeys, terms]);
    // Late block interleaved with ordinary history or before the anchor.
    refused([...PREVIEW_APPLIED, passkeys, '20270101000000_unknown', rls, terms]);
    const early = [...NAMES.slice(0, 12), passkeys, rls, terms,
        ...PREVIEW_APPLIED.slice(12)];
    refused(early);
    // Only the three named migrations may be late: any other gap in
    // an otherwise complete history is refused.
    refused(NAMES.filter(name => name !== '20261112130000_make-note-passage-optional'));
    refused(NAMES.filter(name => name !== '20261109194138_add-security-events'));
});

test('combined late-MFA and Preview-late history validates only with both compatibilities', () => {
    assert.equal(COMBINED_APPLIED.length, 16);
    assert.deepEqual([...COMBINED_APPLIED].sort(), [...PREVIEW_APPLIED].sort());
    const applied = validateHistoryRows(COMBINED_APPLIED, NAMES, BOTH);
    assert.deepEqual(applied, [...COMBINED_APPLIED].sort((a, b) => NAMES.indexOf(a) - NAMES.indexOf(b)));
    assert.equal(applied.lateHistory, true);
    assert.equal(applied.mfaLate, true);
    assert.deepEqual(NAMES.filter(name => !applied.includes(name)), PREVIEW_LATE_MIGRATIONS);
    // Either pinned set changing (compatibility off) fails closed.
    assert.throws(() => validateHistoryRows(COMBINED_APPLIED, NAMES, { mfaCompatibility: true }), /does not match/);
    assert.throws(() => validateHistoryRows(COMBINED_APPLIED, NAMES, { previewCompatibility: true }), /does not match/);
    assert.throws(() => validateHistoryRows(COMBINED_APPLIED, NAMES, {}), /does not match/);
});

test('combined shape partial and completed late application remain valid', () => {
    for (const count of [1, 2, 3]) {
        const rows = [...COMBINED_APPLIED, ...PREVIEW_LATE_MIGRATIONS.slice(0, count)];
        const applied = validateHistoryRows(rows, NAMES, BOTH);
        assert.equal(applied.lateHistory, true);
        assert.deepEqual(NAMES.filter(name => !applied.includes(name)),
            PREVIEW_LATE_MIGRATIONS.slice(count));
    }
    const names = [...NAMES, '20270101000000_future'];
    const rows = [...COMBINED_APPLIED, ...PREVIEW_LATE_MIGRATIONS, '20270101000000_future'];
    assert.deepEqual(validateHistoryRows(rows, names, BOTH), names);
});

test('combined-shape abuse fails closed', () => {
    const [passkeys, rls, terms] = PREVIEW_LATE_MIGRATIONS;
    const without = name => COMBINED_APPLIED.filter(row => row !== name);
    // MFA pair reversed, incomplete, or outside its reviewed slot
    // (after note titles, before session assurance).
    const reversed = [...COMBINED_APPLIED];
    [reversed[13], reversed[14]] = [reversed[14], reversed[13]];
    refused(reversed);
    refused(without(MFA_LATE[0]));
    refused(without(MFA_LATE[1]));
    refused([...without(MFA_LATE[0]).slice(0, 9), MFA_LATE[0], ...without(MFA_LATE[0]).slice(9)]);
    refused([...without(MFA_LATE[1]), MFA_LATE[1]]);
    // Extra missing base migration, unknown and duplicate rows.
    refused(without('20261112210000_add-note-titles'));
    refused(without('20261113000000_mfa-session-assurance'));
    refused([...COMBINED_APPLIED, '20270101000000_unknown']);
    refused([...COMBINED_APPLIED, COMBINED_APPLIED.at(-1)]);
    // Late block out of dependency order, gapped, or before the anchor.
    refused([...COMBINED_APPLIED, rls]);
    refused([...COMBINED_APPLIED, terms]);
    refused([...COMBINED_APPLIED, passkeys, terms]);
    refused([...COMBINED_APPLIED, rls, passkeys, terms]);
    refused([...COMBINED_APPLIED.slice(0, 15), passkeys, rls, terms,
        '20261113000000_mfa-session-assurance']);
    // Only the five named migrations may be late in combination: any
    // other missing migration in a complete history is refused.
    refused(NAMES.filter(name => name !== '20261112130000_make-note-passage-optional'));
});

test('existing late MFA shape still validates through its own path', () => {
    const missing = new Set(['20261112180000_add-mfa-key-version',
        '20261113000000_mfa-session-assurance', '20261217000000_add-user-terms-acceptances']);
    const rows = NAMES.filter(name => !missing.has(name));
    const applied = validateHistoryRows(rows, NAMES, BOTH);
    assert.equal(applied.mfaLate, true);
    assert.equal(applied.lateHistory, undefined);
});
