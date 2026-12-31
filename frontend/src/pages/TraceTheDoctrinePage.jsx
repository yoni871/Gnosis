import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Search, X } from "lucide-react";
import LandingFooter from "../components/LandingFooter";
import LandingHeader from "../components/LandingHeader";
import Seo from "../components/Seo";
import { DOCTRINE_DIRECTORY, searchDoctrines } from "../data/doctrineSearch";
import useDoctrineReveal from "../hooks/useDoctrineReveal";
import { doctrineIndexDescription, doctrineIndexTitle, pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "./TraceTheDoctrinePage.css";

// Trace the Doctrine homepage: the full registry with a search over it.
// A doctrine with a study workspace (status "preview") is one whole-card
// link to /trace-the-doctrine/<id>; a planned doctrine carries a Coming
// Soon state and no link, so no card implies a study that does not exist.

const AVAILABLE = DOCTRINE_DIRECTORY.filter((doctrine) => doctrine.status === "preview").length;

// The hero's "Path of Doctrine": the order every study follows.
const PATH = [
    { numeral: "I", title: "Scripture", text: "The biblical text, read in its own context." },
    { numeral: "II", title: "Interpretation", text: "How Christians have explained what it teaches." },
    { numeral: "III", title: "History", text: "Councils, controversies, and confessions across the centuries." },
];

export default function TraceTheDoctrinePage() {
    const pageRef = useRef(null);
    const searchRef = useRef(null);
    const [query, setQuery] = useState("");
    const results = useMemo(() => searchDoctrines(query), [query]);
    const searching = query.trim().length > 0;
    // The button that clears the search disappears with it, so focus
    // returns to the field instead of being lost.
    const clearSearch = () => {
        setQuery("");
        searchRef.current?.focus();
    };
    useDoctrineReveal(pageRef);

    return (
        <div className="public-page doctrine-home" ref={pageRef}>
            <Seo title={doctrineIndexTitle()} description={doctrineIndexDescription()} canonical={pageUrl("/trace-the-doctrine")} />
            <LandingHeader hero solid />
            <main id="landing-main" tabIndex={-1}>
                <section className="doctrine-hero" aria-labelledby="doctrine-hero-heading">
                    <div className="doctrine-hero-inner">
                        <div className="doctrine-hero-copy">
                            <h1 id="doctrine-hero-heading">Trace the <em>Doctrine</em></h1>
                            <p className="doctrine-hero-sub">From Scripture, through centuries of Christian thought.</p>
                            <p className="doctrine-hero-lede">Explore how Christian doctrines have been understood, explained, and debated throughout church history, with Scripture at the center.</p>
                        </div>
                        <aside className="doctrine-path" aria-labelledby="doctrine-path-heading">
                            <h2 id="doctrine-path-heading" className="doctrine-path-title">The Path of Doctrine</h2>
                            <ol className="doctrine-path-steps">
                                {PATH.map((step) => (
                                    <li key={step.title} className="doctrine-path-step">
                                        <span className="doctrine-path-numeral" aria-hidden="true">{step.numeral}</span>
                                        <div>
                                            <h3>{step.title}</h3>
                                            <p>{step.text}</p>
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        </aside>
                    </div>
                </section>

                <section id="doctrines" className="doctrine-directory" aria-labelledby="doctrine-directory-heading">
                    {/* Only this short block fades in. The list below is many screens
                        tall on a phone and full of links, so it is never hidden. */}
                    <div data-doctrine-reveal>
                        <div className="doctrine-directory-head">
                            <h2 id="doctrine-directory-heading" className="doctrine-eyebrow doctrine-directory-label">Explore Doctrines</h2>
                            <form className="doctrine-search" role="search" onSubmit={(event) => event.preventDefault()}>
                                <Search size={17} aria-hidden="true" />
                                <input
                                    ref={searchRef}
                                    id="doctrine-search-input"
                                    type="search"
                                    aria-label="Search doctrines"
                                    aria-describedby="doctrine-search-note"
                                    value={query}
                                    onChange={(event) => setQuery(event.target.value)}
                                    placeholder="Search doctrines…"
                                    autoComplete="off"
                                />
                                {query && (
                                    <button type="button" className="doctrine-search-clear" onClick={clearSearch} aria-label="Clear search">
                                        <X size={16} aria-hidden="true" />
                                    </button>
                                )}
                            </form>
                        </div>
                        <p id="doctrine-search-note" className="doctrine-search-note" aria-live="polite">
                            {searching
                                ? results.length === 0
                                    ? `No doctrines match “${query.trim()}”.`
                                    : `Showing ${results.length} of ${DOCTRINE_DIRECTORY.length} doctrines.`
                                : `${DOCTRINE_DIRECTORY.length} doctrines, ${AVAILABLE} with a study to explore now.`}
                        </p>
                    </div>
                    {results.length === 0 ? (
                        <div className="doctrine-empty">
                            <p>Try a different word, or browse the full list.</p>
                            <button type="button" onClick={clearSearch}>Show all doctrines</button>
                        </div>
                    ) : (
                        <ul className="doctrine-grid">
                            {results.map((doctrine) => {
                                const preview = doctrine.status === "preview";
                                const body = (
                                    <>
                                        <div className="doctrine-card-top">
                                            <span className="doctrine-card-numeral" aria-hidden="true">{doctrine.numeral}</span>
                                            {!preview && <span className="doctrine-pill">Coming Soon</span>}
                                        </div>
                                        <h3>{doctrine.title}</h3>
                                        <p>{doctrine.description}</p>
                                        {preview && (
                                            <p className="doctrine-card-cta">Begin Exploring <span aria-hidden="true">→</span></p>
                                        )}
                                    </>
                                );
                                return (
                                    <li key={doctrine.id}>
                                        {preview ? (
                                            <Link className="doctrine-card doctrine-card--link" to={`/trace-the-doctrine/${doctrine.id}`}>
                                                {body}
                                            </Link>
                                        ) : (
                                            <article className="doctrine-card">{body}</article>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
