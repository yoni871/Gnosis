// Service tests. These run against the production-mode generated
// directory (npm test generates published-only content first), so the
// published events ARE present: Genesis has ten events and every
// other book is "Upcoming". Dev-mode loading is covered by the content-lib
// tests (which generate into temp dirs) and the local dev-flag preview.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bookById, readTreeInventory } from "./historyTestHelpers";
import {
    buildBookTimeline,
    categorySlug,
    formatHistoryDateLabel,
    formatScriptureRange,
    getBook,
    getBookTitle,
    getBooksForCategory,
    getCategory,
    getCategoryBySlug,
    getEvent,
    getEventBySlug,
    getFirstPublishedEvent,
    getSource,
    listBookEntries,
    listBooks,
    listCategoriesForBook,
    listEventsForBook,
    loadCategorySections,
    loadHistoryRecord,
    loadSources,
    readerLinkFor,
    slugifyBookName,
} from "./historyService";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoContentDir = path.resolve(here, "../content/history");

describe("formatScriptureRange", () => {
    it("renders a multi-chapter range with verses", () => {
        expect(formatScriptureRange({
            book: "Genesis", startChapter: 1, startVerse: 1, endChapter: 2, endVerse: 3,
        })).toBe("Genesis 1:1–2:3");
    });
    it("collapses a same-chapter verse range", () => {
        expect(formatScriptureRange({
            book: "Genesis", startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 31,
        })).toBe("Genesis 1:1–31");
    });
    it("renders whole chapters without verses", () => {
        expect(formatScriptureRange({
            book: "2 Kings", startChapter: 18, startVerse: null, endChapter: 19, endVerse: null,
        })).toBe("2 Kings 18–19");
    });
    it("renders a single whole chapter", () => {
        expect(formatScriptureRange({
            book: "Genesis", startChapter: 1, startVerse: null, endChapter: 1, endVerse: null,
        })).toBe("Genesis 1");
    });
    it("renders a single verse", () => {
        expect(formatScriptureRange({
            book: "Genesis", startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 1,
        })).toBe("Genesis 1:1");
    });
});

describe("slugifyBookName", () => {
    it("slugifies numbered and spaced books", () => {
        expect(slugifyBookName("1 Samuel")).toBe("1-samuel");
        expect(slugifyBookName("Song of Solomon")).toBe("song-of-solomon");
        expect(slugifyBookName("Psalms")).toBe("psalms");
        expect(slugifyBookName("2 Chronicles")).toBe("2-chronicles");
    });
});

