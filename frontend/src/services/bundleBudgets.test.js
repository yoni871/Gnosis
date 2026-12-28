// Bundle-size budget tests (R7). Pure measurement/check logic runs on
// synthetic build graphs; the CLI runs as a real subprocess against
// temp stats and budgets files; and the committed bundle-budgets.json is
// held to its own baseline + headroom so a budget cannot be quietly
// inflated. The real production build is measured by
// `npm run build:check` (CI), not here.
import { Buffer } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import {
    STATS_VERSION,
    checkBundleBudgets,
    globToRegExp,
    measureBundle,
    normalizeForGzip,
    normalizeModuleId,
    proposeBudgets,
    sizeOf,
} from "../../scripts/bundle-budget-lib.js";

// jsdom replaces the global URL, so resolve from the file path, not new URL().
const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = path.join(frontendRoot, "scripts", "check-bundle-budgets.js");

function chunk(file, overrides = {}) {
    return {
        file,
        isEntry: false,
        isDynamicEntry: false,
        facade: null,
        modules: [],
        imports: [],
        dynamicImports: [],
        css: [],
        raw: 100,
        gzip: 50,
        ...overrides,
    };
}

// A small but realistic graph: entry + one shared chunk + the History
// index route (page + service) + the History and Doctrine study routes
// + the lazy source registry + two lazily loaded categories, each
// shipping as two chunks (prose + record JSON).
function sampleStats() {
    return {
        version: STATS_VERSION,
        chunks: [
            chunk("assets/index-AAAAAAAA.js", {
                isEntry: true, facade: "index.html", raw: 1000, gzip: 400,
                modules: ["src/main.jsx", "src/App.jsx"],
                imports: ["assets/api-AAAAAAAA.js"],
                dynamicImports: ["assets/BiblicalHistoryIndexPage-AAAAAAAA.js"],
                css: ["assets/index-AAAAAAAA.css"],
            }),
            chunk("assets/api-AAAAAAAA.js", { raw: 200, gzip: 90, modules: ["src/api/api.js"] }),
            chunk("assets/BiblicalHistoryIndexPage-AAAAAAAA.js", {
                isDynamicEntry: true, facade: "src/pages/BiblicalHistoryIndexPage.jsx", raw: 300, gzip: 120,
                modules: ["src/pages/BiblicalHistoryIndexPage.jsx"],
                imports: ["assets/historyService-AAAAAAAA.js", "assets/api-AAAAAAAA.js"],
                css: ["assets/History-AAAAAAAA.css"],
            }),
            chunk("assets/historyService-AAAAAAAA.js", {
                raw: 5000, gzip: 1500,
                modules: ["src/services/historyService.js", "src/generated/history/index.json"],
                dynamicImports: ["assets/alpha-AAAAAAAA.js", "assets/alpha-BBBBBBBB.js", "assets/beta-AAAAAAAA.js", "assets/beta-BBBBBBBB.js", "assets/sources-AAAAAAAA.js"],
            }),
            chunk("assets/BiblicalHistoryEventPage-AAAAAAAA.js", {
                isDynamicEntry: true, facade: "src/pages/BiblicalHistoryEventPage.jsx", raw: 600, gzip: 200,
                modules: ["src/pages/BiblicalHistoryEventPage.jsx"],
                imports: ["assets/historyService-AAAAAAAA.js", "assets/api-AAAAAAAA.js"],
            }),
            chunk("assets/TraceTheDoctrineStudyPage-AAAAAAAA.js", {
                isDynamicEntry: true, facade: "src/pages/TraceTheDoctrineStudyPage.jsx", raw: 2500, gzip: 700,
                modules: ["src/generated/doctrine/trinity.json", "src/pages/TraceTheDoctrineStudyPage.jsx"],
                doctrineDataBytes: 2000,
                imports: ["assets/historyService-AAAAAAAA.js", "assets/api-AAAAAAAA.js"],
            }),
            chunk("assets/sources-AAAAAAAA.js", {
                isDynamicEntry: true, facade: "src/generated/history/sources.json", raw: 900, gzip: 250,
                modules: ["src/generated/history/sources.json"],
            }),
            chunk("assets/alpha-BBBBBBBB.js", {
                isDynamicEntry: true, facade: "src/generated/history/categories/alpha.json", raw: 250, gzip: 100,
                modules: ["src/generated/history/categories/alpha.json"],
            }),
            chunk("assets/alpha-AAAAAAAA.js", {
                isDynamicEntry: true, facade: "src/generated/history/categories/alpha.md", raw: 700, gzip: 300,
                modules: ["src/generated/history/categories/alpha.md"],
            }),
            chunk("assets/beta-AAAAAAAA.js", {
                isDynamicEntry: true, facade: "src/generated/history/categories/beta.md", raw: 800, gzip: 310,
                modules: ["src/generated/history/categories/beta.md"],
            }),
            chunk("assets/beta-BBBBBBBB.js", {
                isDynamicEntry: true, facade: "src/generated/history/categories/beta.json", raw: 150, gzip: 60,
                modules: ["src/generated/history/categories/beta.json"],
            }),
        ],
        assets: [
            { file: "assets/index-AAAAAAAA.css", raw: 400, gzip: 100 },
            { file: "assets/History-AAAAAAAA.css", raw: 90, gzip: 30 },
        ],
    };
}

