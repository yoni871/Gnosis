const express = require("express");
const router = express.Router();
const authenticateToken = require("../middleware/authMiddleware");
const { privateReadRateLimit, readingStateWriteRateLimit } = require("../utils/authenticatedRateLimit");
const {
    getReadingState,
    saveReadingState
} = require("../controllers/readingStateController");

router.get("/", authenticateToken, privateReadRateLimit, getReadingState);
router.put("/", authenticateToken, readingStateWriteRateLimit, saveReadingState);

module.exports = router;
