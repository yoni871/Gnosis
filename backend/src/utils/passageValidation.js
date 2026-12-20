// Shared server-side Bible passage validation (Phase 4 PR 2).
//
// notes, bookmarks and reading state keep book_id as a plain integer:
// no foreign key crosses the project boundary (bible_books,
// bible_chapters and bible_verses live in the Bible project), so every
// writer validates the full reference against the Bible pool before
// inserting or updating. A reference is valid only when the book
// exists, every coordinate is a positive integer that fits the
// integer columns, the range is not reversed, and the start/end
// chapter+verse actually exist in the stored Bible text.
const { biblePool } = require("../db/db");

// Coordinates are stored in PostgreSQL INTEGER columns; anything
// larger would fail at insert time with a database error instead of
// a controlled 400, so it is malformed input here.
const MAX_COORDINATE = 2147483647;

function isPositiveInteger(value) {
    return Number.isInteger(value) && value > 0 && value <= MAX_COORDINATE;
}

function isValidPassageRange(startChapter, startVerse, endChapter, endVerse) {
    if (![startChapter, startVerse, endChapter, endVerse].every(isPositiveInteger)) {
        return false;
    }
    return endChapter > startChapter ||
        (endChapter === startChapter && endVerse >= startVerse);
}

// One Bible-pool round trip answering both questions the writers
// need, preserving their distinct error messages: does the book
// exist at all, and do all requested points exist inside it? A
// point with verse === null asks only that the chapter exists (a
// reading position may omit the verse). Duplicate points (a
// single-verse range) are counted once.
// `queryable` lets a caller that already holds a transaction client
// on the same pool run the check on that client instead of borrowing
// a second connection from a shared pool (see notes PATCH).
async function checkPassagePoints(bookId, points, queryable = biblePool) {
    const unique = [...new Map(
        points.map((point) => [`${point.chapter}:${point.verse}`, point])
    ).values()];
    const result = await queryable.query(
        `/* passage_validation */
         SELECT
             EXISTS (SELECT 1 FROM bible_books WHERE id = $1) AS book_exists,
             COUNT(DISTINCT selected.chapter::text || ':' ||
                 COALESCE(selected.verse::text, ''))::int AS matched
         FROM jsonb_to_recordset($2::jsonb)
             AS selected(chapter integer, verse integer)
         JOIN bible_chapters c
             ON c.book_id = $1
             AND c.chapter_number = selected.chapter
         LEFT JOIN bible_verses v
             ON v.chapter_id = c.id
             AND v.verse_number = selected.verse
         WHERE selected.verse IS NULL OR v.id IS NOT NULL`,
        [bookId, JSON.stringify(unique)]
    );
    const row = result.rows[0] || {};
    return {
        bookExists: row.book_exists === true,
        pointsExist: Number(row.matched) === unique.length,
    };
}

// Full range check for notes/bookmarks. Returns "ok",
// "unknown-book", or "invalid-passage"; shape failures (malformed or
// reversed coordinates) never reach the database.
async function validatePassageRange(bookId, startChapter, startVerse, endChapter, endVerse, queryable) {
    if (!isPositiveInteger(bookId) ||
        !isValidPassageRange(startChapter, startVerse, endChapter, endVerse)) {
        return "invalid-passage";
    }
    const { bookExists, pointsExist } = await checkPassagePoints(bookId, [
        { chapter: startChapter, verse: startVerse },
        { chapter: endChapter, verse: endVerse },
    ], queryable);
    if (!bookExists) return "unknown-book";
    return pointsExist ? "ok" : "invalid-passage";
}

// Single-position check for reading state. `verse` may be
// null/undefined, in which case only the chapter must exist.
async function validateReadingPosition(bookId, chapter, verse) {
    if (!isPositiveInteger(bookId) || !isPositiveInteger(chapter) ||
        (verse !== undefined && verse !== null && !isPositiveInteger(verse))) {
        return "invalid-passage";
    }
    const { bookExists, pointsExist } = await checkPassagePoints(bookId, [
        { chapter, verse: verse ?? null },
    ]);
    if (!bookExists) return "unknown-book";
    return pointsExist ? "ok" : "invalid-passage";
}

module.exports = {
    isPositiveInteger,
    isValidPassageRange,
    validatePassageRange,
    validateReadingPosition,
};
