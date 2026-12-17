import { expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
        "Bible translations and other sources", "Availability and changes", "Ending your use", "Questions"]) {
        expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.getByText(/Draft for review/)).toBeInTheDocument();
    expect(screen.getByText(/Your notes remain yours/)).toBeInTheDocument();
    expect(screen.getByText(/does not offer a public note-sharing feature/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
});

test("draft terms have a canonical route and stay out of search indexes pending approval", () => {
    renderTerms();
    expect(document.title).toBe("Terms of Service | Gnosis");
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://studygnosis.com/terms");
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
});