const ROOMY = { raw: 1e9, gzip: 1e9 };
function roomyBudgets(overrides = {}) {
    return {
        budgets: {
            initialJs: ROOMY, initialCss: ROOMY, historyIndexJs: ROOMY,
            historyIndexCss: ROOMY, historyStudyJs: ROOMY, historySourcesJs: ROOMY,
            doctrineStudyCode: ROOMY, historyCategoryProseMax: ROOMY,
            historyCategoryRecordMax: ROOMY, historyCategoryRecordAvg: ROOMY, cssTotal: ROOMY,
            ...overrides.budgets,
        },
        rules: {
            initialForbiddenModules: ["src/generated/history/**", "src/services/historyService.js"],
            lazyHistoryModules: ["src/generated/history/categories/*.md", "src/generated/history/categories/*.json", "src/generated/history/sources.json"],
            ...overrides.rules,
        },
    };
}

describe("module ids and globs", () => {
    it("strips ?raw and makes ids root-relative", () => {
        expect(normalizeModuleId("/repo/frontend/src/generated/history/categories/a.md?raw", "/repo/frontend"))
            .toBe("src/generated/history/categories/a.md");
        expect(normalizeModuleId("/repo/frontend/index.html", "/repo/frontend")).toBe("index.html");
        // Repo files outside frontend/ stay relative: no machine-specific paths.
        expect(normalizeModuleId("/repo/legal/policy-records.json", "/repo/frontend")).toBe("../legal/policy-records.json");
    });

    it("treats * as one segment and ** as any depth", () => {
        expect(globToRegExp("src/generated/history/*.md").test("src/generated/history/a.md")).toBe(true);
        expect(globToRegExp("src/generated/history/*.md").test("src/generated/history/x/a.md")).toBe(false);
        expect(globToRegExp("src/generated/history/**").test("src/generated/history/x/a.md")).toBe(true);
        expect(globToRegExp("src/a.b").test("src/aXb")).toBe(false);
    });
});

describe("deterministic sizes", () => {
    it("normalizes hashes and timestamps without changing length", () => {
        const text = 'import("./NotFoundPage-2tyI-isG.js");const t="2026-12-25T21:16:04.123Z";';
        const normalized = normalizeForGzip(text);
        expect(normalized).toBe('import("./NotFoundPage-00000000.js");const t="0000-00-00T00:00:00.000Z";');
        expect(normalized.length).toBe(text.length);
    });

    it("gives the same gzip size for builds that differ only in hashes", () => {
        const a = sizeOf(Buffer.from('import("./a-AAAAAAAA.js");'.repeat(50)));
        const b = sizeOf(Buffer.from('import("./a-Zz9_-x1Q.js");'.repeat(50)));
        expect(a).toEqual(b);
    });

    it("keeps raw as the real byte count", () => {
        const buffer = Buffer.from("héllo-AAAAAAAA.js");
        expect(sizeOf(buffer).raw).toBe(buffer.length);
    });
});

