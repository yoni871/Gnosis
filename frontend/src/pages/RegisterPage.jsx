import { getRegistrationStatus, resendVerification } from "../services/authService";
import { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import Seo from "../components/Seo";
import PasswordInput from "../components/PasswordInput";
import { pageUrl } from "../utils/seo";
import terms from "../../../shared/terms.json";

// Phase 1 launch scope (owner decision 2026-12-19): United States
// 13+ only. The selector offers only the United States and "Another
// country" so nobody outside the launch scope is invited to declare a
// residence the server would block. This list only collects the
// declaration; the server is authoritative, enforces the launch phase
// (backend/src/utils/registrationLaunchPhase.js), and applies the most
// restrictive of geo country and declared residence -- a direct API
// caller naming any other country is blocked server-side regardless
// of this selector. "OTHER" lets a resident of any other country
// answer truthfully without naming it; it is never sent as a country
// code. Expanding this list requires the same owner approval and
// legal prerequisites as enabling the corresponding launch phase
// (docs/RegistrationGate.md), in the same change.
const RESIDENCE_COUNTRIES = [
    ["US", "United States"], ["OTHER", "Another country"],
];

export default function RegisterPage() {
    const {
        register, //performs complete registeration process
    } = useContext(AuthContext);

    const [firstName, setFirstName] = useState("");
    const [lastName, setLastName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [ageRange, setAgeRange] = useState("");
    const [declaredCountry, setDeclaredCountry] = useState("");
    const [ageScreenComplete, setAgeScreenComplete] = useState(false);
    // Neutral blocked state: set when the server returns
    // REGISTRATION_NOT_AVAILABLE. It reveals neither the detected
    // country nor the applicable age threshold.
    const [eligibilityBlocked, setEligibilityBlocked] = useState(false);
    const [acceptTerms, setAcceptTerms] = useState(false);
    const [registerError, setRegisterError] = useState("");
    // Issue #9: registration creates an unverified account and does not
    // log in. The page shows the check-email state for the registered
    // address instead of navigating to the reader. Submission state is
    // local: registration touches no AuthContext session state (issue
    // #8), so it must not borrow the context loading flag either.
    const [registeredEmail, setRegisteredEmail] = useState("");
    const [resendStatus, setResendStatus] = useState("idle");
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [registrationStatus, setRegistrationStatus] = useState("checking");

    useEffect(() => {
        let active = true;
        getRegistrationStatus().then(({ enabled, inviteOnly }) => {
            if (active) setRegistrationStatus(enabled ? "open" : inviteOnly ? "invite" : "closed");
        }).catch(() => {
            if (active) setRegistrationStatus("closed");
        });
        return () => { active = false; };
    }, []);

    //when a form is submitted, the browser creates a submit event
    //and passes it to the handler
    const handleSubmit = async (event) => {
        //without this react state could reset and the app would refresh
        event.preventDefault(); //html forms normally submit to a server url and reload the page
        if ((registrationStatus !== "open" && registrationStatus !== "invite") || !ageScreenComplete || ageRange === "under13"
            || !declaredCountry || declaredCountry === "OTHER" || eligibilityBlocked) return;
        setRegisterError("");
        setIsSubmitting(true);

        try {
            const result = await register({
                firstName,
                lastName,
                email,
                password,
                ageRange,
                declaredCountry,
                acceptTerms,
                termsVersion: terms.version,
            });

            if (result && result.email) {
                setRegisteredEmail(result.email);
                setResendStatus("idle");
            }
        } catch (error) {
            if (error.code === "REGISTRATION_CLOSED") setRegistrationStatus("closed");
            else if (error.code === "REGISTRATION_NOT_AVAILABLE") {
                setPassword("");
                setEligibilityBlocked(true);
            }
            else setRegisterError(error.message);
        } finally {
            setIsSubmitting(false);
        }
    }

    const handleResend = async () => {
        setResendStatus("sending");
        try {
            await resendVerification(registeredEmail);
            setResendStatus("sent");
        } catch {
            setResendStatus("error");
        }
    };

  return (
    <>
    {/* Authentication pages are never indexed. */}
    <Seo
        title="Create an account | Gnosis"
        description="Create a Gnosis account to save Bible study notes, bookmarks, and highlights."
        canonical={pageUrl("/register")}
        robots="noindex, nofollow"
    />
    <main className="
        grid
        min-h-screen
        lg:grid-cols-[50%_50%]
        xl:grid-cols-[40%_60%]
    ">

        <section className="
            hidden
            border-r
            border-[var(--border-control)]
            lg:relative
            lg:flex
            lg:flex-col
            lg:px-16
            lg:py-14
        ">

            <div className="
                absolute
                left-16
                top-1/2
                w-[calc(100%-8rem)]
                max-w-[560px] 
                -translate-y-1/2
            ">

                <Link
                    to="/"
                    className="
                        mb-4
                        block
                        w-fit
                        font-serif
                        text-[clamp(58px,6vw,96px)]
                        font-bold
                        leading-[0.9]
                        tracking-[-0.05em]
                        text-[var(--color-brand)]
                    "
                >
                    Gnosis
                </Link>

                <p className="
                    mb-5
                    text-[12px]
                    font-semibold
                    uppercase
                    tracking-[0.22em]
                    text-[var(--color-brand)]
                ">
                    Scripture · Commentary · Study
                </p>
                <h1 className="
                    font-serif
                    text-[clamp(36px,3.5vw,56px)]
                    font-semibold
                    leading-[1.05]
                    tracking-[-0.02em]
                    text-[var(--text-primary)]
                ">
                    <span className="block whitespace-nowrap">
                        Study Scripture.
                    </span>

                    <span className="block whitespace-nowrap">
                        Understand deeply.
                    </span>

                </h1>

                <p className="
                    mt-6
                    max-w-[460px]
                    text-[15px]
                    leading-7
                    text-[var(--text-muted)]
                ">
                    Read Scripture alongside trusted commentary and 
                    build a deeper understanding of the biblical text.
                </p>

            </div>

            <p className="
                absolute
                bottom-14
                left-16
                font-serif
                text-[14px]
                italic
                text-[var(--text-muted)]
            ">
               γνῶσις · ἐπίγνωσις 
            </p>
        </section>

        {/* registeration form */}
        <section className="
            flex
            w-full
            items-center
            justify-center
            bg-[var(--bg-selected)]
            px-6
            py-12
            lg:px-12
        ">

            <div className="w-full max-w-[440px]">

                    <div className="
                        w-full
                        px-2
                        py-8
                        sm:px-6
                    ">

                        <p className="
                            mb-3
                            text-[11px]
                            font-semibold
                            uppercase
                            tracking-[0.2rem]
                            text-[var(--color-brand)]
                        ">
                            Create your account
                        </p>

                        <h1 className="
                            font-serif
                            text-[36px]
                            font-semibold
                            leading-tight
                            tracking-[-0.02em]
                            text-[var(--text-primary)]
                        ">
                            Begin your study.
                        </h1>

                        <p className="
                            mt-3
                            max-w-[360px]
                            text-[13px]
                            leading-6
                            text-[var(--text-muted)]
                        ">
                            Create an account to save your progress and personalize your study experience.
                        </p>

                        {registeredEmail ? (
                            <div className="
                                mt-7
                                space-y-5
                            ">
                                <p className="
                                    text-[14px]
                                    leading-6
                                    text-[var(--text-primary)]
                                ">
                                    Check your email to finish creating your account.
                                </p>

                                <p className="
                                    text-[13px]
                                    leading-6
                                    text-[var(--text-muted)]
                                ">
                                    If this address can be registered, a verification link has been sent to{" "}
                                    <span className="
                                        font-semibold
                                        text-[var(--text-primary)]
                                    ">
                                        {registeredEmail}
                                    </span>
                                    . The link expires after 24 hours.
                                </p>

                                <p className="
                                    text-[13px]
                                    leading-6
                                    text-[var(--text-muted)]
                                ">
                                    If you requested more than one email, only the newest link works — use the most recent message.
                                </p>

                                {resendStatus === "sent" ? (
                                    <p className="
                                        text-[13px]
                                        leading-6
                                        text-[var(--text-muted)]
                                    ">
                                        If there is an unverified account for this email, a new verification link has been sent.
                                    </p>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleResend}
                                        disabled={resendStatus === "sending"}
                                        className="
                                            group
                                            mt-2
                                            flex
                                            h-12
                                            w-full
                                            items-center
                                            justify-between
                                            border
                                            border-[var(--color-brand)]
                                            bg-[var(--color-brand)]
                                            px-5
                                            text-[12px]
                                            font-semibold
                                            tracking-wide
                                            text-[var(--text-on-brand)]
                                            transition-all
                                            duration-200
                                            hover:bg-transparent
                                            hover:text-[var(--color-brand)]
                                            disabled:cursor-not-allowed
                                            disabled:opacity-60
                                        "
                                    >
                                        <span>
                                            {resendStatus === "sending" ? "Sending..." : "Resend verification email"}
                                        </span>
                                    </button>
                                )}

                                {resendStatus === "error" && (
                                    <p
                                        role="alert"
                                        className="
                                            rounded-lg
                                            border
                                            border-[var(--color-brand)]
                                            bg-[var(--bg-selected)]
                                            px-3
                                            py-2.5
                                            text-[11px]
                                            leading-5
                                            text-[var(--color-brand)]
                                        "
                                    >
                                        Could not send a new link. Try again.
                                    </p>
                                )}

                                <p className="
                                    text-[13px]
                                    leading-6
                                    text-[var(--text-muted)]
                                ">
                                    Already verified?{" "}
                                    <Link
                                        to="/login"
                                        className="
                                            font-semibold
                                            text-[var(--color-brand)]
                                            underline
                                            decoration-[var(--border-control)]
                                            underline-offset-4
                                            transition
                                            hover:decoration-[var(--color-brand)]
                                        "
                                    >
                                        Sign in
                                    </Link>
                                </p>
                            </div>
                        ) : registrationStatus !== "open" && registrationStatus !== "invite" ? (
                            <div role="status" aria-live="polite" className="mt-7 text-[14px] leading-6 text-[var(--text-primary)]">
                                {registrationStatus === "checking"
                                    ? "Checking registration availability…"
                                    : "Account registration is currently closed. You can still read the Bible without an account."}
                            </div>
                        ) : !ageScreenComplete ? (
                            <>
                            {registrationStatus === "invite" && (
                                <p role="status" className="mt-7 text-[14px] leading-6 text-[var(--text-primary)]">
                                    Registration is currently invite-only. If you were invited, register with the invited email address.
                                </p>
                            )}
                            <form className="mt-7 space-y-5" onSubmit={(event) => {
                                event.preventDefault();
                                if (ageRange && declaredCountry) setAgeScreenComplete(true);
                            }}>
                                <fieldset className="space-y-3">
                                    <legend className="text-[14px] font-semibold text-[var(--text-primary)]">
                                        What is your age range?
                                    </legend>
                                    {[
                                        ["under13", "Under 13"],
                                        ["13to15", "13–15"],
                                        ["16to17", "16–17"],
                                        ["18plus", "18 or older"],
                                    ].map(([value, label]) => (
                                        <label key={value} className="flex items-center gap-3 text-[14px] text-[var(--text-primary)]">
                                            <input type="radio" name="ageRange" value={value} required
                                                checked={ageRange === value}
                                                onChange={() => setAgeRange(value)}
                                                className="h-4 w-4 accent-[var(--color-brand)]" />
                                            {label}
                                        </label>
                                    ))}
                                </fieldset>
                                <div>
                                    <label htmlFor="declaredCountry" className="mb-1 block text-[14px] font-semibold text-[var(--text-primary)]">
                                        Country of residence
                                    </label>
                                    <select id="declaredCountry" name="declaredCountry" required
                                        value={declaredCountry}
                                        onChange={(event) => setDeclaredCountry(event.target.value)}
                                        autoComplete="country"
                                        className="h-12 w-full border border-[var(--border-control)] bg-transparent px-3 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--color-brand)]">
                                        <option value="">Select your country</option>
                                        {RESIDENCE_COUNTRIES.map(([value, label]) => (
                                            <option key={value} value={value}>{label}</option>
                                        ))}
                                    </select>
                                </div>
                                <button type="submit" className="h-12 w-full bg-[var(--color-brand)] px-5 text-[var(--text-on-brand)]">
                                    Continue
                                </button>
                            </form>
                            </>
                        ) : ageRange === "under13" ? (
                            <div role="status" className="mt-7 space-y-4 text-[14px] leading-6 text-[var(--text-primary)]">
                                <p>Accounts are available only to people age 13 or older. You can continue reading the Bible without an account.</p>
                                <Link to="/" className="underline">Continue to public reading</Link>
                            </div>
                        ) : declaredCountry === "OTHER" || eligibilityBlocked ? (
                            <div role="status" className="mt-7 space-y-4 text-[14px] leading-6 text-[var(--text-primary)]">
                                <p>Account registration is not available. You can continue reading the Bible without an account.</p>
                                <Link to="/" className="underline">Continue to public reading</Link>
                            </div>
                        ) : (
                        <form 
                        onSubmit={handleSubmit}
                        className="
                            mt-7
                            space-y-5
                        ">

                            <div className="
                                grid
                                grid-cols-2
                                gap-5
                            ">
                                <div>

                                    <label
                                        htmlFor="firstName"
                                        className="
                                            mb-1
                                            block
                                            text-[10px]
                                            font-semibold
                                            uppercase
                                            tracking-[0.14em]
                                            text-[var(--text-muted)]
                                        "
                                    >
                                        First name
                                    </label>

                                    <input
                                        id="firstName"
                                        type="text" 
                                        value={firstName}
                                        onChange={(event) => {
                                            setFirstName(event.target.value);
                                        }}
                                        autoComplete="given-name"
                                        required
                                        placeholder="First name"
                                        className="
                                            h-12
                                            w-full
                                            border-0
                                            border-b
                                            border-[var(--border-control)]
                                            bg-transparent
                                            px-0
                                            text-[16px]
                                            text-[var(--text-primary)]
                                            outline-none
                                            transition-colors
                                            placeholder:text-[var(--text-muted)]
                                            focus:border-[var(--color-brand)]
                                            focus:ring-0
                                        "
                                    />

                                </div>

                                <div>

                                    <label
                                        htmlFor="lastName"
                                        className="
                                            mb-1
                                            block
                                            text-[10px]
                                            font-semibold
                                            uppercase
                                            tracking-[0.14em]
                                            text-[var(--text-muted)]
                                        "
                                    >
                                        Last name
                                    </label>

                                    <input
                                        id="lastName"
                                        type="text" 
                                        value={lastName}
                                        onChange={(event) => {
                                            setLastName(event.target.value);
                                        }}
                                        autoComplete="family-name"
                                        required
                                        placeholder="Last name"
                                        className="
                                            h-12
                                            w-full
                                            border-0
                                            border-b
                                            border-[var(--border-control)]
                                            bg-transparent
                                            px-0
                                            text-[16px]
                                            text-[var(--text-primary)]
                                            outline-none
                                            transition-colors
                                            placeholder:text-[var(--text-muted)]
                                            focus:border-[var(--color-brand)]
                                            focus:ring-0
                                        "
                                    />

                                </div>

                                
                            </div>

                            <div>
                                <label 
                                htmlFor="email"
                                className="
                                    mb-1
                                    block
                                    text-[10px]
                                    font-semibold
                                    uppercase
                                    tracking-[0.14em]
                                    text-[var(--text-muted)]
                                ">
                                    Email address
                                </label>

                                <input
                                    id="email" 
                                    type="email"
                                    value={email}
                                    onChange={(event) => {
                                        setEmail(event.target.value);
                                    }}
                                    autoComplete="email"
                                    required
                                    placeholder="you@example.com"
                                    className="
                                        h-12
                                        w-full
                                        border-0
                                        border-b
                                        border-[var(--border-control)]
                                        bg-transparent
                                        px-0
                                        text-[16px]
                                        text-[var(--text-primary)]
                                        outline-none
                                        transition-colors
                                        placeholder:text-[var(--text-muted)]
                                        focus:border-[var(--color-brand)]
                                        focus:ring-0
                                    "
                                />
                            </div>

                            <div>
                                <label 
                                htmlFor="password"
                                className="
                                    mb-1
                                    block
                                    text-[10px]
                                    font-semibold
                                    uppercase
                                    tracking-[0.14em]
                                    text-[var(--text-muted)]

                                ">
                                    Password
                                </label>

                                <PasswordInput
                                    id="password"
                                    value={password}
                                    onChange={(event) => {
                                        setPassword(event.target.value);
                                    }}
                                    autoComplete="new-password"
                                    required
                                    placeholder="Enter your password"
                                    className="
                                        h-12
                                        w-full
                                        border-0
                                        border-b
                                        border-[var(--border-control)]
                                        bg-transparent
                                        px-0
                                        text-[16px]
                                        text-[var(--text-primary)]
                                        outline-none
                                        transition-colors
                                        placeholder:text-[var(--text-muted)]
                                        focus:border-[var(--color-brand)]
                                        focus:ring-0
                                    "
                                />
                            </div>

                            <div className="space-y-3 text-[13px] leading-6 text-[var(--text-primary)]">
                                <div className="flex items-start gap-3">
                                    <input id="acceptTerms" type="checkbox" required checked={acceptTerms}
                                        onChange={(event) => setAcceptTerms(event.target.checked)}
                                        className="mt-1.5 h-4 w-4 shrink-0 accent-[var(--color-brand)]" />
                                    <label htmlFor="acceptTerms">I agree to the Terms of Service.</label>
                                </div>
                                <p className="pl-7 text-[12px] text-[var(--text-muted)]">
                                    Read the <Link to="/terms" className="underline">Terms of Service</Link> and{" "}
                                    <Link to="/privacy" className="underline">Privacy Policy</Link>.
                                    The Terms are a draft and are not yet in effect.
                                </p>
                            </div>

                            {registerError && (
                                <p
                                    role="alert"
                                    className="
                                        rounded-lg
                                        border
                                        border-[var(--color-brand)]
                                        bg-[var(--bg-selected)]
                                        px-3
                                        py-2.5
                                        text-[11px]
                                        leading-5
                                        text-[var(--color-brand)]
                                    "
                                >
                                    {registerError}
                                </p>
                            )}

                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className="
                                    group
                                    mt-2
                                    flex
                                    h-12
                                    w-full
                                    items-center
                                    justify-between
                                    border
                                    border-[var(--color-brand)]
                                    bg-[var(--color-brand)]
                                    px-5
                                    text-[12px]
                                    font-semibold
                                    tracking-wide
                                    text-[var(--text-on-brand)]
                                    transition-all
                                    duration-200
                                    hover:bg-transparent
                                    hover:text-[var(--color-brand)]
                                    disabled:cursor-not-allowed
                                    disabled:opacity-60
                                "
                            >
                                <span>
                                    {isSubmitting ? "Creating account..." : "Create account"}
                                </span>

                                {!isSubmitting && (
                                    <span
                                        aria-hidden="true"
                                        className="
                                            text-[18px]
                                            font-normal
                                            transition-transform
                                            duration-200
                                            group-hover:translate-x-1
                                        "
                                    >
                                        →
                                    </span>
                                )}
                            </button>

                        </form>
                        )}

                        <p className="
                            mt-8
                            border-t
                            border-[var(--border-control)]
                            pt-6
                            text-[12px]
                            text-[var(--text-muted)]
                        ">
                            Already have an account?{" "}

                            <Link
                                to="/login"
                                className="
                                    ml-1
                                    font-semibold
                                    text-[var(--color-brand)]
                                    underline
                                    decoration-[var(--border-control)]
                                    underline-offset-4
                                    transition
                                    hover:decoration-[var(--color-brand)]
                                "
                            >
                                Sign in
                            </Link>
                        </p>

                        <p className="
                            mt-4
                            text-[12px]
                            text-[var(--text-muted)]
                        ">
                            Review our{" "}
                            <Link
                                to="/privacy"
                                className="
                                    underline
                                    decoration-[var(--border-control)]
                                    underline-offset-4
                                    transition
                                    hover:decoration-[var(--color-brand)]
                                "
                            >
                                Privacy Policy
                            </Link> and <Link
                                to="/terms"
                                className="underline decoration-[var(--border-control)] underline-offset-4 hover:decoration-[var(--color-brand)]"
                            >
                                Terms of Service
                            </Link> before creating an account.
                        </p>
                </div>
            </div>

        </section>

    </main>
    </>
  )
}
