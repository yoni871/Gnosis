// Step 7 PR D: consent state reads/writes. All queries run on a
// withUser client (RLS context set) and bind user_id explicitly.
// Country group comes from the registration eligibility evidence on
// the acceptance record (effective = most restrictive of geo vs
// declared); pre-existing accounts have none and fail closed UNKNOWN.
const { CONSENT_VERSION, evaluateConsent } = require("../utils/sensitiveConsent");

async function readConsentState(client, userId) {
    const result = await client.query(
        `SELECT a.eligibility_effective_country_group AS eligibility_group,
                s.country_group AS consent_group, s.status,
                s.consent_version, s.granted_at, s.withdrawn_at,
                s.notes_disposition
           FROM (SELECT $1::integer AS user_id) u
           LEFT JOIN user_terms_acceptances a ON a.user_id = u.user_id
           LEFT JOIN sensitive_data_consent_state s ON s.user_id = u.user_id`,
        [userId]
    );
    const row = result.rows[0] || {};
    const evaluated = evaluateConsent({
        countryGroup: row.eligibility_group || row.consent_group || "UNKNOWN",
        status: row.status || null,
        consentVersion: row.consent_version || null,
    });
    return {
        ...evaluated,
        grantedAt: row.granted_at || null,
        withdrawnAt: row.withdrawn_at || null,
        notesDisposition: row.notes_disposition || null,
    };
}

async function grantConsent(client, userId) {
    const current = await readConsentState(client, userId);
    await client.query(
        `INSERT INTO sensitive_data_consent_state
             (user_id, country_group, status, consent_version,
              notes_disposition, granted_at, withdrawn_at, updated_at)
         VALUES ($1, $2, 'granted', $3, NULL, clock_timestamp(), NULL,
                 clock_timestamp())
         ON CONFLICT (user_id) DO UPDATE SET
             country_group = EXCLUDED.country_group,
             status = 'granted',
             consent_version = EXCLUDED.consent_version,
             notes_disposition = NULL,
             granted_at = clock_timestamp(),
             withdrawn_at = NULL,
             updated_at = clock_timestamp()`,
        [userId, current.countryGroup, CONSENT_VERSION]
    );
    return readConsentState(client, userId);
}

async function withdrawConsent(client, userId, notesDisposition) {
    const current = await readConsentState(client, userId);
    await client.query(
        `INSERT INTO sensitive_data_consent_state
             (user_id, country_group, status, consent_version,
              notes_disposition, granted_at, withdrawn_at, updated_at)
         VALUES ($1, $2, 'withdrawn', $3, $4, NULL, clock_timestamp(),
                 clock_timestamp())
         ON CONFLICT (user_id) DO UPDATE SET
             country_group = EXCLUDED.country_group,
             status = 'withdrawn',
             consent_version = EXCLUDED.consent_version,
             notes_disposition = EXCLUDED.notes_disposition,
             withdrawn_at = clock_timestamp(),
             updated_at = clock_timestamp()`,
        [userId, current.countryGroup, CONSENT_VERSION, notesDisposition]
    );
    let deletedNotes = 0;
    if (notesDisposition === "delete") {
        const deleted = await client.query(
            "DELETE FROM notes WHERE user_id = $1", [userId]);
        deletedNotes = deleted.rowCount;
    }
    return { ...(await readConsentState(client, userId)), deletedNotes };
}

module.exports = { readConsentState, grantConsent, withdrawConsent };