describe("measureBundle", () => {
    it("measures the initial route as the entry plus its static imports only", () => {
        const m = measureBundle(sampleStats());
        expect(m.errors).toEqual([]);
        expect(m.initial.files).toEqual(["assets/api-AAAAAAAA.js", "assets/index-AAAAAAAA.js"]);
        expect(m.initial.js).toEqual({ raw: 1200, gzip: 490 });
        expect(m.initial.css).toEqual({ raw: 400, gzip: 100 });
        expect(m.initial.modules).not.toContain("src/services/historyService.js");
    });

    it("measures the History index route without re-counting initial chunks", () => {
        const m = measureBundle(sampleStats());
        expect(m.historyIndex.files).toEqual([
            "assets/BiblicalHistoryIndexPage-AAAAAAAA.js",
            "assets/historyService-AAAAAAAA.js",
        ]);
        expect(m.historyIndex.js).toEqual({ raw: 5300, gzip: 1620 });
        expect(m.historyIndex.css).toEqual({ raw: 90, gzip: 30 });
    });

    it("measures category prose and record JSON separately, with a per-record average", () => {
        const m = measureBundle(sampleStats());
        expect(m.historyCategoryProse).toMatchObject({
            count: 2, total: { raw: 1500, gzip: 610 },
            largestRaw: { slug: "beta", raw: 800 }, largestGzip: { slug: "beta", gzip: 310 },
        });
        expect(m.historyCategoryRecords).toMatchObject({
            count: 2, total: { raw: 400, gzip: 160 }, average: { raw: 200, gzip: 80 },
            largestRaw: { slug: "alpha", raw: 250 }, largestGzip: { slug: "alpha", gzip: 100 },
        });
    });

    it("measures the study routes and the lazy source registry", () => {
        const m = measureBundle(sampleStats());
        expect(m.historyStudy.js).toEqual({ raw: 5600, gzip: 1700 });
        expect(m.historySources).toEqual({ raw: 900, gzip: 250 });
    });

    it("separates the Doctrine page's own code from its content and the shared History service", () => {
        const m = measureBundle(sampleStats());
        expect(m.doctrineStudy.js).toEqual({ raw: 7500, gzip: 2200 });
        expect(m.doctrineStudy).toMatchObject({ code: { raw: 500 }, dataRaw: 2000, dataCount: 1 });
        // Publishing more doctrine content does not move the code size.
        const stats = sampleStats();
        const page = stats.chunks.find((c) => c.facade === "src/pages/TraceTheDoctrineStudyPage.jsx");
        page.raw += 3000;
        page.doctrineDataBytes += 3000;
        expect(measureBundle(stats).doctrineStudy.code).toEqual({ raw: 500 });
    });

    it("reports a source registry that is no longer lazy", () => {
        const stats = sampleStats();
        stats.chunks.find((c) => c.file === "assets/historyService-AAAAAAAA.js").imports.push("assets/sources-AAAAAAAA.js");
        expect(measureBundle(stats).errors.join("\n")).toMatch(/source registry may have been bundled eagerly/);
    });

    it("reports a chunk that merges two categories", () => {
        const stats = sampleStats();
        stats.chunks.find((c) => c.file === "assets/alpha-AAAAAAAA.js").modules
            .push("src/generated/history/categories/gamma.md");
        expect(measureBundle(stats).errors.join("\n")).toMatch(/bundles 2 History categories \(alpha, gamma\)/);
    });

    it("reports a missing entry or History index chunk instead of measuring nothing", () => {
        const stats = sampleStats();
        stats.chunks = stats.chunks.filter((c) => c.facade !== "src/pages/BiblicalHistoryIndexPage.jsx" && !c.isEntry);
        const { errors } = measureBundle(stats);
        expect(errors.join("\n")).toMatch(/No entry chunk/);
        expect(errors.join("\n")).toMatch(/BiblicalHistoryIndexPage/);
    });

    it("rejects stats from another version", () => {
        expect(() => measureBundle({ version: 0, chunks: [] })).toThrow(/incompatible/);
    });
});

