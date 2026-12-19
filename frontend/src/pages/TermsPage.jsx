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
                <p>Effective date and version: Pending documented risk review and owner approval.</p>
                <p>
                    Gnosis is an individually operated service based in Texas, United States.
                    References to Gnosis, we, us, and our mean its operator. These proposed Terms
                    govern registered accounts and features that expressly ask for acceptance.
                    Public Bible reading is available without an account. The separate{" "}
                    <Link to="/privacy">Privacy Policy</Link> explains how account and study data is handled.
                </p>

                <section aria-labelledby="terms-account">
                    <h2 id="terms-account">Your account</h2>
                    <p>
                        People of all ages can read public study material without an account. Registration
                        will open in phases by country and age: United States age 13 or older;
                        European Union/EEA and United Kingdom age 16 or older; Brazil and India
                        age 18 or older. Registration from other countries will not be available
                        until those countries are assessed. If you do not meet the minimum age
                        for your country, do not create an account or submit information through
                        registration. Declare your true country of residence; do not use a VPN,
                        proxy, or false declaration to evade these limits, and tell us if you
                        permanently move to another country so your account can be updated. An account lets you save
                        notes, bookmarks, highlights, and a reading position. Use an email address you
                        control, keep your sign-in methods secure, and do not use someone else&apos;s account.
                        Tell us through the contact route below if you believe your account has been used
                        without permission.
                    </p>
                    <p>
                        At public registration launch, registration will require explicit acceptance of
                        the effective Terms. Gnosis will record the accepted version and time. This
                        acceptance step is not active yet. After an account is deleted, Gnosis retains
                        minimal pseudonymous evidence of that acceptance — the accepted version and
                        time, with no name, email address, IP address, or study content — for four
                        years, then deletes it automatically unless a narrowly scoped legal hold
                        requires keeping a specific record longer. The Privacy Policy explains this
                        retention.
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
                        content solely as reasonably needed to provide, maintain, secure, and recover
                        your account and the service. This permission ends when the content is deleted
                        from active systems, except for temporary backup copies described in the Privacy Policy.
                        We do not sell your private study content, use it for targeted advertising or
                        AI training, or intentionally make it public.
                        If your account is in a country where separate explicit consent is
                        required before private notes can be stored (currently the European
                        Union/EEA, United Kingdom, Brazil, and India), notes stay off until
                        you give that consent, and you can withdraw it at any time in
                        Settings, choosing whether existing notes are kept or deleted.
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
                        Publisher notices, attribution, and links displayed with that material remain applicable.
                    </p>
                </section>

                <section aria-labelledby="terms-availability">
                    <h2 id="terms-availability">Availability and changes</h2>
                    <p>
                        Gnosis may be unavailable during maintenance, outages, or provider interruptions.
                        Features and available translations may change. We do not promise uninterrupted
                        access. Keep a copy of study material that you need outside the service.
                        To the extent permitted by applicable law, Gnosis is provided without warranties
                        beyond those expressly stated here. This does not exclude a warranty or consumer
                        remedy that applicable law does not permit us to exclude.
                    </p>
                    <p>
                        To the extent permitted by applicable law, Gnosis is not liable for indirect,
                        incidental, special, or consequential losses arising solely from use or unavailability
                        of the service. This does not limit liability that applicable law prohibits us
                        from limiting. This proposed provision remains subject to risk review and owner approval.
                    </p>
                </section>

                <section aria-labelledby="terms-changes">
                    <h2 id="terms-changes">When these terms apply and change</h2>
                    <p>
                        These Terms will take effect at public registration launch; the effective date is
                        pending. We generally will give at least 30 days&apos; notice before material changes.
                        We propose to give that notice on the website and by email to registered users.
                        Urgent security or legal changes may take effect sooner, with notice when reasonably
                        possible. If applicable law requires renewed acceptance, we will obtain it before
                        applying the change as required. The notice process is not yet operational.
                        When it operates, Gnosis will retain minimal evidence of each website and
                        email notice and its delivery for four years, without names, raw email
                        addresses, IP addresses, or study content, subject to the same narrowly
                        scoped legal holds described in the Privacy Policy.
                    </p>
                </section>

                <section aria-labelledby="terms-law">
                    <h2 id="terms-law">Legal framework</h2>
                    <p>
                        Texas law is the proposed governing framework, except where mandatory law applicable
                        to you provides otherwise. These draft Terms do not require arbitration. Nothing
                        here prevents either party from using a court or remedy that applicable law makes
                        available and does not permit these Terms to waive. Gnosis is the public name of
                        the service, and studygnosis.general@gmail.com is its public contact. Any legally
                        required operator identification remains pending review and, where required, is
                        provided through the applicable filing or process rather than published
                        unnecessarily.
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
