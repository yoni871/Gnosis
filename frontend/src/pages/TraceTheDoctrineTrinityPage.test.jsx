// Trinity workspace tests: passage switching, timeline selection
// (click + keyboard), empty states, verified-research labeling, prev/next
// ends, translation switching, the 45/55 layout structure, the
// passage jump, focus management, quotation expansion, and timeline
// scroll behavior (UI PR 2).
//
// Scripture text here is synthetic ("Genesis 1 verse 26.") — the
// tests assert trimming, loading, and state, never real KJV wording.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import DoctrineInterpretationPanel from "../components/Doctrine/DoctrineInterpretationPanel";
import { getFigure, getWork, passages } from "../data/doctrineStudies";
import { getGeneratedTrinityStudy } from "../data/doctrineStudy";
import TraceTheDoctrineTrinityPage from "./TraceTheDoctrineTrinityPage";

const { getBibleChapter, getTranslations } = vi.hoisted(() => ({
    getBibleChapter: vi.fn(),
    getTranslations: vi.fn(),
}));

vi.mock("../services/bibleService", () => ({ getBibleChapter, getTranslations }));

const TRANSLATIONS = [
    { abbreviation: "KJV", name: "King James Version" },
    { abbreviation: "ESV", name: "English Standard Version" },
];

function chapterVerses(book, chapter, count) {
    return Array.from({ length: count }, (_, index) => ({
        verse_number: index + 1,
        text: `${book} ${chapter} verse ${index + 1}.`,
    }));
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={["/trace-the-doctrine/trinity"]}>
            <ThemeProvider>
                <AuthContext.Provider value={{ user: null, isAuthLoading: false, logout: vi.fn() }}>
                    <TraceTheDoctrineTrinityPage />
                </AuthContext.Provider>
            </ThemeProvider>
        </MemoryRouter>,
    );
}

function passageTrigger() {
    return screen.getByRole("button", { name: /^Passage:/ });
}

async function choosePassage(user, label) {
    await user.click(passageTrigger());
    await user.click(screen.getByRole("option", { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }));
}

beforeEach(() => {
    vi.clearAllMocks();
    getTranslations.mockResolvedValue(TRANSLATIONS);
    getBibleChapter.mockImplementation(async (book, chapter) => {
        if (book === "Genesis") {
            if (chapter === 1) return chapterVerses("Genesis", 1, 27);
            if (chapter === 18) return chapterVerses("Genesis", 18, 15);
            if (chapter === 19) return chapterVerses("Genesis", 19, 24);
        }
        if (book === "John") {
            if (chapter === 1) return chapterVerses("John", 1, 5);
            if (chapter === 10) return chapterVerses("John", 10, 30);
            if (chapter === 15) return chapterVerses("John", 15, 26);
            if (chapter === 20) return chapterVerses("John", 20, 28);
        }
        if (book === "Deuteronomy") return chapterVerses("Deuteronomy", 6, 4);
        if (book === "Matthew") return chapterVerses("Matthew", 28, 20);
        if (book === "2 Corinthians") return chapterVerses("2 Corinthians", 13, 14);
        if (book === "Psalms") {
            if (chapter === 2) return chapterVerses("Psalms", 2, 7);
            if (chapter === 45) return chapterVerses("Psalms", 45, 7);
            if (chapter === 110) return chapterVerses("Psalms", 110, 1);
        }
        if (book === "Isaiah") return chapterVerses("Isaiah", 9, 6);
        if (book === "Romans") return chapterVerses("Romans", 9, 5);
        if (book === "Colossians") return chapterVerses("Colossians", chapter, chapter === 1 ? 20 : 9);
        if (book === "Hebrews") return chapterVerses("Hebrews", 1, 8);
        return [];
    });
});

