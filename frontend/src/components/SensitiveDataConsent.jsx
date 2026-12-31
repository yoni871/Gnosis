import { useContext, useEffect, useState } from "react";
import AuthContext from "../context/AuthContext";
import "./SensitiveDataConsent.css";
import {
    getSensitiveConsent, grantSensitiveConsent, withdrawSensitiveConsent,
} from "../services/sensitiveConsentService";

// Step 7 PR D: separate, unticked, explicit consent before private
// notes (which can reveal religious beliefs) are stored, and an
// equally easy withdrawal on the same surface with a retain-vs-delete
// choice for existing notes. Rendered in Settings and in the Notes
// panel; US accounts that never consented see only the explanation.
export default function SensitiveDataConsent({ compact = false }) {
    const { token, user } = useContext(AuthContext) || {};
    const [state, setState] = useState(null);
    const [checked, setChecked] = useState(false);
    const [disposition, setDisposition] = useState("retain");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        if (!token || !user) return;
        let active = true;
        getSensitiveConsent(token)
            .then((data) => { if (active) setState(data); })
            .catch(() => { if (active) setError("Consent state could not be loaded."); });
        return () => { active = false; };
    }, [token, user]);

    if (!user || !state) return error ? <p role="alert">{error}</p> : null;
    if (!state.required && state.status !== "granted" && compact) return null;

    async function run(action) {
        setBusy(true); setError("");
        try {
            setState(await action());
            setChecked(false);
        } catch (err) {
            setError(err.message || "Consent request failed.");
        } finally { setBusy(false); }
    }

    return (
        <div>
            <p>
                Private notes can reveal your religious beliefs.{" "}
                {state.required
                    ? "Your country requires your separate, explicit consent before Gnosis stores them."
                    : "Consent is not required for your account, and you may withdraw it at any time."}
            </p>
            {error && <p role="alert">{error}</p>}
            {state.status === "granted" ? (
                <>
                    <p role="status">Consent recorded. Private notes are enabled.</p>
                    <fieldset>
                        <legend>If you withdraw, what should happen to your existing notes?</legend>
                        <label>
                            <input type="radio" name="notes-disposition" value="retain"
                                checked={disposition === "retain"}
                                onChange={() => setDisposition("retain")} />
                            Keep my existing notes (no new notes can be saved)
                        </label>
                        <label>
                            <input type="radio" name="notes-disposition" value="delete"
                                checked={disposition === "delete"}
                                onChange={() => setDisposition("delete")} />
                            Delete my existing notes
                        </label>
                    </fieldset>
                    <button type="button" disabled={busy}
                        onClick={() => run(() => withdrawSensitiveConsent(token, disposition))}>
                        Withdraw consent
                    </button>
                </>
            ) : (
                <>
                    {state.status === "withdrawn" && (
                        <p role="status">Consent withdrawn. New private notes cannot be saved.</p>
                    )}
                    <label className="sensitive-consent-checkbox-label">
                        <input type="checkbox" checked={checked}
                            onChange={(event) => setChecked(event.target.checked)} />
                        <span>I explicitly consent to Gnosis storing my private study
                            notes, which may reveal my religious beliefs. I can
                            withdraw this consent at any time in Settings.</span>
                    </label>
                    <button type="button" disabled={!checked || busy}
                        onClick={() => run(() => grantSensitiveConsent(token))}>
                        Give consent
                    </button>
                </>
            )}
        </div>
    );
}
