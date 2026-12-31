import { expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AuthContext from "../context/AuthContext";
import { ThemeProvider } from "../context/ThemeContext";
import PrivacyPage from "./PrivacyPage";

function renderPrivacy() {
    return render(
        <MemoryRouter initialEntries={["/privacy"]}>
            <ThemeProvider>
                <AuthContext.Provider value={{ user: null, isAuthLoading: false, logout: vi.fn() }}>
                    <PrivacyPage />
                </AuthContext.Provider>
            </ThemeProvider>
        </MemoryRouter>,
    );
}

test("approved launch-v1 privacy states Phase 1 collection, retention, and deletion", () => {
    renderPrivacy();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Privacy Policy");
    for (const name of ["What we collect and why", "What we do not collect", "Processors / recipients",
        "Retention", "Your rights and choices", "Children", "Security", "Changes; contact; Do Not Track"]) {
        expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.getByText("Version launch-v1. Effective December 19, 2026.")).toBeInTheDocument();
    expect(screen.getByText(/Version launch-v1\. Effective date December 19, 2026\./)).toBeInTheDocument();
    expect(screen.queryByText(/Not yet in effect/)).toBeNull();
    expect(screen.getByText(/only to United States residents aged 13 or older/)).toBeInTheDocument();
    expect(screen.getByText(/password hash \(never the password\)/)).toBeInTheDocument();
    expect(screen.getByText(/No analytics\/advertising SDK/)).toBeInTheDocument();
    expect(screen.getByText(/Have I Been Pwned/)).toBeInTheDocument();
    expect(screen.getByText(/Security events max 12 months/)).toBeInTheDocument();
    expect(screen.getByText(/pseudonymous evidence remains 4y/)).toBeInTheDocument();
    expect(screen.getByText(/California registered users under 18 may remove posted/)).toBeInTheDocument();
    expect(screen.getByText(/does not track users across/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("main").textContent).toContain("See also the Terms of Service and Settings.");
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "studygnosis.general@gmail.com" }))
        .toHaveAttribute("href", "mailto:studygnosis.general@gmail.com");
    expect(within(main).queryByRole("link", { name: /github/i })).toBeNull();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
});

test("published privacy page is indexable with its own canonical", () => {
    renderPrivacy();
    expect(document.title).toBe("Privacy Policy | Gnosis");
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
        "href",
        "https://studygnosis.com/privacy",
    );
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "index, follow");
});

test("privacy page makes no compliance or encryption claims", () => {
    renderPrivacy();
    const main = screen.getByRole("main");
    expect(within(main).queryByText(/SOC 2|GDPR|CCPA|DPA|certified|encrypted at rest/i)).toBeNull();
});