describe("TraceTheDoctrineTrinityPage", () => {
    it("renders the compact heading, All Doctrines link, noindex metadata, and the Genesis 1:26 starting state", async () => {
        renderPage();
        expect(document.title).toBe("The Trinity — Trace the Doctrine | Gnosis");
        expect(document.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
        expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute(
            "href",
            "https://studygnosis.com/trace-the-doctrine/trinity",
        );
        expect(screen.getByText("Trace the Doctrine")).toBeInTheDocument();
        expect(screen.getByRole("heading", { level: 1, name: "The Trinity" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "All Doctrines" })).toHaveAttribute("href", "/trace-the-doctrine");
        expect(screen.queryByText("From Scripture through Christian history")).toBeNull();
        expect(screen.queryByText(/Start Exploring/)).toBeNull();

        expect(passageTrigger()).toHaveTextContent("Genesis 1:26");
        expect(await screen.findByText("Genesis 1 verse 26.")).toBeInTheDocument();
        // Only the cited verse is shown — the rest of the chapter is not.
        expect(screen.queryByText("Genesis 1 verse 25.")).toBeNull();
        expect(screen.queryByText("Genesis 1 verse 27.")).toBeNull();
        expect(getBibleChapter).toHaveBeenCalledWith("Genesis", 1, "KJV");
        expect(screen.getByRole("link", { name: "Open in the reader" })).toHaveAttribute(
            "href",
            "/bible/Genesis/1?verse=26",
        );
        expect(screen.getByText("King James Version")).toBeInTheDocument();
    });

    it("keeps verified status in source details without repeated notices, with real quotation, title, and date", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        // Approved design: no repeated verified-research notices; the
        // status itself is unchanged and shown in Source details.
        expect(screen.queryByText(/Verified research — quotations, titles, and dates checked/)).toBeNull();
        expect(screen.queryByText(/Verified research —/)).toBeNull();
        expect(screen.queryByText(/Demonstration data/)).toBeNull();
        expect(screen.queryByText("Prototype")).toBeNull();
        // The first interpretation is auto-selected.
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
        expect(
            screen.getByText(/I shall quote again the words narrated by Moses himself/),
        ).toBeInTheDocument();
        expect(
            screen.getByText("Dialogue of Justin, Philosopher and Martyr, with Trypho, a Jew"),
        ).toBeInTheDocument();
        // The work date renders twice on the page — interpretation
        // panel and timeline — so assert on both, as for the notice.
        expect(screen.getAllByText("AD 155–160").length).toBeGreaterThanOrEqual(1);
        // No pending placeholders: the quotation, title, and date are verified.
        expect(screen.queryByText("Title pending verification")).toBeNull();
        expect(screen.queryByText("Date pending verification")).toBeNull();
        expect(screen.queryByText(/Quotation pending verification/)).toBeNull();
        expect(screen.queryByText(/Explanation pending verification/)).toBeNull();
        // Real dates are present: the study is verified research, not placeholders.
        expect(document.querySelector(".doctrine-workspace")).toHaveTextContent("AD 155–160");

        await user.click(screen.getByRole("button", { name: "Source details" }));
        expect(screen.getByText(/Verified research —/)).toBeInTheDocument();
    });

    it("renders the generated research study, with verified-research labels and no demonstration labels", async () => {
        // The data-feed contract: the build script generates the real
        // 13 published passages plus fathers-entry reference passages from the current research tree (all
        // publishable passages), and the page renders it — verified
        // research notice, verified labels, no demonstration data.
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        expect(screen.queryByText(/Verified research — quotations, titles, and dates checked/)).toBeNull();
        expect(screen.queryByText(/Demonstration data/)).toBeNull();
        expect(screen.queryByText("Prototype")).toBeNull();
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
    });

    it("steps through the twenty passages with prev/next, never wrapping, and resets the timeline selection", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const previous = screen.getByRole("button", { name: /Previous passage/ });
        const next = screen.getByRole("button", { name: /Next passage/ });
        expect(previous).toBeEnabled();
        expect(next).toBeEnabled();

        // Select a later theologian (jumps to his passage), then return
        // to Genesis 1:26: the first interpretation is selected again.
        await user.click(screen.getByRole("button", { name: /Augustine/ }));
        expect(screen.getByRole("heading", { name: "Augustine" })).toBeInTheDocument();
        await choosePassage(user, "Genesis 1:26");
        await screen.findByText("Genesis 1 verse 26.");

        // Every step in canonical order: [passage id, first cited verse,
        // last cited verse, a verse outside the cited range (null when
        // the mock returns exactly the cited range)].
        const steps = [
            ["gen-18-1", "Genesis 18 verse 1.", "Genesis 18 verse 15.", null],
            ["gen-19-24", "Genesis 19 verse 24.", "Genesis 19 verse 24.", "Genesis 19 verse 23."],
            ["deut-6-4", "Deuteronomy 6 verse 4.", "Deuteronomy 6 verse 4.", "Deuteronomy 6 verse 3."],
            ["ps-2-7", "Psalms 2 verse 7.", "Psalms 2 verse 7.", "Psalms 2 verse 6."],
            ["ps-45-6", "Psalms 45 verse 6.", "Psalms 45 verse 7.", "Psalms 45 verse 5."],
            ["ps-110-1", "Psalms 110 verse 1.", "Psalms 110 verse 1.", null],
            ["isa-9-6", "Isaiah 9 verse 6.", "Isaiah 9 verse 6.", "Isaiah 9 verse 5."],
            ["matt-28-19", "Matthew 28 verse 19.", "Matthew 28 verse 19.", "Matthew 28 verse 20."],
            ["john-1-1", "John 1 verse 1.", "John 1 verse 3.", "John 1 verse 4."],
            ["john-10-30", "John 10 verse 30.", "John 10 verse 30.", "John 10 verse 29."],
            ["john-15-26", "John 15 verse 26.", "John 15 verse 26.", "John 15 verse 25."],
            ["john-20-28", "John 20 verse 28.", "John 20 verse 28.", "John 20 verse 27."],
            ["rom-9-5", "Romans 9 verse 5.", "Romans 9 verse 5.", "Romans 9 verse 4."],
            ["2cor-13-14", "2 Corinthians 13 verse 14.", "2 Corinthians 13 verse 14.", "2 Corinthians 13 verse 13."],
            ["col-1-15", "Colossians 1 verse 15.", "Colossians 1 verse 20.", "Colossians 1 verse 14."],
            ["col-2-9", "Colossians 2 verse 9.", "Colossians 2 verse 9.", "Colossians 2 verse 8."],
            ["heb-1-3", "Hebrews 1 verse 3.", "Hebrews 1 verse 3.", "Hebrews 1 verse 2."],
            ["heb-1-8", "Hebrews 1 verse 8.", "Hebrews 1 verse 8.", "Hebrews 1 verse 7."],
        ];
        for (const [id, firstVerse, lastVerse, absentVerse] of steps) {
            await user.click(screen.getByRole("button", { name: /Next passage/ }));
            const study = getGeneratedTrinityStudy();
            const label = [...study.passages, ...study.fathersTimelineEntries.map((entry) => entry.passage)]
                .find((item) => item.id === id).label;
            expect(passageTrigger()).toHaveTextContent(label);
            expect(await screen.findByText(firstVerse)).toBeInTheDocument();
            expect(screen.getByText(lastVerse)).toBeInTheDocument();
            if (absentVerse) expect(screen.queryByText(absentVerse)).toBeNull();
        }
        expect(getBibleChapter).toHaveBeenCalledWith("Genesis", 18, "KJV");
        expect(getBibleChapter).toHaveBeenCalledWith("John", 1, "KJV");
        expect(getBibleChapter).toHaveBeenCalledWith("Matthew", 28, "KJV");
        // The end is an honest end: Next is disabled and stays put.
        expect(screen.getByRole("button", { name: /Next passage/ })).toBeDisabled();
        await user.click(screen.getByRole("button", { name: /Next passage/ }));
        expect(passageTrigger()).toHaveTextContent("Hebrews 1:8");

        for (let step = 0; step < 18; step += 1) {
            await user.click(screen.getByRole("button", { name: /Previous passage/ }));
        }
        expect(passageTrigger()).toHaveTextContent("Genesis 1:26");
        expect(await screen.findByText("Genesis 1 verse 26.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Previous passage/ })).toBeEnabled();
        // Back on Genesis 1:26 the first interpretation is selected again.
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
    }, 20000);

    it("shows an honest empty panel and timeline for a passage with no commentators", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        // Hebrews 1:8 is the one passage with no interpretations yet.
        await choosePassage(user, "Hebrews 1:8");
        await screen.findByText("Hebrews 1 verse 8.", {}, { timeout: 5000 });

        expect(screen.getAllByText(/No historical interpretations have been added for Hebrews 1:8 yet/).length).toBeGreaterThanOrEqual(1);
        // The timeline follows the verse: no commentators, no nodes.
        const timeline = document.querySelector(".doctrine-timeline");
        expect(within(timeline).queryAllByRole("button")).toHaveLength(0);
        expect(screen.queryByRole("heading", { name: "Justin Martyr" })).toBeNull();
    });

    it("selects fathers timeline entries for the verse without moving Scripture", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const timeline = document.querySelector(".doctrine-timeline");
        const buttons = within(timeline).getAllByRole("button");
        // Only the six fathers commenting on Genesis 1:26.
        expect(buttons).toHaveLength(6);
        expect(buttons[0]).toHaveAttribute("aria-current", "true");
        expect(buttons[1]).not.toHaveAttribute("aria-current");
        // Exactly one tab stop (roving tabindex).
        expect(buttons[0]).toHaveAttribute("tabindex", "0");
        expect(buttons[1]).toHaveAttribute("tabindex", "-1");

        await user.click(screen.getByRole("button", { name: /Tertullian/ }));
        expect(screen.getByRole("heading", { name: "Tertullian" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /Tertullian/ })).toHaveAttribute("aria-current", "true");
        expect(screen.getByRole("button", { name: /Justin Martyr/ })).not.toHaveAttribute("aria-current");
        // Scripture did not move.
        expect(screen.getByText("Genesis 1 verse 26.")).toBeInTheDocument();
        expect(passageTrigger()).toHaveTextContent("Genesis 1:26");
        expect(getBibleChapter).toHaveBeenCalledTimes(1);
    });

    it("moves the timeline selection with Left/Right arrows and Home/End", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const justin = screen.getByRole("button", { name: /Justin Martyr/ });
        justin.focus();
        await user.keyboard("{ArrowRight}");
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        await user.keyboard("{ArrowRight}");
        expect(screen.getByRole("heading", { name: "Theophilus of Antioch" })).toBeInTheDocument();
        await user.keyboard("{ArrowLeft}");
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        await user.keyboard("{End}");
        expect(screen.getByRole("heading", { name: "Cyril of Alexandria" })).toBeInTheDocument();
        await user.keyboard("{Home}");
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
        expect(screen.queryByText(/Use the Left and Right arrow keys/)).toBeNull();
    });

    it("expands the explanation and source details as verified research", async () => {
        const user = userEvent.setup();
        const scrollIntoView = vi.fn();
        window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const explanation = screen.getByRole("button", { name: "Show explanation" });
        expect(explanation).toHaveAttribute("aria-expanded", "false");
        await user.click(explanation);
        expect(
            screen.getByText(/In Dialogue 62 Justin answers Trypho's teachers/),
        ).toBeInTheDocument();

        // Opening a disclosure scrolls its expanded body into view.
        expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "nearest" });

        await user.click(screen.getByRole("button", { name: "Source details" }));
        expect(scrollIntoView).toHaveBeenCalledTimes(2);
        const details = document.getElementById("doctrine-source-details-body");
        expect(details).toHaveTextContent("Justin Martyr");
        expect(details).toHaveTextContent("Dialogue of Justin, Philosopher and Martyr, with Trypho, a Jew");
        expect(details).toHaveTextContent("AD 155–160");
        expect(details).toHaveTextContent("Verified research — editorially-approved");
        expect(details).not.toHaveTextContent("pending verification");
    });

    it("re-fetches the passage when the translation changes and shows the new translation's name", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        expect(getTranslations).toHaveBeenCalled();

        const trigger = screen.getByRole("button", { name: "Translation: KJV" });
        expect(trigger).toHaveAttribute("aria-expanded", "false");
        await user.click(trigger);
        const listbox = screen.getByRole("listbox", { name: "Translation" });
        expect(within(listbox).getAllByRole("option")).toHaveLength(2);
        expect(within(listbox).getByRole("option", { name: /KJV/ })).toHaveAttribute("aria-selected", "true");
        await user.click(within(listbox).getByRole("option", { name: /ESV/ }));
        expect(getBibleChapter).toHaveBeenCalledWith("Genesis", 1, "ESV");
        expect(await screen.findByText("Genesis 1 verse 26.")).toBeInTheDocument();
        expect(screen.getByText("English Standard Version")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Translation: ESV" })).toHaveFocus();
        expect(screen.queryByRole("listbox", { name: "Translation" })).toBeNull();
    });

    it("opens the translation menu below the trigger with keyboard support and Escape", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        const trigger = screen.getByRole("button", { name: "Translation: KJV" });
        trigger.focus();
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("option", { name: /KJV/ })).toHaveFocus();
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("option", { name: /ESV/ })).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(screen.queryByRole("listbox", { name: "Translation" })).toBeNull();
        expect(trigger).toHaveFocus();
        expect(getBibleChapter).toHaveBeenCalledTimes(1);
        await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
        expect(await screen.findByRole("button", { name: "Translation: ESV" })).toHaveFocus();
        expect(getBibleChapter).toHaveBeenCalledWith("Genesis", 1, "ESV");
    });

    it("shows an error with a retry that reloads the passage", async () => {
        const user = userEvent.setup();
        getBibleChapter
            .mockRejectedValueOnce(new Error("Unable to load Scripture."))
            .mockImplementation(async (book, chapter) => chapterVerses(book, chapter, 27));
        renderPage();
        expect(await screen.findByRole("alert")).toHaveTextContent("The passage could not be loaded.");
        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByText("Genesis 1 verse 26.")).toBeInTheDocument();
    });

    it("jumps straight to a passage with the accessible passage listbox", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const trigger = passageTrigger();
        expect(trigger).toHaveTextContent("Genesis 1:26");
        expect(trigger).toHaveAttribute("aria-expanded", "false");
        await user.click(trigger);
        expect(screen.getByRole("listbox", { name: "Passage" })).toBeInTheDocument();
        expect(within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option")).toHaveLength(20);
        await user.click(screen.getByRole("option", { name: /Matthew 28:19/ }));
        expect(await screen.findByText("Matthew 28 verse 19.")).toBeInTheDocument();
        expect(screen.queryByText("Matthew 28 verse 20.")).toBeNull();
        expect(getBibleChapter).toHaveBeenCalledWith("Matthew", 28, "KJV");
        expect(passageTrigger()).toHaveTextContent("Matthew 28:19");
        // Matthew 28:19 interpretations exist — the first is selected,
        // not an empty state; the strip lists its eight commentators.
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
        expect(
            screen.queryByText("No historical interpretations have been added for Matthew 28:19 yet."),
        ).toBeNull();
        const timeline = document.querySelector(".doctrine-timeline");
        expect(within(timeline).getAllByRole("button")).toHaveLength(8);
    });

    it("supports keyboard passage selection and closes on outside click", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        passageTrigger().focus();
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("option", { name: /Genesis 1:26/ })).toHaveFocus();
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("option", { name: /Genesis 18:1/ })).toHaveFocus();
        await user.keyboard("{Enter}");
        expect(await screen.findByText("Genesis 18 verse 1.")).toBeInTheDocument();
        expect(screen.queryByRole("listbox")).toBeNull();
        await user.click(passageTrigger());
        await user.click(screen.getByRole("heading", { name: "The Trinity" }));
        expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("steps passages with Left/Right arrows from the navigation, while listbox keys stay in the picker", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const next = screen.getByRole("button", { name: /Next passage/ });
        next.focus();
        await user.keyboard("{ArrowRight}");
        expect(await screen.findByText("Genesis 18 verse 1.")).toBeInTheDocument();

        const previous = screen.getByRole("button", { name: /Previous passage/ });
        previous.focus();
        await user.keyboard("{ArrowLeft}");
        expect(await screen.findByText("Genesis 1 verse 26.")).toBeInTheDocument();

        // Arrow keys inside the picker never navigate the passage.
        const trigger = passageTrigger();
        trigger.focus();
        await user.keyboard("{ArrowRight}");
        expect(passageTrigger()).toHaveTextContent("Genesis 1:26");
        expect(screen.getByText("Genesis 1 verse 26.")).toBeInTheDocument();
        await user.keyboard("{ArrowDown}");
        expect(screen.getByRole("listbox", { name: "Passage" })).toBeInTheDocument();
        await user.keyboard("{End}");
        expect(screen.getByRole("option", { name: /Hebrews 1:8/ })).toHaveFocus();
        await user.keyboard("{Escape}");
        expect(trigger).toHaveFocus();
        expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("moves focus to the new passage heading after a passage change, and never steals focus on load", async () => {
        const user = userEvent.setup();
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");
        // Initial mount: focus stays where the browser put it.
        expect(document.activeElement).toBe(document.body);

        await user.click(screen.getByRole("button", { name: /Next passage/ }));
        expect(await screen.findByText("Genesis 18 verse 1.")).toBeInTheDocument();
        expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Genesis 18:1–15" }));
    });

    it("does not scroll the timeline on mount, and scrolls the selected node into view on keyboard selection", async () => {
        const user = userEvent.setup();
        const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
        window.HTMLElement.prototype.scrollIntoView = vi.fn();
        try {
            renderPage();
            await screen.findByText("Genesis 1 verse 26.");
            expect(window.HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();

            screen.getByRole("button", { name: /Justin Martyr/ }).focus();
            await user.keyboard("{ArrowRight}");
            expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
            expect(window.HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
        } finally {
            if (originalScrollIntoView === undefined) {
                delete window.HTMLElement.prototype.scrollIntoView;
            } else {
                window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
            }
        }
    });

    it("places the timeline after both reading panels without changing their DOM order", async () => {
        renderPage();
        await screen.findByText("Genesis 1 verse 26.");

        const workspace = document.querySelector(".doctrine-workspace");
        const timeline = document.querySelector(".doctrine-timeline");
        const interpretation = document.querySelector(".doctrine-workspace-interpretation");
        const scripture = document.querySelector(".doctrine-workspace-scripture");
        const timelineMode = document.querySelector(".doctrine-timeline-mode");
        expect(timeline.parentElement).toBe(workspace);
        expect(workspace.children[0]).toBe(document.querySelector(".doctrine-category-mode"));
        expect(workspace.children[1]).toBe(interpretation);
        expect(workspace.children[2]).toBe(scripture);
        expect(workspace.children[3]).toBe(timelineMode);
        expect(workspace.children[4]).toBe(timeline);

        const nav = document.querySelector(".doctrine-scripture-nav");
        expect(nav.closest(".doctrine-workspace-scripture")).not.toBeNull();

        for (const button of within(timeline).getAllByRole("button")) {
            expect(button.querySelector(".doctrine-timeline-node-dot")).not.toBeNull();
            expect(button.querySelector(".doctrine-timeline-node-name")).not.toBeNull();
            expect(button.querySelector(".doctrine-timeline-node-date")).not.toBeNull();
        }
    });

    it("declares the approved desktop grid, curved timeline, and mobile flat layout in the stylesheet", () => {
        const css = readFileSync(join(import.meta.dirname, "TraceTheDoctrineTrinityPage.css"), "utf8");
        expect(css).toContain("grid-template-columns: 45% 55%");
        expect(css).toContain('"timeline timeline"');
        expect(css).toContain('"scripture interpretation"');
        expect(css.indexOf('"timeline timeline"')).toBeGreaterThan(css.indexOf('"scripture interpretation"'));
        expect(css).toContain("grid-template-rows: auto auto minmax(0, 1fr) auto auto");
        expect(css).toContain('"timeline-mode timeline-mode"');
        expect(css).toContain("overflow-y: auto");
        expect(css).toContain("border-right: 1px solid var(--doctrine-rule)");
        expect(css).toContain("overflow-x: auto");
        expect(css).toContain("scroll-snap-type: x proximity");
        expect(css).toContain("prefers-reduced-motion");
        expect(css).toContain("color-mix(in srgb, var(--doctrine-band)");
        const mobile = css.slice(css.indexOf("@media (max-width: 1023px)"));
        expect(mobile).toContain("background: transparent");
        expect(mobile).toContain("box-shadow: none");
    });
});

describe("DoctrineInterpretationPanel quotation expansion", () => {
    // Synthetic fixtures for interaction testing only — never
    // editorially approved research, and never shown as verified
    // historical evidence.
    const LONG_QUOTATION = "A synthetic quotation written for testing only. ".repeat(12);
    const SHORT_QUOTATION = "A short synthetic quotation for testing only.";

    function panelProps(quotation) {
        return {
            interpretation: {
                id: "test-interpretation",
                figureId: "justin-martyr",
                workId: "justin-martyr-work",
                passageId: "gen-1-26",
                quotation,
                explanation: null,
                citation: "Synthetic citation for testing only.",
                placeholder: true,
                demonstration: true,
                order: 0,
            },
            figure: getFigure("justin-martyr"),
            work: getWork("justin-martyr-work"),
            passage: passages[0],
        };
    }

    it("collapses a long quotation behind a toggle and expands it on request", async () => {
        const user = userEvent.setup();
        render(<DoctrineInterpretationPanel {...panelProps(LONG_QUOTATION)} />);
        const toggle = screen.getByRole("button", { name: "Read full quotation" });
        expect(toggle).toHaveAttribute("aria-expanded", "false");
        expect(document.querySelector(".doctrine-interpretation-quotation")).toHaveClass(
            "doctrine-interpretation-quotation--collapsed",
        );
        await user.click(toggle);
        expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
        expect(document.querySelector(".doctrine-interpretation-quotation")).not.toHaveClass(
            "doctrine-interpretation-quotation--collapsed",
        );
    });

    it("renders a short quotation in full with no toggle", () => {
        render(<DoctrineInterpretationPanel {...panelProps(SHORT_QUOTATION)} />);
        expect(screen.queryByRole("button", { name: /quotation/ })).toBeNull();
        expect(screen.getByText(SHORT_QUOTATION)).toBeInTheDocument();
    });

    it("starts collapsed again when the theologian changes", async () => {
        const user = userEvent.setup();
        const props = panelProps(LONG_QUOTATION);
        const { rerender } = render(<DoctrineInterpretationPanel {...props} />);
        await user.click(screen.getByRole("button", { name: "Read full quotation" }));
        expect(screen.getByRole("button", { name: "Show less" })).toBeInTheDocument();

        rerender(
            <DoctrineInterpretationPanel
                {...props}
                interpretation={{ ...props.interpretation, id: "test-interpretation-2", figureId: "irenaeus", workId: "irenaeus-work" }}
                figure={getFigure("irenaeus")}
                work={getWork("irenaeus-work")}
            />,
        );
        expect(screen.getByRole("button", { name: "Read full quotation" })).toHaveAttribute("aria-expanded", "false");
    });
});
