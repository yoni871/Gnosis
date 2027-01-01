// Doctrine content pipeline (Trace the Doctrine, Trinity first).
//
// Reads the research tree (research/trace-the-doctrine/), runs the
// frontend adapter's standards §10 publication gate over it, and
// writes the published-only study the Trinity page renders into the
// gitignored frontend/src/generated/doctrine/ directory — one JSON
// file per doctrine (`trinity.json`).
//
// The generated file carries ONLY publishable records: passages and
// interpretations that pass the gate, works with trust-adjusted
// titles/dates, and every structurally valid author. Draft research
// never enters the file, so it can never enter the frontend bundle —
// the page imports only the generated file, never the research tree
// (see frontend/src/data/doctrineStudy.js).
//
// Fail-closed: any error-severity adapter issue (an invalid record,
// a dangling reference, a duplicate id) throws, and the build fails
// instead of silently dropping the record. Warnings are reported but
// do not fail the build. There is no dev/unpublished flag for
// doctrine content — every build is published-only, by design; the
// History track's --include-unpublished escape hatch does not exist
// here, so a stray flag can never leak draft research into a build.
//
// The post-build gate (checkDoctrineGate, below) re-verifies the
// generated file and dist/ independently of this generator: the two
// are separate checks on the same guarantee, so a bug in one cannot
// silently clear the other.
//
// "Published" needs nothing beyond the existing contract: a record is
// publishable exactly when the adapter's §10 gate says so — its own
// status is `editorially-approved` or `published`, and every cited
// verification record exists, is `verified`, and carries
// `editorialApproval`. No new field, no new status, no editorial
// decision is introduced here.

import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import path from "node:path";
// The adapter lives under frontend/src/data/; this lib lives in
// frontend/scripts/, so the import goes through ../src/.
import {
    adaptResearchData,
    formatWorkDate,
    isPublishable,
    validateRecord,
} from "../src/data/researchAdapter.js";

function readJson(file) {
    return JSON.parse(readFileSync(file, "utf8"));
}

function listFilesRecursive(dir) {
    const out = [];
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listFilesRecursive(full));
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

function truncate(text, length = 60) {
    return text.length > length ? `${text.slice(0, length)}…` : text;
}

// Read the research bundle for one doctrine. The tree files must all
// exist and hold JSON arrays — a missing or malformed file is a repo
// error, and the build fails closed rather than generating a partial
// study from half a tree.
function readDoctrineBundle({ researchDir, doctrine }) {
    const read = (relative) => {
        const file = path.join(researchDir, relative);
        if (!existsSync(file)) {
            throw new Error(`Doctrine content: missing research file ${file}.`);
        }
        const data = readJson(file);
        if (!Array.isArray(data)) {
            throw new Error(`Doctrine content: ${file} must hold a JSON array.`);
        }
        return data;
    };
    const authors = read(path.join("shared", "authors.json"));
    const works = read(path.join("shared", "works.json"));
    const verificationRecords = read(path.join(doctrine, "verification-records.json"));
    // Shared authors/works carry verification records that may live in
    // another doctrine's tree (the pool is shared; the records were
    // filed where the work was first verified). Without them a shared
    // approved work renders title/date pending in every other doctrine
    // — the Salvation/Christology parity defect. Pull in only the
    // records the shared pool references, from sibling doctrine trees.
    const sharedRecordIds = new Set(
        [...authors, ...works].flatMap((record) => record.verificationRecordIds ?? []),
    );
    const have = new Set(verificationRecords.map((record) => record.id));
    const missing = [...sharedRecordIds].filter((id) => !have.has(id));
    if (missing.length > 0 && existsSync(researchDir)) {
        for (const entry of readdirSync(researchDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name === doctrine || entry.name === "shared") continue;
            const file = path.join(researchDir, entry.name, "verification-records.json");
            if (!existsSync(file)) continue;
            for (const record of readJson(file)) {
                if (missing.includes(record.id) && !have.has(record.id)) {
                    verificationRecords.push(record);
                    have.add(record.id);
                }
            }
        }
    }
    return {
        doctrine,
        passages: read(path.join(doctrine, "passages.json")),
        authors,
        works,
        interpretations: read(path.join(doctrine, "interpretations.json")),
        milestones: read(path.join(doctrine, "milestones.json")),
        verificationRecords,
    };
}

// Index the structurally valid verification records by id, first
// wins on a duplicate — the same rule the adapter applies, so the
// gate below agrees with the adapter about what is publishable.
function indexValidVerificationRecords(records) {
    const byId = new Map();
    for (const record of records) {
        if (!record || typeof record !== "object") continue;
        if (validateRecord("verificationRecord", record).some((entry) => entry.severity === "error")) {
            continue;
        }
        if (!byId.has(record.id)) byId.set(record.id, record);
    }
    return byId;
}