describe("checkBundleBudgets", () => {
    it("passes within budget", () => {
        expect(checkBundleBudgets(measureBundle(sampleStats()), roomyBudgets()).failures).toEqual([]);
    });

    it("fails raw and gzip independently, naming the bytes", () => {
        const m = measureBundle(sampleStats());
        const raw = checkBundleBudgets(m, roomyBudgets({ budgets: { initialJs: { raw: 1199, gzip: 1e9 } } }));
        expect(raw.failures).toEqual([expect.stringMatching(/^Initial route JS \(raw\) is .*1200 B.*1199 B/)]);
        const gzip = checkBundleBudgets(m, roomyBudgets({ budgets: { historyIndexJs: { raw: 1e9, gzip: 1619 } } }));
        expect(gzip.failures).toEqual([expect.stringMatching(/^History index route JS \(gzip\)/)]);
    });

    it("names the largest category when the per-category budget is exceeded", () => {
        const { failures } = checkBundleBudgets(measureBundle(sampleStats()),
            roomyBudgets({ budgets: {
                historyCategoryProseMax: { raw: 799, gzip: 1e9 },
                historyCategoryRecordMax: { raw: 1e9, gzip: 99 },
            } }));
        expect(failures).toEqual([
            expect.stringMatching(/Largest History category prose \(raw\).*by raw: beta/),
            expect.stringMatching(/Largest History category record \(gzip\).*by gzip: alpha/),
        ]);
    });

    it("catches growth across every record even when the largest is within budget", () => {
        const stats = sampleStats();
        for (const c of stats.chunks) if (/categories\/beta\.json$/.test(c.facade ?? "")) c.raw = 249;
        const { failures } = checkBundleBudgets(measureBundle(stats), roomyBudgets({ budgets: {
            historyCategoryRecordMax: { raw: 250, gzip: 100 }, historyCategoryRecordAvg: { raw: 230, gzip: 1e9 },
        } }));
        expect(failures).toEqual([expect.stringMatching(/^Average History category record \(raw\)/)]);
    });

    it("enforces the study route, source registry and Doctrine code budgets", () => {
        const { failures } = checkBundleBudgets(measureBundle(sampleStats()), roomyBudgets({ budgets: {
            historyStudyJs: { raw: 5599, gzip: 1e9 }, historySourcesJs: { raw: 899, gzip: 1e9 }, doctrineStudyCode: { raw: 499 },
        } }));
        expect(failures).toEqual([
            expect.stringMatching(/^History study route JS \(raw\)/),
            expect.stringMatching(/^History sources JS \(raw\)/),
            expect.stringMatching(/^Doctrine study route code \(raw\)/),
        ]);
    });

    it("fails when a budget is missing", () => {
        const budgets = roomyBudgets();
        delete budgets.budgets.cssTotal;
        expect(checkBundleBudgets(measureBundle(sampleStats()), budgets).failures)
            .toEqual(["All CSS: no budget is defined."]);
    });

    it("fails when History content becomes reachable from the initial route, whatever its size", () => {
        const stats = sampleStats();
        stats.chunks[0].imports.push("assets/historyService-AAAAAAAA.js");
        const { failures } = checkBundleBudgets(measureBundle(stats), roomyBudgets());
        expect(failures.join("\n")).toMatch(/Initial route statically includes 2 forbidden module\(s\)/);
    });

    it.each(["categories/alpha.md", "categories/alpha.json", "sources.json"])("fails every route that eagerly bundles %s", (file) => {
        const stats = sampleStats();
        stats.chunks.find((c) => c.file === "assets/historyService-AAAAAAAA.js").modules.push(`src/generated/history/${file}`);
        const text = checkBundleBudgets(measureBundle(stats), roomyBudgets()).failures.join("\n");
        for (const route of ["History index", "History study", "Doctrine study"]) {
            expect(text).toContain(`${route} route statically includes 1 forbidden module(s): src/generated/history/${file}`);
        }
    });

    it("fails when no lazy category chunks exist", () => {
        const stats = sampleStats();
        stats.chunks = stats.chunks.filter((c) => !c.facade?.startsWith("src/generated/history/categories/"));
        expect(checkBundleBudgets(measureBundle(stats), roomyBudgets()).failures.join("\n"))
            .toMatch(/prose: no lazily loaded History category chunks[\s\S]*record: no lazily loaded History category chunks/);
    });
});

