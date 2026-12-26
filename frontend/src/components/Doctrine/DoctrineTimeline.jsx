// The timeline strip at the bottom of the Doctrine workspace's right
// column, beneath the interpretation panel.
//
// No library, no proportional-to-year axis: the strip is evenly spaced,
// one node per interpretation, in the passage's provisional order —
// even spacing claims sequence, not elapsed time. Writing dates appear
// as labels, not as positions, and every date here is pending
// verification (the entries are demonstration data).
//
// Navigation is click/tap on a node, or keyboard only: Left/Right
// arrows move between entries, Home/End jump to the first/last, with
// roving tabindex and a visible focus indicator. Selecting a node
// updates the interpretation panel WITHOUT changing Scripture. A
// passage with no entries shows an honest empty state, not placeholder
// theologians.
//
// Scrolling a node into view happens only on a user selection (click
// or keyboard): the strip never scrolls on mount or when the passage
// changes, so the page stays where the reader put it.
import { useEffect, useId, useRef, useState } from "react";
import { getWorkDateLabel } from "../../data/doctrineStudies";

// The timeline axis is a gentle arc: y = 22 - 13*sin(pi*t) across the
// strip's full scroll width (compact header, owner 2026-12-17: title +
// timeline ~15% of viewport height). Node dots sit on the curve via
// per-node --dy offsets measured after layout.
const curveY = (t) => 22 - 13 * Math.sin(Math.PI * t);

