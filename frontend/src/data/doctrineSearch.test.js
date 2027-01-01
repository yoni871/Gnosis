import { describe, expect, it } from "vitest";
import { DOCTRINES } from "./doctrines.js";
import { DOCTRINE_DIRECTORY, searchDoctrines } from "./doctrineSearch.js";

// The registry is split so the study route does not bundle
// directory/search metadata (R7 doctrineStudyCode budget). These
// tests keep the two files in step: adding a doctrine to
// doctrines.js without its doctrineSearch.js entry (or vice versa)
// fails here instead of silently dropping its card text/search.
describe("doctrine directory/search metadata", () => {
    it("covers every registry doctrine exactly once, in registry order", () => {
        expect(DOCTRINE_DIRECTORY.map((d) => d.id)).toEqual(DOCTRINES.map((d) => d.id));
        for (const entry of DOCTRINE_DIRECTORY) {
            expect(entry.description, entry.id).toBeTruthy();
            expect(entry.keywords.length, entry.id).toBeGreaterThan(0);
        }
    });

    it("keeps registry fields on the merged directory entries", () => {
        const marriageFamily = DOCTRINE_DIRECTORY.find((d) => d.id === "marriage-family");
        expect(marriageFamily.numeral).toBe("XXVII");
        expect(marriageFamily.title).toBe("Marriage and Family: One Flesh, One Household");
        expect(marriageFamily.status).toBe("preview");
        expect(marriageFamily.categories).toHaveLength(10);
        const sabbath = DOCTRINE_DIRECTORY.find((d) => d.id === "sabbath");
        expect(sabbath.numeral).toBe("XXVI");
        expect(sabbath.title).toBe("Sabbath: God's Rest and the Seventh Day");
        expect(sabbath.status).toBe("preview");
        expect(sabbath.categories).toHaveLength(10);
    });

    it("searches title, description, and keywords as before the split", () => {
        expect(searchDoctrines("")).toHaveLength(27);
        expect(searchDoctrines("")).toHaveLength(DOCTRINES.length);
        expect(searchDoctrines("marriage").map((d) => d.id)).toEqual(["marriage-family"]);
        expect(searchDoctrines("family").map((d) => d.id)).toEqual(["humanity", "marriage-family"]);
        expect(searchDoctrines("household").map((d) => d.id)).toEqual(["humanity", "ethics", "sabbath", "marriage-family"]);
        expect(searchDoctrines("sabbath").map((d) => d.id)).toEqual(["creation", "sabbath"]);
        expect(searchDoctrines("eternal rest").map((d) => d.id)).toEqual(["sabbath"]);
        expect(searchDoctrines("providence").map((d) => d.id)).toEqual(["creation", "providence"]);
        expect(searchDoctrines("no-such-doctrine-zzz")).toEqual([]);
    });
});
