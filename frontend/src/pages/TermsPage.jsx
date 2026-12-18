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
                <p>Effective date: Pending owner approval and qualified legal review.</p>
                <p>
                    Gnosis is individually operated and brings Bible text, classic commentary, and your own study tools together.
                    These proposed terms explain how the service may be used. The separate{" "}
                    <Link to="/privacy">Privacy Policy</Link> explains how account and study data is handled.
                </p>

                <section aria-labelledby="terms-account">
                    <h2 id="terms-account">Your account</h2>
                    <p>
                        People of all ages can read public study material without an account. Registration
                        will be limited to people age 13 or older. An account lets you save
                        notes, bookmarks, highlights, and a reading position. Use an email address you
                        control, keep your sign-in methods secure, and do not use someone else&apos;s account.
                        Tell us through the contact route below if you believe your account has been used
                        without permission.
                    </p>
                    <p>
                        At public registration launch, registration will require explicit acceptance of
                        the effective Terms. Gnosis will record the accepted version and time. This
                        acceptance step is not active yet.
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
                    <p>
                        If these rules are broken, we may take proportionate steps to protect the service
                        and its users, including restricting account access. We will give notice when
                        reasonably possible, considering security and legal needs.
                    </p>
                </section>

                <section aria-labelledby="terms-content">
                    <h2 id="terms-content">Your study content</h2>
                    <p>
                        You retain ownership of your notes and other original study content you create.
                        You give Gnosis limited permission to store, process, back up, and display that
                        content as needed to operate and secure your account and the service.
                        We do not use notes for advertising or AI training, and do not publicly share them.
                        You can remove individual study items or delete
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

                <section aria-labelledby="terms-changes">
                    <h2 id="terms-changes">When these terms apply and change</h2>
                    <p>
                        These Terms will take effect at public registration launch; the effective date is
                        pending. We generally will give at least 30 days&apos; notice before material changes.
                        Urgent security or legal changes may take effect sooner, with notice when reasonably
                        possible.
                    </p>
                </section>

                <section aria-labelledby="terms-law">
                    <h2 id="terms-law">Legal framework</h2>
                    <p>
                        Texas law is the proposed governing framework, subject to legal review. These draft
                        Terms do not require arbitration. Gnosis is individually operated; the operator&apos;s
                        legal identification, any legally required public address, and provisions on
                        warranties, liability, and disputes remain subject to qualified legal review.
                    </p>
                </section>

                <section aria-labelledby="terms-ending">
                    <h2 id="terms-ending">Ending your use</h2>
                    <p>
                        You may delete your account in <Link to="/settings">Settings</Link>. We may
                        restrict access as described above to address misuse, protect the service or other users,
                        or comply with law. The Privacy Policy describes how account deletion affects
                        stored data.
                    </p>
                </section>

                <section aria-labelledby="terms-contact">
                    <h2 id="terms-contact">Questions</h2>
                    <p>
                        Contact Gnosis about these draft Terms, legal notices, privacy, or support at{" "}
                        <a href="mailto:studygnosis.general@gmail.com">studygnosis.general@gmail.com</a>.
                    </p>
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
