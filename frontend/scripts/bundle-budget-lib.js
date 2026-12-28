// Frontend bundle-size regression protection (performance item R7).
//
// Two halves:
//   1. bundleStatsPlugin() records the real build graph — every output
//      chunk's source modules, static/dynamic imports, imported CSS, and
//      its on-disk raw + gzip size — and writes it to a stats file
//      OUTSIDE dist/ (nothing extra is deployed). It is attached only by
//      scripts/check-build.js, never by vite.config.js, so Vercel builds
//      are unchanged.
//   2. measureBundle() + checkBundleBudgets() turn the stats into the
//      budgeted groups and compare them with frontend/bundle-budgets.json.
//
// Chunks are identified by the SOURCE MODULES they contain, never by
// output file name: hashed names change on every content edit, and
// History record chunks are named after their slug (an event, a
// category, and a record's JSON chunk can all share one slug). Sizes are measured from the files Vite wrote, so they are
// exactly the bytes that ship. gzip uses level 9; see
// docs/performance/bundle-budgets.md for the determinism notes.

import { Buffer } from "node:buffer";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

export const STATS_VERSION = 2;

const INITIAL_ENTRY = "index.html";
export const HISTORY_INDEX_PAGE = "src/pages/BiblicalHistoryIndexPage.jsx";
export const HISTORY_STUDY_PAGE = "src/pages/BiblicalHistoryEventPage.jsx";
export const DOCTRINE_STUDY_PAGE = "src/pages/TraceTheDoctrineStudyPage.jsx";
export const CATEGORY_MODULE_GLOB = "src/generated/history/categories/*";
export const HISTORY_SOURCES_MODULE = "src/generated/history/sources.json";
export const DOCTRINE_DATA_GLOB = "src/generated/doctrine/*.json";

// ---------------------------------------------------------------------------
// Stats collection (Vite / Rolldown plugin)
// ---------------------------------------------------------------------------

function toPosix(value) {
    return value.split(path.sep).join("/");
}

// Absolute module id -> root-relative POSIX path with any ?query removed
// (event and category prose is imported as "<file>.md?raw").
export function normalizeModuleId(id, root) {
    if (!id) return null;
    const clean = id.replace(/\?.*$/, "");
    if (clean.startsWith("\0")) return clean;
    // Always root-relative, including repo files outside frontend/
    // ("../legal/…"), so stats never carry a machine-specific path.
    return toPosix(path.relative(root, clean));
}

// Two things change between otherwise identical builds without changing
// any byte count: the 8-character content hashes in chunk file names
// (which every importer embeds), and generator timestamps such as the
// Doctrine study's `generatedAt`. Both perturb gzip by a few bytes, so
// gzip is measured with each replaced by a same-length constant. Raw
// sizes are always the real on-disk bytes.
const HASHED_ASSET = /-[A-Za-z0-9_-]{8}\.(js|css)\b/g;
const ISO_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
export function normalizeForGzip(text) {
    return text
        .replace(HASHED_ASSET, "-00000000.$1")
        .replace(ISO_TIMESTAMP, "0000-00-00T00:00:00.000Z");
}

export function sizeOf(buffer) {
    const normalized = Buffer.from(normalizeForGzip(buffer.toString("utf8")), "utf8");
    return { raw: buffer.length, gzip: gzipSync(normalized, { level: 9 }).length };
}

// Bytes of generated Doctrine content inside a chunk. Vite inlines each
// JSON module as a minified JSON.parse literal, so its minified size is
// what it contributes to the chunk; the rest of the chunk is code.
function doctrineDataBytes(modules, root) {
    return modules
        .filter((id) => matchesAny(id, [DOCTRINE_DATA_GLOB]))
        .reduce((total, id) => total
            + Buffer.byteLength(JSON.stringify(JSON.parse(readFileSync(path.join(root, id), "utf8")))), 0);
}

