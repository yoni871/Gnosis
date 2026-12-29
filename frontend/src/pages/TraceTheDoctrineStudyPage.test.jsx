import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import { DOCTRINES, STUDY_DOCTRINE_IDS } from "../data/doctrines";
import { searchDoctrines } from "../data/doctrineSearch";
import TraceTheDoctrineStudyPage from "./TraceTheDoctrineStudyPage";

vi.mock("../services/bibleService", () => ({
    getBibleChapter: vi.fn(async () => ({ verses: [] })),
    getTranslations: vi.fn(async () => []),
}));

function renderAt(path) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <ThemeProvider>
                <AuthContext.Provider value={{ user: null, isAuthLoading: false, logout: vi.fn() }}>
                    <Routes>
                        <Route path="/trace-the-doctrine/:doctrineId" element={<TraceTheDoctrineStudyPage />} />
                    </Routes>
                </AuthContext.Provider>
            </ThemeProvider>
        </MemoryRouter>,
    );
}

describe("doctrine registry", () => {
    it("study ids are trinity + salvation + christology + ecclesiology + pneumatology + eschatology + scripture + angels + prayer-worship + god + imago-dei + law-covenants + sin + creation + atonement + mission + humanity + providence + kingdom + ethics + resurrection + sabbath + marriage-family, in registry order", () => {
        expect(STUDY_DOCTRINE_IDS).toEqual(["trinity", "salvation", "christology", "ecclesiology", "pneumatology", "eschatology", "scripture", "angels", "prayer-worship", "god", "imago-dei", "law-covenants", "sin", "creation", "atonement", "mission", "humanity", "providence", "kingdom", "ethics", "resurrection", "sabbath", "marriage-family"]);
        expect(DOCTRINES.find((d) => d.id === "salvation").categories).toHaveLength(10);
        const christology = DOCTRINES.find((d) => d.id === "christology");
        expect(christology.numeral).toBe("VII");
        expect(christology.status).toBe("preview");
        expect(christology.categories).toHaveLength(10);
        expect(christology.categories[0].id).toBe("c1");
        expect(christology.categories[9].id).toBe("c10");
        // Incarnation II remains planned, separate from Christology.
        const incarnation = DOCTRINES.find((d) => d.id === "incarnation");
        expect(incarnation.numeral).toBe("II");
        expect(incarnation.status).toBe("planned");
        expect(searchDoctrines("soteriology").map((d) => d.id)).toEqual(["salvation"]);
        expect(searchDoctrines("christology").map((d) => d.id)).toEqual(["christology"]);
            const ecclesiology = DOCTRINES.find((d) => d.id === "ecclesiology");
        expect(ecclesiology.numeral).toBe("VIII");
        expect(ecclesiology.status).toBe("preview");
        expect(ecclesiology.categories).toHaveLength(10);
        expect(ecclesiology.categories[0]).toEqual({ id: "e1", label: "E1 · God's people: Israel and the church" });
        expect(ecclesiology.categories[9].id).toBe("e10");
        // The Church V remains planned, separate from Ecclesiology.
        const church = DOCTRINES.find((d) => d.id === "church");
        expect(church.numeral).toBe("V");
        expect(church.status).toBe("planned");
        expect(searchDoctrines("ecclesiology").map((d) => d.id)).toEqual(["ecclesiology"]);
        const pneumatology = DOCTRINES.find((d) => d.id === "pneumatology");
        expect(pneumatology.numeral).toBe("IX");
        expect(pneumatology.status).toBe("preview");
        expect(pneumatology.categories).toHaveLength(10);
        expect(pneumatology.categories[0]).toEqual({ id: "p1", label: "P1 · The Spirit in creation and Israel" });
        expect(pneumatology.categories[9].id).toBe("p10");
        // The Holy Spirit IV remains planned, separate from Pneumatology.
        const holySpirit = DOCTRINES.find((d) => d.id === "holy-spirit");
        expect(holySpirit.numeral).toBe("IV");
        expect(holySpirit.status).toBe("planned");
        expect(searchDoctrines("pneumatology").map((d) => d.id)).toEqual(["pneumatology"]);
        const eschatology = DOCTRINES.find((d) => d.id === "eschatology");
        expect(eschatology.numeral).toBe("X");
        expect(eschatology.status).toBe("preview");
        expect(eschatology.categories).toHaveLength(10);
        expect(eschatology.categories[0]).toEqual({ id: "l1", label: "L1 · Promise: the day of the LORD and the age to come" });
        expect(eschatology.categories[9].id).toBe("l10");
        // The Resurrection VI remains planned, separate from Eschatology.
        const resurrection = DOCTRINES.find((d) => d.id === "the-resurrection");
        expect(resurrection.numeral).toBe("VI");
        expect(resurrection.status).toBe("planned");
        expect(searchDoctrines("eschatology").map((d) => d.id)).toEqual(["eschatology"]);
        const scripture = DOCTRINES.find((d) => d.id === "scripture");
        expect(scripture.numeral).toBe("XI");
        expect(scripture.status).toBe("preview");
        expect(scripture.categories).toHaveLength(10);
        expect(scripture.categories[0]).toEqual({ id: "b1", label: "B1 · God speaks: revelation" });
        expect(scripture.categories[9].id).toBe("b10");
        expect(searchDoctrines("bibliology").map((d) => d.id)).toEqual(["scripture"]);
        const angels = DOCTRINES.find((d) => d.id === "angels");
        expect(angels.numeral).toBe("XII");
        expect(angels.status).toBe("preview");
        expect(angels.categories).toHaveLength(10);
        expect(angels.categories[0]).toEqual({ id: "a1", label: "A1 · Created hosts: the heavenly court" });
        expect(angels.categories[9].id).toBe("a10");
        expect(searchDoctrines("angelology").map((d) => d.id)).toEqual(["angels"]);
        const prayerWorship = DOCTRINES.find((d) => d.id === "prayer-worship");
        expect(prayerWorship.numeral).toBe("XIII");
        expect(prayerWorship.status).toBe("preview");
        expect(prayerWorship.categories).toHaveLength(10);
        expect(prayerWorship.categories[0]).toEqual({ id: "w1", label: "W1 · God worthy: holy, glorious, named" });
        expect(prayerWorship.categories[9].id).toBe("w10");
        expect(searchDoctrines("intercession").map((d) => d.id)).toEqual(["prayer-worship"]);
        const god = DOCTRINES.find((d) => d.id === "god");
        expect(god.numeral).toBe("XIV");
        expect(god.status).toBe("preview");
        expect(god.categories).toHaveLength(10);
        expect(god.categories[0]).toEqual({ id: "g1", label: "G1 · One God, none beside him" });
        expect(god.categories[9].id).toBe("g10");
        expect(searchDoctrines("aseity").map((d) => d.id)).toEqual(["god"]);
        const imagoDei = DOCTRINES.find((d) => d.id === "imago-dei");
        expect(imagoDei.numeral).toBe("XV");
        expect(imagoDei.status).toBe("preview");
        expect(imagoDei.categories).toHaveLength(10);
        expect(imagoDei.categories[0]).toEqual({ id: "i1", label: "I1 · Created in the image of God" });
        expect(imagoDei.categories[9].id).toBe("i10");
        expect(searchDoctrines("imago").map((d) => d.id)).toEqual(["imago-dei"]);
        const lawCovenants = DOCTRINES.find((d) => d.id === "law-covenants");
        expect(lawCovenants.numeral).toBe("XVI");
        expect(lawCovenants.status).toBe("preview");
        expect(lawCovenants.categories).toHaveLength(10);
        expect(lawCovenants.categories[0]).toEqual({ id: "v1", label: "V1 · God covenants: promise, oath, and sign" });
        expect(lawCovenants.categories[9].id).toBe("v10");
        expect(searchDoctrines("sinai").map((d) => d.id)).toEqual(["law-covenants"]);
        const sin = DOCTRINES.find((d) => d.id === "sin");
        expect(sin.numeral).toBe("XVII");
        expect(sin.status).toBe("preview");
        expect(sin.categories).toHaveLength(10);
        expect(sin.categories[0]).toEqual({ id: "n1", label: "N1 · Sin named: rebellion and guilt" });
        expect(sin.categories[9]).toEqual({ id: "n10", label: "N10 · Confession, cleansing, and sin's end" });
        expect(searchDoctrines("hamartiology").map((d) => d.id)).toEqual(["sin"]);
        const creation = DOCTRINES.find((d) => d.id === "creation");
        expect(creation.numeral).toBe("XVIII");
        expect(creation.status).toBe("preview");
        expect(creation.categories).toHaveLength(10);
        expect(creation.categories[0]).toEqual({ id: "r1", label: "R1 · God creates all things" });
        expect(creation.categories[9]).toEqual({ id: "r10", label: "R10 · New creation and renewal" });
        expect(searchDoctrines("providence").map((d) => d.id)).toEqual(["creation", "providence"]);
        const atonement = DOCTRINES.find((d) => d.id === "atonement");
        expect(atonement.numeral).toBe("XIX");
        expect(atonement.status).toBe("preview");
        expect(atonement.categories).toHaveLength(10);
        expect(atonement.categories[0]).toEqual({ id: "x1", label: "X1 · Sacrifice and blood: the offering pattern" });
        expect(atonement.categories[9]).toEqual({ id: "x10", label: "X10 · Once for all: fruit and access" });
        expect(searchDoctrines("propitiation").map((d) => d.id)).toEqual(["atonement"]);
        const mission = DOCTRINES.find((d) => d.id === "mission");
        expect(mission.numeral).toBe("XX");
        expect(mission.status).toBe("preview");
        expect(mission.categories).toHaveLength(10);
        expect(mission.categories[0]).toEqual({ id: "m1", label: "M1 · Blessing promised to the nations" });
        expect(mission.categories[9]).toEqual({ id: "m10", label: "M10 · The nations gathered" });
        expect(searchDoctrines("missio dei").map((d) => d.id)).toEqual(["mission"]);
        const humanity = DOCTRINES.find((d) => d.id === "humanity");
        expect(humanity.numeral).toBe("XXI");
        expect(humanity.status).toBe("preview");
        expect(humanity.categories).toHaveLength(10);
        expect(humanity.categories[0]).toEqual({ id: "h1", label: "H1 · Formed from dust, given breath" });
        expect(humanity.categories[9]).toEqual({ id: "h10", label: "H10 · Raised, transformed, and made whole" });
        expect(searchDoctrines("dust and breath").map((d) => d.id)).toEqual(["humanity"]);
        const providence = DOCTRINES.find((d) => d.id === "providence");
        expect(providence.numeral).toBe("XXII");
        expect(providence.status).toBe("preview");
        expect(providence.categories).toHaveLength(10);
        expect(providence.categories[0]).toEqual({ id: "d1", label: "D1 · God rules and upholds all things" });
        expect(providence.categories[9]).toEqual({ id: "d10", label: "D10 · All things carried to their end" });
        expect(searchDoctrines("hidden providence").map((d) => d.id)).toEqual(["providence"]);
        const kingdom = DOCTRINES.find((d) => d.id === "kingdom");
        expect(kingdom.numeral).toBe("XXIII");
        expect(kingdom.status).toBe("preview");
        expect(kingdom.categories).toHaveLength(10);
        expect(kingdom.categories[0]).toEqual({ id: "k1", label: "K1 · The LORD reigns: enthroned over the nations" });
        expect(kingdom.categories[9]).toEqual({ id: "k10", label: "K10 · The kingdom consummated: feast and handing over" });
        expect(searchDoctrines("kingdom announced").map((d) => d.id)).toEqual(["kingdom"]);
        const ethics = DOCTRINES.find((d) => d.id === "ethics");
        expect(ethics.numeral).toBe("XXIV");
        expect(ethics.status).toBe("preview");
        expect(ethics.categories).toHaveLength(10);
        expect(ethics.categories[0]).toEqual({ id: "o1", label: "O1 · Love God, love neighbour: the summary" });
        expect(ethics.categories[9]).toEqual({ id: "o10", label: "O10 · Doing good under suffering" });
        expect(searchDoctrines("love god love neighbour").map((d) => d.id)).toEqual(["ethics"]);
        const resurrectionStudy = DOCTRINES.find((d) => d.id === "resurrection");
        expect(resurrectionStudy.numeral).toBe("XXV");
        expect(resurrectionStudy.status).toBe("preview");
        expect(resurrectionStudy.categories).toHaveLength(10);
        expect(resurrectionStudy.categories[0]).toEqual({ id: "z1", label: "Z1 · Death, Sheol, and hope beyond" });
        expect(resurrectionStudy.categories[9]).toEqual({ id: "z10", label: "Z10 · Death defeated: hope and endurance" });
        expect(searchDoctrines("raised to life").map((d) => d.id)).toEqual(["resurrection"]);
        const sabbath = DOCTRINES.find((d) => d.id === "sabbath");
        expect(sabbath.numeral).toBe("XXVI");
        expect(sabbath.status).toBe("preview");
        expect(sabbath.categories).toHaveLength(10);
        expect(sabbath.categories[0]).toEqual({ id: "q1", label: "Q1 · God rests: the seventh day blessed and holy" });
        expect(sabbath.categories[9]).toEqual({ id: "q10", label: "Q10 · Eternal rest: new creation and the weary at rest" });
        expect(searchDoctrines("eternal rest").map((d) => d.id)).toEqual(["sabbath"]);
        expect(searchDoctrines("sabbath").map((d) => d.id)).toEqual(["creation", "sabbath"]);
        const marriageFamily = DOCTRINES.find((d) => d.id === "marriage-family");
        expect(marriageFamily.numeral).toBe("XXVII");
        expect(marriageFamily.status).toBe("preview");
        expect(marriageFamily.categories).toHaveLength(10);
        expect(marriageFamily.categories[0]).toEqual({ id: "f1", label: "F1 · Created male and female: blessed and fruitful" });
        expect(marriageFamily.categories[9]).toEqual({ id: "f10", label: "F10 · Family of God and the household to come" });
        expect(searchDoctrines("marriage").map((d) => d.id)).toEqual(["marriage-family"]);
        expect(searchDoctrines("one flesh").map((d) => d.id)).toEqual(["marriage-family"]);
    });
});

