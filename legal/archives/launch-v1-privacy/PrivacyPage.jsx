import { Link } from "react-router-dom";
import LandingHeader from "../components/LandingHeader";
import LandingFooter from "../components/LandingFooter";
import Seo from "../components/Seo";
import { pageUrl } from "../utils/seo";
import "./LandingPage.css";
import "./PrivacyPage.css";

// Approved launch-v1 text (owner approval 2026-12-19), NOT YET IN EFFECT.
// Printed effective date December 19, 2026 (owner decision 2026-12-19).
// These policies become operative only upon authorized publication
// and any required notice/acceptance, regardless of the printed
// date. Keep the not-in-effect banner and noindex, and do not
// merge/enable registration, until the owner separately approves
// merge/publication. See docs/LaunchV1PublicationRunbook.md.
export default function PrivacyPage() {
    return (
        <div className="public-page privacy-page">
            <Seo title="Privacy Policy | Gnosis"
                description="What Gnosis stores about your account and study, why, how long it is kept, and how to delete it."
                canonical={pageUrl("/privacy")}
                robots="noindex, nofollow" />
            <LandingHeader hero solid />
            <main id="landing-main" tabIndex={-1} className="privacy-layout">
                <h1>Privacy Policy</h1>
                <p className="privacy-updated">Approved launch-v1 text. Not yet in effect: effective date December 19, 2026. These policies become operative only upon authorized publication and any required notice/acceptance, regardless of the printed date.</p>
                <p>Version launch-v1. Effective date December 19, 2026 — operative only upon authorized publication and any required notice/acceptance, regardless of the printed date. Public registration is closed until launch.</p>
                <p>Gnosis is a free, individually operated Bible study service (Texas, USA). Public contact: studygnosis.general@gmail.com. Phase 1 accounts are available only to United States residents aged 13 or older. No behavioural analytics, advertising tracking, profiling, AI analysis/training on private study data, sale/share of personal data, or public notes.</p>
                <section aria-labelledby="privacy-what-we-collect-and-why">
                    <h2 id="privacy-what-we-collect-and-why">What we collect and why</h2>
                    <ul>
                        <li>Account: first/last name, email, password hash (never the password) — to provide and secure your account.</li>
                        <li>Study data: notes, bookmarks, highlights, reading position. Notes may reveal religious beliefs/interests. Used only to provide/secure private study features. Pre-existing accounts with no recorded eligibility group: notes require separate explicit consent before storage, withdrawable anytime in Settings with keep-or-delete choice for existing notes.</li>
                        <li>Registration declarations: age range + declared country of residence, checked against connection country (stricter applies; Phase 1: United States 13+ only, all other countries unavailable). No birth date, precise location, or raw IP stored for this check; age range not stored on the user record. Eligibility outcome (policy version, connection/declared country groups, stricter group, age range, outcome) is recorded with the account-linked Terms acceptance and pseudonymous evidence below.</li>
                        <li>Sessions: session record + secure HttpOnly refresh cookie (up to 7 days); access token in app memory.</li>
                        <li>Security: optional MFA encrypted secret + hashed recovery codes; security event type/time/account; one-way device key for new-device alerts; rate-limit keyed hashes (no raw IP/email in that table).</li>
                        <li>Browser-local: theme and study-panel width.</li>
                        <li>Licensed-content cache: chapter text cached server-side up to 30 days per chapter, not per account.</li>
                    </ul>
                </section>
                <section aria-labelledby="privacy-what-we-do-not-collect">
                    <h2 id="privacy-what-we-do-not-collect">What we do not collect</h2>
                    <p>No analytics/advertising SDK. Providers may process technical request data to deliver the service; their operational logs/retention are outside this codebase.</p>
                </section>
                <section aria-labelledby="privacy-processors-recipients">
                    <h2 id="privacy-processors-recipients">Processors / recipients</h2>
                    <p>Vercel (hosting/API), Neon (database), Resend (verification, reset, security email), Have I Been Pwned range API (first 5 chars of SHA-1 digest only), ESV API / API.Bible / NLT API (chapter requests, no account information). No sale/share for advertising.</p>
                </section>
                <section aria-labelledby="privacy-retention">
                    <h2 id="privacy-retention">Retention</h2>
                    <p>Sessions 7d; verification links 24h; reset 1h; MFA challenges 10min. Study data until you delete it/account. Rate-limit windows ≤60min with sweep. Licensed cache ≤30d. Security events max 12 months, purge at 11 months (Preview verified; Production activation separate). Terms-acceptance, legal-notice, and sensitive-consent evidence: pseudonymous (random reference, version/action, country group, keep/delete choice, time; no name/email/IP/content), kept while account exists (notice: from notice) + 4 years, then automatic deletion; restricted access; narrow time-limited legal holds may extend a specific record. Provider backup/log retention not verified from code.</p>
                </section>
                <section aria-labelledby="privacy-your-rights-and-choices">
                    <h2 id="privacy-your-rights-and-choices">Your rights and choices</h2>
                    <p>Access/correction/deletion: in-app Settings (delete account requires current password; deletes account, study data, devices, MFA, passkeys, sessions, account-linked acceptance; pseudonymous evidence remains 4y as above; security events anonymised, purged on schedule; provider backups/logs may persist temporarily). Privacy requests, including withdrawal of sensitive-data consent where it applies (also in Settings), via studygnosis.general@gmail.com with ownership verification. California registered users under 18 may remove posted content/information via Settings or contact; removal may not be complete/comprehensive (backups/logs).</p>
                </section>
                <section aria-labelledby="privacy-children">
                    <h2 id="privacy-children">Children</h2>
                    <p>Not directed to under-13s; neutral age screen; accounts identified as under 13 or outside the United States are closed/deleted in Phase 1. Public reading needs no account.</p>
                </section>
                <section aria-labelledby="privacy-security">
                    <h2 id="privacy-security">Security</h2>
                    <p>Access controls, row-level security, retention schedules, and restricted evidence access as activated per environment. No security certification is claimed.</p>
                </section>
                <section aria-labelledby="privacy-changes-contact-do-not-track">
                    <h2 id="privacy-changes-contact-do-not-track">Changes; contact; Do Not Track</h2>
                    <p>Material changes: generally ≥30 days' website + email notice (urgent security/legal sooner with notice when reasonably possible); notice evidence retained 4y. Contact studygnosis.general@gmail.com; do not post account details publicly. Gnosis does not track users across third-party sites; no third-party behavioural tracking is knowingly permitted on the service (Do Not Track disclosure). Categories collected, purposes, processors, review/change process, and effective date are stated above.</p>
                </section>
                <p>
                    Contact: <a href="mailto:studygnosis.general@gmail.com">studygnosis.general@gmail.com</a>.
                    See also the 
                    <Link to="/terms">Terms of Service</Link>
                     and <Link to="/settings">Settings</Link>.
                </p>
            </main>
            <LandingFooter />
        </div>
    );
}
