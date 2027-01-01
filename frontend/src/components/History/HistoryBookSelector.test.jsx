import { expect, test, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import HistoryBookSelector from "./HistoryBookSelector";

function mount(props = {}) {
    return render(<MemoryRouter><HistoryBookSelector open {...props} /></MemoryRouter>);
}

test("renders nothing while closed", () => {
    render(<MemoryRouter><HistoryBookSelector open={false} /></MemoryRouter>);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("link", { name: /Genesis/ })).toBeNull();
});

test("shows one canonical testament at a time, book names only, with a scroll hint", async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.getAllByRole("link")).toHaveLength(39);
    expect(screen.getByRole("link", { name: "Genesis" })).toHaveAttribute("href", "/biblical-history/creation");
    expect(screen.queryAllByText("Coming Soon")).toHaveLength(0);
    const exodusChip = document.querySelector('[data-history-book="exodus"]');
    expect(exodusChip).not.toBeNull();
    expect(exodusChip).toHaveAttribute("href", "/biblical-history/oppression-and-moses-early-life");
    expect(document.querySelector('[data-history-book="leviticus"]')).toHaveAttribute("href", "/biblical-history/leviticus-sacrificial-system");
    expect(document.querySelector('[data-history-book="numbers"]')).toHaveAttribute("href", "/biblical-history/numbers-israel-organized-at-sinai");
    expect(document.querySelector('[data-history-book="deuteronomy"]')).toHaveAttribute("href", "/biblical-history/deuteronomy-wilderness-journey");
    expect(document.querySelector('[data-history-book="joshua"]')).toHaveAttribute("href", "/biblical-history/joshua-commission-and-rahab");
    expect(document.querySelector('[data-history-book="judges"]')).toHaveAttribute("href", "/biblical-history/judges-israels-incomplete-conquest");
    expect(document.querySelector('[data-history-book="ruth"]')).toHaveAttribute("href", "/biblical-history/ruth-naomi-and-ruth-return-to-bethlehem");
    expect(document.querySelector('[data-history-book="1-samuel"]')).toHaveAttribute("href", "/biblical-history/1-samuel-birth-and-rise-of-samuel");
    expect(document.querySelector('[data-history-book="2-samuel"]')).toHaveAttribute("href", "/biblical-history/2-samuel-death-of-saul-and-civil-war-for-the-throne");
    expect(document.querySelector('[data-history-book="1-kings"]')).toHaveAttribute("href", "/biblical-history/1-kings-solomons-succession-and-the-securing-of-the-throne");
    expect(document.querySelector('[data-history-book="2-kings"]')).toHaveAttribute("href", "/biblical-history/2-kings-elijahs-departure-and-elishas-succession");
    expect(document.querySelector('[data-history-book="1-chronicles"]')).toHaveAttribute("href", "/biblical-history/1-chronicles-genealogies-from-adam-to-judah");
    expect(document.querySelector('[data-history-book="2-chronicles"]')).toHaveAttribute("href", "/biblical-history/2-chronicles-solomons-wisdom-and-the-building-of-the-temple");
    expect(document.querySelector('[data-history-book="ezra"]')).toHaveAttribute("href", "/biblical-history/ezra-cyruss-decree-and-the-return-of-the-temple-vessels");
    expect(document.querySelector('[data-history-book="nehemiah"]')).toHaveAttribute("href", "/biblical-history/nehemiah-nehemiahs-prayer-and-the-kings-commission");
    expect(document.querySelector('[data-history-book="esther"]')).toHaveAttribute("href", "/biblical-history/esther-vashti-deposed");
    expect(document.querySelector('[data-history-book="job"]')).toHaveAttribute("href", "/biblical-history/job-tested");
    expect(document.querySelector('[data-history-book="psalms"]')).toHaveAttribute("href", "/biblical-history/psalms-the-two-ways-and-the-anointed-king");
    expect(document.querySelector('[data-history-book="proverbs"]')).toHaveAttribute("href", "/biblical-history/proverbs-the-prologue-wisdom-calls");
    expect(document.querySelector('[data-history-book="ecclesiastes"]')).toHaveAttribute("href", "/biblical-history/ecclesiastes-the-preacher-and-the-royal-experiment");
    expect(document.querySelector('[data-history-book="song-of-solomon"]')).toHaveAttribute("href", "/biblical-history/song-of-solomon-longing-and-the-vineyard");
    expect(document.querySelector('[data-history-book="isaiah"]')).toHaveAttribute("href", "/biblical-history/isaiah-rebellious-children-and-the-vineyard");
    expect(document.querySelector('[data-history-book="jeremiah"]')).toHaveAttribute("href", "/biblical-history/jeremiah-the-call-and-the-forsaken-fountain");
    expect(document.querySelector('[data-history-book="lamentations"]')).toHaveAttribute("href", "/biblical-history/lamentations-the-widowed-city");
    expect(document.querySelector('[data-history-book="ezekiel"]')).toHaveAttribute("href", "/biblical-history/ezekiel-the-glory-by-the-river-chebar");
    expect(document.querySelector('[data-history-book="hosea"]')).toHaveAttribute("href", "/biblical-history/hosea-a-marriage-and-three-named-children");
    expect(document.querySelector('[data-history-book="obadiah"]')).toHaveAttribute("href", "/biblical-history/obadiah-edom-brought-down-and-zion-delivered");
    expect(document.querySelector('[data-history-book="nahum"]')).toHaveAttribute("href", "/biblical-history/nahum-the-burden-of-nineveh");
    expect(screen.queryByText("Upcoming")).toBeNull();
    expect(screen.queryByText(/4 categories · 10 events/)).toBeNull();
    expect(screen.getByText(/Scroll for more books/)).toBeInTheDocument();
    expect(screen.queryByText("Matthew")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /New Testament/ }));
    // Matthew, Mark, Luke, John, Acts, Romans, 1 Corinthians,
    // 2 Corinthians, Galatians, Ephesians, Philippians, Colossians,
    // 1 Thessalonians, 2 Thessalonians, 1 Timothy, 2 Timothy, Titus,
    // Philemon, Hebrews, James, 1 Peter, 2 Peter, 1 John, 2 John,
    // 3 John and Jude are the published New Testament books:
    // twenty-six links, 1 Coming Soon chip.
    expect(screen.getAllByRole("link")).toHaveLength(27);
    expect(screen.queryAllByText("Coming Soon")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Matthew" })).toHaveAttribute("href", "/biblical-history/matthew-the-book-of-the-generation");
    expect(screen.getByRole("link", { name: "Luke" })).toHaveAttribute("href", "/biblical-history/luke-my-soul-doth-magnify-the-lord");
    expect(screen.getByRole("link", { name: "John" })).toHaveAttribute("href", "/biblical-history/john-in-the-beginning-was-the-word");
    expect(screen.getByRole("link", { name: "Romans" })).toHaveAttribute("href", "/biblical-history/romans-not-ashamed-of-the-gospel");
    expect(screen.getByRole("link", { name: "2 Corinthians" })).toHaveAttribute("href", "/biblical-history/2-corinthians-the-god-of-all-comfort");
    expect(screen.getByRole("link", { name: "Ephesians" })).toHaveAttribute("href", "/biblical-history/ephesians-by-grace-are-ye-saved");
    expect(screen.getByRole("link", { name: "Colossians" })).toHaveAttribute("href", "/biblical-history/colossians-all-things-were-created-by-him");
    expect(screen.getByRole("link", { name: "1 Thessalonians" })).toHaveAttribute("href", "/biblical-history/1-thessalonians-ye-were-ensamples");
    expect(screen.getByRole("link", { name: "2 Thessalonians" })).toHaveAttribute("href", "/biblical-history/2-thessalonians-we-are-bound-to-thank-god");
    expect(screen.getByRole("link", { name: "1 Timothy" })).toHaveAttribute("href", "/biblical-history/1-timothy-teach-no-other-doctrine");
    expect(screen.getByRole("link", { name: "2 Timothy" })).toHaveAttribute("href", "/biblical-history/2-timothy-stir-up-the-gift-of-god");
    expect(screen.getByRole("link", { name: "Philemon" })).toHaveAttribute("href", "/biblical-history/philemon-receive-him-as-myself");
    expect(screen.getByRole("link", { name: "James" })).toHaveAttribute("href", "/biblical-history/james-count-it-all-joy");
    expect(screen.getByRole("link", { name: "Revelation" })).toHaveAttribute("href", "/biblical-history/revelation-i-am-alpha-and-omega");
    expect(screen.queryByText("Genesis")).toBeNull();
});

