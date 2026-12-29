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
    it("renders the exact hero copy, the search field, and the era thread", () => {
        renderPage();
        // The light parchment hero needs the solid header band: the
        // plain hero header is ivory-on-transparent for dark heroes.
        expect(document.querySelector(".landing-header")).toHaveClass("landing-header-solid");
        expect(screen.getByRole("heading", { level: 1, name: "Trace the Doctrine" })).toBeInTheDocument();
        expect(screen.getByText("Gnosis · Theology Through History")).toBeInTheDocument();
        expect(screen.getByText("From Scripture, through centuries of Christian thought.")).toBeInTheDocument();
        expect(screen.getByText("Explore how Christian doctrines have been understood, explained, and debated throughout church history — beginning with the biblical text.")).toBeInTheDocument();
        expect(screen.getByRole("searchbox", { name: "Search planned doctrines" })).toHaveAttribute(
            "placeholder",
            "Search the twenty-seven planned doctrines…",
        );
        expect(screen.getByText("Search covers the planned doctrines below — no studies are published yet.")).toBeInTheDocument();
        for (const era of ["Scripture", "Early Church", "Councils", "Reformation", "Today"]) {
            expect(screen.getByText(era)).toBeInTheDocument();
        }
    });

    it("features the Trinity with its passages, timeline, and a Preview workspace link", () => {
        renderPage();
        expect(screen.getByRole("heading", { level: 2, name: "The Trinity" })).toBeInTheDocument();
        expect(screen.getByText("Trace biblical passages and their interpretation from the early Church through major theological controversies and councils.")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Genesis 1:26" })).toHaveAttribute("href", "/bible/Genesis/1");
        expect(screen.getByRole("link", { name: "Matthew 28:19" })).toHaveAttribute("href", "/bible/Matthew/28");
        expect(screen.getByText("Historical Timeline")).toBeInTheDocument();
        const action = screen.getAllByRole("link", { name: /Begin Exploring/ })[0];
        expect(action).toHaveAttribute("href", "/trace-the-doctrine/trinity");
        expect(screen.getByText("The Trinity study workspace is available as a preview — its historical entries are demonstration data pending research.")).toBeInTheDocument();
    });

    it("lists all twenty-seven doctrines, Trinity + Salvation + Christology + Ecclesiology + Pneumatology + Eschatology + Scripture + Angels + Prayer and Worship + God and His Attributes + Imago Dei + Law and Covenants + Sin + Creation + Atonement + Mission + Humanity + Providence + Kingdom + Ethics + Resurrection + Sabbath + Marriage and Family as Preview and the other four Coming Soon", () => {
        renderPage();
        const directory = document.getElementById("doctrines");
        for (const title of ["The Trinity", "The Incarnation", "Salvation", "The Holy Spirit", "The Church", "The Resurrection", "Christology", "The Church (Ecclesiology)", "The Holy Spirit (Pneumatology)", "The Last Things (Eschatology)", "Scripture (Bibliology)", "Angels (Angelology)", "Prayer and Worship", "God and His Attributes", "Imago Dei: The Image of God", "Law and Covenants", "Sin (Hamartiology)", "Creation", "Atonement: The Death of Christ", "Mission: Sent to the Nations", "Humanity: Dust and Breath", "Providence: God Governs All Things", "Kingdom: God Reigns, Christ Announces", "Ethics: Love God, Love Neighbour", "Resurrection: Raised to Life", "Sabbath: God's Rest and the Seventh Day", "Marriage and Family: One Flesh, One Household"]) {
            expect(within(directory).getByRole("heading", { level: 3, name: title })).toBeInTheDocument();
        }
        // Featured panel + Trinity/Salvation/Christology cards Preview;
        // Coming Soon for the four planned doctrines (Incarnation II
        // stays planned, separate from Christology VII).
        expect(screen.getByRole("heading", { level: 2, name: "Twenty-Seven Doctrines, One Thread" })).toBeInTheDocument();
        expect(screen.getAllByText("Preview")).toHaveLength(24);
        expect(screen.getAllByText("Coming Soon")).toHaveLength(4);
        expect(screen.getByText("Planned categories for future studies. Each will trace its doctrine from the biblical text through centuries of Christian thought — none is published yet.")).toBeInTheDocument();
    });

    it("filters the directory by search and restores it on clear, with an honest empty state", async () => {
        const user = userEvent.setup();
        renderPage();
        const directory = () => document.getElementById("doctrines");
        const search = screen.getByRole("searchbox", { name: "Search planned doctrines" });
        await user.type(search, "pentecost");
        expect(screen.getByText("Showing 2 of 27 planned doctrines.")).toBeInTheDocument();
        expect(within(directory()).getByRole("heading", { name: "The Holy Spirit" })).toBeInTheDocument();
        expect(within(directory()).getByRole("heading", { name: "The Holy Spirit (Pneumatology)" })).toBeInTheDocument();
        expect(within(directory()).queryByRole("heading", { name: "The Trinity" })).toBeNull();
        expect(within(directory()).queryByRole("heading", { name: "Salvation" })).toBeNull();

        await user.clear(search);
        await user.type(search, "zzz-no-such-doctrine");
        expect(screen.getByText("No planned doctrines match “zzz-no-such-doctrine”.")).toBeInTheDocument();
        expect(screen.getByRole("status")).toHaveTextContent("No planned doctrines match your search.");
        await user.click(screen.getByRole("button", { name: "Show all planned doctrines" }));
        expect(within(directory()).getByRole("heading", { name: "The Trinity" })).toBeInTheDocument();
        expect(within(directory()).getByRole("heading", { name: "The Resurrection" })).toBeInTheDocument();
        expect(screen.getByText("Search covers the planned doctrines below — no studies are published yet.")).toBeInTheDocument();
    });

    it("matches a search against descriptions and keywords, not only titles", async () => {
        const user = userEvent.setup();
        renderPage();
        await user.type(screen.getByRole("searchbox", { name: "Search planned doctrines" }), "grace");
        const directory = document.getElementById("doctrines");
        expect(within(directory).getByRole("heading", { name: "Salvation" })).toBeInTheDocument();
        expect(within(directory).queryByRole("heading", { name: "The Church" })).toBeNull();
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

    it("directory links only to preview workspaces (Salvation, Christology, Ecclesiology, Pneumatology, Eschatology, Scripture, Angels, Prayer and Worship, God, Imago Dei, Law and Covenants, Sin, Creation, Atonement, Mission, Humanity, Providence, Kingdom, Ethics, Resurrection, Sabbath, Marriage and Family), never planned studies", () => {
        renderPage();
        const directory = document.getElementById("doctrines");
        const cardLinks = within(directory).queryAllByRole("link");
        expect(cardLinks).toHaveLength(22);
        expect(cardLinks[0]).toHaveAttribute("href", "/trace-the-doctrine/salvation");
        expect(cardLinks[1]).toHaveAttribute("href", "/trace-the-doctrine/christology");
        expect(cardLinks[2]).toHaveAttribute("href", "/trace-the-doctrine/ecclesiology");
        expect(cardLinks[3]).toHaveAttribute("href", "/trace-the-doctrine/pneumatology");
        expect(cardLinks[4]).toHaveAttribute("href", "/trace-the-doctrine/eschatology");
        expect(cardLinks[5]).toHaveAttribute("href", "/trace-the-doctrine/scripture");
        expect(cardLinks[6]).toHaveAttribute("href", "/trace-the-doctrine/angels");
        expect(cardLinks[7]).toHaveAttribute("href", "/trace-the-doctrine/prayer-worship");
        expect(cardLinks[8]).toHaveAttribute("href", "/trace-the-doctrine/god");
        expect(cardLinks[9]).toHaveAttribute("href", "/trace-the-doctrine/imago-dei");
        expect(cardLinks[10]).toHaveAttribute("href", "/trace-the-doctrine/law-covenants");
        expect(cardLinks[11]).toHaveAttribute("href", "/trace-the-doctrine/sin");
        expect(cardLinks[12]).toHaveAttribute("href", "/trace-the-doctrine/creation");
        expect(cardLinks[13]).toHaveAttribute("href", "/trace-the-doctrine/atonement");
        expect(cardLinks[14]).toHaveAttribute("href", "/trace-the-doctrine/mission");
        expect(cardLinks[15]).toHaveAttribute("href", "/trace-the-doctrine/humanity");
        expect(cardLinks[16]).toHaveAttribute("href", "/trace-the-doctrine/providence");
        expect(cardLinks[17]).toHaveAttribute("href", "/trace-the-doctrine/kingdom");
        expect(cardLinks[18]).toHaveAttribute("href", "/trace-the-doctrine/ethics");
        expect(cardLinks[19]).toHaveAttribute("href", "/trace-the-doctrine/resurrection");
        expect(cardLinks[20]).toHaveAttribute("href", "/trace-the-doctrine/sabbath");
        expect(cardLinks[21]).toHaveAttribute("href", "/trace-the-doctrine/marriage-family");
    });
});
