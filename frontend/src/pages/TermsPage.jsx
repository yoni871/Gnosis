import { Link } from "react-router-dom";
import LandingHeader from "../components/LandingHeader";
import LandingFooter from "../components/LandingFooter";
import Seo from "../components/Seo";
import { pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "./PrivacyPage.css";

// Draft for owner and legal review. Keep noindex until the open decisions
// in docs/TermsOfService_Review.md are resolved and the terms are approved.
export default function TermsPage() {
    return (
        <div className="public-page terms-page">
            <Seo title="Terms of Service | Gnosis"
                description="Proposed terms for using Gnosis, including accounts, study content, Bible translations, and service availability."
                canonical={pageUrl("/terms")}
                robots="noindex, nofollow" />
            <LandingHeader hero solid />
            <main id="landing-main" tabIndex={-1} className="privacy-layout">
                <h1>Terms of Service</h1>
                <p className="privacy-updated">Draft for review. These terms are not yet in effect.</p>
                <p>
                    Gnosis brings Bible text, classic commentary, and your own study tools together.
                    These proposed terms explain how the service may be used. The separate{" "}
                    <Link to="/privacy">Privacy Policy</Link> explains how account and study data is handled.
                </p>

                <section aria-labelledby="terms-account">
                    <h2 id="terms-account">Your account</h2>
                    <p>
                        You can read public study material without an account. An account lets you save
                        notes, bookmarks, highlights, and a reading position. Use an email address you
                        control, keep your sign-in methods secure, and do not use someone else&apos;s account.
                        Tell us through the contact route below if you believe your account has been used
                        without permission.
                    </p>
                </section>

                <section aria-labelledby="terms-use">
                    <h2 id="terms-use">Using Gnosis responsibly</h2>
                    <p>
                        Do not try to access another person&apos;s data, disrupt the service, evade its
                        technical limits, submit harmful code, or use it for unlawful activity. Only add
                        material to your notes that you have the right to use. These rules protect other
                        readers and the services that provide the Bible text.
                    </p>
                </section>

                <section aria-labelledby="terms-content">
                    <h2 id="terms-content">Your study content</h2>
                    <p>
                        Your notes remain yours. To provide the study features, Gnosis needs permission
                        to store and display the content you save to your account. Gnosis does not offer
                        a public note-sharing feature. You can remove individual study items or delete
                        your account in Settings; see the Privacy Policy for what deletion removes and
                        what may remain in security records or provider backups.
                    </p>
                </section>

                <section aria-labelledby="terms-translations">
                    <h2 id="terms-translations">Bible translations and other sources</h2>
                    <p>
                        Some Bible translations and commentary are supplied by third parties and may be
                        protected by copyright. The notice shown with a translation identifies its source
                        and any publisher link. Reading text through Gnosis does not give you ownership of
                        it or permission to republish it. Availability may depend on the publisher&apos;s
                        service and Gnosis&apos;s access to that content.
                    </p>
                </section>

                <section aria-labelledby="terms-availability">
                    <h2 id="terms-availability">Availability and changes</h2>
                    <p>
                        Gnosis may be unavailable during maintenance, outages, or provider interruptions.
                        Features and available translations may change. We do not promise uninterrupted
                        access. Keep a copy of study material that you need outside the service.
                    </p>
                </section>

                <section aria-labelledby="terms-ending">
                    <h2 id="terms-ending">Ending your use</h2>
                    <p>
                        You may delete your account in <Link to="/settings">Settings</Link>. We may
                        restrict access when needed to address misuse, protect the service or other users,
                        or comply with law. The Privacy Policy describes how account deletion affects
                        stored data.
                    </p>
                </section>

                <section aria-labelledby="terms-contact">
                    <h2 id="terms-contact">Questions</h2>
                    <p>
                        For now, the project contact route is the{" "}
                        <a href="https://github.com/yoni871/Gnosis">Gnosis GitHub repository</a>.
                        The operator will confirm a suitable contact for terms and legal notices before
                        these terms take effect.
                    </p>
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
