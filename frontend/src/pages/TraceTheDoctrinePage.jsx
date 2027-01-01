import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Search, X } from "lucide-react";
import LandingFooter from "../components/LandingFooter";
import LandingHeader from "../components/LandingHeader";
import Seo from "../components/Seo";
import { DOCTRINE_DIRECTORY, searchDoctrines } from "../data/doctrineSearch";
import { STUDY_DOCTRINE_IDS } from "../data/doctrines";
import useDoctrineReveal from "../hooks/useDoctrineReveal";
import { doctrineIndexDescription, doctrineIndexTitle, pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "./TraceTheDoctrinePage.css";

// Trace the Doctrine homepage: search over the published studies only.
// The directory is derived from the registry entries that have a valid
// study route (STUDY_DOCTRINE_IDS), so every card links to a study that
// exists and planned doctrines never appear. By default only the
// featured studies show, side by side; the rest appear through search.

const PUBLISHED_IDS = new Set(STUDY_DOCTRINE_IDS);
const PUBLISHED = DOCTRINE_DIRECTORY.filter((doctrine) => PUBLISHED_IDS.has(doctrine.id));
const FEATURED = PUBLISHED.filter((doctrine) => doctrine.featured);

function DoctrineCard({ doctrine, featured = false }) {
    return (
        <li>
            <Link
                className={`doctrine-card doctrine-card--link${featured ? " doctrine-card--featured" : ""}`}
                to={`/trace-the-doctrine/${doctrine.id}`}
            >
                <h3>{doctrine.title}</h3>
                <p className="doctrine-card-description">{doctrine.description}</p>
                <p className="doctrine-card-cta">Begin Exploring <span aria-hidden="true">→</span></p>
            </Link>
        </li>
    );
}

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
    const results = useMemo(
        () => searchDoctrines(query).filter((doctrine) => PUBLISHED_IDS.has(doctrine.id)),
        [query],
    );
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
                            <div className="doctrine-directory-copy">
                                <h2 id="doctrine-directory-heading" className="doctrine-eyebrow doctrine-directory-label">Explore Doctrines</h2>
                                <p id="doctrine-search-note" className="doctrine-search-note" aria-live="polite">
                                    {searching
                                        ? results.length === 0
                                            ? `No doctrines match “${query.trim()}”.`
                                            : `Showing ${results.length} of ${PUBLISHED.length} doctrines.`
                                        : `${PUBLISHED.length} doctrines to explore now.`}
                                </p>
                            </div>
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
                    </div>
                    {results.length === 0 ? (
                        <div className="doctrine-empty">
                            <p>Try a different word, or return to the featured doctrines.</p>
                            <button type="button" onClick={clearSearch}>Show featured doctrines</button>
                        </div>
                    ) : (
                        searching ? (
                            <ul className="doctrine-grid">
                                {results.map((doctrine) => (
                                    <DoctrineCard key={doctrine.id} doctrine={doctrine} />
                                ))}
                            </ul>
                        ) : (
                            <ul className="doctrine-featured">
                                {FEATURED.map((doctrine) => (
                                    <DoctrineCard key={doctrine.id} doctrine={doctrine} featured />
                                ))}
                            </ul>
                        )
                    )}
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