export function bundleStatsPlugin({ statsFile, root }) {
    let outDir;
    return {
        name: "gnosis-bundle-stats",
        apply: "build",
        configResolved(config) {
            outDir = path.resolve(config.root, config.build.outDir);
        },
        writeBundle(_options, bundle) {
            const chunks = [];
            const assets = [];
            for (const output of Object.values(bundle)) {
                const bytes = readFileSync(path.join(outDir, output.fileName));
                if (output.type === "chunk") {
                    const modules = [...new Set((output.moduleIds ?? Object.keys(output.modules ?? {}))
                        .map((id) => normalizeModuleId(id, root))
                        .filter(Boolean))].sort();
                    chunks.push({
                        file: output.fileName,
                        isEntry: Boolean(output.isEntry),
                        isDynamicEntry: Boolean(output.isDynamicEntry),
                        facade: normalizeModuleId(output.facadeModuleId, root),
                        modules,
                        doctrineDataBytes: doctrineDataBytes(modules, root),
                        imports: [...(output.imports ?? [])].sort(),
                        dynamicImports: [...(output.dynamicImports ?? [])].sort(),
                        css: [...(output.viteMetadata?.importedCss ?? [])].sort(),
                        ...sizeOf(bytes),
                    });
                } else if (output.fileName.endsWith(".css")) {
                    assets.push({ file: output.fileName, ...sizeOf(bytes) });
                }
            }
            chunks.sort((a, b) => a.file.localeCompare(b.file));
            assets.sort((a, b) => a.file.localeCompare(b.file));
            mkdirSync(path.dirname(statsFile), { recursive: true });
            writeFileSync(statsFile, `${JSON.stringify({ version: STATS_VERSION, chunks, assets }, null, 2)}\n`);
        },
    };
}

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

// Minimal glob: "**" crosses directories, "*" does not. Patterns are
// root-relative POSIX paths, matched against normalized module ids.
export function globToRegExp(pattern) {
    let source = "";
    for (let i = 0; i < pattern.length; i += 1) {
        const char = pattern[i];
        if (char === "*" && pattern[i + 1] === "*") {
            source += ".*";
            i += 1;
        } else if (char === "*") {
            source += "[^/]*";
        } else {
            source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
        }
    }
    return new RegExp(`^${source}$`);
}

export function matchesAny(moduleId, patterns) {
    return patterns.some((pattern) => globToRegExp(pattern).test(moduleId));
}

// Transitive STATIC import closure from the given chunk files: everything
// the browser must fetch before that route can render. Dynamic imports
// are deliberately excluded — they load on demand.
export function staticClosure(byFile, startFiles) {
    const seen = new Set();
    const queue = [...startFiles];
    while (queue.length > 0) {
        const file = queue.shift();
        if (seen.has(file) || !byFile.has(file)) continue;
        seen.add(file);
        queue.push(...byFile.get(file).imports);
    }
    return seen;
}

function sumSizes(items) {
    return items.reduce((total, item) => ({
        raw: total.raw + item.raw,
        gzip: total.gzip + item.gzip,
    }), { raw: 0, gzip: 0 });
}

function cssOf(byFile, cssByFile, files) {
    const css = new Set();
    for (const file of files) {
        for (const sheet of byFile.get(file).css) css.add(sheet);
    }
    return [...css].sort().filter((sheet) => cssByFile.has(sheet));
}

// A category's slug from its generated module path:
// "src/generated/history/categories/<slug>.md" -> "<slug>".
function categorySlug(moduleId) {
    return path.posix.basename(moduleId).replace(/\.[^.]+$/, "");
}

