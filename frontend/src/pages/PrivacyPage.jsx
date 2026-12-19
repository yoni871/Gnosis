import { Link } from "react-router-dom";
import LandingHeader from "../components/LandingHeader";
import LandingFooter from "../components/LandingFooter";
import Seo from "../components/Seo";
import { pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "./PrivacyPage.css";

// Public, indexable policy page. Every claim here must stay true to
// what the application actually does: no encryption-at-rest claims
// beyond what the hosting providers supply, no compliance
// certifications, no data practices that do not exist. If a practice
// changes, update this page in the same change.
export default function PrivacyPage() {
    return (
        <div className="public-page privacy-page">
            <Seo title="Privacy Policy | Gnosis"
                description="What Gnosis stores about your account and study, why, how long it is kept, and how to delete it."
                canonical={pageUrl("/privacy")} />
            <LandingHeader hero solid />
            <main id="landing-main" tabIndex={-1} className="privacy-layout">
                <h1>Privacy Policy</h1>
                <p className="privacy-updated">Last updated: December 18, 2026.</p>
                <p>Public registration is closed. This policy is under review for account launch.</p>
                <p>
                    Gnosis is a Bible study application. This policy explains what data Gnosis
                    collects, why, how long it is kept, and how you can delete it.
                </p>

                <section aria-labelledby="privacy-collect-heading">
                    <h2 id="privacy-collect-heading">What we collect</h2>
                    <ul>
                        <li>
                            <strong>Account information.</strong> Your first and last name, your
                            email address, and a one-way hash of your password. Your password
                            itself is never stored, and it cannot be recovered from the hash.
                        </li>
                        <li>
                            <strong>Your study data.</strong> The notes, bookmarks, highlights,
                            and reading position you create while signed in. Notes and other saved
                            study data may reveal your religious beliefs or interests. We use this data
                            to provide and secure your private study features. We do not sell private
                            study data, use it for targeted advertising or AI training, or intentionally
                            make it public.
                        </li>
                        <li>
                            <strong>Registration declarations.</strong> When registration is enabled,
                            you choose an age range and declare your country of residence before
                            entering account details. Registration opens in phases (United States
                            13+, European Union/EEA and United Kingdom 16+, Brazil and India 18+;
                            other countries are not yet available), and the stricter of your
                            connection country and declared residence applies. The application
                            does not request or store your birth date, precise location, or raw
                            IP address for this check, and your selected age range is not stored
                            on your user record. The eligibility outcome is recorded with your
                            account-linked Terms acceptance record and in the pseudonymous
                            acceptance evidence described under retention: policy version, the
                            country groups from your connection and declared residence and the
                            stricter group applied, age range, and outcome. You must also accept the Terms of Service. It stores the
                            accepted Terms version and a database-generated acceptance time linked to
                            your account, plus a pseudonymous acceptance-evidence record described under
                            retention below.
                        </li>
                        <li>
                            <strong>Sessions.</strong> When you sign in, Gnosis keeps a session
                            record and a secure, HttpOnly refresh cookie so you can stay signed in
                            for up to 7 days. The short-lived access token stays in application memory.
                        </li>
                        <li>
                            <strong>Account security.</strong> If you enable two-factor authentication,
                            Gnosis stores an encrypted authenticator secret and hashed recovery codes.
                            We also store security event types and times linked to an account, and a
                            one-way device key derived from sign-in network and browser information
                            to identify new-device sign-ins.
                        </li>
                        <li>
                            <strong>Rate limiting.</strong> Authentication attempts are recorded
                            using keyed hashes derived from network or account identifiers, rather
                            than storing the raw IP address or email address in that table.
                        </li>
                        <li>
                            <strong>Browser preferences.</strong> Your browser stores your theme and
                            adjustable study-panel width locally.
                        </li>
                        <li>
                            <strong>Licensed content cache.</strong> When you open a chapter in a
                            licensed translation (ESV, NIV, NLT, NKJV, or NASB 2020), the chapter
                            text is cached on the server for up to 30 days so repeat visits do
                            not count against the publisher&apos;s quota. The cache is per
                            chapter, not per account.
                        </li>
                    </ul>
                </section>

                <section aria-labelledby="privacy-not-collect-heading">
                    <h2 id="privacy-not-collect-heading">What we do not collect</h2>
                    <p>
                        The application code does not include an analytics or advertising SDK.
                        We do not use your study data for advertising. Hosting and other service
                        providers may process technical request data needed to deliver the service;
                        their operational logs and retention are not controlled by this codebase.
                    </p>
                </section>

                <section aria-labelledby="privacy-third-parties-heading">
                    <h2 id="privacy-third-parties-heading">Who else handles your data</h2>
                    <ul>
                        <li><strong>Hosting:</strong> Vercel serves the site and the API.</li>
                        <li><strong>Database:</strong> Neon stores the data listed above.</li>
                        <li>
                            <strong>Email:</strong> Resend sends verification, password-reset,
                            and account-security notification emails, including new-device alerts.
                        </li>
                        <li>
                            <strong>Password screening:</strong> on registration and password reset,
                            the server sends the first five characters of a SHA-1 password digest
                            to Have I Been Pwned&apos;s range API. The full password and full digest
                            are not sent to that service.
                        </li>
                        <li>
                            <strong>Licensed Bible content:</strong> chapter requests go to the
                            ESV API, API.Bible, or the NLT API when you open a licensed
                            translation. Those requests carry no account information.
                        </li>
                    </ul>
                </section>

                <section aria-labelledby="privacy-retention-heading">
                    <h2 id="privacy-retention-heading">How long we keep data</h2>
                    <ul>
                        <li>Sessions expire after 7 days. Email-verification links expire after 24 hours, password-reset links after 1 hour, and MFA login challenges after 10 minutes. Expiry does not by itself establish when their database rows are removed.</li>
                        <li>Your notes, bookmarks, highlights, and reading position are kept until you delete them or delete your account.</li>
                        <li>Rate-limit attempts are counted within windows of up to 60 minutes and are subject to a database sweep. Licensed chapter cache entries are refreshed or cleared after up to 30 days.</li>
                        <li>Security events record an event type, time, and account ID when known. The maximum is 12 months for every event, with a scheduled purge at 11 months. This retention system is active and verified in the Preview environment; Production activation and verification are separate and pending, and public registration remains closed.</li>
                        <li>Sensitive-data consent evidence is likewise pseudonymous: for accounts in the European Union/EEA, United Kingdom, Brazil, or India — and for pre-existing accounts with no recorded eligibility country group, whose notes stay off until consent is recorded — private notes require separate explicit consent before storage, withdrawable at any time in Settings with a choice to keep or delete existing notes. Each consent or withdrawal records only a random reference, country group, action, consent version, keep/delete choice, and time — no name, email address, IP address, or note content — kept while your account exists and for four years after account deletion under the same restricted access and narrow legal holds.</li>
                        <li>Terms-acceptance evidence is minimal and pseudonymous: the accepted Terms version, the acceptance time, and a random reference that is not your name, email address, IP address, or study content. It is kept while your account exists and for four years after account deletion, then deleted automatically. Legal-notice evidence — the policy version, whether notice was given on the website or by email, its delivery status, and the time — is kept for four years after the notice, then deleted automatically. Access to this evidence is restricted; it is not used for advertising or profiling. A narrowly scoped legal hold can keep a specific record longer when required for a legal matter; holds are time-limited and reviewed. This evidence system is implemented in the repository; hosted activation and verification are separate steps, and public registration remains closed.</li>
                        <li>The repository does not verify the retention periods for provider logs or backups.</li>
                    </ul>
                </section>

                <section aria-labelledby="privacy-deletion-heading">
                    <h2 id="privacy-deletion-heading">Deleting your account</h2>
                    <p>
                        In <Link to="/settings">Settings</Link>, under Delete account, you can
                        delete your account yourself. It asks for your current password, then
                        deletes your account and its linked study data, known-device records,
                        MFA records, passkeys, sessions, and the account-linked Terms acceptance
                        record from the application database. This
                        cannot be undone through the app. Only the pseudonymous acceptance and
                        sensitive-data consent evidence described above remains, for four years
                        after deletion, with no name, email address, IP address, or study content.
                    </p>
                    <p>
                        Copies may remain temporarily in provider backups or operational logs.
                        Their exact retention and deletion timing cannot be verified from the
                        application code.
                    </p>
                    <p>
                        Account deletion does not immediately remove security events, but it strips
                        the account ID from them. Security events are removed by the scheduled purge described above once they pass the retention maximum; that purge is verified in Preview, with Production activation separate and pending.
                    </p>
                </section>

                <section aria-labelledby="privacy-contact-heading">
                    <h2 id="privacy-contact-heading">Contact</h2>
                    <p>
                        For privacy, account-deletion help, legal notices, or support, email{" "}
                        <a href="mailto:studygnosis.general@gmail.com">studygnosis.general@gmail.com</a>.
                        Do not post account details in a public issue.
                    </p>
                </section>

                <section aria-labelledby="privacy-changes-heading">
                    <h2 id="privacy-changes-heading">Changes to this policy</h2>
                    <p>
                        The current policy and its update date appear here. For material changes, we
                        propose to give registered users at least 30 days&apos; advance notice on the
                        website and by email, except when urgent security or legal needs require an
                        earlier change with notice when reasonably possible. This notification process
                        is not yet active; final wording and an effective date await owner review.
                        When notices are sent, minimal notice and delivery evidence is retained for
                        four years as described above.
                    </p>
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
