// The Trace the Doctrine study workspace: on desktop Scripture (45%, open) beside its
// historical interpretation (55%); on mobile the interpretation comes
// first and the verse is a disclosure, closed by default. The timeline
// follows both panels as a full-width bottom dock. Desktop grid areas place
// Scripture in the left column.
//
// State lives here: the selected passage index, the selected
// interpretation, and the translation (KJV by default). Changing the
// passage re-derives that passage's interpretations and timeline and
// auto-selects the first available interpretation (or the empty state
// when none exists); Scripture stays visible while interpretations
// change. Selecting a timeline node updates the interpretation panel
// WITHOUT changing Scripture. A user-initiated passage change also
// moves focus to the Scripture heading (see passageFocusSignal),
// so keyboard and screen-reader users land on the new passage
// instead of staying on the navigation.
//
// The workspace renders from a study (`../../data/doctrineStudy.js`):
// by default the labeled demonstration study, or a research study
// built from adapter output when one is passed. A research study
// contains only records that passed the standards §10 publication
// gate, so nothing draft can render as published research — and when
// no research study is passed, the workspace renders exactly as it
// always has.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { demonstrationStudy } from "../../data/doctrineStudy";
import { getTranslations } from "../../services/bibleService";
import {
    DoctrineCouncilExplanationPanel,
    DoctrineCouncilPrimaryPanel,
} from "./DoctrineCouncilPanels";
import DoctrineInterpretationPanel from "./DoctrineInterpretationPanel";
import DoctrineScriptureNav from "./DoctrineScriptureNav";
import DoctrineScripturePanel from "./DoctrineScripturePanel";
import DoctrineTimeline from "./DoctrineTimeline";

// The reader's public-domain default, shared with the History
// Scripture companion.
const DOCTRINE_DEFAULT_TRANSLATION = "KJV";