export function measureBundle(stats) {
    if (!stats || stats.version !== STATS_VERSION || !Array.isArray(stats.chunks)) {
        throw new Error("Bundle stats are missing or from an incompatible version; rebuild with scripts/check-build.js.");
    }
    const errors = [];
    const byFile = new Map(stats.chunks.map((chunk) => [chunk.file, chunk]));
    const cssByFile = new Map((stats.assets ?? []).map((asset) => [asset.file, asset]));

    // Initial route: the HTML entry chunk(s) and everything they import
    // statically (the <script> plus every <link rel="modulepreload">).
    const entryFiles = stats.chunks.filter((c) => c.isEntry && c.facade === INITIAL_ENTRY).map((c) => c.file);
    if (entryFiles.length === 0) errors.push(`No entry chunk for ${INITIAL_ENTRY} was found.`);
    const initialFiles = staticClosure(byFile, entryFiles);
    const initialCss = cssOf(byFile, cssByFile, initialFiles);

    const modulesIn = (files) => [...new Set([...files].flatMap((file) => byFile.get(file).modules))].sort();

    // A lazily loaded page: what a visitor already holding the initial
    // route must additionally fetch to render it.
    const measureRoute = (page, label) => {
        const pageFiles = stats.chunks.filter((c) => c.facade === page).map((c) => c.file);
        if (pageFiles.length === 0) errors.push(`No chunk for ${page} was found; the ${label} cannot be measured.`);
        const closure = staticClosure(byFile, pageFiles);
        const files = [...closure].filter((file) => !initialFiles.has(file)).sort();
        const cssFiles = cssOf(byFile, cssByFile, closure).filter((sheet) => !initialCss.includes(sheet));
        return {
            files,
            modules: modulesIn(closure),
            js: sumSizes(files.map((file) => byFile.get(file))),
            css: sumSizes(cssFiles.map((sheet) => cssByFile.get(sheet))),
            cssFiles,
        };
    };
    const historyIndex = measureRoute(HISTORY_INDEX_PAGE, "History index route");
    const historyStudy = measureRoute(HISTORY_STUDY_PAGE, "History study route");
    const doctrineStudy = measureRoute(DOCTRINE_STUDY_PAGE, "Doctrine study route");

    // The Doctrine study page inlines every published doctrine's content,
    // so its total grows with publishing. Its own code is separable: leave
    // out that content, and the History chunks already budgeted through
    // the History index route. Raw only — gzip cannot be split this way.
    const doctrineOwn = doctrineStudy.files.filter((file) => !historyIndex.files.includes(file)).map((file) => byFile.get(file));
    doctrineStudy.dataRaw = doctrineOwn.reduce((total, c) => total + (c.doctrineDataBytes ?? 0), 0);
    doctrineStudy.dataCount = doctrineStudy.modules.filter((m) => matchesAny(m, [DOCTRINE_DATA_GLOB])).length;
    doctrineStudy.code = { raw: sumSizes(doctrineOwn).raw - doctrineStudy.dataRaw };

    // The History source registry, fetched when a Sources tab opens.
    const eagerFiles = new Set([...initialFiles, ...historyIndex.files, ...historyStudy.files, ...doctrineStudy.files]);
    const sourcesChunks = stats.chunks.filter((c) => c.facade === HISTORY_SOURCES_MODULE && !eagerFiles.has(c.file));
    if (sourcesChunks.length === 0) errors.push(`No lazily loaded chunk for ${HISTORY_SOURCES_MODULE} was found; the source registry may have been bundled eagerly.`);

    // History category chunks: lazily loaded chunks whose facade is a
    // generated category file. Prose (.md) and record JSON are measured
    // separately, so a large record cannot hide growing prose or the
    // reverse. A chunk that carries two categories is a structural error.
    const categoryGlob = [CATEGORY_MODULE_GLOB];
    const categoryChunks = { md: [], json: [] };
    for (const chunk of stats.chunks) {
        if (!chunk.facade || !matchesAny(chunk.facade, categoryGlob)) continue;
        if (eagerFiles.has(chunk.file)) continue;
        const slugs = new Set(chunk.modules.filter((m) => matchesAny(m, categoryGlob)).map(categorySlug));
        if (slugs.size > 1) {
            errors.push(`Chunk ${chunk.file} bundles ${slugs.size} History categories (${[...slugs].sort().join(", ")}); each category must load on its own.`);
        }
        categoryChunks[chunk.facade.endsWith(".json") ? "json" : "md"]
            .push({ slug: categorySlug(chunk.facade), raw: chunk.raw, gzip: chunk.gzip });
    }
    const summarize = (list) => {
        list.sort((a, b) => a.slug.localeCompare(b.slug));
        const largestBy = (key) => list.reduce((best, c) => (best && best[key] >= c[key] ? best : c), null);
        const total = sumSizes(list);
        const average = (bytes) => (list.length > 0 ? Math.round(bytes / list.length) : 0);
        return {
            count: list.length,
            largestRaw: largestBy("raw"),
            largestGzip: largestBy("gzip"),
            total,
            average: { raw: average(total.raw), gzip: average(total.gzip) },
        };
    };

    return {
        errors,
        initial: {
            files: [...initialFiles].sort(),
            modules: modulesIn(initialFiles),
            js: sumSizes([...initialFiles].map((file) => byFile.get(file))),
            css: sumSizes(initialCss.map((sheet) => cssByFile.get(sheet))),
            cssFiles: initialCss,
        },
        historyIndex,
        historyStudy,
        doctrineStudy,
        historySources: sumSizes(sourcesChunks),
        historyCategoryProse: summarize(categoryChunks.md),
        historyCategoryRecords: summarize(categoryChunks.json),
        cssTotal: sumSizes(stats.assets ?? []),
    };
}

// ---------------------------------------------------------------------------
// Budget check
// ---------------------------------------------------------------------------

const KB = 1024;
export function formatBytes(bytes) {
    return `${(bytes / KB).toFixed(1)} KiB`;
}

function compare(failures, rows, label, actual, limit) {
    if (!limit) {
        failures.push(`${label}: no budget is defined.`);
        return;
    }
    for (const kind of Object.keys(actual).filter((key) => key === "raw" || key === "gzip")) {
        if (typeof limit[kind] !== "number") {
            failures.push(`${label} (${kind}): no budget is defined.`);
            continue;
        }
        const ok = actual[kind] <= limit[kind];
        rows.push({ label: `${label} (${kind})`, actual: actual[kind], limit: limit[kind], ok });
        if (!ok) {
            failures.push(`${label} (${kind}) is ${formatBytes(actual[kind])} (${actual[kind]} B), over its budget of ${formatBytes(limit[kind])} (${limit[kind]} B).`);
        }
    }
}

