# Frontend bundle-size budgets (R7)

`npm run build:check` (the **Frontend tests and build** CI job) fails when a
tracked part of the production bundle grows past its budget, or when History
content becomes reachable from a route it must never load on. It runs only
in that existing job; no new status check is added. `npm run build` (what
Vercel runs) is unchanged.

Enforcement lives in the `build:check` npm script
(`node scripts/check-build.js && node scripts/check-bundle-budgets.js`), not
in `scripts/check-build.js` itself. The **Browser CSP headers and proxy
security** job runs `scripts/check-build.js` directly, so a budget overrun
never fails that job or stops its CSP and proxy tests. Running
`scripts/check-build.js` on its own records the stats but checks no budget.

## What is measured

The build records its real chunk graph (`scripts/bundle-budget-lib.js`,
attached by `scripts/check-build.js` only) to
`frontend/node_modules/.cache/gnosis-bundle-stats.json` — outside `dist/`, so
nothing extra is deployed. `scripts/check-bundle-budgets.js` then compares it
with `frontend/bundle-budgets.json`.

| Budget | What it covers |
|---|---|
| `initialJs`, `initialCss` | The `index.html` entry chunk plus everything it imports statically (its `modulepreload` links), and their CSS: what every first visit downloads. |
| `historyIndexJs`, `historyIndexCss` | What `/biblical-history` additionally needs on top of the initial route: the page chunk and its static imports, mainly `historyService` with the compact History index. |
| `historyStudyJs` | The same for an event or category study page, before its own record and prose load. |
| `historySourcesJs` | The source registry, fetched when a Sources tab opens. |
| `doctrineStudyCode` | The Doctrine study page's own code: its route, minus the Doctrine content it inlines and minus the History chunks that `historyIndexJs` already covers. It includes the doctrine list (`src/data/doctrines.js`), which grows with each doctrine; directory/search metadata (descriptions, keywords) lives in `src/data/doctrineSearch.js`, imported only by the directory page, so it is not counted here. Raw only. |
| `historyCategoryProseMax` | The largest single category prose chunk. |
| `historyCategoryRecordMax` | The largest single category record (JSON) chunk. |
| `historyCategoryRecordAvg` | The mean category record chunk. Catches a field leaking into every record, which the maximum would miss. |
| `cssTotal` | Every CSS file in the build. |

Each budget has a `raw` (exact on-disk bytes) and, except
`doctrineStudyCode`, a `gzip` (level 9) limit; every limit must hold.

Reported in the check output but **not** budgeted: the total size of all
category chunks, and the Doctrine study route in total (see below). The ten
event study chunks are covered only by the structural rules.

### Why prose and records have separate limits

Before R1 a category's only lazy chunk was its prose, and one 8 KiB gzip
limit covered it. R1 moved each record's JSON out of the History index route
into its own lazy chunk. Counting both against that limit would fail (20.7
KiB gzip for the largest category), and raising it to fit would let prose
more than double unnoticed. So the prose limit stays at 8 KiB, and records
have their own. The largest record,
`psalms-moses-yahweh-reigns-and-the-history-psalms` (16.0 KiB gzip), is real
content: 77 Scripture connections, against a typical record of about 2.2 KiB.

Chunks are identified by the **source modules** they contain, never by
output file name, so renamed or re-hashed files, and History record chunks
that share a slug, are measured correctly.

Structural rules fail the check regardless of size:

- `initialForbiddenModules`: no History source, generated History record,
  or `historyService.js` may be statically reachable from the initial
  route. Publishing more History content therefore can never enlarge the
  first visit, however small the increase.
- `lazyHistoryModules`: event and category records and prose, and the source
  registry, may not be statically reachable from the History index, History
  study or Doctrine study routes. This is what keeps R1's code splitting in
  place. Topics are not listed: R1 still loads them eagerly, and none is
  published yet.
- Each category must load on its own chunk(s); a chunk carrying two
  categories fails, and so does a build with no lazy category prose, no lazy
  category records or no lazy source registry.
- A missing entry, History index, History study or Doctrine study chunk fails
  rather than measuring nothing.

### Determinism