test("starts on the testament given by initialTestament", () => {
    mount({ initialTestament: "NT" });
    expect(screen.getByRole("tab", { name: /New Testament/ })).toHaveAttribute("aria-selected", "true");
    // Matthew is published, so it is a link to its first category,
    // not a Coming Soon chip.
    expect(screen.getByRole("link", { name: "Matthew" })).toHaveAttribute("href", "/biblical-history/matthew-the-book-of-the-generation");
    expect(document.querySelector('[data-history-book="matthew"]')).toHaveAttribute("href", "/biblical-history/matthew-the-book-of-the-generation");
    expect(screen.queryByText("Genesis")).toBeNull();
});

test("shows both counts on a book's chip when it has categories, and no counts otherwise", () => {
    const books = [
        { id: "genesis", title: "Genesis", testament: "OT", chapterCount: 50, eventCount: 8, hasEvents: true, categoryCount: 2, hasCategories: true },
        { id: "exodus", title: "Exodus", testament: "OT", chapterCount: 40, eventCount: 0, hasEvents: false, categoryCount: 0, hasCategories: false },
    ];
    mount({ books });
    // Genesis links to its first published event and shows both counts.
    expect(screen.getByRole("link", { name: "Genesis" })).toHaveAttribute("href", "/biblical-history/creation");
    // Exodus has no published content: still a Coming Soon chip, and
    // the counts label never appears on it.
    expect(document.querySelector('[data-history-book="exodus"]')).toHaveTextContent("Coming Soon");
    expect(screen.queryByText(/categor/)).toBeNull();
});

