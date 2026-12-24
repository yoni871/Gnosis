import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import "./landingMotion.css";

gsap.registerPlugin(ScrollTrigger);

// Each chapter is scrubbed, not time-triggered. Only the desktop hero pins;
// content taller than the viewport and every touch/narrow layout remain unpinned.
export function mountLandingMotion(root) {
    const media = gsap.matchMedia();
    let alive = true;
    let refreshFrame = 0;
    const refresh = () => {
        if (!alive || refreshFrame) return;
        refreshFrame = requestAnimationFrame(() => {
            refreshFrame = 0;
            // Defer geometry refreshes until scrolling stops so image loads and
            // focus changes cannot interrupt the footer's smooth return to top.
            if (alive) ScrollTrigger.refresh(true);
        });
    };
    try {
        media.add({
            desktop: "(min-width: 1200px) and (min-height: 900px) and (hover: hover) and (pointer: fine)",
            mobile: "(max-width: 767px)",
            reduce: "(prefers-reduced-motion: reduce)",
            all: "all",
        }, context => {
            if (context.conditions.reduce) return;
            const { desktop, mobile } = context.conditions;
            const select = selector => root.querySelector(selector);
            const all = selector => [...root.querySelectorAll(selector)];
            const chapters = [];
            const timeline = (trigger, options = {}) => {
                const result = gsap.timeline({
                    defaults: { ease: "none", duration: 1 },
                    scrollTrigger: { trigger, start: "top 88%", end: "top 28%", scrub: .35, invalidateOnRefresh: true, ...options },
                });
                chapters.push({ trigger, timeline: result });
                return result;
            };
            root.dataset.scrollNarrative = "active";
            const hero = select(".landing-hero-shell");
            const heroPin = desktop && hero.offsetHeight <= innerHeight;
            timeline(hero, {
                start: "top top", end: () => `+=${Math.round(innerHeight * (heroPin ? .6 : .55))}`,
                pin: heroPin, pinSpacing: true, anticipatePin: heroPin ? 1 : 0,
            })
                .to(select(".landing-hero-img"), { scale: mobile ? 1.035 : 1.10, yPercent: mobile ? -1 : -4, transformOrigin: "50% 65%", duration: 1.2 }, 0)
                .to(all(".landing-hero-copy h1 span"), { y: mobile ? -34 : -82, stagger: .1, duration: .7 }, .06)
                .to(select(".landing-hero-copy > p:not(.public-eyebrow)"), { y: mobile ? -28 : -58, opacity: .35, duration: .62 }, .16)
                .to(select(".landing-hero-ctas"), { y: mobile ? -20 : -42, opacity: 0, duration: .48 }, .25)
                .to(select(".landing-hero-copy .public-eyebrow"), { y: mobile ? -18 : -34, opacity: 0, duration: .42 }, .28)
                .to(select(".landing-hero-copy"), { opacity: 0, duration: .3 }, .55)
                .to(hero, { "--hero-ivory-transition": 1, duration: .5 }, .7);

            const showcase = timeline(select(".landing-study-showcase"), { start: "top 82%", end: "bottom 58%" });
            showcase.fromTo(select(".landing-study-showcase-intro"), { y: 32 }, { y: 0, duration: .45, ease: "power2.out" }, 0);
            all(".landing-study-showcase-column").forEach((column, index) => {
                showcase.fromTo(column, { y: mobile ? 20 : 36 }, { y: 0, duration: .5, ease: "power2.out" }, .2 + index * .15);
            });

            const closing = timeline(select(".landing-explore-final"), { start: "top 82%", end: "bottom 90%" });
            closing.fromTo(select("#landing-explore-heading"), { y: 50, clipPath: "inset(100% 0 0 0)" }, { y: 0, clipPath: "inset(0% 0 0 0)", duration: .45, ease: "power2.out" }, 0)
                .fromTo(all(".closing-passages > li"), { y: mobile ? 34 : 84, scale: .89 }, { y: 0, scale: 1, stagger: .11, duration: .6, ease: "power1.out" }, .3)
                .fromTo([select(".closing-invitation"), select(".closing-explore-button")], { y: 28 }, { y: 0, duration: .4, stagger: .1 }, 1.10);

            // Preserve native focus/anchor navigation. Focused controls must never
            // inherit a scrubbed opacity/transform from an offscreen chapter.
            const focus = event => {
                chapters.forEach(({ trigger, timeline: chapter }) => {
                    if (trigger.contains(event.target)) {
                        chapter.scrollTrigger?.kill(true);
                        chapter.progress(1).pause();
                        if (trigger === hero) {
                            gsap.set(select(".landing-hero-copy"), { clearProps: "transform,opacity" });
                            gsap.set(hero, { "--hero-ivory-transition": 0 });
                        }
                    }
                });
                refresh();
            };
            root.addEventListener("focusin", focus);
            refresh();
            return () => {
                root.removeEventListener("focusin", focus);
                delete root.dataset.scrollNarrative;
            };
        }, root);
    } catch {
        media.revert();
        delete root.dataset.scrollNarrative;
    }
    // Font metrics and image decoding can change trigger positions after mount.
    document.fonts?.ready.then(refresh);
    const images = [...root.querySelectorAll("img")];
    images.forEach(image => image.addEventListener("load", refresh));
    return () => {
        alive = false;
        cancelAnimationFrame(refreshFrame);
        images.forEach(image => image.removeEventListener("load", refresh));
        media.revert();
    };
}
