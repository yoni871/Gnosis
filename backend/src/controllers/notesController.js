const { withUserBudget, ensureCapacity } = require("../utils/storageBudget");
const { readPage, pageRows, sendPage, knownResourceError } = require("../utils/privatePages");
const pool = require("../db/db");
const { biblePool } = require("../db/db");
const { withUser } = require("../db/userContext");
const { validatePassageRange } = require("../utils/passageValidation");
const { logControllerError } = require("../utils/authErrors");
const { readConsentState } = require("../services/sensitiveConsentService");

// Step 7 PR D: server-enforced sensitive-data consent gate. Creating
// or updating a note is processing religion-revealing data; reading
// and deleting stay available without consent (access/erasure).
class ConsentRequiredError extends Error {}
async function requireNotesConsent(client, userId) {
    const state = await readConsentState(client, userId);
    if (!state.notesAllowed) throw new ConsentRequiredError();
}
function consentRequired(res) {
    return res.status(403).json({
        error: "Consent is required before private notes can be saved. Review it in Settings.",
        code: "SENSITIVE_CONSENT_REQUIRED",
    });
}

// The notes.content column is TEXT with no database-side bound, so the
// application caps it: 100,000 characters is far above any real study
// note and far below an abusive payload (and below the 100 KiB JSON body
// limit, so a max-length note can still arrive in one request).
const MAX_NOTE_CONTENT_LENGTH = 100_000;
const MAX_NOTE_TITLE_LENGTH = 200;

function contentTooLong(content) {
    return typeof content === "string" && content.length > MAX_NOTE_CONTENT_LENGTH;
}

function invalidTitle(title) {
    return title !== undefined && (typeof title !== "string" || title.length > MAX_NOTE_TITLE_LENGTH);
}

const createNote = async (req, res) => {
    const userId = req.user.userId;

    const {
        bookId,
        startChapter,
        startVerse,
        endChapter,
        endVerse,
        content,
        title
    } = req.body;

    const passageFields = [bookId, startChapter, startVerse, endChapter, endVerse];
    const hasPassage = passageFields.every((value) => value !== undefined && value !== null);
    const hasPartialPassage = passageFields.some((value) => value !== undefined && value !== null) && !hasPassage;

    if (!content || hasPartialPassage) {
        return res.status(400).json({
            error: hasPartialPassage
                ? "Provide every passage field or omit the passage."
                : "Note content is required."
        })
    }

    if (contentTooLong(content)) {
        return res.status(400).json({
            error: "Note content is too long."
        });
    }
    if (invalidTitle(title)) return res.status(400).json({ error: "Note title is too long." });

    try {
        // notes keep book_id as a plain integer (no foreign key crosses
        // the project boundary): validate the book, coordinate shape,
        // ordering and both endpoints against the Bible project
        // before writing.
        if (hasPassage) {
            const passage = await validatePassageRange(
                bookId, startChapter, startVerse, endChapter, endVerse);
            if (passage !== "ok") {
                return res.status(400).json({
                    error: passage === "unknown-book"
                        ? "Unknown book."
                        : "The note passage is invalid."
                });
            }
        }

        const result = await withUserBudget(userId, async client => {
            await requireNotesConsent(client, userId);
            await ensureCapacity(client, userId, "notes", { add: 1, bytes: Buffer.byteLength(content, "utf8") + Buffer.byteLength(title || "", "utf8") });
            return client.query(
            `
            INSERT INTO notes (
                user_id,
                book_id,
                start_chapter,
                start_verse,
                end_chapter,
                end_verse,
                content,
                title
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING *
            `,
            [
                userId,
                hasPassage ? bookId : null,
                hasPassage ? startChapter : null,
                hasPassage ? startVerse : null,
                hasPassage ? endChapter : null,
                hasPassage ? endVerse : null,
                content,
                title?.trim() || null
            ]
        );
        });

        return res.status(201).json(result.rows[0]);
    } catch (error) {
        if (error instanceof ConsentRequiredError) return consentRequired(res);
        if (knownResourceError(error, res)) return;
        logControllerError("notes.create", "database", error);

        return res.status(500).json({
            error: "Failed to create note."
        })
    }
};

const getNotes = async (req, res) => {
    const userId = req.user.userId;

    // Cursor pagination (PR #91) replaces the OFFSET pagination main added
    // in PR #85: stable under concurrent inserts, no deep-offset cost.
    // A bare array + X-Next-Cursor/X-Has-More headers is returned when no
    // pagination params are given; an envelope when they are (see
    // utils/privatePages.js).
    try {
        const page = readPage(req, "notes");
        const result = await withUser(pool, userId, (client) => client.query(
            `
            SELECT * FROM notes
            WHERE user_id = $1 AND ($2::integer IS NULL OR id < $2)
            ORDER BY id DESC LIMIT $3
            `,
            [userId, page.cursor, page.limit + 1]
        ));

        return sendPage(res, pageRows(result.rows, page.limit), page);
    } catch (error) {
        if (knownResourceError(error, res)) return;
        logControllerError("notes.list", "database", error);

        return res.status(500).json({
            error: "Failed to retrieve notes."
        });
    }
}

const getNoteById = async (req, res) => {
    const userId = req.user.userId;
    const noteId = req.params.id;

    try {
        const result = await withUser(pool, userId, (client) => client.query(
            `
            SELECT * FROM notes
            WHERE id = $1
            AND user_id = $2
            `,
            [noteId, userId]
        ));

        if(result.rows.length === 0) {
            return res.status(404).json({
                error: "Note not found."
            });
        }

        return res.status(200).json(result.rows[0]);
    } catch (error) {
        if (knownResourceError(error, res)) return;
        logControllerError("notes.get", "database", error);

        return res.status(500).json({
            error: "Failed to retrieve note."
        });
    }
};