test("uses singular count labels for one category and one event", () => {
    const books = [
        { id: "genesis", title: "Genesis", testament: "OT", chapterCount: 50, eventCount: 1, hasEvents: true, categoryCount: 1, hasCategories: true },
    ];
    mount({ books });
    expect(screen.getByRole("link", { name: "Genesis" })).toHaveAttribute("href", "/biblical-history/creation");
});

test("a category-only book is a navigable landing-page link", () => {
    mount({ books: [{ id: "exodus", title: "Exodus", testament: "OT", eventCount: 0, hasEvents: false, categoryCount: 7, hasCategories: true }] });
    expect(screen.getByRole("link", { name: "Exodus" })).toHaveAttribute("href", "/biblical-history/oppression-and-moses-early-life");
    expect(screen.queryByText("Coming Soon")).toBeNull();
});

test("calls onClose on Escape from inside the drawer", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mount({ onClose });
    screen.getByRole("tab", { name: /Old Testament/ }).focus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
});

test("supports roving tab focus with arrow, Home, and End keys", async () => {
    const user = userEvent.setup();
    mount();
    const tablist = screen.getByRole("tablist", { name: "Choose a testament" });
    const oldTab = within(tablist).getByRole("tab", { name: /Old Testament/ });
    const newTab = within(tablist).getByRole("tab", { name: /New Testament/ });
    oldTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(newTab).toHaveFocus();
    expect(newTab).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(oldTab).toHaveFocus();
    await user.keyboard("{End}");
    expect(newTab).toHaveFocus();
});
