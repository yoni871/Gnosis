import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import TraceTheDoctrinePage from "./TraceTheDoctrinePage";

function renderPage() {
    return render(
        <MemoryRouter initialEntries={["/trace-the-doctrine"]}>
            <ThemeProvider>
                <AuthContext.Provider value={{ user: null, isAuthLoading: false, logout: vi.fn() }}>
                    <TraceTheDoctrinePage />
                </AuthContext.Provider>
            </ThemeProvider>
        </MemoryRouter>,
    );
}

describe("TraceTheDoctrinePage", () => {
    it("renders the exact hero copy and the era thread, with no search", () => {
        renderPage();
        // The light parchment hero needs the solid header band: the
        // plain hero header is ivory-on-transparent for dark heroes.
        expect(document.querySelector(".landing-header")).toHaveClass("landing-header-solid");
        expect(screen.getByRole("heading", { level: 1, name: "Trace the Doctrine" })).toBeInTheDocument();
        expect(screen.getByText("Gnosis · Theology Through History")).toBeInTheDocument();
        expect(screen.getByText("From Scripture, through centuries of Christian thought.")).toBeInTheDocument();
        expect(screen.getByText("Explore how Christian doctrines have been understood, explained, and debated throughout church history — beginning with the biblical text.")).toBeInTheDocument();
        for (const era of ["Scripture", "Early Church", "Councils", "Reformation", "Today"]) {
            expect(screen.getByText(era)).toBeInTheDocument();
        }
        expect(screen.queryByRole("searchbox")).toBeNull();
        expect(screen.queryByRole("search")).toBeNull();
    });

    it("drops the featured panel and the closing note", () => {
        renderPage();
        expect(screen.queryByText("Featured Doctrine")).toBeNull();
        expect(screen.queryByText("Featured above")).toBeNull();
        expect(screen.queryByRole("heading", { name: "What You Can Explore Today" })).toBeNull();
        expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Six Doctrines, One Thread"]);
    });

    it("lists all six planned doctrines, the Trinity as Preview and the other five Coming Soon", () => {
        renderPage();
        const directory = document.getElementById("doctrines");
        for (const title of ["The Trinity", "The Incarnation", "Salvation", "The Holy Spirit", "The Church", "The Resurrection"]) {
            expect(within(directory).getByRole("heading", { level: 3, name: title })).toBeInTheDocument();
        }
        expect(screen.getAllByText("Preview")).toHaveLength(1);
        expect(screen.getAllByText("Coming Soon")).toHaveLength(5);
        expect(screen.getByText("Planned categories for future studies. Each will trace its doctrine from the biblical text through centuries of Christian thought — none is published yet.")).toBeInTheDocument();
    });

    it("makes the whole Trinity card a keyboard-reachable link to the Trinity study", async () => {
        const user = userEvent.setup();
        renderPage();
        const directory = document.getElementById("doctrines");
        const card = within(directory).getByRole("link", { name: /The Trinity/ });
        expect(card).toHaveAttribute("href", "/trace-the-doctrine/trinity");
        expect(card).toHaveClass("doctrine-card", "doctrine-card--link");
        expect(within(card).getByRole("heading", { level: 3, name: "The Trinity" })).toBeInTheDocument();
        expect(within(card).getByText("Preview")).toBeInTheDocument();
        expect(card).toHaveTextContent("Begin Exploring");
        // Reachable by keyboard: tab until focus lands on the card.
        for (let i = 0; i < 40 && document.activeElement !== card; i += 1) await user.tab();
        expect(card).toHaveFocus();
    });

    it("exposes Trace the Doctrine through the Explore dropdown and sets indexable metadata", async () => {
        const user = userEvent.setup();
        renderPage();
        expect(document.title).toBe("Trace the Doctrine | Gnosis");
        await user.click(screen.getByRole("button", { name: "Explore" }));
        const menu = document.querySelector(".landing-explore-options");
        expect(menu).not.toBeNull();
        const link = within(menu).getByRole("link", { name: /Trace the Doctrine/ });
        expect(link).toHaveAttribute("href", "/trace-the-doctrine");
        expect(link).toHaveTextContent("Follow Christian doctrines from Scripture through centuries of thought.");
        // Existing entries are preserved.
        expect(within(menu).getByRole("link", { name: /Bible & Commentary/ })).toBeInTheDocument();
        expect(within(menu).getByRole("link", { name: /Biblical History/ })).toBeInTheDocument();
    });

    it("keeps the Coming Soon cards non-interactive: no dead links imply a published study", () => {
        renderPage();
        const directory = document.getElementById("doctrines");
        expect(directory).not.toBeNull();
        const cardLinks = within(directory).queryAllByRole("link");
        expect(cardLinks).toHaveLength(1);
        expect(cardLinks[0]).toHaveAttribute("href", "/trace-the-doctrine/trinity");
    });
});
