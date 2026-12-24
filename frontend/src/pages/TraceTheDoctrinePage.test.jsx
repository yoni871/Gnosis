import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import { STUDY_DOCTRINE_IDS } from "../data/doctrines";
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
    it("renders the two-column hero: copy on the left, the Path of Doctrine on the right", () => {
        renderPage();
        // The light parchment hero needs the solid header band: the
        // plain hero header is ivory-on-transparent for dark heroes.
        expect(document.querySelector(".landing-header")).toHaveClass("landing-header-solid");
        const h1 = screen.getByRole("heading", { level: 1, name: "Trace the Doctrine" });
        // "Doctrine" is uppercased in CSS, so assistive tech reads the word.
        expect(h1.querySelector("em")).toHaveTextContent(/^Doctrine$/);
        expect(screen.getByText("From Scripture, through centuries of Christian thought.")).toBeInTheDocument();
        expect(screen.getByText("Explore how Christian doctrines have been understood, explained, and debated throughout church history, with Scripture at the center.")).toBeInTheDocument();
        const path = screen.getByRole("complementary", { name: "The Path of Doctrine" });
        const steps = within(path).getAllByRole("listitem");
        expect(steps.map((step) => within(step).getByRole("heading", { level: 3 }).textContent)).toEqual(["Scripture", "Interpretation", "History"]);
        expect(screen.queryByText("Gnosis · Theology Through History")).toBeNull();
    });

    it("drops the featured panel, the closing note, and the directory heading copy", () => {
        renderPage();
        expect(screen.queryByText("Featured Doctrine")).toBeNull();
        expect(screen.queryByText("Featured above")).toBeNull();
        expect(screen.queryByRole("heading", { name: "What You Can Explore Today" })).toBeNull();
        expect(screen.queryByRole("heading", { name: "Twenty-Seven Doctrines, One Thread" })).toBeNull();
        expect(screen.queryByText(/Planned categories for future studies/)).toBeNull();
        expect(within(screen.getByRole("main")).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["The Path of Doctrine", "Explore Doctrines"]);
    });

    it("lists all twenty-seven doctrines, the four without a study marked Coming Soon", () => {
        renderPage();
        const directory = document.getElementById("doctrines");
        const titles = ["The Trinity", "The Incarnation", "Salvation", "The Holy Spirit", "The Church", "The Resurrection", "Christology", "The Church (Ecclesiology)", "The Holy Spirit (Pneumatology)", "The Last Things (Eschatology)", "Scripture (Bibliology)", "Angels (Angelology)", "Prayer and Worship", "God and His Attributes", "Imago Dei: The Image of God", "Law and Covenants", "Sin (Hamartiology)", "Creation", "Atonement: The Death of Christ", "Mission: Sent to the Nations", "Humanity: Dust and Breath", "Providence: God Governs All Things", "Kingdom: God Reigns, Christ Announces", "Ethics: Love God, Love Neighbour", "Resurrection: Raised to Life", "Sabbath: God's Rest and the Seventh Day", "Marriage and Family: One Flesh, One Household"];
        expect(within(directory).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(titles);
        expect(screen.queryByText("Preview")).toBeNull();
        const planned = screen.getAllByText("Coming Soon").map((pill) => within(pill.closest("li")).getByRole("heading").textContent);
        expect(planned).toEqual(["The Incarnation", "The Holy Spirit", "The Church", "The Resurrection"]);
        expect(screen.getByText("27 doctrines, 23 with a study to explore now.")).toBeInTheDocument();
    });

    it("makes the whole Trinity card a keyboard-reachable link to the Trinity study", async () => {
        const user = userEvent.setup();
        renderPage();
        const directory = document.getElementById("doctrines");
        const card = within(directory).getByRole("link", { name: /The Trinity/ });
        expect(card).toHaveAttribute("href", "/trace-the-doctrine/trinity");
        expect(card).toHaveClass("doctrine-card", "doctrine-card--link");
        expect(within(card).getByRole("heading", { level: 3, name: "The Trinity" })).toBeInTheDocument();
        expect(within(card).queryByText(/Preview|Coming Soon/)).toBeNull();
        expect(card).toHaveTextContent("Begin Exploring");
        // Reachable by keyboard: tab until focus lands on the card.
        for (let i = 0; i < 40 && document.activeElement !== card; i += 1) await user.tab();
        expect(card).toHaveFocus();
    });

    it("ends with the shared site footer", () => {
        renderPage();
        const footer = screen.getByRole("contentinfo");
        expect(footer).toHaveClass("landing-closing-footer");
        expect(within(footer).getByRole("navigation", { name: "Footer" })).toBeInTheDocument();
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

    it("links all twenty-three available studies and never a planned one", () => {
        renderPage();
        const directory = document.getElementById("doctrines");
        const ids = ["trinity", "salvation", "christology", "ecclesiology", "pneumatology", "eschatology", "scripture", "angels", "prayer-worship", "god", "imago-dei", "law-covenants", "sin", "creation", "atonement", "mission", "humanity", "providence", "kingdom", "ethics", "resurrection", "sabbath", "marriage-family"];
        const cardLinks = within(directory).getAllByRole("link");
        expect(cardLinks.map((link) => link.getAttribute("href"))).toEqual(ids.map((id) => `/trace-the-doctrine/${id}`));
        for (const link of cardLinks) expect(within(link).queryByText("Coming Soon")).toBeNull();
        // The links match the studies the app can actually open.
        expect(ids).toEqual(STUDY_DOCTRINE_IDS);
    });

    it("filters the directory by search and restores it on clear, with an honest empty state", async () => {
        const user = userEvent.setup();
        renderPage();
        const directory = document.getElementById("doctrines");
        const titles = () => within(directory).queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
        expect(within(directory).getByRole("search")).toBeInTheDocument();
        const search = screen.getByRole("searchbox", { name: "Search doctrines" });
        expect(search).toHaveAttribute("placeholder", "Search doctrines…");

        await user.type(search, "pentecost");
        expect(screen.getByText("Showing 2 of 27 doctrines.")).toHaveAttribute("aria-live", "polite");
        expect(titles()).toEqual(["The Holy Spirit", "The Holy Spirit (Pneumatology)"]);

        await user.click(screen.getByRole("button", { name: "Clear search" }));
        expect(search).toHaveValue("");
        expect(search).toHaveFocus();
        expect(titles()).toHaveLength(27);
        expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();

        await user.type(search, "zzz-no-such-doctrine");
        expect(screen.getByText("No doctrines match “zzz-no-such-doctrine”.")).toHaveAttribute("aria-live", "polite");
        expect(titles()).toEqual([]);
        await user.click(screen.getByRole("button", { name: "Show all doctrines" }));
        expect(titles()).toHaveLength(27);
        expect(search).toHaveFocus();
        expect(screen.getByText("27 doctrines, 23 with a study to explore now.")).toBeInTheDocument();
    });

    it("matches a search against descriptions and keywords, not only titles", async () => {
        const user = userEvent.setup();
        renderPage();
        await user.type(screen.getByRole("searchbox", { name: "Search doctrines" }), "grace");
        const directory = document.getElementById("doctrines");
        expect(within(directory).getByRole("heading", { name: "Salvation" })).toBeInTheDocument();
        expect(within(directory).queryByRole("heading", { name: "The Church" })).toBeNull();
    });

    it("finds the newest doctrines by title and by keyword, linked to their studies", async () => {
        const user = userEvent.setup();
        renderPage();
        const directory = document.getElementById("doctrines");
        const search = screen.getByRole("searchbox", { name: "Search doctrines" });
        for (const [term, name, id] of [
            ["ethics", /Ethics: Love God, Love Neighbour/, "ethics"],
            ["truthful speech", /Ethics: Love God, Love Neighbour/, "ethics"],
            ["raised to life", /Resurrection: Raised to Life/, "resurrection"],
            ["firstfruits", /Resurrection: Raised to Life/, "resurrection"],
            ["sabbath", /Sabbath: God's Rest and the Seventh Day/, "sabbath"],
            ["lord's day", /Sabbath: God's Rest and the Seventh Day/, "sabbath"],
            ["marriage", /Marriage and Family: One Flesh, One Household/, "marriage-family"],
            ["one flesh", /Marriage and Family: One Flesh, One Household/, "marriage-family"],
            ["singleness and widowhood", /Marriage and Family: One Flesh, One Household/, "marriage-family"],
        ]) {
            await user.clear(search);
            await user.type(search, term);
            expect(within(directory).getByRole("link", { name }), term).toHaveAttribute("href", `/trace-the-doctrine/${id}`);
        }
    });

    it("never puts the doctrine list inside a scroll reveal, which could leave it hidden", () => {
        renderPage();
        expect(document.querySelectorAll("[data-doctrine-reveal]").length).toBeGreaterThan(0);
        expect(document.querySelector("[data-doctrine-reveal] .doctrine-card")).toBeNull();
    });
});
