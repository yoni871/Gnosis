import { describe, expect, it, vi } from "vitest";

// Model the old out-of-order book fixture without writing files into the
// generated directory: R1 reads this compact index before lazily importing
// full records and Markdown.
vi.mock("../generated/history/index.json", async (importOriginal) => {
    const { default: index } = await importOriginal();
    return {
        default: {
            ...index,
            books: {
                ...index.books,
                genesis: {
                    ...index.books.genesis,
                    entries: [...index.books.genesis.entries].reverse(),
                },
            },
        },
    };
});

import { buildBookTimeline, listBookEntries, listCategoriesForBook } from "./historyService";

describe("compact History index with out-of-order entries", () => {
    it("returns categories and the mixed timeline in narrative order", () => {
        expect(listCategoriesForBook("genesis").map(({ id, narrativeOrder }) => [id, narrativeOrder])).toEqual([
            ["category-nations-and-babel", 11],
            ["category-abraham-and-sarah", 12],
            ["category-isaac-jacob-and-esau", 13],
            ["category-joseph-and-israel-in-egypt", 14],
        ]);
        const entries = listBookEntries("genesis");
        expect(entries[0]).toMatchObject({ id: "event-creation", kind: "event", narrativeOrder: 1 });
        expect(entries.at(-1)).toMatchObject({ id: "category-joseph-and-israel-in-egypt", kind: "category", narrativeOrder: 14 });
        expect(entries.map((entry) => entry.narrativeOrder)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
        expect(buildBookTimeline("genesis")).toEqual(entries);
    });
});