describe("listBooks", () => {
    it("lists all 66 books, OT then NT", () => {
        const books = listBooks();
        expect(books).toHaveLength(66);
        expect(books.filter((book) => book.testament === "OT")).toHaveLength(39);
        expect(books.filter((book) => book.testament === "NT")).toHaveLength(27);
        expect(books[0].title).toBe("Genesis");
        expect(books[38].title).toBe("Malachi");
        expect(books[39].title).toBe("Matthew");
        expect(books[65].title).toBe("Revelation");
    });
    it("marks every book except Genesis Upcoming in a production build (ten published events)", () => {
        const books = listBooks();
        const genesis = books.find((book) => book.id === "genesis");
        expect(genesis.eventCount).toBe(10);
        expect(genesis.hasEvents).toBe(true);
        const rest = books.filter((book) => book.id !== "genesis");
        expect(rest).toHaveLength(65);
        expect(rest.every((book) => book.eventCount === 0 && !book.hasEvents)).toBe(true);
    });
    it("reports four categories for Genesis, seven for Exodus, seven for Leviticus, nine for Numbers, ten for Deuteronomy, twelve for Joshua, twelve for Judges, four for Ruth, eleven for 1 Samuel, nine for 2 Samuel, eleven for 1 Kings, eleven for 2 Kings, ten for 1 Chronicles, twelve for 2 Chronicles, eight for Ezra, ten for Nehemiah, ten for Esther, ten for Job, twelve for Psalms, and zero for every other book", () => {
        const books = listBooks();
        const genesis = books.find((book) => book.id === "genesis");
        expect(genesis.categoryCount).toBe(4);
        expect(genesis.hasCategories).toBe(true);
        const exodus = books.find((book) => book.id === "exodus");
        expect(exodus.categoryCount).toBe(7);
        expect(exodus.hasCategories).toBe(true);
        const leviticus = books.find((book) => book.id === "leviticus");
        expect(leviticus.categoryCount).toBe(7);
        expect(leviticus.hasCategories).toBe(true);
        const numbers = books.find((book) => book.id === "numbers");
        expect(numbers.categoryCount).toBe(9);
        expect(numbers.hasCategories).toBe(true);
        const deuteronomy = books.find((book) => book.id === "deuteronomy");
        expect(deuteronomy.categoryCount).toBe(10);
        expect(deuteronomy.hasCategories).toBe(true);
        const joshua = books.find((book) => book.id === "joshua");
        expect(joshua.categoryCount).toBe(12);
        expect(joshua.hasCategories).toBe(true);
        const judges = books.find((book) => book.id === "judges");
        expect(judges.categoryCount).toBe(12);
        expect(judges.hasCategories).toBe(true);
        const ruth = books.find((book) => book.id === "ruth");
        expect(ruth.categoryCount).toBe(4);
        expect(ruth.hasCategories).toBe(true);
        const firstSamuel = books.find((book) => book.id === "1-samuel");
        expect(firstSamuel.categoryCount).toBe(11);
        expect(firstSamuel.hasCategories).toBe(true);
        const secondSamuel = books.find((book) => book.id === "2-samuel");
        expect(secondSamuel.categoryCount).toBe(9);
        expect(secondSamuel.hasCategories).toBe(true);
        const firstKings = books.find((book) => book.id === "1-kings");
        expect(firstKings.categoryCount).toBe(11);
        expect(firstKings.hasCategories).toBe(true);
        const secondKings = books.find((book) => book.id === "2-kings");
        expect(secondKings.categoryCount).toBe(11);
        expect(secondKings.hasCategories).toBe(true);
        const firstChronicles = books.find((book) => book.id === "1-chronicles");
        expect(firstChronicles.categoryCount).toBe(10);
        expect(firstChronicles.hasCategories).toBe(true);
        const secondChronicles = books.find((book) => book.id === "2-chronicles");
        expect(secondChronicles.categoryCount).toBe(12);
        expect(secondChronicles.hasCategories).toBe(true);
        const ezra = books.find((book) => book.id === "ezra");
        expect(ezra.categoryCount).toBe(8);
        expect(ezra.hasCategories).toBe(true);
        const nehemiah = books.find((book) => book.id === "nehemiah");
        expect(nehemiah.categoryCount).toBe(10);
        expect(nehemiah.hasCategories).toBe(true);
        const esther = books.find((book) => book.id === "esther");
        expect(esther.categoryCount).toBe(10);
        expect(esther.hasCategories).toBe(true);
        const job = books.find((book) => book.id === "job");
        expect(job.categoryCount).toBe(10);
        expect(job.hasCategories).toBe(true);
        const psalms = books.find((book) => book.id === "psalms");
        expect(psalms.categoryCount).toBe(12);
        expect(psalms.hasCategories).toBe(true);
        const proverbs = books.find((book) => book.id === "proverbs");
        expect(proverbs.categoryCount).toBe(7);
        expect(proverbs.hasCategories).toBe(true);
        const ecclesiastes = books.find((book) => book.id === "ecclesiastes");
        expect(ecclesiastes.categoryCount).toBe(6);
        expect(ecclesiastes.hasCategories).toBe(true);
        const song = books.find((book) => book.id === "song-of-solomon");
        expect(song.categoryCount).toBe(6);
        expect(song.hasCategories).toBe(true);
        const isaiah = books.find((book) => book.id === "isaiah");
        expect(isaiah.categoryCount).toBe(12);
        expect(isaiah.hasCategories).toBe(true);
        const jeremiah = books.find((book) => book.id === "jeremiah");
        expect(jeremiah.categoryCount).toBe(12);
        expect(jeremiah.hasCategories).toBe(true);
        const lamentations = books.find((book) => book.id === "lamentations");
        expect(lamentations.categoryCount).toBe(5);
        expect(lamentations.hasCategories).toBe(true);
        const ezekiel = books.find((book) => book.id === "ezekiel");
        expect(ezekiel.categoryCount).toBe(15);
        expect(ezekiel.hasCategories).toBe(true);
        const daniel = books.find((book) => book.id === "daniel");
        expect(daniel.categoryCount).toBe(6);
        expect(daniel.hasCategories).toBe(true);
        const hosea = books.find((book) => book.id === "hosea");
        expect(hosea.categoryCount).toBe(6);
        expect(hosea.hasCategories).toBe(true);
        const joel = books.find((book) => book.id === "joel");
        expect(joel.categoryCount).toBe(3);
        expect(joel.hasCategories).toBe(true);
        const amos = books.find((book) => book.id === "amos");
        expect(amos.categoryCount).toBe(4);
        expect(amos.hasCategories).toBe(true);
        const obadiah = books.find((book) => book.id === "obadiah");
        expect(obadiah.categoryCount).toBe(1);
        expect(obadiah.hasCategories).toBe(true);
        const jonah = books.find((book) => book.id === "jonah");
        expect(jonah.categoryCount).toBe(3);
        expect(jonah.hasCategories).toBe(true);
        const micah = books.find((book) => book.id === "micah");
        expect(micah.categoryCount).toBe(4);
        expect(micah.hasCategories).toBe(true);
        const nahum = books.find((book) => book.id === "nahum");
        expect(nahum.categoryCount).toBe(3);
        expect(nahum.hasCategories).toBe(true);
        const habakkuk = books.find((book) => book.id === "habakkuk");
        expect(habakkuk.categoryCount).toBe(3);
        expect(habakkuk.hasCategories).toBe(true);
        const zephaniah = books.find((book) => book.id === "zephaniah");
        expect(zephaniah.categoryCount).toBe(3);
        expect(zephaniah.hasCategories).toBe(true);
        const haggai = books.find((book) => book.id === "haggai");
        expect(haggai.categoryCount).toBe(2);
        expect(haggai.hasCategories).toBe(true);
        const zechariah = books.find((book) => book.id === "zechariah");
        expect(zechariah.categoryCount).toBe(7);
        expect(zechariah.hasCategories).toBe(true);
        const malachi = books.find((book) => book.id === "malachi");
        expect(malachi.categoryCount).toBe(3);
        expect(malachi.hasCategories).toBe(true);
        const matthew = books.find((book) => book.id === "matthew");
        expect(matthew.categoryCount).toBe(16);
        expect(matthew.hasCategories).toBe(true);
        const mark = books.find((book) => book.id === "mark");
        expect(mark.categoryCount).toBe(10);
        expect(mark.hasCategories).toBe(true);
        const luke = books.find((book) => book.id === "luke");
        expect(luke.categoryCount).toBe(18);
        expect(luke.hasCategories).toBe(true);
        const john = books.find((book) => book.id === "john");
        expect(john.categoryCount).toBe(12);
        expect(john.hasCategories).toBe(true);
        const acts = books.find((book) => book.id === "acts");
        expect(acts.categoryCount).toBe(14);
        expect(acts.hasCategories).toBe(true);
        const romans = books.find((book) => book.id === "romans");
        expect(romans.categoryCount).toBe(9);
        expect(romans.hasCategories).toBe(true);
        const firstCorinthians = books.find((book) => book.id === "1-corinthians");
        expect(firstCorinthians.categoryCount).toBe(11);
        expect(firstCorinthians.hasCategories).toBe(true);
        const secondCorinthians = books.find((book) => book.id === "2-corinthians");
        expect(secondCorinthians.categoryCount).toBe(6);
        expect(secondCorinthians.hasCategories).toBe(true);
        const galatians = books.find((book) => book.id === "galatians");
        expect(galatians.categoryCount).toBe(4);
        expect(galatians.hasCategories).toBe(true);
        const ephesians = books.find((book) => book.id === "ephesians");
        expect(ephesians.categoryCount).toBe(4);
        expect(ephesians.hasCategories).toBe(true);
        const philippians = books.find((book) => book.id === "philippians");
        expect(philippians.categoryCount).toBe(3);
        expect(philippians.hasCategories).toBe(true);
        const colossians = books.find((book) => book.id === "colossians");
        expect(colossians.categoryCount).toBe(3);
        expect(colossians.hasCategories).toBe(true);
        const firstThessalonians = books.find((book) => book.id === "1-thessalonians");
        expect(firstThessalonians.categoryCount).toBe(3);
        expect(firstThessalonians.hasCategories).toBe(true);
        const secondThessalonians = books.find((book) => book.id === "2-thessalonians");
        expect(secondThessalonians.categoryCount).toBe(2);
        expect(secondThessalonians.hasCategories).toBe(true);
        const firstTimothy = books.find((book) => book.id === "1-timothy");
        expect(firstTimothy.categoryCount).toBe(3);
        expect(firstTimothy.hasCategories).toBe(true);
        const secondTimothy = books.find((book) => book.id === "2-timothy");
        expect(secondTimothy.categoryCount).toBe(3);
        expect(secondTimothy.hasCategories).toBe(true);
        const titus = books.find((book) => book.id === "titus");
        expect(titus.categoryCount).toBe(2);
        expect(titus.hasCategories).toBe(true);
        const philemon = books.find((book) => book.id === "philemon");
        expect(philemon.categoryCount).toBe(1);
        expect(philemon.hasCategories).toBe(true);
        const hebrews = books.find((book) => book.id === "hebrews");
        expect(hebrews.categoryCount).toBe(8);
        expect(hebrews.hasCategories).toBe(true);
        const james = books.find((book) => book.id === "james");
        expect(james.categoryCount).toBe(3);
        expect(james.hasCategories).toBe(true);
        const onePeter = books.find((book) => book.id === "1-peter");
        expect(onePeter.categoryCount).toBe(3);
        expect(onePeter.hasCategories).toBe(true);
        const twoPeter = books.find((book) => book.id === "2-peter");
        expect(twoPeter.categoryCount).toBe(2);
        expect(twoPeter.hasCategories).toBe(true);
        const oneJohn = books.find((book) => book.id === "1-john");
        expect(oneJohn.categoryCount).toBe(3);
        expect(oneJohn.hasCategories).toBe(true);
        const twoJohn = books.find((book) => book.id === "2-john");
        expect(twoJohn.categoryCount).toBe(1);
        expect(twoJohn.hasCategories).toBe(true);
        const threeJohn = books.find((book) => book.id === "3-john");
        expect(threeJohn.categoryCount).toBe(1);
        expect(threeJohn.hasCategories).toBe(true);
        const jude = books.find((book) => book.id === "jude");
        expect(jude.categoryCount).toBe(1);
        expect(jude.hasCategories).toBe(true);
        const revelation = books.find((book) => book.id === "revelation");
        expect(revelation.categoryCount).toBe(11);
        expect(revelation.hasCategories).toBe(true);
        const rest = books.filter((book) => book.id !== "genesis" && book.id !== "exodus" && book.id !== "leviticus" && book.id !== "numbers" && book.id !== "deuteronomy" && book.id !== "joshua" && book.id !== "judges" && book.id !== "ruth" && book.id !== "1-samuel" && book.id !== "2-samuel" && book.id !== "1-kings" && book.id !== "2-kings" && book.id !== "1-chronicles" && book.id !== "2-chronicles" && book.id !== "ezra" && book.id !== "nehemiah" && book.id !== "esther" && book.id !== "job" && book.id !== "psalms" && book.id !== "proverbs" && book.id !== "ecclesiastes" && book.id !== "song-of-solomon" && book.id !== "isaiah" && book.id !== "jeremiah" && book.id !== "lamentations" && book.id !== "ezekiel" && book.id !== "daniel" && book.id !== "hosea" && book.id !== "joel" && book.id !== "amos" && book.id !== "obadiah" && book.id !== "jonah" && book.id !== "micah" && book.id !== "nahum" && book.id !== "habakkuk" && book.id !== "zephaniah" && book.id !== "haggai" && book.id !== "zechariah" && book.id !== "malachi" && book.id !== "matthew" && book.id !== "mark" && book.id !== "luke" && book.id !== "john" && book.id !== "acts" && book.id !== "romans" && book.id !== "1-corinthians" && book.id !== "2-corinthians" && book.id !== "galatians" && book.id !== "ephesians" && book.id !== "philippians" && book.id !== "colossians" && book.id !== "1-thessalonians" && book.id !== "2-thessalonians" && book.id !== "1-timothy" && book.id !== "2-timothy" && book.id !== "titus" && book.id !== "philemon" && book.id !== "hebrews" && book.id !== "james" && book.id !== "1-peter" && book.id !== "2-peter" && book.id !== "1-john" && book.id !== "2-john" && book.id !== "3-john" && book.id !== "jude" && book.id !== "revelation");
        expect(rest).toHaveLength(0);
        expect(rest.every((book) => book.categoryCount === 0 && !book.hasCategories)).toBe(true);
    });
});

