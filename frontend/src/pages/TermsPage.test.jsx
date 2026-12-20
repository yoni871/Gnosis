import { expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import TermsPage from "./TermsPage";

function renderTerms() {
    return render(
        <MemoryRouter initialEntries={["/terms"]}>
            <ThemeProvider>
                <AuthContext.Provider value={{ user: null, isAuthLoading: false, logout: vi.fn() }}>
                    <TermsPage />
                </AuthContext.Provider>
            </ThemeProvider>
        </MemoryRouter>,
    );
}

test("approved launch-v1 terms cover Phase 1 US-only topics and stay not in effect", () => {
    renderTerms();
    expect(screen.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeInTheDocument();
    for (const name of ["Eligibility and accounts", "Acceptable use", "Your study content; sensitive-data consent",
        "Translations and sources", "Availability, warranties, liability", "Changes and notice",
        "Governing law; disputes", "Ending use; identity and contact"]) {
        expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.getByText(/Approved launch-v1 text\. Not yet in effect/)).toBeInTheDocument();
    expect(screen.getByText(/Version: launch-v1\. Effective date: December 19, 2026 — operative only upon authorized publication/)).toBeInTheDocument();
    expect(screen.getAllByText(/regardless of the printed date/)).toHaveLength(2);
    expect(screen.getByText(/only to residents of the United\s+States aged 13 or older/)).toBeInTheDocument();
    expect(screen.getByText(/not available in any other\s+country/)).toBeInTheDocument();
    expect(screen.queryByText(/Brazil and India/)).toBeNull();
    expect(screen.getByText(/do not use a VPN/)).toBeInTheDocument();
    expect(screen.getByText(/You own your notes/)).toBeInTheDocument();
    expect(screen.getByText(/do not sell private study content/)).toBeInTheDocument();
    expect(screen.getByText(/at least 30 days/)).toBeInTheDocument();
    expect(screen.getByText(/Texas law governs/)).toBeInTheDocument();
    expect(screen.getByText(/do not require arbitration/)).toBeInTheDocument();
    expect(screen.getByText(/No DMCA designated agent is registered/)).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "studygnosis.general@gmail.com" }))
        .toHaveAttribute("href", "mailto:studygnosis.general@gmail.com");
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
});

test("launch-v1 terms have a canonical route and stay out of search indexes pending publication approval", () => {
    renderTerms();
    expect(document.title).toBe("Terms of Service | Gnosis");
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://studygnosis.com/terms");
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
});
