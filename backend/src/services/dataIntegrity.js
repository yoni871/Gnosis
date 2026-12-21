// Scheduled cross-database data-integrity checks (Phase 5 PR 3).
//
// READ-ONLY and sanitized: every check returns only a fixed id, a
// pass/fail/error status, and a violation COUNT. No row data, user
// ids, emails, or content ever leave the query layer.
//
// Why the App checks run through an owner SECURITY DEFINER function
// (data_integrity_app_checks, migration 20261222000000) instead of
// direct runtime-role SELECTs: notes/bookmarks/highlights/
// user_reading_state/user_mfa/mfa_recovery_codes sit behind FORCE
// row-level security scoped to the app.user_id setting, so a
// context-free count as the runtime role would silently see zero
// rows and report a false pass. The definer function runs the fixed
// catalogue as its owner and fail-closed raises unless the owner
// effectively bypasses RLS (rolbypassrls or superuser), so a
// mis-provisioned owner yields check errors and alerts, never a
// silent pass. The runtime role keeps EXECUTE only; it cannot read
// other users' rows through this path — the function returns counts
// for a fixed catalogue and accepts only the Bible book-id catalogue
// (reference ids, validated integers) for the cross-database check.
//
// Bible/Commentary tables carry no per-user rows and no RLS, so
// those checks are direct read-only count queries on their pools.
// Pools may be one shared Pool when project URLs match; checks still
// run per project and report per project.
const db = require("../db/db");

const EXPECTED_BOOK_COUNT = 66;

// Fixed catalogue, in report order. App ids are produced by the
// definer function; the rest are computed here.
const APP_CHECK_IDS = [
    "app.orphan_notes",
    "app.orphan_bookmarks",
    "app.orphan_highlights",
    "app.orphan_reading_state",
    "app.orphan_sessions",
    "app.orphan_refresh_tokens",
    "app.duplicate_emails",
    "app.orphan_mfa",
];

const BIBLE_CHECKS = [
    {
        id: "bible.orphan_chapters",
        sql: `SELECT count(*)::int AS violations FROM bible_chapters c
              WHERE c.book_id IS NULL
                 OR NOT EXISTS (SELECT 1 FROM bible_books b WHERE b.id = c.book_id)`,
    },
    {
        id: "bible.orphan_verses",
        sql: `SELECT count(*)::int AS violations FROM bible_verses v
              WHERE v.chapter_id IS NULL
                 OR NOT EXISTS (SELECT 1 FROM bible_chapters c WHERE c.id = v.chapter_id)`,
    },
    {
        id: "bible.empty_chapters",
        sql: `SELECT count(*)::int AS violations FROM bible_chapters c
              WHERE NOT EXISTS (SELECT 1 FROM bible_verses v WHERE v.chapter_id = c.id)`,
    },
];

const COMMENTARY_CHECKS = [
    {
        // Entries whose commentary is missing, or whose commentary's
        // source is missing (commentaries.source_id -> sources.id).
        id: "commentary.orphan_entries",
        // A NULL commentaries.source_id is schema-legal (source-less
        // commentary), not corruption: count only entries whose
        // commentary is missing, or whose commentary names a source
        // that does not exist.
        sql: `SELECT count(*)::int AS violations FROM commentary_entries e
              WHERE e.commentary_id IS NULL
                 OR NOT EXISTS (
                        SELECT 1 FROM commentaries c
                        WHERE c.id = e.commentary_id)
                 OR EXISTS (
                        SELECT 1 FROM commentaries c
                        WHERE c.id = e.commentary_id
                          AND c.source_id IS NOT NULL
                          AND NOT EXISTS (
                                SELECT 1 FROM sources s
                                WHERE s.id = c.source_id))`,
    },
];

function toCheck(id, violations) {
    const count = Number(violations);
    if (!Number.isInteger(count) || count < 0) {
        return { id, status: "error", violations: 0 };
    }
    return { id, status: count === 0 ? "pass" : "fail", violations: count };
}

