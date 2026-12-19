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

test("draft terms cover current account, content, translation, and availability topics", () => {
    renderTerms();
    expect(screen.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeInTheDocument();
    for (const name of ["Your account", "Using Gnosis responsibly", "Your study content",
        "Bible translations and other sources", "Availability and changes", "When these terms apply and change",
        "Legal framework", "Ending your use", "Questions"]) {
        expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.getByText(/Draft for review/)).toBeInTheDocument();
    expect(screen.getByText(/retain ownership of your notes and other original study content/)).toBeInTheDocument();
    expect(screen.getByText(/do not sell your private study content/)).toBeInTheDocument();
    expect(screen.getByText(/People of all ages can read public study material/)).toBeInTheDocument();
    expect(screen.getByText(/Registration\s+will open in phases by country and age/)).toBeInTheDocument();
    expect(screen.getByText(/Brazil and India\s+age 18 or older/)).toBeInTheDocument();
    expect(screen.getByText(/do not use a VPN/)).toBeInTheDocument();
    expect(screen.getByText(/acceptance step is not active yet/)).toBeInTheDocument();
    expect(screen.getByText(/record the accepted version and time/)).toBeInTheDocument();
    expect(screen.getByText(/minimal pseudonymous evidence of that acceptance/)).toBeInTheDocument();
    expect(screen.getByText(/for four\s+years, then deletes it automatically/)).toBeInTheDocument();
    expect(screen.getAllByText(/narrowly scoped legal hold/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Gnosis is the public name of/)).toBeInTheDocument();
    expect(screen.getByText(/at least 30 days/)).toBeInTheDocument();
    expect(screen.getByText(/Texas law is the proposed governing framework/)).toBeInTheDocument();
    expect(screen.getByText(/do not require arbitration/)).toBeInTheDocument();
    expect(screen.getByText(/Effective date and version: Pending documented risk review and owner approval/)).toBeInTheDocument();
    expect(screen.getByText(/does not limit liability that applicable law prohibits/)).toBeInTheDocument();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "studygnosis.general@gmail.com" }))
        .toHaveAttribute("href", "mailto:studygnosis.general@gmail.com");
    expect(within(main).queryByRole("link", { name: /Gnosis GitHub repository/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
});

test("draft terms have a canonical route and stay out of search indexes pending approval", () => {
    renderTerms();
    expect(document.title).toBe("Terms of Service | Gnosis");
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://studygnosis.com/terms");
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
});