export default function DoctrineWorkspace({ study, doctrine = null }) {
    // The study this render uses: the one passed in, or the
    // demonstration study. The page passes nothing today, so the
    // workspace renders the labeled demonstration data.
    const activeStudy = study ?? demonstrationStudy;
    const { getFigure, getInterpretationsForPassage, getWork } = activeStudy;
    const fathersTimelineEntries = activeStudy.fathersTimelineEntries ?? [];
    // Scripture navigation covers published passages plus the reference
    // passages of fathers timeline entries (approved interpretations),
    // in canonical order. No unpublished passage claims render.
    const passages = [
        ...activeStudy.passages,
        ...fathersTimelineEntries
            .map((entry) => entry.passage).filter(Boolean)
            .filter((item) => !activeStudy.passages.some((passage) => passage.id === item.id)),
    ]
        .filter((item, index, all) => all.findIndex((passage) => passage.id === item.id) === index);
    if (fathersTimelineEntries.length > 0) {
        passages.sort((a, b) => (a.inventoryOrder ?? Infinity) - (b.inventoryOrder ?? Infinity)
            || (a.canonicalOrder ?? 0) - (b.canonicalOrder ?? 0)
            || a.startChapter - b.startChapter
            || a.startVerse - b.startVerse);
    }
    const [searchParams, setSearchParams] = useSearchParams();
    const requestedPassageIndex = passages.findIndex((item) => item.id === searchParams.get("passage"));
    const defaultPassageIndex = Math.max(0, passages.findIndex((item) => item.id === "gen-1-26"));
    const passageIndex = requestedPassageIndex >= 0 ? requestedPassageIndex : defaultPassageIndex;
    const selectedInterpretationId = searchParams.get("interpretation");
    const [translation, setTranslation] = useState(DOCTRINE_DEFAULT_TRANSLATION);
    const [translations, setTranslations] = useState([]);
    // Counts user-initiated passage changes. The Scripture panel is
    // keyed by passage + translation, so it remounts on a change; it
    // focuses its heading only when this signal is non-zero, which
    // never happens on the initial mount — the page never steals
    // focus on load.
    const [passageFocusSignal, setPassageFocusSignal] = useState(0);
    const [translationFocusSignal, setTranslationFocusSignal] = useState(0);
    const [timelineMode, setTimelineMode] = useState("fathers");
    const [categoryId, setCategoryId] = useState("all");
    const categories = doctrine?.categories ?? [];
    const [selectedCouncilMilestoneId, setSelectedCouncilMilestoneId] = useState(null);

    // The translation catalog (GET /api/translations, the same call the
    // reader uses). A failed catalog load is not fatal: the selector
    // falls back to KJV alone and the passage still loads.
    useEffect(() => {
        let cancelled = false;
        getTranslations()
            .then((list) => {
                if (!cancelled) setTranslations(Array.isArray(list) ? list : []);
            })
            .catch(() => {
                if (!cancelled) setTranslations([]);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const visiblePassages = categoryId === "all"
        ? passages
        : passages.filter((item) => item.categoryId === categoryId);
    const requestedVisibleIndex = visiblePassages.findIndex(
        (item) => item.id === searchParams.get("passage"),
    );
    const visiblePassageIndex = requestedVisibleIndex >= 0
        ? requestedVisibleIndex
        : Math.max(0, visiblePassages.findIndex(
            (item) => item.id === passages[passageIndex]?.id,
        ));
    const passage = visiblePassages[visiblePassageIndex];
    const interpretations = passage ? getInterpretationsForPassage(passage.id) : [];
    // Auto-select the first available interpretation for the passage;
    // a passage with no entries yields the empty state. A selection
    // from another passage never leaks across: if the stored id is not
    // among this passage's interpretations, the first one wins.
    const requestedFatherEntry = fathersTimelineEntries.find(
        (entry) => entry.id === selectedInterpretationId,
    ) ?? null;
    // Parity with Trinity's opening state (a father is always shown):
    // when the passage has no passage-linked interpretation and the
    // reader has not picked a timeline entry, fall back to the first
    // fathers entry linked to the active category, else the first
    // entry overall — never an empty panel beside a full timeline.
    const categoryFatherEntry = categoryId === "all"
        ? null
        : fathersTimelineEntries.find((entry) => (entry.passageIds ?? []).some(
            (id) => passages.find((item) => item.id === id)?.categoryId === categoryId,
        )) ?? null;
    const selectedFatherEntry = requestedFatherEntry
        ?? (categories.length > 0 && doctrine?.id !== "trinity" && interpretations.length === 0
            ? categoryFatherEntry ?? fathersTimelineEntries[0] ?? null
            : null);
    const selectedInterpretation = selectedFatherEntry?.interpretation
        ?? interpretations.find((entry) => entry.id === selectedInterpretationId)
        ?? interpretations[0]
        ?? null;
    const selectedFigure = selectedFatherEntry?.figure
        ?? (selectedInterpretation ? getFigure(selectedInterpretation.figureId) : null);
    const selectedWork = selectedFatherEntry?.work
        ?? (selectedInterpretation ? getWork(selectedInterpretation.workId) : null);
    const timelineEntries = fathersTimelineEntries.length > 0
        ? fathersTimelineEntries.map((entry) => ({
            dateLabel: entry.dateLabel,
            interpretation: entry.interpretation,
            figure: entry.figure,
            work: entry.work
                ? { ...entry.work, date: { ...entry.work.date, label: entry.dateLabel } }
                : { date: { label: entry.dateLabel } },
        }))
        : interpretations.map((interpretation) => ({
            interpretation,
            figure: getFigure(interpretation.figureId),
            work: getWork(interpretation.workId),
        }));
    const councilMilestones = activeStudy.councilMilestones ?? [];
    const selectedCouncilMilestone =
        councilMilestones.find((milestone) => milestone.id === selectedCouncilMilestoneId) ??
        councilMilestones[0] ??
        null;
    // Adapt milestones to the existing timeline's entry shape. The
    // horizontal timeline component and its styling are unchanged;
    // only the milestone set feeding it switches.
    const councilTimelineEntries = councilMilestones.map((milestone) => ({
        interpretation: { id: milestone.id },
        // Node label only: the full title (with its date parenthetical
        // and subtitle) renders in the body panels; the strip shows the
        // short name so the last node is not clipped by the axis arrow.
        // Drop the em-dash subtitle, any ", Chapter …" suffix, and a
        // trailing date parenthetical, so every doctrine's Westminster
        // node reads the same short form ("Westminster Confession" /
        // "Westminster Confession of Faith") instead of carrying its
        // chapter locator into the strip.
        figure: { name: milestone.title
            .split(/\s+—\s+/)[0]
            .replace(/,\s*Chapter\b.*$/, "")
            .replace(/\s*\([^)]*\)\s*$/, "") },
        work: { date: milestone.date },
    }));
    const isCouncilMode = timelineMode === "councils";

    const goToPassage = (index) => {
        if (index < 0 || index >= passages.length) return;
        const next = new URLSearchParams(searchParams);
        next.set("passage", passages[index].id);
        next.delete("interpretation");
        setSearchParams(next, { replace: true });
        setTranslationFocusSignal(0);
        setPassageFocusSignal((signal) => signal + 1);
    };

    const changeTranslation = (value) => {
        setTranslation(value);
        setTranslationFocusSignal((signal) => signal + 1);
    };

    const selectPassage = (id) => {
        const index = passages.findIndex((item) => item.id === id);
        if (index >= 0) goToPassage(index);
    };

    const selectInterpretation = (id) => {
        const fatherEntry = fathersTimelineEntries.find((entry) => entry.id === id);
        // Keep the category filter and the displayed passage in sync:
        // a timeline click must never leave the URL naming a passage
        // the category filter hides (the Augustine mismatch).
        // Only follow when a category filter is active: from
        // "All categories" a timeline click must not silently narrow
        // the verse list to the clicked passage's category.
        if (categoryId !== "all" && fatherEntry?.passage?.categoryId) setCategoryId(fatherEntry.passage.categoryId);
        else if (categoryId !== "all" && fatherEntry?.passage) setCategoryId("all");
        const next = new URLSearchParams(searchParams);
        next.set("passage", fatherEntry?.passage?.id ?? passage?.id ?? "");
        next.set("interpretation", id);
        setSearchParams(next, { replace: true });
    };

    // Verse/passage selector: enumerates the active category's
    // passages (visiblePassages) on desktop and mobile, in both
    // timeline modes. In council mode choosing a passage returns to
    // the fathers view for that passage, like a key-passage chip.
    const activeCategory = categories.find((category) => category.id === categoryId) ?? null;
    // Always render the selector, even when the active category has
    // zero published passages (Trinity T1/T10): it shows a disabled
    // "No published passages yet" state instead of disappearing, and
    // the category dropdown above stays usable to leave the category.
    const passageNav = (
        <DoctrineScriptureNav
            passageIndex={visiblePassageIndex}
            passageCount={visiblePassages.length}
            previousLabel={visiblePassageIndex > 0 ? visiblePassages[visiblePassageIndex - 1]?.label : null}
            nextLabel={visiblePassageIndex < visiblePassages.length - 1 ? visiblePassages[visiblePassageIndex + 1]?.label : null}
            passages={visiblePassages}
            passageId={passage?.id ?? null}
            onSelectPassage={(id) => { setTimelineMode("fathers"); selectPassage(id); }}
            onPrevious={() => { setTimelineMode("fathers"); selectPassage(visiblePassages[visiblePassageIndex - 1]?.id); }}
            onNext={() => { setTimelineMode("fathers"); selectPassage(visiblePassages[visiblePassageIndex + 1]?.id); }}
        />
    );

    return (
        <div className="doctrine-workspace">
            {activeStudy.source === "demonstration" && (
                <p className="doctrine-workspace-notice" role="note">
                    <span className="doctrine-pill doctrine-workspace-notice-pill">Prototype</span>
                    <span className="doctrine-workspace-notice-label">Demonstration data</span>
                    <span>{activeStudy.notice}</span>
                </p>
            )}
            {categories.length > 0 && (
                <div className="doctrine-category-mode">
                    <label htmlFor="doctrine-category-select">Category</label>
                    <select
                        id="doctrine-category-select"
                        value={categoryId}
                        onChange={(event) => {
                            const nextCategory = event.target.value;
                            setCategoryId(nextCategory);
                            setTimelineMode("fathers");
                            const first = nextCategory === "all"
                                ? passages[0]
                                : passages.find((item) => item.categoryId === nextCategory);
                            if (first) selectPassage(first.id);
                        }}
                    >
                        <option value="all">All categories</option>
                        {categories.map((category) => (
                            <option key={category.id} value={category.id}>{category.label}</option>
                        ))}
                    </select>
                </div>
            )}
            <>
            <div className="doctrine-workspace-interpretation">
                {isCouncilMode ? (
                    <DoctrineCouncilExplanationPanel milestone={selectedCouncilMilestone} onSelectPassage={(id) => { setTimelineMode("fathers"); selectPassage(id); }} />
                ) : (
                <DoctrineInterpretationPanel
                    key={selectedInterpretation?.id ?? "none"}
                    interpretation={selectedInterpretation}
                    figure={selectedFigure}
                    work={selectedWork}
                    passage={passage ?? { label: activeCategory?.label ?? "this category" }}
                    dateLabel={selectedFatherEntry?.dateLabel ?? null}
                    keyPassages={(selectedFatherEntry?.keyPassages ?? []).filter((item) => passages.some((passageItem) => passageItem.id === item.id))}
                    onSelectPassage={selectPassage}
                    dataSource={activeStudy.source}
                    eyebrow={selectedFatherEntry?.entryKind === "later-formulation"
                        ? "Later Formulation"
                        : "What the Fathers Said"}
                />
                )}
            </div>
            <div className="doctrine-workspace-scripture">
                {isCouncilMode ? (
                    <>
                    <DoctrineCouncilPrimaryPanel milestone={selectedCouncilMilestone} />
                    {passageNav}
                    </>
                ) : !passage ? (
                <>
                <section className="doctrine-scripture-panel doctrine-scripture-empty" aria-label="Scripture">
                    <p className="doctrine-panel-eyebrow">Scripture</p>
                    <h2 className="doctrine-panel-title">{activeCategory?.label ?? "No passages yet"}</h2>
                    <p className="doctrine-scripture-empty-note" role="status">
                        No published passages in this category yet — verified
                        research will appear here as it is approved. Choose
                        another category above to keep reading.
                    </p>
                </section>
                {passageNav}
                </>
                ) : (
                <>
                {/* Keyed by passage + translation: a change remounts
                    the panel, resetting its loading state — the same
                    pattern as the History Scripture companion. */}
                <DoctrineScripturePanel
                    key={`${passage.id}:${translation}`}
                    passage={passage}
                    translation={translation}
                    translations={translations}
                    onTranslationChange={changeTranslation}
                    focusHeadingSignal={passageFocusSignal}
                    focusTranslationSignal={translationFocusSignal}
                >
                    {passageNav}
                </DoctrineScripturePanel>
                </>
                )}
            </div>
            </>
            <div className="doctrine-timeline-mode">
                <label htmlFor="doctrine-timeline-mode-select">Timeline</label>
                <select
                    id="doctrine-timeline-mode-select"
                    value={timelineMode}
                    onChange={(event) => setTimelineMode(event.target.value)}
                >
                    <option value="fathers">Fathers &amp; Interpretations</option>
                    <option value="councils">Councils &amp; Controversies</option>
                </select>
            </div>
            <DoctrineTimeline
                entries={isCouncilMode ? councilTimelineEntries : timelineEntries}
                selectedId={isCouncilMode ? selectedCouncilMilestone?.id ?? null : selectedInterpretation?.id ?? null}
                passage={isCouncilMode ? { label: "Councils & Controversies" } : passage}
                onSelect={isCouncilMode ? setSelectedCouncilMilestoneId : selectInterpretation}
                dataSource={activeStudy.source}
            />
        </div>
    );
}