function forbid(failures, label, modules, patterns = []) {
    const hits = modules.filter((m) => matchesAny(m, patterns));
    if (hits.length > 0) {
        const shown = hits.slice(0, 5).join(", ");
        failures.push(`${label} statically includes ${hits.length} forbidden module(s): ${shown}${hits.length > 5 ? ", …" : ""}.`);
    }
}

export function checkBundleBudgets(measurement, budgets) {
    const failures = [...measurement.errors];
    const rows = [];
    const b = budgets?.budgets ?? {};
    compare(failures, rows, "Initial route JS", measurement.initial.js, b.initialJs);
    compare(failures, rows, "Initial route CSS", measurement.initial.css, b.initialCss);
    compare(failures, rows, "History index route JS", measurement.historyIndex.js, b.historyIndexJs);
    compare(failures, rows, "History index route CSS", measurement.historyIndex.css, b.historyIndexCss);
    compare(failures, rows, "History study route JS", measurement.historyStudy.js, b.historyStudyJs);
    compare(failures, rows, "History sources JS", measurement.historySources, b.historySourcesJs);
    compare(failures, rows, "Doctrine study route code", measurement.doctrineStudy.code, b.doctrineStudyCode);
    for (const [label, group, limit] of [
        ["Largest History category prose", measurement.historyCategoryProse, b.historyCategoryProseMax],
        ["Largest History category record", measurement.historyCategoryRecords, b.historyCategoryRecordMax],
    ]) {
        const { largestRaw, largestGzip, count } = group;
        if (count === 0) {
            failures.push(`${label}: no lazily loaded History category chunks were found; they may have been bundled eagerly.`);
            continue;
        }
        const before = failures.length;
        compare(failures, rows, label, { raw: largestRaw.raw, gzip: largestGzip.gzip }, limit);
        // Name the offending category so the author knows what to split.
        for (let i = before; i < failures.length; i += 1) {
            failures[i] += ` Largest by raw: ${largestRaw.slug}; by gzip: ${largestGzip.slug}.`;
        }
    }
    // One record is far larger than the rest, so the maximum alone would
    // miss a field leaking into every record. The average catches that,
    // and does not move just because more categories are published.
    compare(failures, rows, "Average History category record", measurement.historyCategoryRecords.average, b.historyCategoryRecordAvg);
    compare(failures, rows, "All CSS", measurement.cssTotal, b.cssTotal);

    const rules = budgets?.rules ?? {};
    forbid(failures, "Initial route", measurement.initial.modules, rules.initialForbiddenModules);
    forbid(failures, "History index route", measurement.historyIndex.modules, rules.lazyHistoryModules);
    forbid(failures, "History study route", measurement.historyStudy.modules, rules.lazyHistoryModules);
    forbid(failures, "Doctrine study route", measurement.doctrineStudy.modules, rules.lazyHistoryModules);
    return { failures, rows };
}

// The measured size behind each budget; the same shape is recorded as
// `baseline` in bundle-budgets.json.
export function baselineOf(measurement) {
    const largest = ({ largestRaw, largestGzip }) => ({ raw: largestRaw?.raw ?? 0, gzip: largestGzip?.gzip ?? 0 });
    return {
        initialJs: measurement.initial.js,
        initialCss: measurement.initial.css,
        historyIndexJs: measurement.historyIndex.js,
        historyIndexCss: measurement.historyIndex.css,
        historyStudyJs: measurement.historyStudy.js,
        historySourcesJs: measurement.historySources,
        doctrineStudyCode: measurement.doctrineStudy.code,
        historyCategoryProseMax: largest(measurement.historyCategoryProse),
        historyCategoryRecordMax: largest(measurement.historyCategoryRecords),
        historyCategoryRecordAvg: measurement.historyCategoryRecords.average,
        cssTotal: measurement.cssTotal,
    };
}

// Proposed budgets: baseline plus headroom, rounded up to whole KiB — or
// to 64 bytes for the per-record average, where a KiB would be a large
// share of the limit. Used only by `--propose`; never applied automatically.
export function proposeBudgets(baseline, headroom) {
    return Object.fromEntries(Object.entries(headroom).map(([key, pct]) => {
        const step = key === "historyCategoryRecordAvg" ? 64 : KB;
        const grow = (bytes) => Math.ceil((bytes * (1 + pct)) / step) * step;
        return [key, Object.fromEntries(Object.entries(baseline[key]).map(([kind, bytes]) => [kind, grow(bytes)]))];
    }));
}
