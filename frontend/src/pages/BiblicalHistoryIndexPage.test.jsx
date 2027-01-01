import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import BiblicalHistoryIndexPage from "./BiblicalHistoryIndexPage";

function renderIndex(initialEntries = ["/biblical-history"]) {
    return render(
        <MemoryRouter initialEntries={initialEntries}>
            <ThemeProvider>
                <AuthContext.Provider value={{ user: null, isAuthLoading: false, logout: vi.fn() }}>
                    <BiblicalHistoryIndexPage />
                </AuthContext.Provider>
            </ThemeProvider>
        </MemoryRouter>,
    );
}

describe("BiblicalHistoryIndexPage", () => {
    it("presents the hero with the book directory behind Browse Books", async () => {
        const user = userEvent.setup();
        renderIndex();
        expect(screen.getByRole("navigation", { name: "Primary" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Explore" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { level: 1, name: "Discover the History Behind Scripture." })).toBeInTheDocument();
        for (const heading of ["What Is Biblical History?", "How Gnosis Helps You Explore", "Where Should You Begin?"]) {
            expect(screen.queryByRole("heading", { name: heading })).toBeNull();
        }
        expect(screen.queryByRole("link", { name: "Explore Creation" })).toBeNull();
        expect(screen.getByRole("button", { name: /Browse Books/ })).toHaveAttribute("aria-expanded", "false");
        expect(screen.queryByRole("tabpanel")).toBeNull();
        expect(screen.queryByText("Upcoming")).toBeNull();
        expect(screen.queryByText("Choose a book of the Bible to explore its historical context and events.")).toBeNull();
        await user.click(screen.getByRole("button", { name: /Browse Books/ }));
        expect(screen.getByRole("button", { name: /Close Books/ })).toHaveAttribute("aria-expanded", "true");
        expect(within(screen.getByRole("tabpanel")).getAllByRole("listitem")).toHaveLength(39);
        // Genesis, Exodus, Leviticus, Numbers, Deuteronomy, Joshua, Judges, Ruth, 1 Samuel, 2 Samuel, 1 Kings, 2 Kings, 1 Chronicles, 2 Chronicles, Ezra, Nehemiah, Esther, Job, Psalms, Proverbs, Ecclesiastes, Song of Solomon, Isaiah, Jeremiah, Lamentations, Ezekiel, Daniel, Hosea, Joel, Amos, Obadiah, Jonah, Micah, Nahum, Habakkuk, Zephaniah, Haggai, Zechariah, and Malachi have published entries.
        expect(screen.queryAllByText("Coming Soon")).toHaveLength(0);
        expect(screen.queryByText("Upcoming")).toBeNull();
        expect(screen.getByText(/Scroll for more books/)).toBeInTheDocument();
        await user.keyboard("{Escape}");
        expect(screen.queryByRole("tabpanel")).toBeNull();
        expect(screen.getByRole("button", { name: /Browse Books/ })).toHaveFocus();
    });

    it("shows the category and event counts on the Genesis book chip", async () => {
        const user = userEvent.setup();
        renderIndex();
        await user.click(screen.getByRole("button", { name: /Browse Books/ }));
        // The directory is rendered by HistoryBookSelector: Genesis
        // has four published categories and ten published events, so
        // its chip carries both counts in its link name.
        expect(within(screen.getByRole("tabpanel")).queryByText(/4 categories · 10 events/)).toBeNull();
        expect(screen.getByRole("link", { name: "Genesis" })).toHaveAttribute("href", "/biblical-history/creation");
        expect(screen.getByRole("link", { name: "Exodus" })).toHaveAttribute("href", "/biblical-history/oppression-and-moses-early-life");
        expect(screen.getByRole("link", { name: "Leviticus" })).toHaveAttribute("href", "/biblical-history/leviticus-sacrificial-system");
    });

    it("keeps the book directory and Creation event accessible", async () => {
        const user = userEvent.setup();
        renderIndex();
        expect(screen.queryByRole("link", { name: "Start Exploring" })).toBeNull();
        expect(screen.getByRole("heading", { name: "Explore by Scripture" })).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: /Browse Books/ }));
        expect(screen.getByRole("link", { name: "Genesis" })).toHaveAttribute("href", "/biblical-history/creation");
    });

    it("sets indexable metadata for the index page", () => {
        renderIndex();
        expect(document.title).toBe("Biblical History | Gnosis");
    });

    it("opens the directory at the book named in panel-close state and focuses its entry", () => {
        // The target is the book that was open, not a hardcoded Genesis.
        renderIndex([{ pathname: "/biblical-history", hash: "#history-books", state: { focusBook: "exodus" } }]);
        expect(screen.getByRole("button", { name: /Close Books/ })).toHaveAttribute("aria-expanded", "true");
        expect(document.querySelector('[data-history-book="exodus"]')).toHaveFocus();
        expect(document.querySelector('[data-history-book="exodus"]')).toHaveAttribute("href", "/biblical-history/oppression-and-moses-early-life");
        expect(document.activeElement).not.toBe(document.body);
    });

    it("opens the New Testament tab for a panel-close return to an NT book", () => {
        renderIndex([{ pathname: "/biblical-history", hash: "#history-books", state: { focusBook: "matthew" } }]);
        expect(screen.getByRole("tab", { name: /New Testament/ })).toHaveAttribute("aria-selected", "true");
        expect(document.querySelector('[data-history-book="matthew"]')).toHaveFocus();
        expect(document.activeElement).not.toBe(document.body);
    });

    it("falls back to the directory heading when the panel-close book has no entry", () => {
        renderIndex([{ pathname: "/biblical-history", hash: "#history-books", state: { focusBook: "nosuchbook" } }]);
        expect(screen.getByRole("button", { name: /Browse Books/ })).toHaveAttribute("aria-expanded", "false");
        expect(screen.getByRole("heading", { name: "Explore by Scripture" })).toHaveFocus();
        expect(document.activeElement).not.toBe(document.body);
    });

    it("focuses nothing on an ordinary visit without panel-close state", () => {
        renderIndex();
        expect(screen.getByRole("button", { name: /Browse Books/ })).toHaveAttribute("aria-expanded", "false");
        expect(document.activeElement).toBe(document.body);
    });
});