// Generate the published-only study for one doctrine.
//
// Returns `{ doctrine, generatedAt, publishedPassages,
// publishedInterpretations, publishedWorks, publishedFigures,
// publishedCouncilMilestones,
// excluded, issues }`. With nothing publishable — the state of the
// research today — the file is still written, with empty published
// arrays, so the page keeps rendering the demonstration study.
export function generateDoctrineContent({ researchDir, outputDir, doctrine, clearOutputDir = true }) {
    if (!doctrine) throw new Error("Doctrine content: doctrine must be named explicitly.");
    const bundle = readDoctrineBundle({ researchDir, doctrine });
    const adapted = adaptResearchData(bundle);
    const errors = adapted.issues.filter((entry) => entry.severity === "error");
    if (errors.length > 0) {
        throw new Error(
            `Doctrine content validation failed:\n${errors
                .map((entry) => `  - [${entry.kind} ${entry.id ?? "?"}] ${entry.message}`)
                .join("\n")}`,
        );
    }
    if (clearOutputDir) rmSync(outputDir, { recursive: true, force: true });
    mkdirSync(outputDir, { recursive: true });
    const generated = {
        doctrine,
        generatedAt: new Date().toISOString(),
        published: adapted.published,
    };
    writeFileSync(path.join(outputDir, `${doctrine}.json`), `${JSON.stringify(generated, null, 2)}\n`);
    return {
        doctrine,
        generatedAt: generated.generatedAt,
        publishedPassages: adapted.published.passages.length,
        publishedInterpretations: adapted.published.interpretations.length,
        publishedWorks: adapted.published.works.length,
        publishedFigures: adapted.published.figures.length,
        publishedCouncilMilestones: adapted.published.councilMilestones.length,
        publishedFathersTimelineEntries: adapted.published.fathersTimelineEntries.length,
        excluded: adapted.excluded,
        issues: adapted.issues,
    };
}

// Every record the gate withholds, with the strings that must not
// appear in the generated file or the built bundle: ids for passages
// and interpretations, titles and writing-date labels for works, and
// quotation texts and explanations for interpretations. Author
// display names are not leak strings — the adapter publishes every
// structurally valid author as a figure, so names appear in the
// published output by design. Passage labels are public Scripture
// references, not research content, and are likewise not checked.
export function findNonPublishedDoctrineRecords({ researchDir, doctrine }) {
    const bundle = readDoctrineBundle({ researchDir, doctrine });
    const adapted = adaptResearchData(bundle);
    const verificationRecordsById = indexValidVerificationRecords(bundle.verificationRecords);
    const publishedPassageIds = new Set(adapted.published.passages.map((passage) => passage.id));
    const publishedInterpretationIds = new Set([
        ...adapted.published.interpretations.map((interpretation) => interpretation.id),
        ...adapted.published.fathersTimelineEntries.map((entry) => entry.id),
    ]);
    const fathersPassageIds = new Set(
        adapted.published.fathersTimelineEntries.flatMap((entry) => entry.passageIds),
    );
    const nonPublished = [];
    for (const passage of bundle.passages) {
        if (publishedPassageIds.has(passage.id) || fathersPassageIds.has(passage.id)) continue;
        nonPublished.push({
            kind: "passage",
            id: passage.id,
            strings: [{ type: "id", text: passage.id }],
        });
    }
    for (const interpretation of bundle.interpretations) {
        if (publishedInterpretationIds.has(interpretation.id)) continue;
        const strings = [{ type: "id", text: interpretation.id }];
        const quotationText = interpretation.quotation?.text;
        if (typeof quotationText === "string" && quotationText.length > 0) {
            strings.push({ type: "quotation", text: quotationText });
        }
        const explanation = interpretation.explanation;
        if (typeof explanation === "string" && explanation.length >= 40) {
            strings.push({ type: "explanation", text: explanation });
        }
        nonPublished.push({ kind: "interpretation", id: interpretation.id, strings });
    }
    const publishedMilestoneIds = new Set(adapted.published.councilMilestones.map((milestone) => milestone.id));
    for (const milestone of bundle.milestones) {
        if (publishedMilestoneIds.has(milestone.id)) continue;
        // Milestone titles are public historical names (like author
        // names and passage labels) and appear in other published
        // content; the withheld research is id/summary/primary/citation.
        const strings = [{ type: "id", text: milestone.id }];
        if (typeof milestone.summary === "string" && milestone.summary.length >= 40) {
            strings.push({ type: "explanation", text: milestone.summary });
        }
        const primaryText = milestone.primaryText?.text;
        if (typeof primaryText === "string" && primaryText.length > 0) {
            strings.push({ type: "quotation", text: primaryText });
        }
        if (typeof milestone.citation === "string" && milestone.citation.length >= 40) {
            strings.push({ type: "explanation", text: milestone.citation });
        }
        nonPublished.push({ kind: "milestone", id: milestone.id, strings });
    }
    for (const work of bundle.works) {
        // A work is trusted only when it passes the §10 gate itself —
        // the same rule the adapter applies when it trust-adjusts the
        // title and date. Structurally invalid works are withheld too;
        // the generator already fails the build on those.
        const valid = !validateRecord("work", work).some((entry) => entry.severity === "error");
        if (valid && isPublishable(work, verificationRecordsById)) continue;
        const strings = [];
        if (typeof work.title === "string" && work.title.length > 0) {
            strings.push({ type: "title", text: work.title });
        }
        const date = formatWorkDate(work.dateWritten);
        if (date.status === "verified") {
            strings.push({ type: "date", text: date.label });
        }
        nonPublished.push({ kind: "work", id: work.id, strings });
    }
    return nonPublished;
}

