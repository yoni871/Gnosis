import { Link } from "react-router-dom";
import "./LandingWhyGnosis.css";

export default function LandingWhyGnosis() {
    return (
        <section className="landing-why-gnosis" aria-labelledby="landing-why-heading">
            <div className="landing-why-gnosis-inner">
                <p className="landing-why-eyebrow">THE PURPOSE BEHIND GNOSIS</p>
                <h2 id="landing-why-heading">More than reading. Understanding.</h2>
                <p className="landing-why-main">Scripture was not given to be studied in isolation from its context, its history, or the generations of Christians who have sought to understand it.</p>
                <p className="landing-why-support">Gnosis brings these dimensions of study together, making it easier to read carefully, explore thoughtfully, and grow in understanding of God's Word.</p>
                <Link to="/about">Learn more about Gnosis →</Link>
            </div>
        </section>
    );
}