describe("check-bundle-budgets CLI", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    function run(budgets) {
        dir = mkdtempSync(path.join(tmpdir(), "bundle-budgets-"));
        const statsFile = path.join(dir, "stats.json");
        const budgetsFile = path.join(dir, "budgets.json");
        writeFileSync(statsFile, JSON.stringify(sampleStats()));
        writeFileSync(budgetsFile, JSON.stringify(budgets));
        return spawnSync(process.execPath, [cli, "--stats", statsFile, "--budgets", budgetsFile], { encoding: "utf8" });
    }

    it("exits 0 within budget", () => {
        const result = run(roomyBudgets());
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(/Bundle budgets passed/);
    });

    it("exits 1 on an intentional violation", () => {
        const result = run(roomyBudgets({ budgets: { initialCss: { raw: 399, gzip: 1e9 } } }));
        expect(result.status).toBe(1);
        expect(result.stdout).toMatch(/OVER Initial route CSS \(raw\)/);
        expect(result.stderr).toMatch(/Bundle budgets FAILED/);
    });

    it("exits 1 when the stats file is missing", () => {
        dir = mkdtempSync(path.join(tmpdir(), "bundle-budgets-"));
        const result = spawnSync(process.execPath, [cli, "--stats", path.join(dir, "none.json")], { encoding: "utf8" });
        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/no stats/);
    });
});

describe("committed bundle-budgets.json", () => {
    const config = JSON.parse(readFileSync(path.join(frontendRoot, "bundle-budgets.json"), "utf8"));
    const keys = [
        "initialJs", "initialCss", "historyIndexJs", "historyIndexCss", "historyStudyJs", "historySourcesJs",
        "doctrineStudyCode", "historyCategoryProseMax", "historyCategoryRecordMax", "historyCategoryRecordAvg", "cssTotal",
    ];

    it("defines every budget, with a baseline for each", () => {
        for (const key of keys) {
            // The Doctrine page's code is separable from its content in raw bytes only.
            const shape = key === "doctrineStudyCode" ? { raw: expect.any(Number) } : { raw: expect.any(Number), gzip: expect.any(Number) };
            expect(config.budgets[key], key).toEqual(shape);
            expect(config.baseline[key], key).toEqual(shape);
        }
        expect(Object.keys(config.budgets).sort()).toEqual([...keys].sort());
    });

    it("equals its recorded baseline plus the documented headroom (no silent inflation)", () => {
        const fromBaseline = proposeBudgets(config.baseline, config.headroom);
        expect(config.budgets).toEqual(fromBaseline);
    });

    it("keeps History content out of the initial route", () => {
        expect(config.rules.initialForbiddenModules).toEqual(expect.arrayContaining([
            "src/generated/history/**",
            "src/content/history/**",
        ]));
    });

    it("keeps History records, prose and sources lazy", () => {
        expect(config.rules.lazyHistoryModules).toEqual(expect.arrayContaining([
            "src/generated/history/categories/*.json",
            "src/generated/history/categories/*.md",
            "src/generated/history/events/*.json",
            "src/generated/history/events/*.md",
            "src/generated/history/sources.json",
        ]));
    });
});

describe("CI wiring", () => {
    const scripts = JSON.parse(readFileSync(path.join(frontendRoot, "package.json"), "utf8")).scripts;
    const checkBuild = readFileSync(path.join(frontendRoot, "scripts", "check-build.js"), "utf8");

    it("enforces budgets in build:check (the Frontend CI job)", () => {
        expect(scripts["build:check"]).toBe("node scripts/check-build.js && node scripts/check-bundle-budgets.js");
    });

    it("keeps budget enforcement out of check-build.js, which the security job runs directly", () => {
        expect(checkBuild).toMatch(/bundleStatsPlugin\(/);
        expect(checkBuild).not.toMatch(/execFileSync\([^)]*check-bundle-budgets/);
        expect(scripts["test:security-browser"]).not.toMatch(/check-bundle-budgets/);
    });
});
