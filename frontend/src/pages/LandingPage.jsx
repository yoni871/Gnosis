import { useRef } from "react";
import useLandingMotion from "../hooks/useLandingMotion";
import useReadingState from "../hooks/useReadingState";
import { readingStateLabel, readingStateUrl } from "../utils/readingState";
import { Link } from "react-router-dom";

import Seo from "../components/Seo";
import LandingHeader from "../components/LandingHeader";
import LandingFooter from "../components/LandingFooter";
import LandingStudyShowcase from "../components/LandingStudyShowcase";
import LandingWhyGnosis from "../components/LandingWhyGnosis";
import ShowcaseScrollLink from "../components/ShowcaseScrollLink";
import ArchitecturalBackdrop from "../components/ArchitecturalBackdrop";
import {
    LANDING_TITLE,
    LANDING_DESCRIPTION,
    getSiteUrl,
    pageUrl,
} from "../utils/seo";
import "./LandingPage.css";
import "./LandingHero.css";

// Public landing page for "/". The study reader stays at
// /bible/:book/:chapter; this page only links to it, never replaces
// it. Copy, palette, and sections follow the approved landing design:
// warm sandstone, cream, burgundy, deep charcoal, literary serif
// headings, clean sans-serif body.
//
// The CSS parchment scene is visible; the image asset remains available for
// social previews through the page metadata.
// Headings, actions, and navigation remain semantic HTML below.

const HERO_ALT =
    "A laptop and a phone showing the Gnosis Bible study app, resting on desert sand at sunset";

export default function LandingPage() {
    const pageRef = useRef(null);
    useLandingMotion(pageRef);
    // A logged-in reader with a saved position gets a Continue button
    // in place of Start Exploring; everyone else sees the page as before.
    const { savedState } = useReadingState(null);
    const siteUrl = getSiteUrl();
    const canonical = pageUrl("/");
    const ogImage = `${siteUrl}/images/landing/sunset-hero-images/hero-1200.jpg`;
    // hero-1200.jpg is 1200x675; the dimensions travel with the
    // social image so scrapers need no extra fetch to lay it out.
    const ogImageWidth = 1200;
    const ogImageHeight = 675;

    return (
        <div className="public-page landing-page" ref={pageRef}>
            <Seo
                title={LANDING_TITLE}
                description={LANDING_DESCRIPTION}
                canonical={canonical}
                ogType="website"
                ogImage={ogImage}
                ogImageWidth={ogImageWidth}
                ogImageHeight={ogImageHeight}
                ogImageAlt={HERO_ALT}
                twitterCard="summary_large_image"
                jsonLd={{
                    "@context": "https://schema.org",
                    "@type": "WebSite",
                    name: "Gnosis",
                    url: `${siteUrl}/`,
                    description: LANDING_DESCRIPTION,
                    inLanguage: "en",
                }}
            />

            <LandingHeader hero showExploreAction />
            <main id="landing-main" tabIndex={-1}>
                <div className="landing-hero-shell">
                    <div className="landing-hero-media">
                    </div>
                    <section className="landing-hero" aria-labelledby="landing-hero-heading">
                        <div className="landing-hero-copy">
                            <p className="public-eyebrow">SCRIPTURE · THEOLOGY · HISTORY</p>
                            <h1 id="landing-hero-heading">
                                <span>Study Scripture.</span>{" "}
                                <span><em>Understand it deeply.</em></span>
                            </h1>
                            <p>
                                Explore the depth of God's Word through biblical history,
                                theological study, and centuries of Christian commentary.
                            </p>
                            <div className="landing-hero-ctas">
                                {savedState ? (
                                    <Link
                                        to={readingStateUrl(savedState)}
                                        className="landing-btn landing-btn-primary landing-btn-large landing-continue"
                                        aria-labelledby="landing-continue-label"
                                        aria-describedby="landing-reading-location"
                                    >
                                        <span id="landing-continue-label" className="landing-continue-title">Continue Reading →</span>
                                        <span id="landing-reading-location" className="landing-continue-subtitle">
                                            <span className="landing-continue-location">{readingStateLabel(savedState)}</span>
                                        </span>
                                    </Link>
                                ) : (
                                    <ShowcaseScrollLink
                                        className="landing-btn landing-btn-primary landing-btn-large"
                                    >
                                        Explore Scripture ↗
                                    </ShowcaseScrollLink>
                                )}
                            </div>
                        </div>
                        <p className="landing-hero-invitation">AN INVITATION TO DEEPER STUDY ↓</p>
                    </section>
                </div>
                <ArchitecturalBackdrop />
                <LandingStudyShowcase />
                <LandingWhyGnosis />
            </main>

            <LandingFooter />
        </div>
    );
}
