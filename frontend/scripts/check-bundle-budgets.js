// Bundle-size budget check (performance item R7).
//
//   node scripts/check-bundle-budgets.js [--budgets <file>] [--stats <file>] [--propose]
//
// Reads the stats file written by the bundleStatsPlugin during
// scripts/check-build.js (default node_modules/.cache/gnosis-bundle-stats.json)
// and the budgets in bundle-budgets.json. Prints every measured group and
// exits 1 when any budget or structural rule is violated. --propose prints
// the measured baseline and the budgets it gives with the documented headroom;
// it never writes the budgets file (see docs/performance/bundle-budgets.md).

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
    baselineOf,
    checkBundleBudgets,
    formatBytes,
    measureBundle,
    proposeBudgets,
} from "./bundle-budget-lib.js";
import { DEFAULT_STATS_FILE } from "./check-bundle-budgets-paths.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_BUDGETS_FILE = path.join(root, "bundle-budgets.json");

function argValue(args, flag, fallback) {
    const index = args.indexOf(flag);
    if (index === -1) return fallback;
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
        console.error(`Bundle budgets: ${flag} needs a file path.`);
        process.exit(2);
    }
    return path.resolve(value);
}

const args = process.argv.slice(2);
const statsFile = argValue(args, "--stats", DEFAULT_STATS_FILE);
const budgetsFile = argValue(args, "--budgets", DEFAULT_BUDGETS_FILE);

if (!existsSync(statsFile)) {
    console.error(`Bundle budgets FAILED: no stats at ${statsFile}. Run "npm run build:check" first.`);
    process.exit(1);
}

const measurement = measureBundle(JSON.parse(readFileSync(statsFile, "utf8")));
const budgets = JSON.parse(readFileSync(budgetsFile, "utf8"));

if (args.includes("--propose")) {
    const baseline = baselineOf(measurement);
    console.log(JSON.stringify({ baseline, budgets: proposeBudgets(baseline, budgets.headroom) }, null, 2));
    process.exit(0);
}

const { failures, rows } = checkBundleBudgets(measurement, budgets);
const width = Math.max(...rows.map((row) => row.label.length));
console.log("Bundle budgets:");
for (const row of rows) {
    const pct = ((row.actual / row.limit) * 100).toFixed(1);
    console.log(`  ${row.ok ? "ok  " : "OVER"} ${row.label.padEnd(width)}  ${formatBytes(row.actual).padStart(11)} / ${formatBytes(row.limit).padStart(11)}  (${pct}%)`);
}
for (const [label, group] of [["prose", measurement.historyCategoryProse], ["records", measurement.historyCategoryRecords]]) {
    if (group.count === 0) continue;
    console.log(`  History category ${label}: ${group.count} chunks, ${formatBytes(group.total.raw)} raw / ${formatBytes(group.total.gzip)} gzip in total (lazy; the total is not budgeted). Largest: ${group.largestGzip.slug}.`);
}
const doctrine = measurement.doctrineStudy;
console.log(`  Doctrine study route in total: ${formatBytes(doctrine.js.raw)} raw / ${formatBytes(doctrine.js.gzip)} gzip, of which ${formatBytes(doctrine.dataRaw)} raw is the content of ${doctrine.dataCount} doctrines (reported, not budgeted).`);

if (failures.length > 0) {
    console.error(`Bundle budgets FAILED:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    console.error("See docs/performance/bundle-budgets.md before changing any budget.");
    process.exit(1);
}
console.log("Bundle budgets passed.");
