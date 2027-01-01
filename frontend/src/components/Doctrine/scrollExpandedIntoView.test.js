import { afterEach, describe, expect, it, vi } from "vitest";
import { scrollExpandedIntoView } from "./scrollExpandedIntoView";

const originalMatchMedia = window.matchMedia;

afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
});

describe("scrollExpandedIntoView", () => {
    it("smooth-scrolls the expanded element into view", () => {
        window.matchMedia = vi.fn().mockReturnValue({ matches: false });
        const element = { scrollIntoView: vi.fn() };
        scrollExpandedIntoView(element);
        expect(element.scrollIntoView).toHaveBeenCalledWith({
            behavior: "smooth",
            block: "nearest",
        });
    });

    it("jumps instantly when the reader prefers reduced motion", () => {
        window.matchMedia = vi.fn().mockReturnValue({ matches: true });
        const element = { scrollIntoView: vi.fn() };
        scrollExpandedIntoView(element);
        expect(element.scrollIntoView).toHaveBeenCalledWith({
            behavior: "auto",
            block: "nearest",
        });
    });

    it("does nothing without an element or scrollIntoView support", () => {
        expect(() => scrollExpandedIntoView(null)).not.toThrow();
        expect(() => scrollExpandedIntoView({})).not.toThrow();
    });
});
