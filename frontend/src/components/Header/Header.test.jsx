import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";

import Header from "./Header";
import { AuthProvider } from "../../context/AuthContext";
import { ThemeProvider } from "../../context/ThemeContext";
import * as authService from "../../services/authService";

vi.mock("../../services/authService", () => ({
    getProfile: vi.fn(),
    loginUser: vi.fn(),
    registerUser: vi.fn(),
    refreshSession: vi.fn(),
    logoutSession: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    authService.refreshSession.mockRejectedValue(Object.assign(new Error('No session'), { code: 'SESSION_INVALID' }));
});

function mountHeader() {
    render(
        <ThemeProvider>
            <AuthProvider>
                <MemoryRouter>
                    <Header showSearch={false} />
                </MemoryRouter>
            </AuthProvider>
        </ThemeProvider>,
    );
}

describe("Header auth loading", () => {
    test("shows neither the signed-in menu nor the signed-out links while the session is being restored", async () => {
        authService.refreshSession.mockResolvedValue({ token: "synthetic-A" });
        // Never resolves: the restore stays pending.
        authService.getProfile.mockImplementation(() => new Promise(() => {}));

        mountHeader();
        await act(async () => {});

        expect(screen.queryByText("Sign in")).not.toBeInTheDocument();
        expect(screen.queryByText("Create account")).not.toBeInTheDocument();
        // The profile menu shows the user's initials; it must not
        // appear before the restore confirms a session.
        expect(screen.queryByText("SA")).not.toBeInTheDocument();
    });

    test("shows the profile menu once the restore confirms a session", async () => {
        authService.refreshSession.mockResolvedValue({ token: "synthetic-A" });
        authService.getProfile.mockResolvedValue({
            id: 1,
            first_name: "Synthetic",
            last_name: "A",
            email: "a@example.invalid",
        });

        mountHeader();

        await waitFor(() =>
            expect(screen.getByText("SA")).toBeInTheDocument(),
        );
        expect(screen.queryByText("Sign in")).not.toBeInTheDocument();
    });

    test("shows the signed-out links once the restore finds no session", async () => {
        mountHeader();

        await waitFor(() =>
            expect(screen.getByText("Sign in")).toBeInTheDocument(),
        );
    });
});

describe("Header Explore", () => {
    function mountReaderHeader(props = {}) {
        render(
            <ThemeProvider>
                <AuthProvider>
                    <MemoryRouter>
                        <Header layout="side" setLayout={() => {}} {...props} />
                    </MemoryRouter>
                </AuthProvider>
            </ThemeProvider>,
        );
    }

    test("the reader header carries the shared Explore disclosure just before search", async () => {
        const user = userEvent.setup();
        mountReaderHeader();
        const trigger = screen.getByRole("button", { name: "Explore" });
        const search = screen.getAllByRole("textbox")[0];
        // Explore precedes the search field in document (and tab) order.
        expect(trigger.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(trigger).toHaveAttribute("aria-expanded", "false");

        await user.click(trigger);
        expect(trigger).toHaveAttribute("aria-expanded", "true");
        const list = document.getElementById(trigger.getAttribute("aria-controls"));
        const links = within(list).getAllByRole("link");
        expect(links.map((link) => link.getAttribute("href"))).toEqual([
            "/bible/Genesis/1",
            "/biblical-history",
            "/trace-the-doctrine",
        ]);

        await user.keyboard("{Escape}");
        expect(trigger).toHaveAttribute("aria-expanded", "false");
        expect(trigger).toHaveFocus();
    });

    test("existing reader controls remain", () => {
        mountReaderHeader();
        expect(screen.getByText("Side")).toBeInTheDocument();
        expect(screen.getByText("Stack")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Open navigation menu" })).toBeInTheDocument();
    });

    test("the search-results header does not add Explore", () => {
        mountReaderHeader({ variant: "searchResults" });
        expect(screen.queryByRole("button", { name: "Explore" })).not.toBeInTheDocument();
    });

    test("the mobile menu offers Explore and closes after a choice", async () => {
        const user = userEvent.setup();
        mountReaderHeader();
        await user.click(screen.getByRole("button", { name: "Open navigation menu" }));
        const triggers = screen.getAllByRole("button", { name: "Explore" });
        expect(triggers).toHaveLength(2);
        await user.click(triggers[1]);
        await user.click(screen.getByRole("link", { name: /Biblical History/ }));
        expect(screen.getByRole("button", { name: "Open navigation menu" })).toHaveAttribute("aria-expanded", "false");
        expect(screen.getAllByRole("button", { name: "Explore" })).toHaveLength(1);
    });
});
