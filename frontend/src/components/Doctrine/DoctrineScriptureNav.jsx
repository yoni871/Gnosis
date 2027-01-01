// Previous / next passage navigation and direct passage jump.
// The listbox opens upward from the bottom of the reading panel.
import { useEffect, useRef, useState } from "react";

export default function DoctrineScriptureNav({
    passageIndex,
    passageCount,
    previousLabel,
    nextLabel,
    passages = [],
    passageId,
    onSelectPassage,
    onPrevious,
    onNext,
}) {
    const isFirst = passageIndex <= 0;
    const isLast = passageIndex >= passageCount - 1;
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(passageIndex);
    const pickerRef = useRef(null);
    const triggerRef = useRef(null);
    const optionRefs = useRef([]);
    const selectedPassage = passages[passageIndex];

    useEffect(() => {
        if (!open) return undefined;
        optionRefs.current[activeIndex]?.focus();
        const closeOutside = (event) => {
            if (!pickerRef.current?.contains(event.target)) setOpen(false);
        };
        document.addEventListener("pointerdown", closeOutside);
        return () => document.removeEventListener("pointerdown", closeOutside);
    }, [open, activeIndex]);

    const openPicker = (index = passageIndex) => {
        setActiveIndex(index);
        setOpen(true);
    };

    const choose = (id) => {
        setOpen(false);
        if (id !== passageId) onSelectPassage?.(id);
        else triggerRef.current?.focus();
    };

    const onPickerKeyDown = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
            triggerRef.current?.focus();
        } else if (event.key === "Tab") {
            setOpen(false);
        } else if (open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            const next = event.key === "Home" ? 0
                : event.key === "End" ? passages.length - 1
                    : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + passages.length) % passages.length;
            setActiveIndex(next);
        } else if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            openPicker();
        }
    };

    const onNavKeyDown = (event) => {
        if (pickerRef.current?.contains(event.target)) return;
        if (event.key === "ArrowLeft" && !isFirst) {
            event.preventDefault();
            onPrevious?.();
        } else if (event.key === "ArrowRight" && !isLast) {
            event.preventDefault();
            onNext?.();
        }
    };

    return (
        <nav className="doctrine-scripture-nav" aria-label="Passages in this study" onKeyDown={onNavKeyDown}>
            <button type="button" className="doctrine-scripture-nav-button"
                disabled={isFirst} onClick={onPrevious}
                aria-label={previousLabel ? `Previous passage: ${previousLabel}` : "Previous passage"}>
                <span aria-hidden="true">←</span> Previous
            </button>
            <div className="doctrine-passage-picker" ref={pickerRef} onKeyDown={onPickerKeyDown}>
                <button id="doctrine-passage-trigger" ref={triggerRef} type="button"
                    className="doctrine-passage-trigger" aria-label={`Passage: ${selectedPassage?.label ?? "No published passages yet"}`}
                    aria-haspopup="listbox" aria-expanded={open} aria-controls="doctrine-passage-listbox"
                    disabled={passageCount === 0}
                    onClick={() => open ? setOpen(false) : openPicker()}>
                    <span className="doctrine-passage-trigger-label">{selectedPassage?.label ?? "No published passages yet"}</span>
                    <span className="doctrine-passage-chevron" aria-hidden="true">⌄</span>
                </button>
                {open && (
                    <div id="doctrine-passage-listbox" className="doctrine-passage-listbox"
                        role="listbox" aria-label="Passage">
                        {passages.map((passage, index) => (
                            <button key={passage.id} ref={(element) => { optionRefs.current[index] = element; }}
                                type="button" role="option" tabIndex={index === activeIndex ? 0 : -1}
                                aria-selected={passage.id === passageId}
                                className="doctrine-passage-option"
                                onClick={() => choose(passage.id)}>
                                <span>{passage.label}</span>
                                <span className="doctrine-passage-position">{index + 1} of {passageCount}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>
            <button type="button" className="doctrine-scripture-nav-button"
                disabled={isLast} onClick={onNext}
                aria-label={nextLabel ? `Next passage: ${nextLabel}` : "Next passage"}>
                Next <span aria-hidden="true">→</span>
            </button>
        </nav>
    );
}