describe("book/event lookups in a production build", () => {
    it("resolves display names from slugs", () => {
        expect(getBookTitle("genesis")).toBe("Genesis");
        expect(getBookTitle("2-kings")).toBe("2 Kings");
        expect(getBookTitle("song-of-solomon")).toBe("Song of Solomon");
        expect(getBookTitle("not-a-book")).toBeNull();
    });
    it("returns the generated book, events, and event for Genesis", () => {
        const book = getBook("genesis");
        expect(book).not.toBeNull();
        expect(book.id).toBe("genesis");
        const events = listEventsForBook("genesis");
        expect(events).toHaveLength(10);
        expect(events[0].id).toBe("event-creation");
        expect(events[0].title).toBe("Creation");
        expect(events[1].id).toBe("event-adam-and-eve");
        expect(events[1].title).toBe("Adam and Eve");
        expect(events[2].id).toBe("event-cain-and-abel");
        expect(events[2].title).toBe("Cain and Abel");
        expect(events[3].id).toBe("event-cains-descendants");
        expect(events[3].title).toBe("Cain's Descendants");
        expect(events[4].id).toBe("event-seth-early-generations");
        expect(events[4].title).toBe("Seth and the Early Generations");
        expect(events[5].id).toBe("event-humanitys-corruption");
        expect(events[5].title).toBe("Humanity's Corruption");
        expect(events[6].id).toBe("event-noah-ark");
        expect(events[6].title).toBe("Noah and the Ark");
        expect(events[7].id).toBe("event-great-flood");
        expect(events[7].title).toBe("The Great Flood");
        expect(events[8].id).toBe("event-noahs-sacrifice-and-covenant");
        expect(events[8].title).toBe("Noah's Sacrifice and God's Covenant");
        expect(events[9].id).toBe("event-noah-and-his-sons");
        expect(events[9].title).toBe("Noah and His Sons");
        expect(getEvent("event-creation")).not.toBeNull();
        expect(getEvent("event-creation").title).toBe("Creation");
        expect(getEventBySlug("creation")).not.toBeNull();
        expect(getEventBySlug("creation").id).toBe("event-creation");
        expect(getEvent("event-adam-and-eve")).not.toBeNull();
        expect(getEvent("event-adam-and-eve").title).toBe("Adam and Eve");
        expect(getEventBySlug("adam-and-eve")).not.toBeNull();
        expect(getEventBySlug("adam-and-eve").id).toBe("event-adam-and-eve");
        expect(getEvent("event-cain-and-abel")).not.toBeNull();
        expect(getEvent("event-cain-and-abel").title).toBe("Cain and Abel");
        expect(getEventBySlug("cain-and-abel")).not.toBeNull();
        expect(getEventBySlug("cain-and-abel").id).toBe("event-cain-and-abel");
        expect(getEvent("event-cains-descendants")).not.toBeNull();
        expect(getEvent("event-cains-descendants").title).toBe("Cain's Descendants");
        expect(getEventBySlug("cains-descendants")).not.toBeNull();
        expect(getEventBySlug("cains-descendants").id).toBe("event-cains-descendants");
        expect(getEvent("event-seth-early-generations")).not.toBeNull();
        expect(getEvent("event-seth-early-generations").title).toBe("Seth and the Early Generations");
        expect(getEventBySlug("seth-early-generations")).not.toBeNull();
        expect(getEventBySlug("seth-early-generations").id).toBe("event-seth-early-generations");
        expect(getEvent("event-humanitys-corruption")).not.toBeNull();
        expect(getEvent("event-humanitys-corruption").title).toBe("Humanity's Corruption");
        expect(getEventBySlug("humanitys-corruption")).not.toBeNull();
        expect(getEventBySlug("humanitys-corruption").id).toBe("event-humanitys-corruption");
        expect(getEvent("event-noah-ark")).not.toBeNull();
        expect(getEvent("event-noah-ark").title).toBe("Noah and the Ark");
        expect(getEventBySlug("noah-ark")).not.toBeNull();
        expect(getEventBySlug("noah-ark").id).toBe("event-noah-ark");
        expect(getEvent("event-great-flood")).not.toBeNull();
        expect(getEvent("event-great-flood").title).toBe("The Great Flood");
        expect(getEventBySlug("great-flood")).not.toBeNull();
        expect(getEventBySlug("great-flood").id).toBe("event-great-flood");
        expect(getEvent("event-noahs-sacrifice-and-covenant")).not.toBeNull();
        expect(getEvent("event-noahs-sacrifice-and-covenant").title).toBe("Noah's Sacrifice and God's Covenant");
        expect(getEventBySlug("noahs-sacrifice-and-covenant")).not.toBeNull();
        expect(getEventBySlug("noahs-sacrifice-and-covenant").id).toBe("event-noahs-sacrifice-and-covenant");
        expect(getEvent("event-noah-and-his-sons")).not.toBeNull();
        expect(getEvent("event-noah-and-his-sons").title).toBe("Noah and His Sons");
        expect(getEventBySlug("noah-and-his-sons")).not.toBeNull();
        expect(getEventBySlug("noah-and-his-sons").id).toBe("event-noah-and-his-sons");
        // Exodus has generated content now (seven published categories, no events yet).
        expect(getBook("exodus")).toEqual({
            "entries": [
                {
                    "bookNote": "Exodus 1:1–4:31 tells of Israel's oppression in Egypt, the birth and early life of Moses, his flight to Midian, and God's call from the burning bush. No independently established date is assigned.",
                    "categoryId": "category-oppression-and-moses-early-life",
                    "kind": "category",
                    "narrativeOrder": 15
                },
                {
                    "bookNote": "Exodus 5:1–11:10 tells of Moses and Aaron before Pharaoh, the ten plagues, and Pharaoh's hardened refusal to let Israel go. No independently established date is assigned.",
                    "categoryId": "category-pharaoh-and-the-ten-plagues",
                    "kind": "category",
                    "narrativeOrder": 16
                },
                {
                    "bookNote": "Exodus 12:1–15:21 tells of the Passover, the exodus from Egypt, the crossing of the sea, and the song of Moses and Miriam. No independently established date is assigned.",
                    "categoryId": "category-passover-and-the-exodus",
                    "kind": "category",
                    "narrativeOrder": 17
                },
                {
                    "bookNote": "Exodus 15:22–18:27 tells of Israel's journey in the wilderness: the bitter water at Marah, manna and quail, water from the rock, the battle with Amalek, and Jethro's counsel. No independently established date is assigned.",
                    "categoryId": "category-israel-in-the-wilderness",
                    "kind": "category",
                    "narrativeOrder": 18
                },
                {
                    "bookNote": "Exodus 19:1–24:18 tells of Israel's arrival at Sinai, the covenant, the Ten Words, the Book of the Covenant, and the ratification of the covenant. No independently established date is assigned.",
                    "categoryId": "category-covenant-and-gods-law",
                    "kind": "category",
                    "narrativeOrder": 19
                },
                {
                    "bookNote": "Exodus 25:1–34:35 tells of the instructions for the tabernacle, the golden calf, the breaking and renewal of the covenant, and the second tablets. No independently established date is assigned.",
                    "categoryId": "category-tabernacle-and-israels-rebellion",
                    "kind": "category",
                    "narrativeOrder": 20
                },
                {
                    "bookNote": "Exodus 35:1–40:38 tells of the building of the tabernacle, its furnishing, and the glory of the LORD filling it. No independently established date is assigned.",
                    "categoryId": "category-building-the-tabernacle",
                    "kind": "category",
                    "narrativeOrder": 21
                }
            ],
            "id": "exodus",
            "introduction": "Exodus tells of Israel's deliverance from Egypt, the covenant at Sinai, and the dwelling of God among his people. Biblical History presents the passage alongside carefully qualified ancient cultural and literary context.",
            "testament": "OT",
            "title": "Exodus"
        });
        expect(listEventsForBook("exodus")).toEqual([]);
    });
});

