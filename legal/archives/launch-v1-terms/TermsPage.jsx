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
export default function TermsPage() {
    return (
        <div className="public-page terms-page">
            <Seo title="Terms of Service | Gnosis"
                description="Terms for using Gnosis, including accounts, study content, Bible translations, and service availability."
                canonical={pageUrl("/terms")}
                robots="noindex, nofollow" />
            <LandingHeader hero solid />
            <main id="landing-main" tabIndex={-1} className="privacy-layout">
                <h1>Terms of Service</h1>
                <p className="privacy-updated">Approved launch-v1 text. Not yet in effect: effective date December 19, 2026. These policies become operative only upon authorized publication and any required notice/acceptance, regardless of the printed date.</p>
                <p>Version: launch-v1. Effective date: December 19, 2026 — operative only upon authorized publication and any required notice/acceptance, regardless of the printed date.</p>
                <p>Gnosis is an individually operated, free Bible study service based in Texas, United States. "Gnosis/we/us" means its operator. Public Bible reading needs no account. The Privacy Policy explains data handling.</p>
                <section aria-labelledby="terms-eligibility-and-accounts">
                    <h2 id="terms-eligibility-and-accounts">Eligibility and accounts</h2>
                    <p>Phase 1 registration is available only to residents of the United States aged 13 or older. Registration is not available in any other country in this phase. Do not register if you are under 13 or do not reside in the United States. Declare your true country of residence; do not use a VPN, proxy, or false declaration to evade these limits; the stricter of connection country and declared residence applies. Tell us via the contact below if you permanently move outside the United States. Use an email you control, keep sign-in methods secure, do not use another's account. Registration requires explicit acceptance of these Terms; Gnosis records version and time, retaining minimal pseudonymous evidence (version/time, no name/email/IP/study content) for four years after account deletion, then automatic deletion unless a narrow legal hold applies.</p>
                </section>
                <section aria-labelledby="terms-acceptable-use">
                    <h2 id="terms-acceptable-use">Acceptable use</h2>
                    <p>Do not access another's data, disrupt the service, evade technical limits, submit harmful code, or use Gnosis unlawfully. Add only material you have the right to use. We may proportionately restrict access for violations, with notice when reasonably possible.</p>
                </section>
                <section aria-labelledby="terms-your-study-content-sensitive-data-consent">
                    <h2 id="terms-your-study-content-sensitive-data-consent">Your study content; sensitive-data consent</h2>
                    <p>You own your notes and original study content. You grant Gnosis a limited licence to store, process, back up, and display it solely to provide, maintain, secure, and recover your account/service; this ends on deletion from active systems except temporary backups per the Privacy Policy. We do not sell private study content, use it for targeted advertising or AI training, or intentionally make it public. Notes may reveal religious beliefs. US accounts are not subject to a separate sensitive-data consent step; pre-existing accounts with no recorded eligibility group keep private notes off until separate explicit consent is given in the app, withdrawable at any time in Settings, as easily as it was given, choosing whether existing notes are kept or deleted. You may delete items or your account in Settings.</p>
                </section>
                <section aria-labelledby="terms-translations-and-sources">
                    <h2 id="terms-translations-and-sources">Translations and sources</h2>
                    <p>Some translations/commentary are third-party and copyright-protected; publisher notices/attribution/links shown with the material apply. Reading through Gnosis grants no ownership or republication rights. Availability may depend on publishers.</p>
                </section>
                <section aria-labelledby="terms-availability-warranties-liability">
                    <h2 id="terms-availability-warranties-liability">Availability, warranties, liability</h2>
                    <p>Gnosis may be unavailable (maintenance, outages, providers); features and translations may change; uninterrupted access is not promised. Keep copies of material you need. To the extent permitted by law, Gnosis is provided without warranties beyond those expressly stated, and is not liable for indirect/incidental/special/consequential losses arising solely from use or unavailability, in each case only to the maximum extent permitted by applicable law. Nothing in these Terms excludes or limits liability for death or personal injury caused by negligence, fraud, wilful misconduct, breach of mandatory data-protection duties, or any liability, warranty, remedy, or statutory compensation that applicable law does not permit excluding/limiting; no cap based on amounts paid applies to the free service where that would defeat mandatory rights.</p>
                </section>
                <section aria-labelledby="terms-changes-and-notice">
                    <h2 id="terms-changes-and-notice">Changes and notice</h2>
                    <p>Material changes receive at least 30 days' direct notice by email and website notice before taking effect, stating the reasons/categories of change; urgent security/legal changes may take effect sooner with notice when reasonably possible. You may reject a material change by deleting your account before it takes effect, without penalty, and export/delete your data as the Privacy Policy describes. Material adverse changes to core purpose, data use, liability, governing law, eligibility, or paid conversion require your fresh affirmative acceptance where applicable law requires it; changes do not apply retroactively to accrued rights/claims. Minimal notice/delivery evidence is retained four years (no names/raw emails/IPs/content), subject to narrow legal holds.</p>
                </section>
                <section aria-labelledby="terms-governing-law-disputes">
                    <h2 id="terms-governing-law-disputes">Governing law; disputes</h2>
                    <p>Texas law governs, subject to mandatory consumer, data-protection, and capacity law applicable to you that cannot be waived by contract. These Terms do not require arbitration and do not waive any court, regulator complaint, or remedy applicable law makes non-waivable. If any term is unfair, null, or unenforceable for you, it does not bind you and the rest continues. Users under 18: your acceptance may be voidable under applicable law; nothing here waives a minor's or parent/guardian's statutory rights, and account deletion is available at any time. California registered users under 18 may remove content/information they posted using Settings deletion tools or by contacting us; removal from active systems may not be complete or comprehensive (backups/logs/provider copies may persist temporarily as described in the Privacy Policy).</p>
                </section>
                <section aria-labelledby="terms-ending-use-identity-and-contact">
                    <h2 id="terms-ending-use-identity-and-contact">Ending use; identity and contact</h2>
                    <p>You may delete your account in Settings. We may restrict access as above. Gnosis is the service's public name; studygnosis.general@gmail.com is its public contact for legal, privacy, and support matters. No DMCA designated agent is registered for Phase 1; copyright concerns may be sent to the same contact. Relocation/circumvention remedies are proportionate restriction or termination only; relocating or exercising statutory rights incurs no penalty, indemnity, or forfeiture, and mandatory rights are not waived by VPN use, misdeclaration, or relocation.</p>
                </section>
                <p>
                    Contact: <a href="mailto:studygnosis.general@gmail.com">studygnosis.general@gmail.com</a>.
                    See also the 
                    <Link to="/privacy">Privacy Policy</Link>
                     and <Link to="/settings">Settings</Link>.
                </p>
            </main>
            <LandingFooter />
        </div>
    );
}