// The post-build publication gate. Re-verifies, independently of the
// generator: the generated file is exactly what the current tree
// produces, and no unpublished title, date, quotation, explanation,
// or id appears in the generated file or in dist/.
//
// Returns `{ failures, warnings }`. A failure fails the build.
// Warnings record the strings that could not be checked by substring
// — a title too generic to match safely, or a string that also
// appears in published content (its presence is explained by the
// published record) — and never clear a failure.
export function checkDoctrineGate({ researchDir, generatedDir, distDir, doctrine, demoFile = null, extraExplainedText = "", distTextCache = null }) {
    const failures = [];
    const warnings = [];
    const generatedPath = path.join(generatedDir, `${doctrine}.json`);
    let generated = null;
    let generatedText = "";
    if (!existsSync(generatedPath)) {
        failures.push(`generated ${doctrine}.json is missing — run the Doctrine content build first.`);
    } else {
        generatedText = readFileSync(generatedPath, "utf8");
        try {
            generated = JSON.parse(generatedText);
        } catch {
            failures.push(`generated ${doctrine}.json is not valid JSON.`);
        }
    }

    // The generated file must be exactly what the current tree
    // produces: any drift — a stale file, a hand edit — fails.
    const bundle = readDoctrineBundle({ researchDir, doctrine });
    const fresh = adaptResearchData(bundle);
    if (generated !== null) {
        if (generated.doctrine !== doctrine) {
            failures.push(
                `generated ${doctrine}.json names doctrine ${JSON.stringify(generated.doctrine)} — expected ${JSON.stringify(doctrine)}.`,
            );
        }
        if (JSON.stringify(generated.published ?? null) !== JSON.stringify(fresh.published)) {
            failures.push(
                `generated ${doctrine}.json does not match the current research tree — run the Doctrine content build first.`,
            );
        }
    }

    const nonPublished = findNonPublishedDoctrineRecords({ researchDir, doctrine });
    const publishedText = JSON.stringify(fresh.published);

    // The demonstration study's text, when a demo file is given: the
    // workspace renders labeled sample data while nothing is
    // publishable, and that sample data ships in the bundle by design.
    // Its passage ids are the same strings as the real passages' ids
    // (the demo stands in for those passages), so an id's presence in
    // dist/ is explained — not a leak — when the demo study contains
    // it. The demo carries no research titles, dates, quotations, or
    // explanations (all null), so this explains ids only in practice.
    // A missing demo file leaves the text empty and the gate strict.
    let demoText = "";
    if (demoFile && existsSync(demoFile)) {
        demoText = readFileSync(demoFile, "utf8");
    }

    // A leak string is checked by substring against `text`. A string
    // whose presence is explained by `explainedText` — the published
    // output, and for dist/ also the demonstration study — is skipped
    // with a warning instead of failing. Ids are skipped only when
    // `allowIdSkip` is set: the generated file holds only published
    // records, so any non-published id there is a real leak and is
    // never skipped; in dist/ an id the demo study contains is
    // explained by the demo. A title too generic to check by
    // substring is skipped the same way — a bare short word matches
    // published prose that merely mentions it.
    // Whether a leak string is explained (or too generic to check)
    // depends only on the explained text, not on the file being
    // scanned — but dist/ holds hundreds of files and the explained
    // text is megabytes, so re-running `explainedText.includes` for
    // every entry in every file made this gate take minutes and
    // pushed CI jobs past their timeout. Classify each entry once
    // per (explainedText, allowIdSkip) pair; the per-file loop below
    // still emits the same warnings and failures in the same order.
    const dispositionCaches = [];
    const dispositionsFor = (explainedText, allowIdSkip) => {
        let cache = dispositionCaches.find(
            (candidate) => candidate.explainedText === explainedText && candidate.allowIdSkip === allowIdSkip,
        );
        if (!cache) {
            const dispositions = new Map();
            for (const record of nonPublished) {
                for (const entry of record.strings) {
                    if (entry.type === "id") {
                        dispositions.set(entry, allowIdSkip && explainedText.includes(entry.text) ? "id-explained" : "check");
                    } else if (entry.type === "title" && (entry.text.length < 10 || !/[\s\-:;,.]/.test(entry.text))) {
                        dispositions.set(entry, "generic");
                    } else {
                        dispositions.set(entry, explainedText.includes(entry.text) ? "explained" : "check");
                    }
                }
            }
            cache = { explainedText, allowIdSkip, dispositions };
            dispositionCaches.push(cache);
        }
        return cache.dispositions;
    };
    const checkText = (label, text, explainedText, allowIdSkip) => {
        const dispositions = dispositionsFor(explainedText, allowIdSkip);
        for (const record of nonPublished) {
            for (const entry of record.strings) {
                const disposition = dispositions.get(entry);
                if (entry.type === "id") {
                    if (disposition === "id-explained") {
                        warnings.push(
                            `non-published ${record.kind} id "${entry.text}" also appears in published content or the demonstration study — the occurrence in ${label} is explained by that source.`,
                        );
                        continue;
                    }
                    if (text.includes(entry.text)) {
                        failures.push(`${label} contains non-published ${record.kind} id "${entry.text}".`);
                    }
                    continue;
                }
                if (disposition === "generic") {
                    warnings.push(
                        `non-published ${record.kind} title "${entry.text}" (id "${record.id}") is too generic to check by substring — the id check still applies.`,
                    );
                    continue;
                }
                if (disposition === "explained") {
                    warnings.push(
                        `non-published ${record.kind} ${entry.type} "${truncate(entry.text)}" (id "${record.id}") also appears in published content or the demonstration study — the id check still applies.`,
                    );
                    continue;
                }
                if (text.includes(entry.text)) {
                    failures.push(
                        `${label} contains non-published ${record.kind} ${entry.type} "${truncate(entry.text)}" (id "${record.id}").`,
                    );
                }
            }
        }
    };

    if (generatedText.length > 0) {
        checkText(`generated ${doctrine}.json`, generatedText, publishedText, false);
    }
    if (distDir && existsSync(distDir)) {
        for (const file of listFilesRecursive(distDir)) {
            let text = distTextCache?.get(file);
            if (text === undefined) {
                try {
                    text = readFileSync(file, "utf8");
                } catch {
                    continue;
                }
                distTextCache?.set(file, text);
            }
            checkText(`dist/${path.relative(distDir, file)}`, text, `${publishedText}\n${demoText}\n${extraExplainedText}`, true);
        }
    }
    return { failures, warnings };
}

