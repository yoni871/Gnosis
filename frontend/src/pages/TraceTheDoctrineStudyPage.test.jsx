import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import { DOCTRINES, STUDY_DOCTRINE_IDS, searchDoctrines } from "../data/doctrines";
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
    it("study ids are trinity + salvation, in registry order", () => {
        expect(STUDY_DOCTRINE_IDS).toEqual(["trinity", "salvation"]);
        expect(DOCTRINES.find((d) => d.id === "salvation").categories).toHaveLength(10);
        expect(searchDoctrines("soteriology").map((d) => d.id)).toEqual(["salvation"]);
    });
});

describe("TraceTheDoctrineStudyPage", () => {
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
        expect(screen.getByText(/Irenaeus/)).toBeInTheDocument();
        const timeline = screen.getByLabelText("Timeline");
        await user.selectOptions(timeline, "councils");
        expect(screen.getAllByText(/Pelagian Controversy/).length).toBeGreaterThan(0);
    });

    it("unknown / planned doctrine ids render 404, not a workspace", () => {
        renderAt("/trace-the-doctrine/christology");
        expect(screen.queryByLabelText("Category")).toBeNull();
        expect(screen.queryByRole("heading", { level: 1, name: "Salvation" })).toBeNull();
    });

    it("planned doctrine id renders 404", () => {
        renderAt("/trace-the-doctrine/incarnation");
        expect(screen.queryByRole("heading", { level: 1, name: "The Incarnation" })).toBeNull();
    });
});