const updateNote = async (req, res) => {
    const userId = req.user.userId;
    const noteId = req.params.id;

    const {
        bookId,
        startChapter,
        startVerse,
        endChapter,
        endVerse,
        content,
        title
    } = req.body;

    if (
        bookId === undefined &&
        startChapter === undefined &&
        startVerse === undefined &&
        endChapter === undefined &&
        endVerse === undefined &&
        content === undefined &&
        title === undefined
    ) {
        return res.status(400).json({
            error: "At least one field is required to update the note."
        });
    }

    if (contentTooLong(content)) {
        return res.status(400).json({
            error: "Note content is too long."
        });
    }
    if (invalidTitle(title)) return res.status(400).json({ error: "Note title is too long." });

    // Preserve the prior contract: an explicit null bookId is an
    // unknown book, not a no-op (other null coordinates stay no-ops).
    if (bookId === null) {
        return res.status(400).json({ error: "Unknown book." });
    }

    const passageSupplied = [bookId, startChapter, startVerse, endChapter, endVerse]
        .some((value) => value !== undefined && value !== null);

    try {
        const result = await withUserBudget(userId, async client => {
            await requireNotesConsent(client, userId);
            // Lock the existing row: a partial passage update is
            // validated as the merged reference it would produce, and
            // the capacity check reads the same row.
            const old = await client.query(
                `SELECT book_id, start_chapter, start_verse, end_chapter, end_verse,
                        content, COALESCE(title,'') AS title,
                        octet_length(content) + octet_length(COALESCE(title,'')) AS bytes
                 FROM notes WHERE id=$1 AND user_id=$2 FOR UPDATE`,
                [noteId, userId]);
            if (old.rows.length === 0) return { rows: [] };
            const existing = old.rows[0];

            const merged = {
                bookId: bookId ?? existing.book_id,
                startChapter: startChapter ?? existing.start_chapter,
                startVerse: startVerse ?? existing.start_verse,
                endChapter: endChapter ?? existing.end_chapter,
                endVerse: endVerse ?? existing.end_verse,
            };
            if (passageSupplied) {
                if (Object.values(merged).some((value) => value === null || value === undefined)) {
                    const error = new Error("Provide every passage field or omit the passage.");
                    error.code = "INVALID_PASSAGE";
                    throw error;
                }
                // In a single-database deployment biblePool IS the app
                // pool: validate on the transaction client already
                // held, or concurrent PATCHes each borrow a second
                // client and exhaust the shared pool. Split pools keep
                // the Bible-pool query (bible tables are not in App).
                const passage = await validatePassageRange(
                    merged.bookId, merged.startChapter, merged.startVerse,
                    merged.endChapter, merged.endVerse,
                    biblePool === pool ? client : undefined);
                if (passage !== "ok") {
                    const error = new Error(passage === "unknown-book"
                        ? "Unknown book."
                        : "The note passage is invalid.");
                    error.code = "INVALID_PASSAGE";
                    throw error;
                }
            }

            if (content !== undefined || title !== undefined) {
                const nextBytes = Buffer.byteLength(content ?? existing.content, "utf8") + Buffer.byteLength(title ?? existing.title, "utf8");
                await ensureCapacity(client, userId, 'notes', { bytes: nextBytes - Number(existing.bytes) });
            }
            return client.query(
            `
            UPDATE notes
            SET
                book_id = COALESCE($1, book_id),
                start_chapter = COALESCE($2, start_chapter),
                start_verse = COALESCE($3, start_verse),
                end_chapter = COALESCE($4, end_chapter),
                end_verse = COALESCE($5, end_verse),
                content = COALESCE($6, content),
                title = CASE WHEN $7 THEN NULLIF($8, '') ELSE title END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $9
            AND user_id = $10
            RETURNING *
            `,
            [merged.bookId, merged.startChapter, merged.startVerse,
                merged.endChapter, merged.endVerse, content,
                title !== undefined, title?.trim() ?? null, noteId, userId]
        );
        });

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: "Note not found."
            });
        }

        return res.status(200).json(result.rows[0]);

    } catch (error) {
        if (error instanceof ConsentRequiredError) return consentRequired(res);
        if (error.code === "INVALID_PASSAGE") {
            const message = ["Provide every passage field or omit the passage.", "Unknown book.",
                "The note passage is invalid."].includes(error.message)
                ? error.message : "The note passage is invalid.";
            return res.status(400).json({ error: message, code: "INVALID_PASSAGE" });
        }
        if (knownResourceError(error, res)) return;
        logControllerError("notes.update", "database", error);

        return res.status(500).json({
            error: "Failed to update note."
        });
    }
}

const deleteNote = async (req, res) => {
    const userId = req.user.userId;
    const noteId = req.params.id;

    try {
        const result = await withUser(pool, userId, (client) => client.query(
            `
            DELETE FROM notes
            WHERE id = $1
            AND user_id = $2
            RETURNING *
            `,
            [noteId, userId]
        ));

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: "Note not found."
            });
        }

        return res.status(200).json({
            message: "Note deleted successfully."
        });

    } catch (error) {
        if (knownResourceError(error, res)) return;
        logControllerError("notes.delete", "database", error);

        return res.status(500).json({
            error: "Failed to delete note."
        });
    }
}

module.exports = {
    createNote,
    getNotes,
    getNoteById,
    updateNote,
    deleteNote
}