describe("TraceTheDoctrineStudyPage", () => {
    afterEach(() => vi.unstubAllGlobals());
    it("renders Salvation content with S1-S10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/salvation");
        expect(screen.getByRole("heading", { level: 1, name: "Salvation" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(select).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /S6 · Justification/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /S10 · Glorification/ })).toBeInTheDocument();
        await user.selectOptions(select, "s6");
        expect(select).toHaveValue("s6");
        expect(screen.getByRole("heading", { name: "Genesis 15:6" })).toBeInTheDocument();
        expect(screen.queryByText(/Demonstration data/)).toBeNull();
        // Genesis 15:6: only Luther comments on it (father-links
        // packet 2026-12-26); no unrelated fathers.
        expect(screen.getByRole("heading", { name: "Martin Luther" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Thomas Aquinas/ })).toBeNull();
        // A verse with a commentator shows only that commentator.
        await user.click(screen.getByRole("button", { name: "Passage: Genesis 15:6" }));
        await user.click(screen.getByRole("option", { name: /Romans 5:1-11/ }));
        expect(screen.getByRole("heading", { name: "Thomas Aquinas" })).toBeInTheDocument();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Pelagian Controversy/).length).toBeGreaterThan(0);
        // Councils mode hides verse-scoped controls.
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("renders Christology content with C1-C10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/christology");
        expect(screen.getByRole("heading", { level: 1, name: "Christology" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /C1 · Pre-existence/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /C10 · Return and judgment/ })).toBeInTheDocument();
        await user.selectOptions(select, "c2");
        expect(select).toHaveValue("c2");
        expect(screen.getByRole("heading", { name: "Genesis 3:15" })).toBeInTheDocument();
        expect(screen.queryByText(/Demonstration data/)).toBeNull();
        // Genesis 3:15: Irenaeus is the asserted commentator
        // (father-links packet 2026-12-26).
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Passage: Genesis 3:15" }));
        await user.click(screen.getByRole("option", { name: /Isaiah 52:13-53:12/ }));
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Docetism Controversy/).length).toBeGreaterThan(0);
    });

    it("parity: timeline follows category + verse, councils hide verse controls", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/salvation");
        // Opening verse Genesis 3:1-24: Irenaeus first of its
        // asserted commentators (father-links packet 2026-12-26).
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        expect(screen.queryByText("Date pending verification")).toBeNull();
        // Category S2 + Romans 11: only Augustine comments on it.
        await user.selectOptions(screen.getByLabelText("Category"), "s2");
        await user.click(screen.getByRole("button", { name: /^Passage:/ }));
        await user.click(screen.getByRole("option", { name: /Romans 11:5-7, 28-29/ }));
        expect(screen.getByRole("heading", { name: "Augustine" })).toBeInTheDocument();
        expect(screen.getAllByText("AD 426–427").length).toBeGreaterThanOrEqual(2);
        expect(screen.queryByRole("button", { name: /Irenaeus/ })).toBeNull();
        // Councils mode: category + verse controls hidden, short node.
        await user.selectOptions(screen.getByLabelText("Timeline"), "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        await user.click(screen.getByRole("button", { name: /Westminster Confession\s*AD 1646/ }));
        expect(screen.getAllByText(/Westminster Confession \(1646\)/).length).toBeGreaterThanOrEqual(1);
        // Back to Fathers: controls return with the verse intact.
        await user.selectOptions(screen.getByLabelText("Timeline"), "fathers");
        expect(screen.getByLabelText("Category")).toHaveValue("s2");
        expect(screen.getByRole("button", { name: "Passage: Romans 11:5-7, 28-29" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Augustine" })).toBeInTheDocument();
    });

    it("parity chips: fathers key passages render real labels in Trinity and Salvation", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/salvation");
        await user.selectOptions(screen.getByLabelText("Category"), "s2");
        await user.click(screen.getByRole("button", { name: /^Passage:/ }));
        await user.click(screen.getByRole("option", { name: /Romans 11:5-7, 28-29/ }));
        expect(screen.getByText("Key passages")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Romans 11:5-7, 28-29" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
    });

    it("parity chips: Trinity fathers key passages and short Westminster node", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/trinity");
        await user.click(screen.getByRole("button", { name: /Augustine/ }));
        expect(screen.getByText("Key passages")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        await user.selectOptions(screen.getByLabelText("Timeline"), "councils");
        expect(screen.getByRole("button", { name: /Westminster Confession of Faith\s*AD 1646/ })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Chapter 2/ })).toBeNull();
    });

    it("parity chips: Christology short Westminster node, full title in body", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/christology");
        await user.selectOptions(screen.getByLabelText("Timeline"), "councils");
        await user.click(screen.getByRole("button", { name: /Westminster Confession\s*AD 1646/ }));
        expect(screen.getAllByText(/Westminster Confession \(1646\), Chapter VIII/).length).toBeGreaterThanOrEqual(1);
    });


    it("verse selector renders on mobile with the verse disclosure closed, enumerating the category", async () => {
        // Mobile viewport: matchMedia min-width 1024 does not match, so
        // the verse body starts hidden — the passage selector must
        // still render (it previously sat inside the hidden body).
        vi.stubGlobal("matchMedia", vi.fn(() => ({
            matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
        })));
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/salvation");
        expect(screen.getByRole("button", { name: "Show verse" })).toBeInTheDocument();
        await user.selectOptions(screen.getByLabelText("Category"), "s6");
        const trigger = screen.getByRole("button", { name: "Passage: Genesis 15:6" });
        expect(trigger).toBeVisible();
        await user.click(trigger);
        const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
        // S6 published passages only, enumerated with positions.
        expect(options.length).toBeGreaterThan(1);
        expect(options[0]).toHaveTextContent("Genesis 15:6");
        expect(options[0]).toHaveTextContent(`1 of ${options.length}`);
        expect(screen.getByRole("option", { name: /Romans 3:21-28/ })).toBeInTheDocument();
        await user.click(screen.getByRole("option", { name: /Romans 3:21-28/ }));
        expect(screen.getByRole("heading", { name: "Romans 3:21-28" })).toBeInTheDocument();
    });

    it("Trinity T1-T10 category dropdown filters passages and verse list", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/trinity");
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: "T1 · One God, the Father" })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: "T10 · Three at work together" })).toBeInTheDocument();
        await user.selectOptions(select, "t9");
        expect(select).toHaveValue("t9");
        const trigger = screen.getByRole("button", { name: /^Passage:/ });
        await user.click(trigger);
        const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
        expect(options.length).toBeGreaterThan(0);
        expect(options.every((option) => !/Genesis 1:26/.test(option.textContent))).toBe(true);
    });

    it("zero-published category (Trinity T10) shows honest empty state, selector stays usable", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/trinity");
        const select = screen.getByLabelText("Category");
        for (const category of ["t10"]) {
            await user.selectOptions(select, category);
            expect(select).toHaveValue(category);
            expect(screen.getByText(/No published passages in this category yet/)).toBeInTheDocument();
            const trigger = screen.getByRole("button", { name: "Passage: No published passages yet" });
            expect(trigger).toBeDisabled();
            expect(screen.getByLabelText("Timeline")).toBeInTheDocument();
        }
        // Leaving the empty category restores passages and the selector.
        await user.selectOptions(select, "t2");
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.getByRole("button", { name: /^Passage:/ })).not.toBeDisabled();
        // Council mode still renders from an empty category, with
        // the verse-scoped controls hidden.
        await user.selectOptions(select, "t10");
        await user.selectOptions(screen.getByLabelText("Timeline"), "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        expect(screen.getAllByText(/Council of Nicaea/).length).toBeGreaterThan(0);
    });

    it("Christology fathers show asserted key-passage chips", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/christology");
        await user.selectOptions(screen.getByLabelText("Category"), "c3");
        await user.click(screen.getByRole("button", { name: "Passage: Matthew 1:18-25" }));
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        expect(screen.getByText("Key passages")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Verse selector hidden in council mode (not verse-scoped).
        await user.selectOptions(screen.getByLabelText("Timeline"), "councils");
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        expect(screen.queryByLabelText("Category")).toBeNull();
    });

    it("renders Ecclesiology content with E1-E10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/ecclesiology");
        expect(screen.getByRole("heading", { level: 1, name: "The Church (Ecclesiology)" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /E1 · God's people: Israel and the church/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /E6 · Baptism and the Lord's Supper/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /E10 · Church, kingdom, and the age to come/ })).toBeInTheDocument();
        await user.selectOptions(select, "e6");
        expect(select).toHaveValue("e6");
        expect(screen.getByRole("heading", { name: "Matthew 3:13-17" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/Demonstration data/)).toBeNull();
        // Matthew 3:13-17: Ignatius is the asserted commentator
        // (father-links packet 2026-12-26); unrelated fathers absent.
        expect(screen.getByRole("heading", { name: "Ignatius of Antioch" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Didache/ })).toBeNull();
        expect(screen.getByText("Key passages")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Jerusalem Council/).length).toBeGreaterThan(0);
    });

    it("Ecclesiology category counts match the frozen 80 (E1 9, E6 9, E7 10, E10 7)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/ecclesiology");
        const select = screen.getByLabelText("Category");
        for (const [category, count] of [["e1", 9], ["e6", 9], ["e7", 10], ["e10", 7]]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(count);
            await user.click(options[0]);
        }
    });

    it("renders Pneumatology content with P1-P10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/pneumatology");
        expect(screen.getByRole("heading", { level: 1, name: "The Holy Spirit (Pneumatology)" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /P1 · The Spirit in creation and Israel/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /P6 · Pentecost and outpouring/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /P10 · Guidance, witness, and the age to come/ })).toBeInTheDocument();
        await user.selectOptions(select, "p6");
        expect(select).toHaveValue("p6");
        expect(screen.getByRole("heading", { name: "Acts 1:4-8" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Origen is the
        // asserted father for Acts 1:4-8, with his packet date label;
        // asserted passage links render as key-passage chips, and the
        // passage-linked interpretation row renders in the panel.
        expect(screen.getByRole("heading", { name: "Origen" })).toBeInTheDocument();
        expect(screen.getAllByText("c. AD 220-230").length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: Origen on Acts 1:4-8")).toBeInTheDocument();
        // Only Origen comments on Acts 1:4-8; Irenaeus appears on
        // Acts 2:1-21, where his asserted links render as chips.
        expect(screen.queryByRole("button", { name: /Irenaeus/ })).toBeNull();
        await user.click(screen.getByRole("button", { name: "Passage: Acts 1:4-8" }));
        await user.click(screen.getByRole("option", { name: /Acts 2:1-21/ }));
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        expect(screen.getByText("Key passages")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Montanism/).length).toBeGreaterThan(0);
    });

    it("Pneumatology category counts match the frozen 80 (P1 9, P5 6, P6 8, P10 9)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/pneumatology");
        const select = screen.getByLabelText("Category");
        for (const [category, count] of [["p1", 9], ["p5", 6], ["p6", 8], ["p10", 9]]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(count);
            await user.click(options[0]);
        }
    });

    it("renders Eschatology content with L1-L10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/eschatology");
        expect(screen.getByRole("heading", { level: 1, name: "The Last Things (Eschatology)" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /L1 · Promise: the day of the LORD and the age to come/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /L5 · The return of Christ/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /L10 · Eternal life and the consummation/ })).toBeInTheDocument();
        await user.selectOptions(select, "l5");
        expect(select).toHaveValue("l5");
        expect(screen.getByRole("heading", { name: "John 14:1-3" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Darby is the
        // asserted father for John 14:1-3, with his packet date label;
        // the passage-linked interpretation row renders in the panel.
        expect(screen.getByRole("heading", { name: "John Nelson Darby" })).toBeInTheDocument();
        expect(screen.getAllByText(/1830s-1850s formulation/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: John Nelson Darby on John 14:1-3")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Montanism/).length).toBeGreaterThan(0);
    });

    it("Eschatology category counts match the frozen 80 (L1 11, L5 8, L9 7, L10 6)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/eschatology");
        const select = screen.getByLabelText("Category");
        for (const [category, count] of [["l1", 11], ["l5", 8], ["l9", 7], ["l10", 6]]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(count);
            await user.click(options[0]);
        }
    });

    it("renders Scripture content with B1-B10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/scripture");
        expect(screen.getByRole("heading", { level: 1, name: "Scripture (Bibliology)" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /B1 · God speaks: revelation/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /B5 · Inspiration: God-breathed/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /B10 · Power and purpose/ })).toBeInTheDocument();
        await user.selectOptions(select, "b4");
        expect(select).toHaveValue("b4");
        expect(screen.getByRole("heading", { name: "Luke 1:1-4" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Athanasius is
        // the asserted father for Luke 1:1-4, with his packet date
        // label; the passage-linked interpretation row renders.
        expect(screen.getByRole("heading", { name: "Athanasius" })).toBeInTheDocument();
        expect(screen.getAllByText(/AD 367/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: Athanasius on Luke 1:1-4")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Montanism/).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Muratorian/).length).toBeGreaterThan(0);
    });

    it("Scripture category counts match the frozen 80 (B1-B10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/scripture");
        const select = screen.getByLabelText("Category");
        for (const category of ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8", "b9", "b10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Angels content with A1-A10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/angels");
        expect(screen.getByRole("heading", { level: 1, name: "Angels (Angelology)" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /A1 · Created hosts: the heavenly court/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /A5 · Guardians and ministers/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /A10 · Angels and the last things/ })).toBeInTheDocument();
        await user.selectOptions(select, "a1");
        expect(select).toHaveValue("a1");
        expect(screen.getByRole("heading", { name: "Deuteronomy 32:8-9" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Pseudo-Dionysius
        // is the asserted father for Deuteronomy 32:8-9, with his packet
        // date label; the passage-linked interpretation row renders.
        expect(screen.getByRole("heading", { name: "Pseudo-Dionysius the Areopagite" })).toBeInTheDocument();
        expect(screen.getAllByText(/c\. AD 500/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: Pseudo-Dionysius the Areopagite on Deuteronomy 32:8-9")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        expect(screen.getAllByText(/Second Temple Angelology/).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Lateran/).length).toBeGreaterThan(0);
    });

    it("Angels category counts match the frozen 80 (A1-A10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/angels");
        const select = screen.getByLabelText("Category");
        for (const category of ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Prayer and Worship content with W1-W10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/prayer-worship");
        expect(screen.getByRole("heading", { level: 1, name: "Prayer and Worship" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /W1 · God worthy: holy, glorious, named/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /W4 · Jesus teaches and prays/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /W10 · Heavenly and final worship/ })).toBeInTheDocument();
        await user.selectOptions(select, "w4");
        expect(select).toHaveValue("w4");
        expect(screen.getByRole("heading", { name: "Matthew 6:9-13" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: the Didache is an
        // asserted father for Matthew 6:9-13, with its packet date label
        // (anonymous, dating disputed); the passage-linked interpretation
        // row renders.
        expect(screen.getByRole("heading", { name: "Didache (anonymous)" })).toBeInTheDocument();
        expect(screen.getAllByText(/c\. AD 50-120/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: Didache (anonymous) on Matthew 6:9-13")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        expect(screen.getAllByText(/Temple, Synagogue, and House-Church Transition/).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Council of Trent on the Mass/).length).toBeGreaterThan(0);
    });

    it("Prayer and Worship category counts match the frozen 80 (W1-W10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/prayer-worship");
        const select = screen.getByLabelText("Category");
        for (const category of ["w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "w9", "w10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders God and His Attributes content with G1-G10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/god");
        expect(screen.getByRole("heading", { level: 1, name: "God and His Attributes" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /G1 · One God, none beside him/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /G3 · Creator and sovereign ruler/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /G10 · God personal: speaks, wills, relents/ })).toBeInTheDocument();
        await user.selectOptions(select, "g3");
        expect(select).toHaveValue("g3");
        expect(screen.getByRole("heading", { name: "Genesis 1:1" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Augustine is an
        // asserted father for Genesis 1:1, with his packet date label;
        // the passage-linked interpretation row renders.
        expect(screen.getByRole("heading", { name: "Augustine" })).toBeInTheDocument();
        expect(screen.getAllByText(/AD 397-401/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: Augustine on Genesis 1:1")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        expect(screen.getAllByText(/Marcion and Gnostic Dualism/).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Westminster Confession II/).length).toBeGreaterThan(0);
    });

    it("God and His Attributes category counts match the frozen 80 (G1-G10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/god");
        const select = screen.getByLabelText("Category");
        for (const category of ["g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8", "g9", "g10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Imago Dei content with I1-I10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/imago-dei");
        expect(screen.getByRole("heading", { level: 1, name: "Imago Dei: The Image of God" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /I1 · Created in the image of God/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /I6 · Dignity of every person/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /I10 · Bearing the heavenly image/ })).toBeInTheDocument();
        await user.selectOptions(select, "i1");
        expect(select).toHaveValue("i1");
        expect(screen.getByRole("heading", { name: "Genesis 1:26-28" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Gregory of Nyssa
        // is an asserted father for Genesis 1:26-28, with his packet date
        // label; the passage-linked interpretation row renders.
        expect(screen.getByRole("heading", { name: "Gregory of Nyssa" })).toBeInTheDocument();
        expect(screen.getAllByText(/c\. AD 375-390/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByLabelText("Historical interpretation: Gregory of Nyssa on Genesis 1:26-28")).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
        expect(screen.getAllByText(/Second Temple Image Language/).length).toBeGreaterThan(0);
        expect(screen.getAllByText(/Westminster Confession IV-V/).length).toBeGreaterThan(0);
    });

    it("Imago Dei category counts match the frozen 80 (I1-I10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/imago-dei");
        const select = screen.getByLabelText("Category");
        for (const category of ["i1", "i2", "i3", "i4", "i5", "i6", "i7", "i8", "i9", "i10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Law and Covenants content with V1-V10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/law-covenants?passage=law-covenants-jer-31-31-34");
        expect(screen.getByRole("heading", { level: 1, name: "Law and Covenants" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /V1 · God covenants: promise, oath, and sign/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /V7 · Prophets: broken covenant, new covenant promised/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /V10 · The new covenant in Christ/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Jeremiah 31:31-34" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Justin Martyr is
        // an asserted father for Jeremiah 31:31-34.
        expect(screen.getByRole("heading", { name: "Justin Martyr" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Law and Covenants category counts match the frozen 80 (V1-V10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/law-covenants");
        const select = screen.getByLabelText("Category");
        for (const category of ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8", "v9", "v10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Sin content with N1-N10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/sin?passage=rom-5-12-14");
        expect(screen.getByRole("heading", { level: 1, name: "Sin (Hamartiology)" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /N1 · Sin named: rebellion and guilt/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /N2 · The fall: disobedience and curse/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /N10 · Confession, cleansing, and sin's end/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Romans 5:12-14" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Irenaeus is
        // an asserted father for Romans 5:12-14.
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Sin category counts match the frozen 80 (N1-N10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/sin");
        const select = screen.getByLabelText("Category");
        for (const category of ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9", "n10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Creation content with R1-R10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/creation?passage=isa-40-21-26");
        expect(screen.getByRole("heading", { level: 1, name: "Creation" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /R1 · God creates all things/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /R2 · By his Word and Spirit/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /R10 · New creation and renewal/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Isaiah 40:21-26" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: John Calvin is
        // an asserted father for Isaiah 40:21-26.
        expect(screen.getByRole("heading", { name: "John Calvin" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Creation category counts match the frozen 80 (R1-R10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/creation");
        // All-categories order is canonical, so the default passage is
        // Genesis 1:1, not the packet's first inventory entry.
        expect(screen.getByRole("heading", { name: "Genesis 1:1" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Atonement content with X1-X10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/atonement?passage=isa-53-4-6");
        expect(screen.getByRole("heading", { level: 1, name: "Atonement: The Death of Christ" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /X1 · Sacrifice and blood: the offering pattern/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /X2 · Passover and exodus: redemption remembered/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /X10 · Once for all: fruit and access/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Isaiah 53:4-6" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: John Calvin is
        // an asserted father for Isaiah 53:4-6.
        expect(screen.getByRole("heading", { name: "John Calvin" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Atonement category counts match the frozen 80 (X1-X10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/atonement");
        // All-categories order is canonical, so the default passage is
        // Genesis 3:14-15, not the packet's first inventory entry.
        expect(screen.getByRole("heading", { name: "Genesis 3:14-15" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["x1", "x2", "x3", "x4", "x5", "x6", "x7", "x8", "x9", "x10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Mission content with M1-M10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/mission?passage=matt-28-16-20");
        expect(screen.getByRole("heading", { level: 1, name: "Mission: Sent to the Nations" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /M1 · Blessing promised to the nations/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /M2 · Israel: a light and a witness/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /M10 · The nations gathered/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Matthew 28:16-20" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Patrick is
        // an asserted father for Matthew 28:16-20.
        expect(screen.getByRole("heading", { name: "Patrick" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Mission category counts match the frozen 80 (M1-M10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/mission");
        // All-categories order is canonical, so the default passage is
        // Genesis 12:1-3.
        expect(screen.getByRole("heading", { name: "Genesis 12:1-3" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Humanity content with H1-H10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/humanity?passage=1-thess-5-23");
        expect(screen.getByRole("heading", { level: 1, name: "Humanity: Dust and Breath" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /H1 · Formed from dust, given breath/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /H2 · Body and soul: the whole person/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /H10 · Raised, transformed, and made whole/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "1 Thessalonians 5:23" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Irenaeus is
        // an asserted father for 1 Thessalonians 5:23.
        expect(screen.getByRole("heading", { name: "Irenaeus" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Humanity category counts match the frozen 80 (H1-H10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/humanity");
        // All-categories order is canonical, so the default passage is
        // Genesis 1:26-28.
        expect(screen.getByRole("heading", { name: "Genesis 1:26-28" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["h1", "h2", "h3", "h4", "h5", "h6", "h7", "h8", "h9", "h10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Providence content with D1-D10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/providence?passage=job-1-6-22-2-1-10");
        expect(screen.getByRole("heading", { level: 1, name: "Providence: God Governs All Things" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /D1 · God rules and upholds all things/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /D2 · God provides: seasons and daily bread/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /D10 · All things carried to their end/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Job 1:6-22; 2:1-10" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: John of
        // Damascus is the asserted father for Job 1:6-22; 2:1-10.
        expect(screen.getByRole("heading", { name: "John of Damascus" })).toBeInTheDocument();
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Providence category counts match the frozen 80 (D1-D10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/providence");
        // All-categories order is canonical, so the default passage is
        // Genesis 8:22.
        expect(screen.getByRole("heading", { name: "Genesis 8:22" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8", "d9", "d10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Kingdom content with K1-K10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/kingdom?passage=rev-20-1-10");
        expect(screen.getByRole("heading", { level: 1, name: "Kingdom: God Reigns, Christ Announces" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /K1 · The LORD reigns: enthroned over the nations/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /K3 · The kingdom announced: drawn near in Jesus/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /K10 · The kingdom consummated: feast and handing over/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Revelation 20:1-10" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Augustine is an
        // asserted father for Revelation 20:1-10.
        expect(screen.getAllByText(/Augustine/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Kingdom category counts match the frozen 80 (K1-K10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/kingdom");
        // All-categories order is canonical, so the default passage is
        // Genesis 12:1-3.
        expect(screen.getByRole("heading", { name: "Genesis 12:1-3" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8", "k9", "k10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Ethics content with O1-O10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/ethics?passage=ethics-matt-25-31-46");
        expect(screen.getByRole("heading", { level: 1, name: "Ethics: Love God, Love Neighbour" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /O1 · Love God, love neighbour: the summary/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /O10 · Doing good under suffering/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Matthew 25:31-46" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: John Chrysostom is
        // an asserted father for Matthew 25:31-46.
        expect(screen.getAllByText(/Chrysostom/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Ethics category counts match the frozen 80 (O1-O10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/ethics");
        // All-categories order is canonical, so the default passage is
        // Genesis 2:15.
        expect(screen.getByRole("heading", { name: "Genesis 2:15" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["o1", "o2", "o3", "o4", "o5", "o6", "o7", "o8", "o9", "o10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Resurrection content with Z1-Z10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/resurrection?passage=resurrection-1-cor-15-35-44");
        expect(screen.getByRole("heading", { level: 1, name: "Resurrection: Raised to Life" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /Z1 · Death, Sheol, and hope beyond/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /Z10 · Death defeated: hope and endurance/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "1 Corinthians 15:35-44" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Irenaeus is an
        // asserted father for 1 Corinthians 15:35-44.
        expect(screen.getAllByText(/Irenaeus/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Resurrection category counts match the frozen 80 (Z1-Z10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/resurrection");
        // All-categories order is canonical, so the default passage is
        // Genesis 3:17-19.
        expect(screen.getByRole("heading", { name: "Genesis 3:17-19" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["z1", "z2", "z3", "z4", "z5", "z6", "z7", "z8", "z9", "z10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Sabbath content with Q1-Q10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/sabbath?passage=ezek-20-12");
        expect(screen.getByRole("heading", { level: 1, name: "Sabbath: God's Rest and the Seventh Day" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /Q1 · God rests: the seventh day blessed and holy/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /Q10 · Eternal rest: new creation and the weary at rest/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Ezekiel 20:12" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: Justin Martyr is an
        // asserted father for Ezekiel 20:12.
        expect(screen.getAllByText(/Justin/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Sabbath category counts match the frozen 80 (Q1-Q10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/sabbath");
        // All-categories order is canonical, so the default passage is
        // Genesis 2:1-3.
        expect(screen.getByRole("heading", { name: "Genesis 2:1-3" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9", "q10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("renders Marriage and Family content with F1-F10 category dropdown and both timeline sets", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/marriage-family?passage=marriage-family-eph-5-25-32");
        expect(screen.getByRole("heading", { level: 1, name: "Marriage and Family: One Flesh, One Household" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        expect(screen.getByRole("option", { name: /F1 · Created male and female: blessed and fruitful/ })).toBeInTheDocument();
        expect(screen.getByRole("option", { name: /F10 · Family of God and the household to come/ })).toBeInTheDocument();
        expect(select).toHaveValue("all");
        expect(screen.getByRole("heading", { name: "Ephesians 5:25-32" })).toBeInTheDocument();
        expect(screen.queryByText(/No published passages in this category yet/)).toBeNull();
        expect(screen.queryByText(/demonstration/i)).toBeNull();
        // Fathers timeline follows the selected passage: John Chrysostom and
        // John Calvin are asserted fathers for Ephesians 5:25-32.
        expect(screen.getAllByText(/Chrysostom/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/undefined/)).toBeNull();
        // Councils mode hides category + verse controls.
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("button", { name: /^Passage:/ })).toBeNull();
    });

    it("Marriage and Family category counts match the frozen 80 (F1-F10 exactly 8 each)", async () => {
        const user = userEvent.setup();
        renderAt("/trace-the-doctrine/marriage-family");
        // All-categories order is canonical, so the default passage is
        // Genesis 1:26-28.
        expect(screen.getByRole("heading", { name: "Genesis 1:26-28" })).toBeInTheDocument();
        const select = screen.getByLabelText("Category");
        for (const category of ["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10"]) {
            await user.selectOptions(select, category);
            const trigger = screen.getByRole("button", { name: /^Passage:/ });
            await user.click(trigger);
            const options = within(screen.getByRole("listbox", { name: "Passage" })).getAllByRole("option");
            expect(options).toHaveLength(8);
            await user.click(options[0]);
        }
    });

    it("unknown doctrine ids render 404, not a workspace", () => {
        renderAt("/trace-the-doctrine/no-such-doctrine");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("heading", { level: 1, name: "Christology" })).toBeNull();
    });

    it("planned doctrine id renders 404", () => {
        renderAt("/trace-the-doctrine/incarnation");
        expect(screen.queryByRole("heading", { level: 1, name: "The Incarnation" })).toBeNull();
    });
});