describe("getFirstPublishedEvent", () => {
    it("returns the first published event by narrative order for Genesis", () => {
        const first = getFirstPublishedEvent("genesis");
        expect(first).not.toBeNull();
        expect(first.id).toBe("event-creation");
        expect(first.title).toBe("Creation");
    });
    it("returns null for a book with no published events and for an unknown book", () => {
        expect(getFirstPublishedEvent("exodus")).toBeNull();
        expect(getFirstPublishedEvent("revelation")).toBeNull();
        expect(getFirstPublishedEvent("not-a-book")).toBeNull();
    });
});

describe("readerLinkFor", () => {
    it("targets the range start chapter and verse", () => {
        expect(readerLinkFor({
            book: "Genesis", startChapter: 1, startVerse: 1, endChapter: 2, endVerse: 3,
        })).toBe("/bible/Genesis/1?verse=1");
    });
    it("omits the verse param for whole-chapter ranges", () => {
        expect(readerLinkFor({
            book: "2 Kings", startChapter: 18, startVerse: null, endChapter: 19, endVerse: null,
        })).toBe("/bible/2%20Kings/18");
    });
    it("percent-encodes spaced book names (1 Samuel)", () => {
        expect(readerLinkFor({
            book: "1 Samuel", startChapter: 1, startVerse: null, endChapter: 1, endVerse: null,
        })).toBe("/bible/1%20Samuel/1");
    });
});