export default function DoctrineTimeline({
    entries = [],
    selectedId,
    passage,
    onSelect,
    dataSource = "demonstration",
}) {
    const nodeRefs = useRef([]);
    // The origin of the data on screen, same as the interpretation
    // panel: demonstration data is labeled as such; research data
    // passed the §10 publication gate and is labeled verified research.
    void dataSource;
    const currentIndex = entries.findIndex((entry) => entry.interpretation.id === selectedId);
    // Roving tabindex needs exactly one tab stop: the selected entry
    // when one is selected, otherwise the first node.
    const focusIndex = currentIndex >= 0 ? currentIndex : 0;
    const stripRef = useRef(null);
    const dockRef = useRef(null);
    const gradientId = useId().replace(/[^a-zA-Z0-9]/g, "");
    const [curve, setCurve] = useState(null);

    // Reserve the dock's real height in the mobile reading flow. Text wraps
    // differently across viewport widths and font settings, so a fixed
    // padding guess could hide the final passage controls under the dock.
    useEffect(() => {
        const dock = dockRef.current;
        const workspace = dock?.closest('.doctrine-workspace');
        if (!dock || !workspace) return undefined;
        const measure = () => workspace.style.setProperty('--doctrine-dock-height', `${dock.getBoundingClientRect().height}px`);
        measure();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        observer?.observe(dock);
        window.addEventListener('resize', measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', measure);
            workspace.style.removeProperty('--doctrine-dock-height');
        };
    }, []);

    useEffect(() => {
        const strip = stripRef.current;
        if (!strip || entries.length === 0) return undefined;
        const draw = () => {
            const width = strip.scrollWidth;
            const height = strip.clientHeight;
            if (!width || !height) return;
            const stripRect = strip.getBoundingClientRect();
            const points = [];
            for (let i = 0; i <= 120; i += 1) {
                const x = 16 + ((width - 32) * i) / 120;
                points.push(`${x.toFixed(1)} ${curveY(x / width).toFixed(1)}`);
            }
            const offsets = nodeRefs.current.map((node) => {
                const dot = node?.querySelector(".doctrine-timeline-node-dot");
                if (!dot) return 0;
                const rect = dot.getBoundingClientRect();
                const centerX = rect.left - stripRect.left + strip.scrollLeft + rect.width / 2;
                return curveY(centerX / width) - 15.5;
            });
            setCurve((previous) => {
                const next = { width, height, path: `M${points.join(" L")}`, offsets };
                return previous
                    && previous.width === next.width
                    && previous.height === next.height
                    && previous.path === next.path
                    && previous.offsets.every((value, i) => Math.abs(value - next.offsets[i]) < 0.05)
                    ? previous
                    : next;
            });
        };
        draw();
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null;
        observer?.observe(strip);
        window.addEventListener("resize", draw);
        document.fonts?.ready?.then(draw).catch(() => {});
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", draw);
        };
    }, [entries.length, selectedId]);

    const scrollNodeIntoView = (index) => {
        const node = nodeRefs.current[index];
        if (!node) return;
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        // jsdom (tests) has no scrollIntoView; guard the call.
        node.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reduced ? "auto" : "smooth" });
    };

    const select = (index) => {
        const entry = entries[index];
        if (!entry) return;
        onSelect?.(entry.interpretation.id);
        nodeRefs.current[index]?.focus();
        scrollNodeIntoView(index);
    };

    const onKeyDown = (event) => {
        if (entries.length === 0) return;
        // Move relative to the focused node (not necessarily the selected
        // entry): the strip is navigable even with no entry selected.
        const focusedIndex = nodeRefs.current.findIndex((node) => node === document.activeElement);
        const from = focusedIndex >= 0 ? focusedIndex : focusIndex;
        if (event.key === "ArrowLeft") {
            event.preventDefault();
            select((from - 1 + entries.length) % entries.length);
        } else if (event.key === "ArrowRight") {
            event.preventDefault();
            select((from + 1) % entries.length);
        } else if (event.key === "Home") {
            event.preventDefault();
            select(0);
        } else if (event.key === "End") {
            event.preventDefault();
            select(entries.length - 1);
        }
    };

    return (
        <nav ref={dockRef} className="doctrine-timeline" aria-label={`Historical interpretations of ${passage?.label ?? "this passage"}`}>
            <header className="doctrine-timeline-header">
                <p className="doctrine-panel-eyebrow">Historical Timeline</p>
            </header>
            {entries.length === 0 ? (
                <p className="doctrine-timeline-empty" role="status">
                    No historical interpretations have been added for {passage?.label ?? "this passage"} yet.
                    The timeline will list interpreters here once research verifies them.
                </p>
            ) : (
                <>
                    <ul
                        ref={stripRef}
                        className="doctrine-timeline-strip"
                        onKeyDown={onKeyDown}
                    >
                        {curve && (
                            <li className="doctrine-timeline-curve-item" aria-hidden="true">
                                <svg
                                    className="doctrine-timeline-curve"
                                    width={curve.width}
                                    height={curve.height}
                                    aria-hidden="true"
                                    focusable="false"
                                >
                                    <defs>
                                        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
                                            <stop offset="0" className="doctrine-timeline-curve-stop-start" />
                                            <stop offset="1" className="doctrine-timeline-curve-stop-end" />
                                        </linearGradient>
                                    </defs>
                                    <path d={curve.path} className="doctrine-timeline-curve-glow" />
                                    <path d={curve.path} className="doctrine-timeline-curve-axis" stroke={`url(#${gradientId})`} />
                                    <polygon
                                        className="doctrine-timeline-curve-arrow"
                                        points={`${curve.width - 6},22 ${curve.width - 17},17.5 ${curve.width - 17},26.5`}
                                    />
                                </svg>
                            </li>
                        )}
                        {entries.map((entry, index) => {
                            const isCurrent = entry.interpretation.id === selectedId;
                            return (
                                <li key={entry.interpretation.id} className="doctrine-timeline-node-item">
                                    <button
                                        ref={(element) => {
                                            nodeRefs.current[index] = element;
                                        }}
                                        type="button"
                                        className={`doctrine-timeline-node${isCurrent ? " doctrine-timeline-node--current" : ""}`}
                                        aria-current={isCurrent ? "true" : undefined}
                                        style={{ "--dy": `${(curve?.offsets[index] ?? 0).toFixed(1)}px` }}
                                        tabIndex={index === focusIndex ? 0 : -1}
                                        onClick={() => select(index)}
                                    >
                                        <span className="doctrine-timeline-node-dot" aria-hidden="true" />
                                        <span className="doctrine-timeline-node-name">{entry.figure.name}</span>
                                        <span className="doctrine-timeline-node-date">
                                            {entry.dateLabel ?? getWorkDateLabel(entry.work)}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}
        </nav>
    );
}
