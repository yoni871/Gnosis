// The Historical Interpretation column of the Doctrine workspace.
//
// DEMONSTRATION data only: the theologian entries shown here are
// placeholders pending research. The panel says so wherever an entry
// renders — a visible "Demonstration data" label, and every quotation,
// source title, and writing date labeled "pending verification". The
// theologian NAMES are historical figures; the LINK between a
// theologian and the passage is what is unverified. No quotation,
// title, or date is ever invented to fill the space: pending content
// renders as an explicit placeholder, never as a fact.
import { useEffect, useRef, useState } from "react";
import {
    DEMONSTRATION_NOTICE,
    EXPLANATION_PENDING_LABEL,
    QUOTATION_PENDING_LABEL,
    getWorkDateLabel,
    getWorkTitleLabel,
} from "../../data/doctrineStudies";
import { RESEARCH_NOTICE } from "../../data/doctrineStudy";
import { scrollExpandedIntoView } from "./scrollExpandedIntoView";

// Quotations longer than this are collapsed to three lines with a
// "Read full quotation" toggle, so a long quotation never pushes the
// timeline off the screen. Short quotations render in full with no
// toggle at all.
const QUOTATION_COLLAPSE_CHARS = 280;

export default function DoctrineInterpretationPanel({ interpretation, figure, work, passage, dateLabel = null, keyPassages = [], onSelectPassage = null, dataSource = "demonstration", eyebrow = "What the Fathers Said" }) {
    const [explanationOpen, setExplanationOpen] = useState(false);
    const [sourceDetailsOpen, setSourceDetailsOpen] = useState(false);
    const [quotationOpen, setQuotationOpen] = useState(false);
    const quotationBodyRef = useRef(null);
    const explanationBodyRef = useRef(null);
    const sourceDetailsBodyRef = useRef(null);
    // Opening a disclosure scrolls its expanded content into view
    // (within the column on desktop, the page on mobile).
    useEffect(() => { if (quotationOpen) scrollExpandedIntoView(quotationBodyRef.current); }, [quotationOpen]);
    useEffect(() => { if (explanationOpen) scrollExpandedIntoView(explanationBodyRef.current); }, [explanationOpen]);
    useEffect(() => { if (sourceDetailsOpen) scrollExpandedIntoView(sourceDetailsBodyRef.current); }, [sourceDetailsOpen]);
    // The origin of the data on screen. Demonstration data is labeled
    // as such everywhere; research data passed the §10 publication gate
    // and is labeled verified research. The default keeps every
    // existing rendering — and every existing test — unchanged.
    // "empty" (preview scaffold, nothing publishable yet) is honest
    // research state, never demonstration data.
    const isResearch = dataSource === "research" || dataSource === "empty";
    const sourceNotice = isResearch ? RESEARCH_NOTICE : DEMONSTRATION_NOTICE;

    // A new theologian starts with the quotation collapsed, even if
    // the previous one was expanded. This effect sits before the
    // empty-state return below: hooks must run on every render, even
    // for a passage with no entries.
    const interpretationId = interpretation?.id ?? null;
    useEffect(() => {
        setQuotationOpen(false);
    }, [interpretationId]);

    // A passage with no entries yet: an honest empty state, not
    // placeholder theologians. Entries are added only after research
    // verifies them.
    if (!interpretation || !figure) {
        return (
            <section className="doctrine-interpretation-panel" aria-label="Historical interpretation">
                <header className="doctrine-panel-header">
                    <p className="doctrine-panel-eyebrow">{eyebrow}</p>
                    </header>
                <p className="doctrine-interpretation-empty" role="status">
                    No historical interpretations have been added for {passage?.label ?? "this passage"} yet.
                </p>
                <p className="doctrine-interpretation-empty-note">
                    {isResearch
                        ? "Entries are added only after research is verified and editorially approved. "
                        : "Entries are added only after research verifies the link between a theologian and this passage. "}
                    {sourceNotice}
                </p>
            </section>
        );
    }

    const quotation = interpretation.quotation;
    const explanation = interpretation.explanation;
    const quotationTooLong = Boolean(quotation) && quotation.length > QUOTATION_COLLAPSE_CHARS;

    return (
        <section
            className="doctrine-interpretation-panel"
            aria-label={`Historical interpretation: ${figure.name} on ${passage?.label ?? ""}`}
        >
            <header className="doctrine-panel-header">
                <p className="doctrine-panel-eyebrow">{eyebrow}</p>
            </header>
            <h2 className="doctrine-interpretation-name">{figure.name}</h2>
            <p className="doctrine-interpretation-source">
                <span className="doctrine-interpretation-source-title">{getWorkTitleLabel(work)}</span>
                <span aria-hidden="true"> · </span>
                <span className="doctrine-interpretation-source-date">{dateLabel ?? getWorkDateLabel(work)}</span>
            </p>
            <div
                className={`doctrine-interpretation-quotation${quotationTooLong && !quotationOpen ? " doctrine-interpretation-quotation--collapsed" : ""}`}
                aria-label="Quotation"
            >
                {quotation ? (
                    <>
                        <blockquote id="doctrine-quotation-body" ref={quotationBodyRef}>
                            <p>{quotation}</p>
                            {interpretation.citation && <cite>{interpretation.citation}</cite>}
                        </blockquote>
                        {quotationTooLong && (
                            <button
                                type="button"
                                className="doctrine-interpretation-toggle"
                                aria-expanded={quotationOpen}
                                aria-controls="doctrine-quotation-body"
                                onClick={() => setQuotationOpen((open) => !open)}
                            >
                                <span>{quotationOpen ? "Show less" : "Read full quotation"}</span>
                                <span className="doctrine-toggle-chevron" aria-hidden="true">▾</span>
                            </button>
                        )}
                    </>
                ) : interpretation.quotationSummary ? (
                    <p className="doctrine-interpretation-summary">{interpretation.quotationSummary}</p>
                ) : (
                    <>
                    <p className="doctrine-placeholder" role="status">
                        {QUOTATION_PENDING_LABEL} — no quotation has been verified for this entry yet.
                    </p>
                    {interpretation.citation && <cite className="doctrine-interpretation-citation">{interpretation.citation}</cite>}
                    </>
                )}
            </div>
            {keyPassages.length > 0 && (
                <div className="doctrine-council-key-passages">
                    <h3>Key passages</h3>
                    <ul>
                        {keyPassages.map((item) => (
                            <li key={item.id}>
                                {onSelectPassage ? (
                                    <button type="button" className="doctrine-key-passage-chip" onClick={() => onSelectPassage(item.id)}>{item.label}</button>
                                ) : item.label}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <div className="doctrine-interpretation-explanation">
                <button
                    type="button"
                    className="doctrine-interpretation-toggle"
                    aria-expanded={explanationOpen}
                    aria-controls="doctrine-explanation-body"
                    onClick={() => setExplanationOpen((open) => !open)}
                >
                    <span>{explanationOpen ? "Hide explanation" : "Show explanation"}</span>
                    <span className="doctrine-toggle-chevron" aria-hidden="true">▾</span>
                </button>
                {explanationOpen && (
                    <div id="doctrine-explanation-body" className="doctrine-interpretation-explanation-body" ref={explanationBodyRef}>
                        {explanation ? (
                            <p>{explanation}</p>
                        ) : (
                            <p className="doctrine-placeholder" role="status">
                                {EXPLANATION_PENDING_LABEL} — no explanation has been verified for this entry yet.
                            </p>
                        )}
                    </div>
                )}
            </div>
            <div className="doctrine-interpretation-source-details">
                <button
                    type="button"
                    className="doctrine-interpretation-toggle"
                    aria-expanded={sourceDetailsOpen}
                    aria-controls="doctrine-source-details-body"
                    onClick={() => setSourceDetailsOpen((open) => !open)}
                >
                    <span>{sourceDetailsOpen ? "Hide source details" : "Source details"}</span>
                    <span className="doctrine-toggle-chevron" aria-hidden="true">▾</span>
                </button>
                {sourceDetailsOpen && (
                    <div id="doctrine-source-details-body" className="doctrine-interpretation-source-details-body" ref={sourceDetailsBodyRef}>
                        <dl>
                            <div>
                                <dt>Theologian</dt>
                                <dd>{figure.name}</dd>
                            </div>
                            <div>
                                <dt>Source title</dt>
                                <dd>{getWorkTitleLabel(work)}{isResearch ? "" : " — pending verification"}</dd>
                            </div>
                            <div>
                                <dt>Written</dt>
                                <dd>{dateLabel ?? getWorkDateLabel(work)}{isResearch ? "" : " — pending verification"}</dd>
                            </div>
                            {work?.edition && (
                                <div>
                                    <dt>Edition</dt>
                                    <dd>{work.edition}{work.translator ? ` · trans. ${work.translator}` : ""}</dd>
                                </div>
                            )}
                            <div>
                                <dt>Status</dt>
                                <dd>
                                    {isResearch
                                        ? interpretation.researchStatus
                                            ? `Verified research — ${interpretation.researchStatus}`
                                            : "Verified research"
                                        : "Demonstration data — pending verification"}
                                </dd>
                            </div>
                        </dl>
                    </div>
                )}
            </div>
        </section>
    );
}
