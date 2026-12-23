import { Link } from "react-router-dom";
import "./LandingBibleCommentary.css";
import LandingDeviceShowcase from "./LandingDeviceShowcase";

export default function LandingBibleCommentary() {
    return (
        <section id="how-it-works" className="landing-bible" aria-labelledby="landing-bible-heading">
            <div className="landing-bible-inner">
                <div className="landing-bible-copy">
                    <p className="landing-bible-eyebrow">SCRIPTURE &amp; COMMENTARY</p>
                    <h2 id="landing-bible-heading">Read with understanding.</h2>
                    <p className="landing-bible-description">Experience Scripture and Christian commentary side by side, with tools designed for focused study.</p>
                    <Link className="landing-btn landing-bible-cta" to="/bible/Genesis/1">Explore Scripture →</Link>
                </div>
                <LandingDeviceShowcase />
            </div>
            <svg className="landing-bible-landscape" viewBox="0 0 1440 100" preserveAspectRatio="none" aria-hidden="true">
                <path d="M0 80Q230 10 480 65T960 60T1440 45V100H0Z" fill="currentColor" />
                <path d="M0 90Q320 55 620 82T1120 70T1440 85" fill="none" stroke="currentColor" />
            </svg>
        </section>
    );
}
