import { useEffect, useRef } from "react";
import "./ArchitecturalBackdrop.css";

// One decorative surface spans the editorial sections. Its scale follows the
// scroll position; all geometry is painted once and moves on the compositor.
export default function ArchitecturalBackdrop() {
    const layerRef = useRef(null);

    useEffect(() => {
        const layer = layerRef.current;
        const main = layer?.parentElement;
        const showcase = main?.querySelector(".landing-study-showcase");
        const why = main?.querySelector(".landing-why-gnosis");
        if (!layer || !showcase || !why || !window.ResizeObserver) return;

        const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const mobile = window.matchMedia("(max-width: 767px)");
        let frame = 0;
        let start = 0;
        let distance = 1;

        const paint = () => {
            frame = 0;
            if (motion.matches) {
                layer.style.setProperty("--architecture-scale", "1");
                return;
            }
            const progress = Math.min(1, Math.max(0, (window.scrollY - start) / distance));
            const range = mobile.matches ? 0.05 : 0.16;
            layer.style.setProperty("--architecture-scale", (1 + range * (1 - progress)).toFixed(4));
        };
        const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
        const measure = () => {
            const mainTop = main.getBoundingClientRect().top + window.scrollY;
            const showcaseTop = showcase.getBoundingClientRect().top + window.scrollY;
            const whyBottom = why.getBoundingClientRect().bottom + window.scrollY;
            layer.style.top = `${showcaseTop - mainTop}px`;
            start = showcaseTop - window.innerHeight;
            distance = Math.max(1, whyBottom - start - window.innerHeight * 0.45);
            schedule();
        };

        const resize = new ResizeObserver(measure);
        resize.observe(showcase);
        resize.observe(why);
        resize.observe(main.querySelector(".landing-hero-shell"));
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", measure);
        motion.addEventListener("change", measure);
        mobile.addEventListener("change", measure);
        measure();
        return () => {
            window.removeEventListener("scroll", schedule);
            window.removeEventListener("resize", measure);
            motion.removeEventListener("change", measure);
            mobile.removeEventListener("change", measure);
            resize.disconnect();
            cancelAnimationFrame(frame);
        };
    }, []);

    return (
        <div ref={layerRef} className="landing-architecture" aria-hidden="true">
            <svg className="landing-architecture-art" viewBox="0 0 1600 1400" preserveAspectRatio="xMidYMid slice" focusable="false">
                <defs>
                    <linearGradient id="architecture-stone" x1="0" y1="0" x2="1" y2="1">
                        <stop stopColor="#d3c8b8" stopOpacity=".18" />
                        <stop offset=".5" stopColor="#f7f3e9" stopOpacity=".02" />
                        <stop offset="1" stopColor="#b8ab98" stopOpacity=".16" />
                    </linearGradient>
                </defs>
                <g className="landing-architecture-arches" fill="url(#architecture-stone)" stroke="#aa9b87" strokeOpacity=".18" strokeWidth="7">
                    <path d="M-260 950V290C-260 55-85-95 150-95S560 55 560 290V950" />
                    <path d="M-190 950V300C-190 108-42-18 150-18S490 108 490 300V950" fill="none" strokeWidth="3" />
                    <path d="M1040 950V290C1040 55 1215-95 1450-95S1860 55 1860 290V950" />
                    <path d="M1110 950V300C1110 108 1258-18 1450-18S1790 108 1790 300V950" fill="none" strokeWidth="3" />
                </g>
                <g className="landing-architecture-vault" fill="none" stroke="#a99b89" strokeOpacity=".17" strokeWidth="3">
                    <path d="M-260 1100Q800 320 1860 1100" />
                    <path d="M-260 1220Q800 440 1860 1220" />
                    <path d="M-260 1340Q800 560 1860 1340" />
                    <path d="M-260 1460Q800 680 1860 1460" />
                    <path d="M150 730Q420 970 510 1400M1450 730Q1180 970 1090 1400" />
                    <path d="M430 590Q570 930 640 1400M1170 590Q1030 930 960 1400" />
                    <path d="M650 520Q720 950 740 1400M950 520Q880 950 860 1400" />
                </g>
            </svg>
        </div>
    );
}
