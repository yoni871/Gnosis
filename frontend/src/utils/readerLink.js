// Reader links target the range's START chapter and verse (the About page
// pattern): chapterPath handles the encoding, so callers never hand-build
// a /bible/… string. No translation param — the reader applies its own
// default or the reader's saved preference.
//
// Lives outside historyService on purpose: historyService eagerly bundles
// the whole Biblical History dataset, and the Trinity doctrine study only
// needs this one helper. historyService re-exports it for History callers.
import { chapterPath } from "./seo";

export function readerLinkFor(ref) {
    if (!ref) return null;
    const to = chapterPath(ref.book, ref.startChapter);
    return ref.startVerse !== null && ref.startVerse !== undefined
        ? `${to}?verse=${ref.startVerse}`
        : to;
}
