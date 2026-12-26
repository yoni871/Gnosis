// The Scripture column of the Doctrine workspace: the passage for the
// selected reference, read beside the historical interpretation.
//
// The passage is fetched with the reader's own passage loader
// (getBibleChapter, the same call the reader and the History Scripture
// companion use) in the selected translation — KJV by default — then
// trimmed to the passage's exact verse range. Whole chapters are never
// shown when only part of one is cited. The panel never changes the
// active interpretation: changing the translation re-fetches the same
// passage, and the full passage stays one click away via the reader
// link in the footer.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getBibleChapter } from "../../services/bibleService";
import { readerLinkFor } from "../../services/historyService";
import { scrollExpandedIntoView } from "./scrollExpandedIntoView";
import DoctrineTranslationPicker from "./DoctrineTranslationPicker";

function versesInRange(chapterVerses, chapter, ref) {
    if (Array.isArray(ref.segments) && ref.segments.length > 0) {
        return (chapterVerses ?? [])
            .map((verse) => ({ chapter, number: verse.verse_number ?? verse.verse, text: verse.text }))
            .filter((verse) => typeof verse.number === "number"
                && ref.segments.some((seg) => seg.chapter === chapter
                    && verse.number >= seg.verseStart && verse.number <= seg.verseEnd));
    }
    const picked = [];
    for (const verse of chapterVerses ?? []) {
        const number = verse.verse_number ?? verse.verse;
        if (typeof number !== "number") continue;
        const afterStart =
            chapter > ref.startChapter ||
            ref.startVerse === null ||
            ref.startVerse === undefined ||
            number >= ref.startVerse;
        const beforeEnd =
            chapter < ref.endChapter ||
            ref.endVerse === null ||
            ref.endVerse === undefined ||
            number <= ref.endVerse;
        if (afterStart && beforeEnd) {
            picked.push({ chapter, number, text: verse.text });
        }
    }
    return picked;
}

