import { Link } from "react-router-dom";
import "./LandingStudyShowcase.css";

const pathways = [
    {
        number: "01",
        label: "SCRIPTURE & COMMENTARY",
        heading: "Read with understanding.",
        description: "Experience Scripture and Christian commentary side by side, with tools designed for focused study.",
        link: "Explore Scripture →",
        to: "/bible/Genesis/1",
    },
    {
        number: "02",
        label: "BIBLICAL HISTORY",
        heading: "The World Behind the Word.",
        description: "Explore biblical events, historical context, and their connections to Scripture.",
        link: "Explore History →",
        to: "/biblical-history",
    },
    {
        number: "03",
        label: "TRACE THE DOCTRINE",
        heading: "From Scripture Through the Centuries.",
        description: "Discover how Christian doctrine was understood and articulated throughout history.",
        link: "Trace the Doctrine →",
        to: "/trace-the-doctrine",
    },
];

export default function LandingStudyShowcase() {
    return (
        <section id="how-it-works" className="landing-study-showcase" aria-labelledby="landing-study-showcase-heading">
            <div className="landing-study-showcase-inner">
                <div className="landing-study-showcase-intro">
                    <h2 id="landing-study-showcase-heading">A deeper way to study.</h2>
                    <p>Scripture, history, and theology in one place.</p>
                </div>
                <div className="landing-study-showcase-columns">
                    {pathways.map(({ number, label, heading, description, link, to }) => (
                        <article className="landing-study-showcase-column" key={number}>
                            <p className="landing-study-showcase-label"><span>{number}</span> {label}</p>
                            <h3>{heading}</h3>
                            <p className="landing-study-showcase-description">{description}</p>
                            <Link to={to}>{link}</Link>
                        </article>
                    ))}
                </div>
            </div>
        </section>
    );
}
