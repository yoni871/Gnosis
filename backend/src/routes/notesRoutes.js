const express = require("express")
const router = express.Router();
// Private data is never cached (PR #91). The router.param(recordId)
// line from #91 is dropped: it requires #75's apiValidation module,
// which does not exist in main.
router.use((req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });

const authenticatedToken = require("../middleware/authMiddleware");
const { createRateLimitMiddleware } = require("../utils/rateLimit");
const consentRateLimit = createRateLimitMiddleware([
    { policy: "sensitive_consent_user", fields: req => [String(req.user.userId)] },
], "authenticated-consent /api/notes/consent");
const { privateReadRateLimit, privateMutationRateLimit } = require("../utils/authenticatedRateLimit");
const { createNote, getNotes, getNoteById, updateNote, deleteNote } = require("../controllers/notesController");
const { getSensitiveConsent, grantSensitiveConsent, withdrawSensitiveConsent } = require("../controllers/sensitiveConsentController");

// Step 7 PR D consent surface (before /:id so "consent" is never a note id).
router.get("/consent", authenticatedToken, consentRateLimit, async (req, res) => getSensitiveConsent(req, res)); // codeql[js/missing-rate-limiting]
router.post("/consent", authenticatedToken, consentRateLimit, async (req, res) => grantSensitiveConsent(req, res)); // codeql[js/missing-rate-limiting]
router.post("/consent/withdraw", authenticatedToken, consentRateLimit, async (req, res) => withdrawSensitiveConsent(req, res)); // codeql[js/missing-rate-limiting]

router.post("/", authenticatedToken, privateMutationRateLimit, createNote);
router.get("/", authenticatedToken, privateReadRateLimit, getNotes);
router.get("/:id", authenticatedToken, privateReadRateLimit, getNoteById);
router.patch("/:id", authenticatedToken, privateMutationRateLimit, updateNote);
router.delete("/:id", authenticatedToken, privateMutationRateLimit, deleteNote);

module.exports = router;