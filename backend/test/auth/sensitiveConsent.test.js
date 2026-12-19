const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CONSENT_VERSION, evaluateConsent } = require('../../src/utils/sensitiveConsent');
const { readConsentState, grantConsent, withdrawConsent } =
    require('../../src/services/sensitiveConsentService');

test('consent state machine per country group', () => {
    // US unchanged: no consent needed, notes allowed.
    assert.deepEqual(
        (({ required, notesAllowed, status }) => ({ required, notesAllowed, status }))(
            evaluateConsent({ countryGroup: 'US' })),
        { required: false, notesAllowed: true, status: 'not_granted' });
    for (const group of ['EU_EEA', 'UK', 'BR', 'IN', 'UNKNOWN', null, 'CA', undefined]) {
        const before = evaluateConsent({ countryGroup: group });
        assert.equal(before.required, true, String(group));
        assert.equal(before.notesAllowed, false, String(group));
        const granted = evaluateConsent({
            countryGroup: group, status: 'granted', consentVersion: CONSENT_VERSION });
        assert.equal(granted.notesAllowed, true, String(group));
        assert.equal(granted.status, 'granted');
        // Stale wording version does not count as consent.
        assert.equal(evaluateConsent({
            countryGroup: group, status: 'granted', consentVersion: 'old' }).notesAllowed, false);
        const withdrawn = evaluateConsent({
            countryGroup: group, status: 'withdrawn', consentVersion: CONSENT_VERSION });
        assert.equal(withdrawn.notesAllowed, false, String(group));
        assert.equal(withdrawn.status, 'withdrawn');
    }
    // Withdrawal is respected even for US accounts until re-grant.
    assert.equal(evaluateConsent({
        countryGroup: 'US', status: 'withdrawn', consentVersion: CONSENT_VERSION }).notesAllowed, false);
});

function fakeClient(row) {
    const calls = [];
    return {
        calls,
        async query(sql, params) {
            calls.push({ sql, params });
            if (sql.includes('eligibility_effective_country_group')) return { rows: [row] };
            if (sql.startsWith('DELETE FROM notes')) return { rowCount: 3, rows: [] };
            return { rows: [], rowCount: 1 };
        },
    };
}

test('readConsentState fails closed for pre-existing accounts', async () => {
    const client = fakeClient({ eligibility_group: null, consent_group: null, status: null });
    const state = await readConsentState(client, 7);
    assert.equal(state.countryGroup, 'UNKNOWN');
    assert.equal(state.required, true);
    assert.equal(state.notesAllowed, false);
});

test('grant and withdraw write state; delete disposition removes notes', async () => {
    const row = { eligibility_group: 'BR', consent_group: null, status: null };
    const grantClient = fakeClient(row);
    await grantConsent(grantClient, 7);
    const insert = grantClient.calls.find(c => c.sql.includes('INSERT INTO sensitive_data_consent_state'));
    assert.deepEqual(insert.params, [7, 'BR', CONSENT_VERSION]);

    const retainClient = fakeClient({ ...row, status: 'granted', consent_version: CONSENT_VERSION });
    const retained = await withdrawConsent(retainClient, 7, 'retain');
    assert.equal(retained.deletedNotes, 0);
    assert.ok(!retainClient.calls.some(c => c.sql.startsWith('DELETE FROM notes')));

    const deleteClient = fakeClient({ ...row, status: 'granted', consent_version: CONSENT_VERSION });
    const deleted = await withdrawConsent(deleteClient, 7, 'delete');
    assert.equal(deleted.deletedNotes, 3);
    assert.ok(deleteClient.calls.some(c => c.sql.startsWith('DELETE FROM notes')));
});

test('note writes are server-gated; reads and deletes are not', () => {
    const controller = fs.readFileSync(path.join(__dirname,
        '../../src/controllers/notesController.js'), 'utf8');
    assert.equal((controller.match(/await requireNotesConsent\(client, userId\)/g) || []).length, 2);
    assert.match(controller, /SENSITIVE_CONSENT_REQUIRED/);
    const routes = fs.readFileSync(path.join(__dirname,
        '../../src/routes/notesRoutes.js'), 'utf8');
    assert.match(routes, /router\.post\("\/consent", authenticatedToken, consentRateLimit, grantSensitiveConsent\)/);
    assert.match(routes, /router\.post\("\/consent\/withdraw", authenticatedToken, consentRateLimit, withdrawSensitiveConsent\)/);
    // Consent routes precede the /:id routes.
    assert.ok(routes.indexOf('/consent"') < routes.indexOf('"/:id"'));
});

test('consent migration is pseudonymous, RLS-forced, hold/purge aware', () => {
    const sql = fs.readFileSync(path.join(__dirname,
        '../../../database/migrations/app/20261221000000_sensitive-data-consent.sql'), 'utf8');
    assert.match(sql, /CREATE TABLE legal_consent_evidence/);
    assert.doesNotMatch(sql, /^\s+(email|first_name|last_name|ip_address|content)\s/m);
    assert.match(sql, /ALTER TABLE sensitive_data_consent_state FORCE ROW LEVEL SECURITY/);
    assert.match(sql, /ALTER TABLE legal_consent_evidence FORCE ROW LEVEL SECURITY/);
    assert.match(sql, /REVOKE ALL ON legal_consent_evidence FROM PUBLIC/);
    assert.match(sql, /evidence_kind IN \('acceptance', 'notice', 'consent'\)/);
    assert.match(sql, /consent_deleted_count/);
    assert.doesNotMatch(sql, /GRANT .* ON legal_consent_evidence/);
});
