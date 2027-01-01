// Complete the public error contract at the API boundary. Authentication and
// other routes that already provide a specific code keep it unchanged; older
// controllers receive a stable code for their HTTP error category.
const CODE_BY_STATUS = Object.freeze({
    400: "VALIDATION_FAILED",
    401: "AUTHENTICATION_REQUIRED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    409: "CONFLICT",
    413: "BODY_TOO_LARGE",
    429: "RATE_LIMITED",
    500: "INTERNAL_ERROR",
    502: "SERVICE_UNAVAILABLE",
    503: "SERVICE_UNAVAILABLE",
    504: "SERVICE_UNAVAILABLE",
});

function standardizeApiErrors(req, res, next) {
    const sendJson = res.json;
    res.json = function json(body) {
        if (res.statusCode < 400) return sendJson.call(this, body);
        // Never serialize an Error object or another unexpected value. Existing
        // controlled messages are preserved, including auth's specific codes.
        if (!body || typeof body !== "object" || typeof body.error !== "string") {
            return sendJson.call(this, { error: "Something went wrong.", code: "INTERNAL_ERROR" });
        }
        const code = typeof body.code === "string" && /^[A-Z][A-Z0-9_]*$/.test(body.code)
            ? body.code : CODE_BY_STATUS[res.statusCode] || "REQUEST_FAILED";
        const response = { error: body.error, code };
        // These two challenge credentials are part of the existing login
        // protocol. No other error-body fields cross the API boundary.
        if (code === "MFA_REQUIRED" && typeof body.challenge === "string") {
            response.challenge = body.challenge;
        }
        if (code === "MFA_ENROLLMENT_REQUIRED" && typeof body.enrollToken === "string") {
            response.enrollToken = body.enrollToken;
        }
        return sendJson.call(this, response);
    };
    next();
}

module.exports = { standardizeApiErrors };