export default function DoctrineScripturePanel({
    passage,
    translation = "KJV",
    translations = [],
    onTranslationChange,
    focusHeadingSignal = 0,
    focusTranslationSignal = 0,
    children,
}) {
    const [verses, setVerses] = useState(null);
    const [error, setError] = useState("");
    const [isLoading, setIsLoading] = useState(true);
    const [retryKey, setRetryKey] = useState(0);
    const headingRef = useRef(null);
    const translationTriggerRef = useRef(null);
    // Mobile: the verse is a disclosure, closed by default. Desktop
    // (>=1024px, matching the CSS grid) always shows it open.
    const [verseOpen, setVerseOpen] = useState(false);
    const [isDesktop, setIsDesktop] = useState(() =>
        typeof window === "undefined" || !window.matchMedia
            ? true
            : window.matchMedia("(min-width: 1024px)").matches,
    );
    useEffect(() => {
        const query = window.matchMedia?.("(min-width: 1024px)");
        if (!query) return undefined;
        const onChange = (event) => setIsDesktop(event.matches);
        query.addEventListener?.("change", onChange);
        return () => query.removeEventListener?.("change", onChange);
    }, []);
    const expanded = isDesktop || verseOpen;
    const verseBodyRef = useRef(null);
    // Opening the mobile verse disclosure scrolls the verse into
    // view. Desktop always shows it open, so only the toggle counts.
    useEffect(() => {
        if (verseOpen) scrollExpandedIntoView(verseBodyRef.current);
    }, [verseOpen]);

    // Focus management: after a user-initiated passage change the
    // panel remounts (the workspace keys it by passage + translation)
    // and focus moves to the passage heading, so keyboard and
    // screen-reader users land on the new passage. The signal is 0
    // on the initial mount, so the page never steals focus on load.
    useEffect(() => {
        if (focusHeadingSignal > 0) headingRef.current?.focus();
    }, [focusHeadingSignal]);
    useEffect(() => {
        if (focusTranslationSignal > 0) translationTriggerRef.current?.focus();
    }, [focusTranslationSignal]);

    const readerLink = readerLinkFor(passage);
    const selectedTranslation = translations.find((item) => item.abbreviation === translation);
    const translationName =
        selectedTranslation?.name ??
        (translation === "KJV" ? "King James Version" : translation);

    useEffect(() => {
        if (!passage) return;
        let cancelled = false;
        // State resets live outside this effect: a new passage or
        // translation remounts the panel (the workspace keys it by
        // passage + translation) and a retry resets state in its click
        // handler, so this effect only fetches and reports the async
        // result — the same pattern as the History Scripture companion.
        const chapters = [];
        for (let chapter = passage.startChapter; chapter <= passage.endChapter; chapter += 1) {
            chapters.push(chapter);
        }
        Promise.all(
            chapters.map((chapter) => getBibleChapter(passage.book, chapter, translation)),
        )
            .then((results) => {
                if (cancelled) return;
                setVerses(results.flatMap((chapterVerses, index) => versesInRange(chapterVerses, chapters[index], passage)));
                setIsLoading(false);
            })
            .catch(() => {
                if (cancelled) return;
                setError("The passage could not be loaded.");
                setIsLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [passage, translation, retryKey]);

    return (
        <section className={`doctrine-scripture-panel${expanded ? " doctrine-scripture-panel--open" : ""}`} aria-label={`Scripture: ${passage.label}`}>
            <header className="doctrine-panel-header">
                <p className="doctrine-panel-eyebrow">Scripture</p>
                <div className="doctrine-scripture-title-row">
                    {/* tabIndex -1: the heading is a focus target after
                        a passage change, never a tab stop. */}
                    <h2 className="doctrine-panel-title" tabIndex={-1} ref={headingRef}>{passage.label}</h2>
                    <button
                        type="button"
                        className="doctrine-verse-toggle"
                        aria-expanded={expanded}
                        aria-controls="doctrine-verse-body"
                        onClick={() => setVerseOpen((open) => !open)}
                    >
                        <span>{expanded ? "Hide verse" : "Show verse"}</span>
                        <span className="doctrine-toggle-chevron" aria-hidden="true">▾</span>
                    </button>
                    <DoctrineTranslationPicker translation={translation} translations={translations}
                        onChange={onTranslationChange} triggerRef={translationTriggerRef} />
                </div>
            </header>
            <div
                id="doctrine-verse-body"
                className={`doctrine-verse-body${expanded ? " doctrine-verse-body--open" : ""}`}
                role="region"
                aria-label={`Verse text: ${passage.label}`}
                hidden={!expanded}
                ref={verseBodyRef}
            >
            <div className="doctrine-scripture-body">
                {isLoading && (
                    <p className="doctrine-scripture-status" role="status">Loading passage…</p>
                )}
                {error && (
                    <p className="doctrine-scripture-status" role="alert">
                        {error}{" "}
                        <button
                            type="button"
                            className="doctrine-scripture-retry"
                            onClick={() => {
                                setVerses(null);
                                setError("");
                                setIsLoading(true);
                                setRetryKey((key) => key + 1);
                            }}
                        >
                            Try again
                        </button>
                    </p>
                )}
                {!isLoading && !error && verses && verses.length === 0 && (
                    <p className="doctrine-scripture-status" role="status">
                        No verses were found for this passage.
                    </p>
                )}
                {!isLoading && !error && verses && verses.length > 0 && (
                    <div className="doctrine-scripture-verses">
                        {verses.map((verse) => (
                            <p key={`${verse.chapter}:${verse.number}`}>
                                <span className="doctrine-scripture-verse-number" aria-hidden="true">{verse.number}</span>
                                <span className="sr-only">Verse {verse.number}: </span>
                                {verse.text}
                            </p>
                        ))}
                    </div>
                )}
            </div>
            <footer className="doctrine-scripture-footer">
                {readerLink && (
                    <Link to={readerLink}>Open in the reader</Link>
                )}
                <span>{translationName}</span>
            </footer>
            </div>
            {/* Passage navigation (children) lives OUTSIDE the verse
                disclosure: on mobile the verse text is closed by
                default, but the verse/passage selector must always
                render so readers can enumerate and jump between the
                category's passages without first opening the verse. */}
            {children}
        </section>
    );
}