describe("formatHistoryDateLabel", () => {
    it("never renders a bare year for an unknown date", () => {
        expect(formatHistoryDateLabel({ type: "unknown", label: "No established date" }))
            .toBe("No established date");
    });
    it("labels established dates", () => {
        expect(formatHistoryDateLabel({ type: "established", label: "701 BCE" }))
            .toBe("701 BCE — Established");
    });
    it("labels approximate and proposed dates", () => {
        expect(formatHistoryDateLabel({ type: "approximate", label: "c. 13th century BCE" }))
            .toBe("c. 13th century BCE — Approximate");
        expect(formatHistoryDateLabel({ type: "proposed", label: "c. 1400 BCE" }))
            .toBe("c. 1400 BCE — Proposed");
    });
    it("names the traditional system", () => {
        expect(formatHistoryDateLabel({ type: "traditional", label: "c. 4004 BCE", traditionalSystem: "Ussher chronology" }))
            .toBe("c. 4004 BCE — Traditional (Ussher chronology)");
    });
});

describe("category lookups in a production build (twenty-seven categories published)", () => {
    it("strips the category- prefix for slugs, and leaves other ids alone", () => {
        expect(categorySlug("category-patriarchs")).toBe("patriarchs");
        expect(categorySlug("category-primeval-origins")).toBe("primeval-origins");
        expect(categorySlug("patriarchs")).toBe("patriarchs");
    });
    it("returns null for unknown categories, by id and by slug", () => {
        expect(getCategory("category-patriarchs")).toBeNull();
        expect(getCategoryBySlug("patriarchs")).toBeNull();
        expect(getCategory("category-primeval-origins")).toBeNull();
    });
    it("lists the four published categories for Genesis and the seven for Exodus, none for other books", async () => {
        const categories = listCategoriesForBook("genesis");
        expect(categories.map((category) => category.id)).toEqual([
            "category-nations-and-babel",
            "category-abraham-and-sarah",
            "category-isaac-jacob-and-esau",
            "category-joseph-and-israel-in-egypt",
        ]);
        expect(categories.map((category) => category.narrativeOrder)).toEqual([11, 12, 13, 14]);
        const exodusCategories = listCategoriesForBook("exodus");
        expect(exodusCategories.map((category) => category.id)).toEqual([
            "category-oppression-and-moses-early-life",
            "category-pharaoh-and-the-ten-plagues",
            "category-passover-and-the-exodus",
            "category-israel-in-the-wilderness",
            "category-covenant-and-gods-law",
            "category-tabernacle-and-israels-rebellion",
            "category-building-the-tabernacle",
        ]);
        expect(exodusCategories.map((category) => category.narrativeOrder)).toEqual([15, 16, 17, 18, 19, 20, 21]);
        expect(exodusCategories.every((category) => category.status === "published")).toBe(true);
        expect(exodusCategories.every((category) => !("claims" in category) && !("review" in category))).toBe(true);
        // Exact source IDs live in lazy records; metadata retains only counts.
        expect((await loadHistoryRecord("category", exodusCategories[0].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-bible-hub-interlinear",
            "source-bible-odyssey-moses",
            "source-calvin-harmony-of-the-law",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-hoffmeier-out-of-egypt",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-jvl-kenite",
            "source-keil-delitzsch-exodus",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-philo-life-of-moses",
            "source-sinuhe-gardiner",
        ]);
        expect((await loadHistoryRecord("category", exodusCategories[1].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-bible-hub-interlinear",
            "source-bible-odyssey-plagues",
            "source-calvin-harmony-of-the-law",
            "source-calvin-romans",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-ipuwer-papyrus",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-keil-delitzsch-exodus",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-philo-life-of-moses",
        ]);
        expect((await loadHistoryRecord("category", exodusCategories[2].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-bible-odyssey-passover",
            "source-biblicaltraining-exodus",
            "source-calvin-harmony-of-the-law",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-hoffmeier-out-of-egypt",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-keil-delitzsch-exodus",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-noegel-hidden-waters",
            "source-overstreet-red-sea-crossing",
            "source-philo-life-of-moses",
            "source-philo-questions-exodus",
        ]);
        expect((await loadHistoryRecord("category", exodusCategories[3].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-bible-hub-interlinear",
            "source-biblicaltraining-exodus",
            "source-biblicaltraining-numbers",
            "source-calvin-harmony-of-the-law",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-defoliart-insects-as-food-ch21",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-keil-delitzsch-exodus",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-philo-life-of-moses",
            "source-sarna-exodus",
        ]);
        expect((await loadHistoryRecord("category", exodusCategories[4].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-bible-hub-interlinear",
            "source-bible-odyssey-covenant",
            "source-calvin-harmony-of-the-law",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-hammurabi-code",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-keil-delitzsch-exodus",
            "source-lucas-covenant-treaty-prophecy",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-philo-decalogue",
            "source-philo-life-of-moses",
            "source-talmud-shabbat",
        ]);
        expect((await loadHistoryRecord("category", exodusCategories[5].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-bible-odyssey-golden-calf",
            "source-biblicaltraining-exodus",
            "source-biblicaltraining-mount-sinai",
            "source-calvin-harmony-of-the-law",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-keil-delitzsch-exodus",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-philo-life-of-moses",
        ]);
        expect((await loadHistoryRecord("category", exodusCategories[6].id)).sources).toEqual([
            "source-augustine-city-of-god",
            "source-bdb-lexicon",
            "source-bible-gateway-kjv",
            "source-calvin-harmony-of-the-law",
            "source-charles-jubilees",
            "source-clarke-commentary",
            "source-jfb-commentary",
            "source-josephus-antiquities",
            "source-keil-delitzsch-exodus",
            "source-merneptah-stele",
            "source-nets-septuagint-exodus",
            "source-philo-life-of-moses",
            "source-sarna-exodus",
            "source-timna-tent-shrine",
        ]);
        expect(exodusCategories[0].bookNote).toBe("Exodus 1:1–4:31 tells of Israel's oppression in Egypt, the birth and early life of Moses, his flight to Midian, and God's call from the burning bush. No independently established date is assigned.");
        expect(exodusCategories[1].bookNote).toBe("Exodus 5:1–11:10 tells of Moses and Aaron before Pharaoh, the ten plagues, and Pharaoh's hardened refusal to let Israel go. No independently established date is assigned.");
        expect(exodusCategories[2].bookNote).toBe("Exodus 12:1–15:21 tells of the Passover, the exodus from Egypt, the crossing of the sea, and the song of Moses and Miriam. No independently established date is assigned.");
        expect(exodusCategories[3].bookNote).toBe("Exodus 15:22–18:27 tells of Israel's journey in the wilderness: the bitter water at Marah, manna and quail, water from the rock, the battle with Amalek, and Jethro's counsel. No independently established date is assigned.");
        expect(exodusCategories[4].bookNote).toBe("Exodus 19:1–24:18 tells of Israel's arrival at Sinai, the covenant, the Ten Words, the Book of the Covenant, and the ratification of the covenant. No independently established date is assigned.");
        expect(exodusCategories[5].bookNote).toBe("Exodus 25:1–34:35 tells of the instructions for the tabernacle, the golden calf, the breaking and renewal of the covenant, and the second tablets. No independently established date is assigned.");
        expect(exodusCategories[6].bookNote).toBe("Exodus 35:1–40:38 tells of the building of the tabernacle, its furnishing, and the glory of the LORD filling it. No independently established date is assigned.");
        expect(listCategoriesForBook("not-a-book")).toEqual([]);
    });
    it("returns no books for an unknown category", () => {
        expect(getBooksForCategory("category-patriarchs")).toEqual([]);
    });
    it("returns null sections for an unknown category", async () => {
        await expect(loadCategorySections("category-patriarchs")).resolves.toBeNull();
    });
    it("listBookEntries is the mixed event-and-category timeline", () => {
        // Expected entries come from the source tree's book files; the
        // service reads the generated (published-only) content, so in a
        // production build every entry is included and the two agree.
        const tree = readTreeInventory(repoContentDir);
        const genesisBook = bookById(tree, "genesis");
        const exodusBook = bookById(tree, "exodus");
        const entries = listBookEntries("genesis");
        expect(entries).toHaveLength(genesisBook.entries.length);
        expect(entries.map((entry) => entry.id)).toEqual(
            genesisBook.entries.map((entry) => entry.eventId ?? entry.categoryId),
        );
        expect(entries.map((entry) => entry.kind)).toEqual(genesisBook.entries.map((entry) => entry.kind));
        expect(entries.map((entry) => entry.narrativeOrder)).toEqual(genesisBook.entries.map((entry) => entry.narrativeOrder));
        expect(entries[0].bookNote).toContain("Genesis 1:1");
        const exodusEntries = listBookEntries("exodus");
        expect(exodusEntries).toHaveLength(exodusBook.entries.length);
        expect(exodusEntries.map((entry) => entry.id)).toEqual(
            exodusBook.entries.map((entry) => entry.eventId ?? entry.categoryId),
        );
        expect(exodusEntries.map((entry) => entry.kind)).toEqual(exodusBook.entries.map((entry) => entry.kind));
        expect(exodusEntries.map((entry) => entry.narrativeOrder)).toEqual(exodusBook.entries.map((entry) => entry.narrativeOrder));
        expect(exodusEntries.every((entry) => entry.status === "published")).toBe(true);
        expect(listBookEntries("not-a-book")).toEqual([]);
    });
    it("buildBookTimeline is the same mixed list as listBookEntries", () => {
        expect(buildBookTimeline("genesis")).toEqual(listBookEntries("genesis"));
        expect(buildBookTimeline("exodus")).toEqual(listBookEntries("exodus"));
    });
});

// Fixture-based category tests. The generated category directory now
// holds the 160 published categories (four Genesis, seven Exodus, seven Leviticus, nine Numbers, ten Deuteronomy,
// twelve Joshua, twelve Judges, four Ruth, eleven 1 Samuel, nine 2 Samuel, eleven 1 Kings, eleven 2 Kings,
// ten 1 Chronicles, twelve 2 Chronicles), and Exodus itself is a real
// category-only book — but the positive paths below still run against
// fixture records, so the loader's sort and the service's lookups are
// exercised on records the test controls.
// This block
// writes fixture records into the generated directory, re-imports the
// service fresh so its eager globs pick them up, and deletes every
// fixture file afterwards — the manifest and the real book files are
// never touched, so no other test file can observe the fixtures except
// through the fixture book below.
//
// The fixture book id is `fixture-book`, which is not a real book: no
// source `books/fixture-book.json` can ever exist, so beforeAll's delete
// and afterAll's delete can never touch real generated content, and no
// rotation is needed when the next book publishes. It carries ONLY
// category entries — never an event entry — so no test that reads book
// ids or counts can observe it: `listBooks()` iterates the static
// 66-book list, and `fixture-book` is not one of them.
// True event+category interleaving in one book is therefore NOT covered
// here: the sort is one comparator over the unified entries array, and
// it is covered for events (Genesis, above) and for categories (below),
// with the interleaved case covered by the sitemap fixture tests.
describe("lazy category behavior", () => {
    it("resolves slugs to the correct compact record and full lazy record", async () => {
        const metadata = getCategoryBySlug("nations-and-babel");
        expect(metadata).toMatchObject({ id: "category-nations-and-babel", title: "The Nations and Babel" });
        expect(categorySlug(metadata.id)).toBe("nations-and-babel");
        const full = await loadHistoryRecord("category", metadata.id);
        expect(full).toMatchObject({ id: metadata.id, title: metadata.title, primaryScripture: metadata.primaryScripture });
        expect(getCategoryBySlug("no-such-category")).toBeNull();
        await expect(loadHistoryRecord("category", "category-no-such-category")).resolves.toBeNull();
    });

    it("keeps exact narrative order and book notes in the lazy index", () => {
        const entries = listBookEntries("genesis").filter((entry) => entry.kind === "category");
        expect(entries.map(({ id, narrativeOrder }) => [id, narrativeOrder])).toEqual([
            ["category-nations-and-babel", 11],
            ["category-abraham-and-sarah", 12],
            ["category-isaac-jacob-and-esau", 13],
            ["category-joseph-and-israel-in-egypt", 14],
        ]);
        expect(entries[0].bookNote).toContain("Genesis 10:1-11:32");
        expect(buildBookTimeline("genesis")).toEqual(listBookEntries("genesis"));
    });

    it("finds the exact book carrying a category", () => {
        expect(getBooksForCategory("category-nations-and-babel").map((book) => book.id)).toEqual(["genesis"]);
        expect(getBooksForCategory("category-no-such-category")).toEqual([]);
    });

    it("numbers repeated footnotes continuously across lazy-loaded sections", async () => {
        const id = "category-nations-and-babel";
        const full = await loadHistoryRecord("category", id);
        const sections = await loadCategorySections(id, full.sources);
        expect(sections.overview.markdown).toContain("[1](#source-source-bible-gateway-kjv)");
        expect(sections.overview.markdown).toContain("[2](#source-source-speiser-genesis-anchor-bible)");
        const context = [sections.ancientWorld.markdown, ...sections.ancientWorldSubsections.map((part) => part.markdown)].join("\n");
        expect(context).toContain("[2](#source-source-speiser-genesis-anchor-bible)");
        expect(context).toContain("[8](#source-source-keil-delitzsch-genesis)");
        expect(sections.whyItMatters.markdown).toContain("[1](#source-source-bible-gateway-kjv)");
        expect(sections.whyItMatters.markdown).toContain("[7](#source-source-westermann-genesis)");
        await expect(loadCategorySections("category-no-such-category", [])).resolves.toBeNull();
    });
});

describe("lazy History records", () => {
    it("indexes every published category without dropping navigation or count data", () => {
        const dir = path.resolve(here, "../generated/history/categories");
        for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
            const full = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
            const metadata = getCategory(full.id);
            expect(metadata, name).toMatchObject({
                id: full.id, title: full.title, status: full.status,
                date: full.date, primaryScripture: full.primaryScripture,
                connectionCount: full.connections.length,
                sourceCount: full.sources.length,
            });
            expect(metadata).not.toHaveProperty("connections");
            expect(metadata).not.toHaveProperty("sources");
        }
    });
    it("keeps study-only connections out of route metadata", async () => {
        const category = getCategory("category-oppression-and-moses-early-life");
        expect(category).not.toBeNull();
        expect(category).not.toHaveProperty("connections");
        expect(category).not.toHaveProperty("sources");
        const full = await loadHistoryRecord("category", category.id);
        expect(full.id).toBe(category.id);
        expect(full.primaryScripture).toEqual(category.primaryScripture);
        expect(full.connections).toHaveLength(category.connectionCount);
        expect(full.sources).toHaveLength(category.sourceCount);
        await expect(loadHistoryRecord("category", "category-no-such")).resolves.toBeNull();
    });
    it("resolves exact Exodus source references through the lazy source registry", async () => {
        const full = await loadHistoryRecord("category", "category-oppression-and-moses-early-life");
        await loadSources();
        expect(full.sources).toContain("source-bible-odyssey-moses");
        expect(full.sources).toContain("source-bdb-lexicon");
        expect(full.sources.every((id) => getSource(id)?.id === id)).toBe(true);
        expect(getSource("source-bible-odyssey-moses")).toMatchObject({
            id: "source-bible-odyssey-moses", title: "Moses (Bible Odyssey)",
        });
        expect(getSource("source-bdb-lexicon")).toMatchObject({
            id: "source-bdb-lexicon", title: "A Hebrew and English Lexicon of the Old Testament",
        });
        expect(getSource("source-no-such-source")).toBeNull();
    });
    it("resolves deep links and timelines from metadata", () => {
        const entries = listBookEntries("exodus");
        expect(entries[0]).toMatchObject({
            id: "category-oppression-and-moses-early-life",
            kind: "category",
            narrativeOrder: 15,
        });
        expect(buildBookTimeline("exodus")).toEqual(entries);
    });
});
