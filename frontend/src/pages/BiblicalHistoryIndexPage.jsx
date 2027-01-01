import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import LandingFooter from "../components/LandingFooter";
import LandingHeader from "../components/LandingHeader";
import HistoryBookSelector from "../components/History/HistoryBookSelector";
import Seo from "../components/Seo";
import useHistoryHomeMotion from "../hooks/useHistoryHomeMotion";
import { listBooks } from "../services/historyService";
import { historyIndexDescription, historyIndexTitle, pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "../components/History/History.css";

export default function BiblicalHistoryIndexPage() {
    const pageRef = useRef(null);
    const browseButtonRef = useRef(null);
    const location = useLocation();
    // Panel-close return: the study page navigates here with the book
    // whose event was just open in location state, so focus can return
    // to that book's entry in the directory instead of falling to BODY
    // — the #161 focus return, restored at the index level now that
    // the book page is retired. The id is validated against the book
    // list, so only a real book opens the drawer and takes focus; an
    // unknown id falls back to the directory heading, and an ordinary
    // visit (no state) focuses nothing.
    const focusBookId = typeof location.state?.focusBook === "string" ? location.state.focusBook : null;
    const focusBook = focusBookId ? listBooks().find((book) => book.id === focusBookId) ?? null : null;
    const [booksOpen, setBooksOpen] = useState(Boolean(focusBook));
    const focusReturnedRef = useRef(false);
    useHistoryHomeMotion(pageRef);

    useEffect(() => {
        if (!focusBookId || focusReturnedRef.current) return;
        focusReturnedRef.current = true;
        // The drawer is open for this arrival, so the book's entry is
        // in the DOM (on the book's testament tab). Focus it without
        // scrolling: the hash scroll already landed the section, and
        // focusing must not move it. No entry (unknown id) falls back
        // to the directory heading, which carries tabIndex -1 for this.
        // The id is re-validated against the book list here, so the
        // selector only ever runs with a real book slug.
        const book = listBooks().find((entry) => entry.id === focusBookId) ?? null;
        const target = book
            ? document.querySelector(`[data-history-book="${book.id}"]`)
            : null;
        if (target instanceof HTMLElement) {
            target.focus({ preventScroll: true });
            return;
        }
        document.getElementById("history-books-heading")?.focus({ preventScroll: true });
    }, [focusBookId]);

    const closeBooks = () => {
        setBooksOpen(false);
        browseButtonRef.current?.focus();
    };

    return (
        <div className="public-page history-home" ref={pageRef}>
            <Seo title={historyIndexTitle()} description={historyIndexDescription()} canonical={pageUrl("/biblical-history")} />
            <LandingHeader hero />
            <main id="landing-main" tabIndex={-1}>
                <section className="history-hero" aria-labelledby="history-hero-heading">
                    <div className="history-hero-inner">
                        <div className="history-hero-copy">
                            <p className="history-home-eyebrow">Biblical History · Gnosis</p>
                            <h1 id="history-hero-heading"><span>Discover the History</span>{" "}<span>Behind Scripture.</span></h1>
                            <p className="history-hero-lede">Explore the people, events, cultures, and historical settings of the Bible—and see how they connect across Scripture.</p>
                        </div>
                        <div className="history-hero-archive" aria-hidden="true">
                            <p className="history-archive-kicker">A chronicle of</p>
                            <p className="history-archive-title">The Biblical World</p>
                            <div className="history-archive-rule" />
                            <ol>
                                <li><span>01</span><b>Creation</b></li><li><span>02</span><b>Patriarchs</b></li>
                                <li><span>03</span><b>Exodus</b></li><li><span>04</span><b>Kingdom</b></li>
                            </ol>
                            <p className="history-archive-mark">Scripture · Context · Connection</p>
                        </div>
                    </div>
                    <p className="history-hero-scroll" aria-hidden="true"><span /> Scroll to enter the story</p>
                </section>

                <section id="history-books" className="history-scripture" aria-labelledby="history-books-heading">
                    <header data-history-reveal>
                        <p className="history-home-eyebrow">The complete collection</p>
                        <div className="history-scripture-heading-row">
                            <h2 id="history-books-heading" tabIndex={-1}>Explore by Scripture</h2>
                            <button
                                ref={browseButtonRef}
                                type="button"
                                className="history-browse-books"
                                aria-expanded={booksOpen}
                                aria-controls="history-book-drawer"
                                onClick={() => (booksOpen ? closeBooks() : setBooksOpen(true))}
                                onKeyDown={(event) => {
                                    if (event.key === "Escape" && booksOpen) {
                                        event.preventDefault();
                                        closeBooks();
                                    }
                                }}
                            >
                                {booksOpen ? "Close Books" : "Browse Books"}
                                <span aria-hidden="true">{booksOpen ? "↑" : "↓"}</span>
                            </button>
                        </div>
                    </header>
                    <div data-history-books-reveal>
                        <HistoryBookSelector open={booksOpen} onClose={closeBooks} initialTestament={focusBook?.testament ?? "OT"} />
                    </div>
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