// Generate every study doctrine, clearing the output directory
// exactly once so later doctrines never wipe earlier ones.
export function generateAllDoctrineContent({ researchDir, outputDir, doctrines }) {
    if (!Array.isArray(doctrines) || doctrines.length === 0) {
        throw new Error("Doctrine content: doctrines list must be non-empty.");
    }
    return doctrines.map((doctrine, index) =>
        generateDoctrineContent({ researchDir, outputDir, doctrine, clearOutputDir: index === 0 }));
}

// Gate every study doctrine. The demonstration explainer applies
// only to the doctrine whose demo it is (Trinity); other doctrines
// get no demo explainer, so their leak scan stays strict.
export function checkAllDoctrineGates({ researchDir, generatedDir, distDir, doctrines, demoFile = null, demoDoctrine = "trinity" }) {
    const failures = [];
    const warnings = [];
    // Shared authors/works pool: a string published under one
    // doctrine legitimately appears in dist/ for every doctrine's
    // scan. Explain by the union of all generated published output.
    const unionPublishedText = doctrines.map((doctrine) => {
        const file = path.join(generatedDir, `${doctrine}.json`);
        return existsSync(file) ? readFileSync(file, "utf8") : "";
    }).join("\n");
    // Every doctrine scans the same dist/ tree; read each file once
    // and share the texts across the per-doctrine gates.
    const distTextCache = new Map();
    for (const doctrine of doctrines) {
        const result = checkDoctrineGate({
            researchDir, generatedDir, distDir, doctrine,
            demoFile: doctrine === demoDoctrine ? demoFile : null,
            extraExplainedText: unionPublishedText,
            distTextCache,
        });
        failures.push(...result.failures);
        warnings.push(...result.warnings);
    }
    return { failures, warnings };
}
