import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const colorsCss = readFileSync(path.join(src, "styles/colors.css"), "utf8");

// Colors that are not part of the theme. Each entry removes only the
// named block from its file, so UI colors elsewhere in that file are
// still checked.
const EXCEPTIONS = {
    // Pen artwork shading and the rainbow swatch are drawings.
    "components/Scripture/VerseActions.css": /\.gnosis-(?:highlight-pen|pen-(?:barrel|cap|tip)|custom-color)\b[^{}]*\{[^{}]*\}/g,
    // Highlight colors are saved with a user's highlights as data.
    "components/Scripture/HighlightColorPicker.jsx": /(?:color: |useState\()"#[0-9A-F]{6}"/g,
    // A QR code needs a plain white background to scan in either theme.
    "components/MfaSettings.jsx": /\bbg-white\b/g,
    // A CSS mask uses black for opacity; it is never painted.
    "pages/TraceTheDoctrineTrinityPage.css": /mask-image:[^;]*;/g,
};

const COLOR = /(?<![\w&/-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b(?!-)|\b(?:rgb|hsl)a?\(|\b(?:oklch|oklab|lch|lab|hwb)\(/gi;
const NAMED_CSS = /:[^;{}]*(?<![\w-])(?:white|black|red|green|blue|gr[ae]y|gold|orange|brown|yellow|purple|pink)(?![\w-])[^;{}]*;/gi;
const PALETTE_UTILITY = /(?<![\w-])(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|placeholder|decoration|accent|caret|shadow)-(?:white|black|(?:red|green|blue|gray|slate|zinc|neutral|stone|amber|yellow|orange|emerald|teal|sky|indigo|violet|purple|pink|rose|lime|cyan|fuchsia)-\d+)\b/g;

function sourceFiles() {
    return readdirSync(src, { recursive: true })
        .map((file) => file.split(path.sep).join("/"))
        .filter((file) => /\.(?:css|jsx|js)$/.test(file)
            && !/\.test\.jsx?$/.test(file)
            && !/^(?:content|data|test|server)\//.test(file)
            && file !== "styles/colors.css");
}

function read(file) {
    return readFileSync(path.join(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
}

function hardcodedColors(file) {
    let text = read(file);
    if (!file.endsWith(".css")) text = text.replace(/^\s*\/\/.*$/gm, "");
    if (EXCEPTIONS[file]) text = text.replace(EXCEPTIONS[file], "");
    return [
        ...(text.match(COLOR) ?? []),
        ...(file.endsWith(".css") ? text.match(NAMED_CSS) ?? [] : text.match(PALETTE_UTILITY) ?? []),
    ];
}

function tokens(block) {
    return new Set([...block.matchAll(/^\s*(--[\w-]+):/gm)].map((match) => match[1]));
}

describe("central color system", () => {
    test("UI colors are defined only in styles/colors.css", () => {
        const found = Object.fromEntries(sourceFiles()
            .map((file) => [file, hardcodedColors(file)])
            .filter(([, colors]) => colors.length > 0));
        expect(found).toEqual({});
    });

    test("every exception still matches something", () => {
        for (const [file, pattern] of Object.entries(EXCEPTIONS)) {
            expect(readFileSync(path.join(src, file), "utf8"), file).toMatch(new RegExp(pattern.source));
        }
    });

    test("every color token used by a stylesheet or component is defined", () => {
        const all = [...sourceFiles(), "styles/colors.css"].map(read).join("\n");
        const defined = new Set([...all.matchAll(/(--[\w-]+)["'`]?\s*[:,]/g)].map((match) => match[1]));
        const missing = [...all.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]).filter((name) => !defined.has(name));
        expect([...new Set(missing)]).toEqual([]);
    });

    test("palette anchors stay the same in both themes", () => {
        const [, dark] = colorsCss.split('[data-theme="dark"]');
        expect(dark).toBeDefined();
        expect([...tokens(dark)].filter((name) => name.startsWith("--palette-"))).toEqual([]);
    });
});
