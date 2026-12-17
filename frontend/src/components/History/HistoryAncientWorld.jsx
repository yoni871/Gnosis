// The Ancient World section: the event's ### subsections as expandable
// subsections. Every subsection starts closed; every subsection is a
// real button, so the content is reachable by keyboard, touch, and
// screen reader alike.
//
// If a record has no recognized subsection headings, render its
// top-level prose directly so the Context tab never silently drops it.
import { useState } from "react";
import HistoryMarkdown from "./HistoryMarkdown";

export default function HistoryAncientWorld({ ancientWorld, subsections = [] }) {
    const [open, setOpen] = useState(() => new Set());
    if (subsections.length === 0) {
        const prose = ancientWorld?.markdown?.trim() ?? "";
        if (!prose) return null;
        return (
            <div className="history-ancient-world">
                <h2 id="history-section-ancient-world-heading">Ancient World</h2>
                <HistoryMarkdown markdown={ancientWorld.markdown} />
            </div>
        );
    }
    const toggle = (index) => {
        setOpen((current) => {
            const next = new Set(current);
            if (next.has(index)) next.delete(index);
            else next.add(index);
            return next;
        });
    };
    return (
        <div className="history-ancient-world">
            <h2 id="history-section-ancient-world-heading">Ancient World</h2>
            {subsections.map((sub, index) => {
                const isOpen = open.has(index);
                const buttonId = `history-ancient-sub-${index}-button`;
                const panelId = `history-ancient-sub-${index}-panel`;
                return (
                    <section key={sub.heading} className="history-ancient-subsection">
                        <h3>
                            <button
                                type="button"
                                id={buttonId}
                                aria-expanded={isOpen}
                                aria-controls={panelId}
                                onClick={() => toggle(index)}
                            >
                                <span>{sub.heading}</span>
                                <span aria-hidden="true">{isOpen ? "−" : "+"}</span>
                            </button>
                        </h3>
                        {isOpen && (
                            <div id={panelId} role="region" aria-labelledby={buttonId}>
                                <HistoryMarkdown markdown={sub.markdown} />
                            </div>
                        )}
                    </section>
                );
            })}
        </div>
    );
}