function errorCheck(id) {
    return { id, status: "error", violations: 0 };
}

async function countCheck(pool, { id, sql }) {
    try {
        const result = await pool.query(sql);
        return toCheck(id, result.rows[0] && result.rows[0].violations);
    } catch {
        return errorCheck(id);
    }
}

async function bookIds(pool) {
    const result = await pool.query("SELECT id FROM bible_books ORDER BY id");
    return result.rows.map(row => Number(row.id)).filter(Number.isInteger);
}

// Runs the full catalogue. Never throws for a single check failure:
// a query error marks that check "error" (overall not ok). Throws
// only on programmer error (missing pools).
async function runDataIntegrityChecks({
    appPool = db.appPool,
    biblePool = db.biblePool,
    commentaryPool = db.commentaryPool,
} = {}) {
    const checks = [];

    // Bible book catalogue first: the App definer function needs the
    // id set for cross.user_passage_books, and book_alignment needs
    // both projects' sets.
    let bibleBookIds = null;
    try {
        bibleBookIds = await bookIds(biblePool);
    } catch {
        bibleBookIds = null;
    }
    let commentaryBookIds = null;
    try {
        commentaryBookIds = await bookIds(commentaryPool);
    } catch {
        commentaryBookIds = null;
    }

    // App checks via the definer function (see header). If the Bible
    // catalogue could not be read, pass an empty set: the function
    // still runs the App-only checks, and cross.user_passage_books
    // is overridden to error below rather than reporting every
    // referenced book as a violation.
    const appResults = new Map();
    try {
        const result = await appPool.query(
            "SELECT check_id, violations FROM data_integrity_app_checks($1::integer[])",
            [bibleBookIds || []]
        );
        for (const row of result.rows) {
            appResults.set(row.check_id, row.violations);
        }
    } catch {
        // Every App check is marked error below.
    }
    for (const id of APP_CHECK_IDS) {
        checks.push(appResults.has(id)
            ? toCheck(id, appResults.get(id))
            : errorCheck(id));
    }

    for (const check of BIBLE_CHECKS) {
        checks.push(await countCheck(biblePool, check));
    }
    checks.push(bibleBookIds === null
        ? errorCheck("bible.book_count")
        : toCheck("bible.book_count", Math.abs(bibleBookIds.length - EXPECTED_BOOK_COUNT)));

    for (const check of COMMENTARY_CHECKS) {
        checks.push(await countCheck(commentaryPool, check));
    }
    checks.push(commentaryBookIds === null
        ? errorCheck("commentary.book_count")
        : toCheck("commentary.book_count",
            Math.abs(commentaryBookIds.length - EXPECTED_BOOK_COUNT)));

    if (bibleBookIds === null || commentaryBookIds === null) {
        checks.push(errorCheck("cross.book_alignment"));
    } else {
        const bibleSet = new Set(bibleBookIds);
        const commentarySet = new Set(commentaryBookIds);
        let differing = 0;
        for (const id of bibleSet) if (!commentarySet.has(id)) differing += 1;
        for (const id of commentarySet) if (!bibleSet.has(id)) differing += 1;
        checks.push(toCheck("cross.book_alignment", differing));
    }
    if (bibleBookIds === null || !appResults.has("cross.user_passage_books")) {
        checks.push(errorCheck("cross.user_passage_books"));
    } else {
        checks.push(toCheck("cross.user_passage_books",
            appResults.get("cross.user_passage_books")));
    }

    const checksFailed = checks.filter(check => check.status !== "pass").length;
    return {
        ok: checksFailed === 0,
        checks,
        checksTotal: checks.length,
        checksFailed,
    };
}

module.exports = {
    runDataIntegrityChecks,
    APP_CHECK_IDS,
    BIBLE_CHECKS,
    COMMENTARY_CHECKS,
    EXPECTED_BOOK_COUNT,
};
