// When a Doctrine disclosure (explanation, source details, full
// quotation, mobile verse) opens, bring the expanded content into
// view: scrollIntoView walks up to the nearest scrollable ancestor,
// so on desktop the column scrolls on its own and on mobile the
// page scrolls. block:"nearest" moves only as far as needed —
// content already fully visible does not jump. Reduced-motion
// readers get an instant jump instead of a smooth scroll.
export function scrollExpandedIntoView(element) {
    if (!element || typeof element.scrollIntoView !== "function") return;
    const reducedMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "nearest",
    });
}
