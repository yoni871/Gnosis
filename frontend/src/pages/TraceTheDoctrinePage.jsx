import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import LandingHeader from "../components/LandingHeader";
import Seo from "../components/Seo";
import { DOCTRINES } from "../data/doctrines";
import { doctrineIndexDescription, doctrineIndexTitle, pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "./TraceTheDoctrinePage.css";

// Trace the Doctrine homepage. The Trinity study workspace exists
// as a preview (route /trace-the-doctrine/trinity): its directory card
// is the one interactive card and links straight to it. The other five
// categories are still planned only — each carries a Coming Soon state
// and stays non-interactive, so no card implies a published study.

const ERAS = ["Scripture", "Early Church", "Councils", "Reformation", "Today"];

function useReveal(rootRef) {
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        const targets = root.querySelectorAll("[data-doctrine-reveal]");
        if (!("IntersectionObserver" in window)) {
            // No observer (old browser, tests): content stays visible.
            targets.forEach((el) => el.classList.add("is-visible"));
            return undefined;
        }
        root.classList.add("doctrine-reveal-ready");
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        entry.target.classList.add("is-visible");
                        observer.unobserve(entry.target);
                    }
                }
            },
            { rootMargin: "0px 0px -8% 0px", threshold: 0.1 },
        );
        root.querySelectorAll("[data-doctrine-reveal]").forEach((el) => observer.observe(el));
        return () => { observer.disconnect(); root.classList.remove("doctrine-reveal-ready"); };
    }, [rootRef]);
}

export default function TraceTheDoctrinePage() {
    const pageRef = useRef(null);
    useReveal(pageRef);

    return (
        <div className="public-page doctrine-home" ref={pageRef}>
            <Seo title={doctrineIndexTitle()} description={doctrineIndexDescription()} canonical={pageUrl("/trace-the-doctrine")} />
            <LandingHeader hero solid />
            <main id="landing-main" tabIndex={-1}>
                <section className="doctrine-hero" aria-labelledby="doctrine-hero-heading">
                    <div className="doctrine-hero-inner">
                        <p className="doctrine-eyebrow"><span aria-hidden="true">—</span> Gnosis · Theology Through History <span aria-hidden="true">—</span></p>
                        <h1 id="doctrine-hero-heading">Trace the <em>Doctrine</em></h1>
                        <p className="doctrine-hero-sub">From Scripture, through centuries of Christian thought.</p>
                        <p className="doctrine-hero-lede">Explore how Christian doctrines have been understood, explained, and debated throughout church history — beginning with the biblical text.</p>
                        <ol className="doctrine-thread" aria-label="The thread this page will follow, from Scripture to today">
                            {ERAS.map((era, index) => (
                                <li key={era}>
                                    <span className="doctrine-thread-dot" aria-hidden="true" />
                                    <span className="doctrine-thread-era">{era}</span>
                                    {index < ERAS.length - 1 && <span className="doctrine-thread-line" aria-hidden="true" />}
                                </li>
                            ))}
                        </ol>
                    </div>
                </section>

                <section id="doctrines" className="doctrine-directory" aria-labelledby="doctrine-directory-heading" data-doctrine-reveal>
                    <header className="doctrine-directory-head">
                        <p className="doctrine-eyebrow">Explore Doctrines</p>
                        <h2 id="doctrine-directory-heading">Six Doctrines, One Thread</h2>
                        <p>Planned categories for future studies. Each will trace its doctrine from the biblical text through centuries of Christian thought — none is published yet.</p>
                    </header>
                    <ul className="doctrine-grid">
                        {DOCTRINES.map((doctrine) => {
                            const preview = doctrine.id === "trinity";
                            const body = (
                                <>
                                    <div className="doctrine-card-top">
                                        <span className="doctrine-card-numeral" aria-hidden="true">{doctrine.numeral}</span>
                                        <span className="doctrine-pill">{preview ? "Preview" : "Coming Soon"}</span>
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
                                        <Link className="doctrine-card doctrine-card--link" to="/trace-the-doctrine/trinity">
                                            {body}
                                        </Link>
                                    ) : (
                                        <article className="doctrine-card">{body}</article>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            </main>
        </div>
    );
}
