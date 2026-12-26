// Generic Trace the Doctrine study workspace page.
//
// One shell for every preview doctrine in the registry
// (STUDY_DOCTRINE_IDS): title/canonical/study derive from the
// doctrine entry. Preview, not publication: noindex, never in the
// sitemap. A doctrine with nothing publishable yet renders the
// honest empty study — never another doctrine's demonstration data.
// Trinity alone keeps its labeled demonstration fallback while its
// research is unpublished.
import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router-dom";
import LandingHeader from "../components/LandingHeader";
import Seo from "../components/Seo";
import DoctrineWorkspace from "../components/Doctrine/DoctrineWorkspace";
import { getDoctrine, STUDY_DOCTRINE_IDS } from "../data/doctrines";
import { emptyStudy, getGeneratedStudy } from "../data/doctrineStudy";
import { doctrineStudyDescription, doctrineStudyTitle, pageUrl } from "../utils/seo";
import NotFoundPage from "./NotFoundPage";
import "./TraceTheDoctrinePage.css";
import "./TraceTheDoctrineTrinityPage.css";

function useReveal(rootRef) {
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        const targets = root.querySelectorAll("[data-doctrine-reveal]");
        if (!("IntersectionObserver" in window)) {
            targets.forEach((el) => el.classList.add("is-visible"));
            return undefined;
        }
        root.classList.add("doctrine-reveal-ready");
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        entry.target.classList.add("is-visible");
                        observer.unobserve(entry.target);
                    }
                }
            },
            { rootMargin: "0px 0px -8% 0px", threshold: 0.1 },
        );
        root.querySelectorAll("[data-doctrine-reveal]").forEach((el) => observer.observe(el));
        return () => { observer.disconnect(); root.classList.remove("doctrine-reveal-ready"); };
    }, [rootRef]);
}

export default function TraceTheDoctrineStudyPage({ doctrineId: doctrineIdProp }) {
    const params = useParams();
    const doctrineId = doctrineIdProp ?? params.doctrineId;
    const doctrine = getDoctrine(doctrineId);
    const pageRef = useRef(null);
    useReveal(pageRef);
    useEffect(() => {
        const page = pageRef.current;
        const header = page?.querySelector('.landing-header');
        if (!page || !header) return undefined;
        const measure = () => page.style.setProperty('--doctrine-site-header-height', `${header.getBoundingClientRect().height}px`);
        measure();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        observer?.observe(header);
        window.addEventListener('resize', measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', measure);
            page.style.removeProperty('--doctrine-site-header-height');
        };
    }, []);
    if (!doctrine || !STUDY_DOCTRINE_IDS.includes(doctrine.id)) {
        return <NotFoundPage />;
    }
    const generatedStudy = getGeneratedStudy(doctrine.id);
    const study = generatedStudy ?? (doctrine.id === "trinity" ? undefined : emptyStudy);

    return (
        <div className="public-page doctrine-study" ref={pageRef}>
            <Seo
                title={doctrineStudyTitle(doctrine.title)}
                description={doctrineStudyDescription(doctrine.title)}
                canonical={pageUrl(`/trace-the-doctrine/${doctrine.id}`)}
                robots="noindex, nofollow"
            />
            <LandingHeader hero solid hideExploreAction />
            <main id="landing-main" tabIndex={-1}>
                <header className="doctrine-study-head" aria-labelledby="doctrine-study-heading" data-doctrine-reveal>
                    <div>
                        <p className="doctrine-eyebrow">Trace the Doctrine</p>
                        <h1 id="doctrine-study-heading">{doctrine.title}</h1>
                    </div>
                    <Link className="doctrine-study-back" to="/trace-the-doctrine">
                        <span aria-hidden="true">←</span> All Doctrines
                    </Link>
                </header>
                <div className="doctrine-study-workspace-wrap" data-doctrine-reveal>
                    <DoctrineWorkspace study={study} doctrine={doctrine} />
                </div>
            </main>
        </div>
    );
}
