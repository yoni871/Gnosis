import API_URL from "../api/api";

// Step 7 PR D: sensitive-data consent surface. Grant and withdraw are
// the same shape of request on the same surface (withdrawal as easy
// as giving); the server version is echoed back as a freshness check.
export const SENSITIVE_CONSENT_VERSION = "sensitive-notes-v1";

async function request(token, path, body) {
    const response = await fetch(`${API_URL}/notes/consent${path}`, {
        method: body ? "POST" : "GET",
        headers: {
            ...(body ? { "Content-Type": "application/json" } : {}),
            Authorization: `Bearer ${token}`,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Consent request failed.");
    return data;
}

export const getSensitiveConsent = (token) => request(token, "");
export const grantSensitiveConsent = (token) => request(token, "", {
    consent: true, consentVersion: SENSITIVE_CONSENT_VERSION,
});
export const withdrawSensitiveConsent = (token, notesDisposition) =>
    request(token, "/withdraw", { notesDisposition });