Raw sizes are the real bytes. gzip is computed after replacing the
8-character content hashes in file names and ISO timestamps (for example
the Doctrine study's `generatedAt`) with same-length constants. Both change
between otherwise identical builds and moved gzip by a few bytes. With that
normalization, two consecutive builds, a build under Node 22.14 on macOS,
and a build under Node 24.24.0 on Linux (the CI image), produced identical
stats. Module paths are recorded relative to `frontend/`, so the stats
contain no machine-specific paths.

Because `historyService` names every lazy History chunk, those hashes are a
real cost in what visitors download: the shipped History index route is
several KB larger in gzip than the budgeted figure.
Compare budget figures only with each other.

## Content growth

The initial route is protected structurally, not only by size: see the rules
above.

Four builds, with the same History code in each, show how content moves the
numbers (bytes; gzip unless noted):

| Build | Books / categories | `historyIndexJs` | `historyStudyJs` | `historySourcesJs` | Doctrines | `doctrineStudyCode` (raw) |
|---|---|---|---|---|---|---|
| `b01c3a60` + R1 candidate | 50 / 397 | 81,027 | 133,099 | 67,056 | 4 | 40,834 |
| `8eb938d6` (R1 merged) | 54 / 408 | 86,768 | 138,840 | 69,987 | 12 | 49,437 |
| `69af6eb7` | 65 / 436 | 103,145 | 155,217 | 74,039 | 18 | 57,351 |
| `ed2c0cd1` (baseline) | 66 / 447 | 106,025 | 158,097 | 74,481 | 19 | 58,873 |

**History.** All of the index growth is index entries and the names of new
lazy chunks: what a study page adds on top of the index is 175,273 bytes raw
in every build. Between `8eb938d6` and `ed2c0cd1` each category added
about 2.3 KB raw / 0.5 KB gzip. A content PR that crosses a budget fails the Frontend job
with a message naming the overrun; that is intentional, so growth is never
silent.

All 66 books are published at the baseline, so later growth should come only
from added categories. The headroom is therefore smaller than it was while
books were still being added; `historyIndexJs` has room for about 20 more
categories, and `historyStudyJs`, which contains the same index, for slightly
more.

**Doctrine.** The Doctrine study page inlines the content of *every*
published doctrine, whichever one is opened: 1,996 KiB raw for 12 doctrines
at `8eb938d6` (484 KiB gzip for the whole route), and 3,158 KiB for 19 at the
baseline (706 KiB gzip). A size limit on the total would only track
publishing, so the check budgets the page's code and prints the total. **No
budget currently stops that total from growing.** The fix is to load each
doctrine's content on demand, as R1 did for History; then the total can be
budgeted.

Most of the growth in `doctrineStudyCode` is the doctrine list, at about 1.2
KB raw per doctrine; the study page's own chunk grew by 2.5 KB across all
four builds. The remaining headroom, 3.5 KB raw, fits about three more
doctrines.

## Changing a budget

Budgets are `baseline` × (1 + `headroom`), rounded up to a whole KiB (64
bytes for the per-record average). A unit
test (`src/services/bundleBudgets.test.js`) enforces that relationship, so a
budget cannot be raised without also recording a new measured baseline.

**After a verified optimization:**

1. Land the optimization first, with its own review.
2. On an up-to-date `main` that contains it, run `npm run build:check` in
   `frontend/` (Node 24, as in CI).
3. Run `node scripts/check-bundle-budgets.js --propose`. It prints the
   measured `baseline` and the `budgets` it gives with the configured
   headroom; it never writes the file.
4. Copy both into `bundle-budgets.json`, with the commit, date and published
   category count. Tighten the rules where the optimization allows.
5. Open a PR containing only that budget change, with the before and after
   numbers from the check output. Budgets should only go down after an
   optimization; record the reason in the PR.

The current baseline is `ed2c0cd1`, which contains R1 (#798). **These budgets
require R1**: without it the check fails.

### Why each limit is what it is

Compared with the first limits proposed for R1 (baseline `b01c3a60` plus the
R1 candidate):

| Budget | Headroom | Limit | Reason |
|---|---|---|---|
| `historyIndexJs` | 20% → 10% | raised | 50 more categories in the index; code unchanged. |
| `historyStudyJs` | 12% → 7% | raised | Contains the same index. 7% is about the same number of bytes as the index's 10%. |
| `historySourcesJs` | 20% → 7.7% | raw raised, gzip unchanged | More registered sources. Raw gained 22 KiB. |
| `doctrineStudyCode` | 25% → 6% | raised | 15 more doctrines in the doctrine list, plus 2.5 KB of page code. |
| `historyCategoryRecordAvg` | 15% → 12% | unchanged | The average rose slightly; the limit still fits. |
| All others | unchanged | unchanged | The sizes did not change. |

**Raising a budget** (a legitimate feature that needs more bytes) follows
the same steps from step 2, but needs the owner's explicit approval in the
PR, stating which budget grows, by how much, and why. Never raise a budget
just to make a failing content or feature PR pass.

To try a change locally without editing the real file, pass a copy:
`node scripts/check-bundle-budgets.js --budgets /path/to/copy.json`.
