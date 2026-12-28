import { useEffect } from "react";

// Scroll reveal for the Trace the Doctrine pages: each element marked
// data-doctrine-reveal fades in the first time any part of it is on screen.
//
// The threshold must stay 0. A fraction is measured against the element's own
// height, so an element many screens tall can never reach it and would stay
// invisible. For the same reason, mark small blocks rather than long lists.
export default function useDoctrineReveal(rootRef) {
    useEffect(() => {
        const root = rootRef.current;
        // Without an observer the content simply stays visible: the hiding
        // styles apply only under .doctrine-reveal-ready.
        if (!root || !("IntersectionObserver" in window)) return undefined;
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        entry.target.classList.add("is-visible");
                        observer.unobserve(entry.target);
                    }
                }
            },
            { rootMargin: "0px 0px -8% 0px", threshold: 0 },
        );
        root.querySelectorAll("[data-doctrine-reveal]").forEach((el) => observer.observe(el));
        root.classList.add("doctrine-reveal-ready");
        return () => { observer.disconnect(); root.classList.remove("doctrine-reveal-ready"); };
    }, [rootRef]);
}
