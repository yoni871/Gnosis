import { useEffect, useRef, useState } from "react";

export default function DoctrineTranslationPicker({ translation, translations, onChange, triggerRef }) {
    const options = translations.length > 0 ? translations : [{ abbreviation: "KJV", name: "King James Version" }];
    const selectedIndex = Math.max(0, options.findIndex((item) => item.abbreviation === translation));
    const [open, setOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState(selectedIndex);
    const pickerRef = useRef(null);
    const optionRefs = useRef([]);

    useEffect(() => {
        if (!open) return undefined;
        optionRefs.current[activeIndex]?.focus();
        const closeOutside = (event) => {
            if (!pickerRef.current?.contains(event.target)) setOpen(false);
        };
        document.addEventListener("pointerdown", closeOutside);
        return () => document.removeEventListener("pointerdown", closeOutside);
    }, [open, activeIndex]);

    const choose = (value) => {
        setOpen(false);
        if (value !== translation) onChange?.(value);
        else triggerRef.current?.focus();
    };

    const onKeyDown = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
            triggerRef.current?.focus();
        } else if (event.key === "Tab") {
            setOpen(false);
        } else if (open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            setActiveIndex(event.key === "Home" ? 0
                : event.key === "End" ? options.length - 1
                    : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
        } else if (!open && ["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            setActiveIndex(selectedIndex);
            setOpen(true);
        }
    };

    return (
        <div className="doctrine-translation-picker" ref={pickerRef} onKeyDown={onKeyDown}>
            <button id="doctrine-translation-trigger" ref={triggerRef} type="button"
                className="doctrine-translation-trigger" aria-label={`Translation: ${translation}`}
                aria-haspopup="listbox" aria-expanded={open} aria-controls="doctrine-translation-listbox"
                onClick={() => {
                    if (open) setOpen(false);
                    else { setActiveIndex(selectedIndex); setOpen(true); }
                }}>
                <span>{translation}</span>
                <span className="doctrine-translation-chevron" aria-hidden="true">⌄</span>
            </button>
            {open && (
                <div id="doctrine-translation-listbox" className="doctrine-translation-listbox"
                    role="listbox" aria-label="Translation">
                    {options.map((item, index) => (
                        <button key={item.abbreviation} ref={(element) => { optionRefs.current[index] = element; }}
                            type="button" role="option" tabIndex={index === activeIndex ? 0 : -1}
                            aria-selected={item.abbreviation === translation}
                            className="doctrine-translation-option" onClick={() => choose(item.abbreviation)}>
                            <span className="doctrine-translation-code">{item.abbreviation}</span>
                            <span className="doctrine-translation-name">{item.name}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
