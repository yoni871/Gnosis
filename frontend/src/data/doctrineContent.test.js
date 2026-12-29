// Tests for the Doctrine content pipeline (`scripts/
// doctrine-content-lib.js`): the build-time generator and the
// post-build publication gate.
//
// Every research fixture here is SYNTHETIC — written for testing
// only, clearly labelled as such, and never presented as verified
// historical evidence. The theologians named are historical figures,
// but every quotation, title, date, and citation attached to them in
// these fixtures is invented test data. The tests pin the pipeline's
// honesty rules: only adapter-gated records reach the generated
// study, the generator fails closed on invalid records, and the gate
// catches any unpublished title, date, quotation, explanation, or id
// that reaches the generated file or the built bundle.
//
// The generator and gate run against temporary research trees built
// in this file, never against the real tree and never against the
// real generated directory.
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    checkAllDoctrineGates,
    checkDoctrineGate,
    findNonPublishedDoctrineRecords,
    generateAllDoctrineContent,
    generateDoctrineContent,
} from "../../scripts/doctrine-content-lib.js";

const tempDirs = [];
afterEach(() => {
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
});

function verificationRecord(overrides = {}) {
    return {
        id: "ver-synth-001",
        claimId: "synth-claim",
        claimText: "Synthetic claim text for testing only.",
        claimType: "passage-link",
        sourcesChecked: [{ source: "Synthetic source for testing only.", dateAccessed: "2026-11-25" }],
        checker: "synthetic-checker",
        checkDate: "2026-11-25",
        result: "verified",
        evidenceFound: "Synthetic evidence for testing only.",
        editorialApproval: { approvedBy: "synthetic-editor", date: "2026-11-25", note: null },
        limitations: null,
        notes: null,
        ...overrides,
    };
}

function passageRecord(overrides = {}) {
    return {
        id: "synth-gen-1-26",
        doctrine: "trinity",
        book: "Genesis",
        chapter: 1,
        verseStart: 26,
        verseEnd: 26,
        canonicalOrder: 1,
        status: "editorially-approved",
        evidenceClassification: "direct",
        relationshipToDoctrine: { text: "Synthetic relationship for testing only.", status: "editorially-approved" },
        crossReferences: [],
        interpretiveQuestions: [],
        verificationRecordIds: ["ver-synth-001"],
        notes: null,
        ...overrides,
    };
}

function authorRecord(overrides = {}) {
    return {
        id: "synth-justin",
        displayName: "Synthetic Justin",
        status: "verified",
        bio: null,
        dates: null,
        verificationRecordIds: [],
        notes: null,
        ...overrides,
    };
}

function workRecord(overrides = {}) {
    return {
        id: "synth-first-apology",
        status: "editorially-approved",
        authorIds: ["synth-justin"],
        title: "Synthetic First Apology",
        shortTitle: null,
        edition: null,
        editor: null,
        translator: null,
        originalLanguage: null,
        dateWritten: { certainty: "approximate", earliest: 155, latest: null, note: null },
        disputedAuthorship: false,
        publicationInfo: null,
        locator: null,
        publicDomainStatus: "public-domain",
        verificationRecordIds: ["ver-synth-001"],
        notes: null,
        ...overrides,
    };
}

function interpretationRecord(overrides = {}) {
    return {
        id: "synth-interp-001",
        passageId: "synth-gen-1-26",
        authorId: "synth-justin",
        workId: "synth-first-apology",
        status: "editorially-approved",
        quotation: {
            text: "Synthetic published quotation about the Trinity, uniquely worded for the gate test.",
            language: "English",
            translation: "Synthetic translation",
            edition: "Synthetic edition",
            location: "ch. 1",
            summary: null,
            reproducibilityStatus: "public-domain",
        },
        explanation: "Synthetic published explanation, written for the fixture.",
        historicalContext: null,
        relationshipToDoctrine: null,
        citation: null,
        alternativeReadings: [],
        verificationRecordIds: ["ver-synth-001"],
        notes: null,
        ...overrides,
    };
}

function milestoneRecord(overrides = {}) {
    return {
        id: "synth-council-325",
        title: "Synthetic Council",
        type: "council",
        status: "editorially-approved",
        date: { certainty: "exact", earliest: 325, latest: null, note: null },
        passageIds: ["synth-gen-1-26"],
        authorIds: ["synth-justin"],
        summary: "Synthetic published council explanation, written for the gate test.",
        citation: "Synthetic published council source, written for the gate test.",
        primaryText: {
            displayMode: "quote",
            summary: null,
            text: "Synthetic published primary text for the gate test.",
            edition: "Synthetic Version 1",
            citation: "Synthetic citation",
            publicDomainBasis: "synthetic public domain",
            gloss: null,
            language: "English",
            reproducibilityStatus: "public-domain",
        },
        verificationRecordIds: ["ver-synth-001"],
        notes: null,
        ...overrides,
    };
}

// A tree with one publishable passage/interpretation/work and one
// withheld set: an in-research passage with a verified-but-unapproved
// interpretation, and an in-research work with a title and date that
// must never reach the generated study.
function mixedTree() {
    return {
        passages: [
            passageRecord(),
            passageRecord({
                id: "synth-john-1-1",
                book: "John",
                chapter: 1,
                verseStart: 1,
                verseEnd: 3,
                canonicalOrder: 43,
                status: "in-research",
                verificationRecordIds: ["ver-synth-002"],
            }),
        ],
        authors: [authorRecord()],
        works: [
            workRecord(),
            workRecord({
                id: "synth-unpublished-treatise",
                status: "in-research",
                title: "Synthetic Unpublished Treatise on the Trinity",
                dateWritten: { certainty: "approximate", earliest: 300, latest: null, note: null },
                verificationRecordIds: [],
            }),
        ],
        interpretations: [
            interpretationRecord(),
            interpretationRecord({
                id: "synth-interp-002",
                passageId: "synth-john-1-1",
                workId: "synth-unpublished-treatise",
                status: "verified",
                quotation: {
                    text: "Synthetic unpublished quotation that must never appear in the bundle.",
                    language: "English",
                    translation: "Synthetic translation",
                    edition: "Synthetic edition",
                    location: "ch. 2",
                    summary: null,
                    reproducibilityStatus: "public-domain",
                },
                explanation: "Synthetic unpublished explanation, written for the gate test.",
                verificationRecordIds: ["ver-synth-002"],
            }),
        ],
        milestones: [
            milestoneRecord(),
            milestoneRecord({
                id: "synth-unpublished-council",
                title: "Synthetic Unpublished Council",
                status: "in-research",
                summary: "Synthetic unpublished council explanation that must never appear.",
                citation: "Synthetic unpublished council source that must never appear.",
                primaryText: {
                    displayMode: "quote",
                    summary: null,
                    text: "Synthetic unpublished primary text that must never appear.",
                    edition: "Synthetic Version 1",
            citation: "Synthetic citation",
            publicDomainBasis: "synthetic public domain",
            gloss: null,
                    language: "English",
                    reproducibilityStatus: "public-domain",
                },
                verificationRecordIds: [],
            }),
        ],
        verificationRecords: [
            verificationRecord(),
            verificationRecord({ id: "ver-synth-002", editorialApproval: null }),
        ],
    };
}

function writeTree(tree) {
    const root = mkdtempSync(path.join(tmpdir(), "doctrine-content-"));
    tempDirs.push(root);
    const researchDir = path.join(root, "research", "trace-the-doctrine");
    mkdirSync(path.join(researchDir, "trinity"), { recursive: true });
    mkdirSync(path.join(researchDir, "shared"), { recursive: true });
    writeFileSync(path.join(researchDir, "trinity", "passages.json"), JSON.stringify(tree.passages, null, 2));
    writeFileSync(path.join(researchDir, "trinity", "interpretations.json"), JSON.stringify(tree.interpretations, null, 2));
    writeFileSync(path.join(researchDir, "trinity", "milestones.json"), JSON.stringify(tree.milestones ?? [], null, 2));
    writeFileSync(
        path.join(researchDir, "trinity", "verification-records.json"),
        JSON.stringify(tree.verificationRecords, null, 2),
    );
    writeFileSync(path.join(researchDir, "shared", "authors.json"), JSON.stringify(tree.authors, null, 2));
    writeFileSync(path.join(researchDir, "shared", "works.json"), JSON.stringify(tree.works, null, 2));
    return {
        root,
        researchDir,
        outputDir: path.join(root, "generated", "doctrine"),
        distDir: path.join(root, "dist"),
    };
}

function generatedStudy(outputDir) {
    return JSON.parse(readFileSync(path.join(outputDir, "trinity.json"), "utf8"));
}

describe("doctrine content generator", () => {
    it("writes only the publishable records, with untrusted titles and dates withheld", () => {
        const { researchDir, outputDir } = writeTree(mixedTree());
        const result = generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        expect(result.publishedPassages).toBe(1);
        expect(result.publishedInterpretations).toBe(1);
        expect(result.publishedWorks).toBe(2);
        expect(result.publishedFigures).toBe(1);
        expect(result.publishedCouncilMilestones).toBe(1);

        const study = generatedStudy(outputDir);
        expect(study.doctrine).toBe("trinity");
        expect(study.published.passages.map((passage) => passage.id)).toEqual(["synth-gen-1-26"]);
        expect(study.published.interpretations.map((entry) => entry.id)).toEqual(["synth-interp-001"]);
        expect(study.published.passageInterpretations).toEqual({ "synth-gen-1-26": ["synth-interp-001"] });
        // The trusted work keeps its title and date; the untrusted
        // work is present (its id and figure link are structural) with
        // title null and date pending.
        const trusted = study.published.works.find((work) => work.id === "synth-first-apology");
        expect(trusted.title).toBe("Synthetic First Apology");
        expect(trusted.date.label).toBe("c. AD 155");
        const untrusted = study.published.works.find((work) => work.id === "synth-unpublished-treatise");
        expect(untrusted.title).toBeNull();
        expect(untrusted.date.status).toBe("pending");
        // No withheld string anywhere in the generated file.
        const text = readFileSync(path.join(outputDir, "trinity.json"), "utf8");
        expect(text).not.toContain("Synthetic Unpublished Treatise on the Trinity");
        expect(text).not.toContain("c. AD 300");
        expect(text).not.toContain("Synthetic unpublished quotation that must never appear in the bundle.");
        expect(text).not.toContain("synth-john-1-1");
        expect(text).not.toContain("synth-interp-002");
        expect(study.published.councilMilestones.map((entry) => entry.id)).toEqual(["synth-council-325"]);
        expect(text).not.toContain("Synthetic Unpublished Council");
        expect(text).not.toContain("Synthetic unpublished primary text that must never appear.");
        expect(text).not.toContain("synth-unpublished-council");
    });

    it("writes an empty study when nothing is publishable", () => {
        const tree = mixedTree();
        tree.passages = tree.passages.map((passage) => ({ ...passage, status: "in-research" }));
        tree.interpretations = tree.interpretations.map((entry) => ({ ...entry, status: "in-research" }));
        tree.works = tree.works.map((work) => ({ ...work, status: "in-research" }));
        const { researchDir, outputDir } = writeTree(tree);
        const result = generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        expect(result.publishedPassages).toBe(0);
        expect(result.publishedInterpretations).toBe(0);
        const study = generatedStudy(outputDir);
        expect(study.published.passages).toEqual([]);
        expect(study.published.interpretations).toEqual([]);
        expect(study.published.passageInterpretations).toEqual({});
    });

    it("writes an empty study for an empty tree", () => {
        const { researchDir, outputDir } = writeTree({
            passages: [],
            authors: [],
            works: [],
            interpretations: [],
            milestones: [],
            verificationRecords: [],
        });
        const result = generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        expect(result.publishedPassages).toBe(0);
        expect(existsSync(path.join(outputDir, "trinity.json"))).toBe(true);
    });

    it("fails closed on an invalid record instead of dropping it silently", () => {
        const tree = mixedTree();
        delete tree.passages[0].canonicalOrder;
        const { researchDir, outputDir } = writeTree(tree);
        expect(() => generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" })).toThrow(/validation failed/);
        expect(existsSync(path.join(outputDir, "trinity.json"))).toBe(false);
    });

    it("fails closed when a research file is missing", () => {
        const root = mkdtempSync(path.join(tmpdir(), "doctrine-content-"));
        tempDirs.push(root);
        const researchDir = path.join(root, "research", "trace-the-doctrine");
        mkdirSync(path.join(researchDir, "trinity"), { recursive: true });
        mkdirSync(path.join(researchDir, "shared"), { recursive: true });
        expect(() => generateDoctrineContent({ researchDir, outputDir: path.join(root, "generated"), doctrine: "trinity" })).toThrow(
            /missing research file/,
        );
    });
});

describe("doctrine content gate", () => {
    it("passes on the clean generated study, with or without dist/", () => {
        const { researchDir, outputDir, distDir } = writeTree(mixedTree());
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        expect(checkDoctrineGate({ researchDir, generatedDir: outputDir, doctrine: "trinity" }).failures).toEqual([]);
        mkdirSync(distDir, { recursive: true });
        writeFileSync(
            path.join(distDir, "app.js"),
            "Synthetic published quotation about the Trinity, uniquely worded for the gate test.",
        );
        const { failures } = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity" });
        expect(failures).toEqual([]);
    });

    it("fails when the generated file is missing or stale", () => {
        const { researchDir, outputDir } = writeTree(mixedTree());
        expect(checkDoctrineGate({ researchDir, generatedDir: outputDir, doctrine: "trinity" }).failures.length).toBeGreaterThan(0);
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        expect(checkDoctrineGate({ researchDir, generatedDir: outputDir, doctrine: "trinity" }).failures).toEqual([]);
        // Hand-edit the file to list an unpublished passage: the
        // freshness check and the leak scan must both catch it.
        const study = generatedStudy(outputDir);
        study.published.passages.push({ id: "synth-john-1-1" });
        writeFileSync(path.join(outputDir, "trinity.json"), JSON.stringify(study, null, 2));
        const { failures } = checkDoctrineGate({ researchDir, generatedDir: outputDir, doctrine: "trinity" });
        expect(failures.length).toBeGreaterThan(0);
        expect(failures.join("\n")).toContain("synth-john-1-1");
    });

    it("fails when dist/ contains an unpublished quotation or title", () => {
        const { researchDir, outputDir, distDir } = writeTree(mixedTree());
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        mkdirSync(distDir, { recursive: true });
        writeFileSync(
            path.join(distDir, "app.js"),
            "bundle… Synthetic unpublished quotation that must never appear in the bundle. …end",
        );
        let result = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity" });
        expect(result.failures.length).toBeGreaterThan(0);
        expect(result.failures.join("\n")).toContain("synth-interp-002");

        writeFileSync(path.join(distDir, "app.js"), "bundle… Synthetic Unpublished Treatise on the Trinity …end");
        result = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity" });
        expect(result.failures.length).toBeGreaterThan(0);
        expect(result.failures.join("\n")).toContain("synth-unpublished-treatise");
    });

    it("fails when dist/ contains an unpublished work date label", () => {
        const { researchDir, outputDir, distDir } = writeTree(mixedTree());
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        mkdirSync(distDir, { recursive: true });
        writeFileSync(path.join(distDir, "app.js"), "date: c. AD 300");
        const { failures } = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity" });
        expect(failures.length).toBeGreaterThan(0);
        expect(failures.join("\n")).toContain("synth-unpublished-treatise");
    });

    it("skips a leak string that also appears in published content", () => {
        // The unpublished work carries the same title as the published
        // one: its presence in dist/ is explained by the published
        // record, so the title check is skipped with a warning and
        // the gate still passes on the id check alone.
        const tree = mixedTree();
        tree.works[1].title = "Synthetic First Apology";
        const { researchDir, outputDir, distDir } = writeTree(tree);
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        mkdirSync(distDir, { recursive: true });
        writeFileSync(path.join(distDir, "app.js"), "Synthetic First Apology");
        const { failures, warnings } = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity" });
        expect(failures).toEqual([]);
        expect(warnings.length).toBeGreaterThan(0);
        expect(warnings.join("\n")).toContain("also appears in published content");
    });

    it("treats a demonstration-study id in dist/ as explained, not a leak", () => {
        // The demo study's passage ids are the same strings as the
        // real passages' ids, and the demo ships in the bundle by
        // design — so a non-published passage id that the demo
        // contains must not fail the dist/ scan. Without the demo
        // file the same dist/ content fails, proving the skip is
        // what saves it.
        const { root, researchDir, outputDir, distDir } = writeTree(mixedTree());
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        const demoFile = path.join(root, "demo-study.js");
        writeFileSync(demoFile, 'export const passages = [{ id: "synth-john-1-1" }];\n');
        mkdirSync(distDir, { recursive: true });
        writeFileSync(path.join(distDir, "app.js"), "bundle… synth-john-1-1 …end");
        const explained = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity", demoFile });
        expect(explained.failures).toEqual([]);
        expect(explained.warnings.join("\n")).toContain("demonstration study");
        const strict = checkDoctrineGate({ researchDir, generatedDir: outputDir, distDir, doctrine: "trinity" });
        expect(strict.failures.length).toBeGreaterThan(0);
        expect(strict.failures.join("\n")).toContain("synth-john-1-1");
    });

    it("keeps the generated-file check strict even with a demo file", () => {
        // The demo carve-out applies to dist/ only: a non-published
        // id in the generated file itself is always a real leak.
        const { root, researchDir, outputDir } = writeTree(mixedTree());
        generateDoctrineContent({ researchDir, outputDir, doctrine: "trinity" });
        const demoFile = path.join(root, "demo-study.js");
        writeFileSync(demoFile, 'export const passages = [{ id: "synth-john-1-1" }];\n');
        const study = generatedStudy(outputDir);
        study.published.passages.push({ id: "synth-john-1-1" });
        writeFileSync(path.join(outputDir, "trinity.json"), JSON.stringify(study, null, 2));
        const { failures } = checkDoctrineGate({ researchDir, generatedDir: outputDir, doctrine: "trinity", demoFile });
        expect(failures.length).toBeGreaterThan(0);
        expect(failures.join("\n")).toContain("synth-john-1-1");
    });
});

describe("doctrine non-published records", () => {
    it("lists the withheld records with their leak strings", () => {
        const { researchDir } = writeTree(mixedTree());
        const nonPublished = findNonPublishedDoctrineRecords({ researchDir, doctrine: "trinity" });
        const byId = new Map(nonPublished.map((record) => [record.id, record]));
        expect(byId.get("synth-john-1-1").kind).toBe("passage");
        expect(byId.get("synth-john-1-1").strings).toEqual([{ type: "id", text: "synth-john-1-1" }]);
        const interp = byId.get("synth-interp-002");
        expect(interp.kind).toBe("interpretation");
        expect(interp.strings.map((entry) => entry.type)).toEqual(["id", "quotation", "explanation"]);
        const work = byId.get("synth-unpublished-treatise");
        expect(work.kind).toBe("work");
        expect(work.strings).toEqual([
            { type: "title", text: "Synthetic Unpublished Treatise on the Trinity" },
            { type: "date", text: "c. AD 300" },
        ]);
        // The publishable records are not listed.
        expect(byId.has("synth-gen-1-26")).toBe(false);
        expect(byId.has("synth-interp-001")).toBe(false);
        expect(byId.has("synth-first-apology")).toBe(false);
        expect(byId.get("synth-unpublished-council").kind).toBe("milestone");
        expect(byId.has("synth-council-325")).toBe(false);
    });
});

describe("doctrine content multi-doctrine pipeline", () => {
    it("generateAll clears once and keeps all doctrines (wipe regression)", () => {
        const { researchDir, outputDir } = writeTree(mixedTree());
        // Second doctrine tree: empty records (salvation scaffold shape).
        mkdirSync(path.join(researchDir, "salvation"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "salvation", `${name}.json`), "[]");
        }
        // Third doctrine tree: empty records (christology scaffold shape).
        mkdirSync(path.join(researchDir, "christology"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "christology", `${name}.json`), "[]");
        }
        // Fourth doctrine tree: empty records (ecclesiology scaffold shape).
        mkdirSync(path.join(researchDir, "ecclesiology"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "ecclesiology", `${name}.json`), "[]");
        }
        // Fifth doctrine tree: empty records (pneumatology scaffold shape).
        mkdirSync(path.join(researchDir, "pneumatology"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "pneumatology", `${name}.json`), "[]");
        }
        // Sixth doctrine tree: empty records (eschatology scaffold shape).
        mkdirSync(path.join(researchDir, "eschatology"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "eschatology", `${name}.json`), "[]");
        }
        // Seventh doctrine tree: empty records (scripture scaffold shape).
        mkdirSync(path.join(researchDir, "scripture"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "scripture", `${name}.json`), "[]");
        }
        // Eighth doctrine tree: empty records (angels scaffold shape).
        mkdirSync(path.join(researchDir, "angels"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "angels", `${name}.json`), "[]");
        }
        // Ninth doctrine tree: empty records (prayer-worship scaffold shape).
        mkdirSync(path.join(researchDir, "prayer-worship"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "prayer-worship", `${name}.json`), "[]");
        }
        // Tenth doctrine tree: empty records (god scaffold shape).
        mkdirSync(path.join(researchDir, "god"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "god", `${name}.json`), "[]");
        }
        // Eleventh doctrine tree: empty records (imago-dei scaffold shape).
        mkdirSync(path.join(researchDir, "imago-dei"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "imago-dei", `${name}.json`), "[]");
        }
        // Twelfth doctrine tree: empty records (law-covenants scaffold shape).
        mkdirSync(path.join(researchDir, "law-covenants"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "law-covenants", `${name}.json`), "[]");
        }
        // Thirteenth doctrine tree: empty records (sin scaffold shape).
        mkdirSync(path.join(researchDir, "sin"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "sin", `${name}.json`), "[]");
        }
        // Fourteenth doctrine tree: empty records (creation scaffold shape).
        mkdirSync(path.join(researchDir, "creation"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "creation", `${name}.json`), "[]");
        }
        // Fifteenth doctrine tree: empty records (atonement scaffold shape).
        mkdirSync(path.join(researchDir, "atonement"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "atonement", `${name}.json`), "[]");
        }
        // Sixteenth doctrine tree: empty records (mission scaffold shape).
        mkdirSync(path.join(researchDir, "mission"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "mission", `${name}.json`), "[]");
        }
        // Seventeenth doctrine tree: empty records (humanity scaffold shape).
        mkdirSync(path.join(researchDir, "humanity"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "humanity", `${name}.json`), "[]");
        }
        // Eighteenth doctrine tree: empty records (providence scaffold shape).
        mkdirSync(path.join(researchDir, "providence"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "providence", `${name}.json`), "[]");
        }
        // Nineteenth doctrine tree: empty records (kingdom scaffold shape).
        mkdirSync(path.join(researchDir, "kingdom"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "kingdom", `${name}.json`), "[]");
        }
        // Twentieth doctrine tree: empty records (ethics scaffold shape).
        mkdirSync(path.join(researchDir, "ethics"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "ethics", `${name}.json`), "[]");
        }
        // Twenty-first doctrine tree: empty records (resurrection scaffold shape).
        mkdirSync(path.join(researchDir, "resurrection"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "resurrection", `${name}.json`), "[]");
        }
        // Twenty-second doctrine tree: empty records (sabbath scaffold shape).
        mkdirSync(path.join(researchDir, "sabbath"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "sabbath", `${name}.json`), "[]");
        }
        // Twenty-third doctrine tree: empty records (marriage-family scaffold shape).
        mkdirSync(path.join(researchDir, "marriage-family"), { recursive: true });
        for (const name of ["passages", "interpretations", "milestones", "verification-records"]) {
            writeFileSync(path.join(researchDir, "marriage-family", `${name}.json`), "[]");
        }
        const results = generateAllDoctrineContent({
            researchDir, outputDir, doctrines: ["trinity", "salvation", "christology", "ecclesiology", "pneumatology", "eschatology", "scripture", "angels", "prayer-worship", "god", "imago-dei", "law-covenants", "sin", "creation", "atonement", "mission", "humanity", "providence", "kingdom", "ethics", "resurrection", "sabbath", "marriage-family"],
        });
        expect(results.map((r) => r.doctrine)).toEqual(["trinity", "salvation", "christology", "ecclesiology", "pneumatology", "eschatology", "scripture", "angels", "prayer-worship", "god", "imago-dei", "law-covenants", "sin", "creation", "atonement", "mission", "humanity", "providence", "kingdom", "ethics", "resurrection", "sabbath", "marriage-family"]);
        expect(existsSync(path.join(outputDir, "trinity.json"))).toBe(true);
        expect(existsSync(path.join(outputDir, "salvation.json"))).toBe(true);
        expect(existsSync(path.join(outputDir, "christology.json"))).toBe(true);
        const christology = JSON.parse(readFileSync(path.join(outputDir, "christology.json"), "utf8"));
        expect(christology.doctrine).toBe("christology");
        expect(christology.published.passages).toEqual([]);
        const salvation = JSON.parse(readFileSync(path.join(outputDir, "salvation.json"), "utf8"));
        expect(salvation.doctrine).toBe("salvation");
        expect(salvation.published.passages).toEqual([]);
        // Trinity output unchanged by the second doctrine's generation.
        expect(generatedStudy(outputDir).published.passages.map((p) => p.id)).toEqual(["synth-gen-1-26"]);
        expect(existsSync(path.join(outputDir, "ecclesiology.json"))).toBe(true);
        const ecclesiology = JSON.parse(readFileSync(path.join(outputDir, "ecclesiology.json"), "utf8"));
        expect(ecclesiology.doctrine).toBe("ecclesiology");
        expect(ecclesiology.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "pneumatology.json"))).toBe(true);
        const pneumatology = JSON.parse(readFileSync(path.join(outputDir, "pneumatology.json"), "utf8"));
        expect(pneumatology.doctrine).toBe("pneumatology");
        expect(pneumatology.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "eschatology.json"))).toBe(true);
        const eschatology = JSON.parse(readFileSync(path.join(outputDir, "eschatology.json"), "utf8"));
        expect(eschatology.doctrine).toBe("eschatology");
        expect(eschatology.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "scripture.json"))).toBe(true);
        const scripture = JSON.parse(readFileSync(path.join(outputDir, "scripture.json"), "utf8"));
        expect(scripture.doctrine).toBe("scripture");
        expect(scripture.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "angels.json"))).toBe(true);
        const angels = JSON.parse(readFileSync(path.join(outputDir, "angels.json"), "utf8"));
        expect(angels.doctrine).toBe("angels");
        expect(angels.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "prayer-worship.json"))).toBe(true);
        const prayerWorship = JSON.parse(readFileSync(path.join(outputDir, "prayer-worship.json"), "utf8"));
        expect(prayerWorship.doctrine).toBe("prayer-worship");
        expect(prayerWorship.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "god.json"))).toBe(true);
        const god = JSON.parse(readFileSync(path.join(outputDir, "god.json"), "utf8"));
        expect(god.doctrine).toBe("god");
        expect(god.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "imago-dei.json"))).toBe(true);
        const imagoDei = JSON.parse(readFileSync(path.join(outputDir, "imago-dei.json"), "utf8"));
        expect(imagoDei.doctrine).toBe("imago-dei");
        expect(imagoDei.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "law-covenants.json"))).toBe(true);
        const lawCovenants = JSON.parse(readFileSync(path.join(outputDir, "law-covenants.json"), "utf8"));
        expect(lawCovenants.doctrine).toBe("law-covenants");
        expect(lawCovenants.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "sin.json"))).toBe(true);
        const sin = JSON.parse(readFileSync(path.join(outputDir, "sin.json"), "utf8"));
        expect(sin.doctrine).toBe("sin");
        expect(sin.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "creation.json"))).toBe(true);
        const creation = JSON.parse(readFileSync(path.join(outputDir, "creation.json"), "utf8"));
        expect(creation.doctrine).toBe("creation");
        expect(creation.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "atonement.json"))).toBe(true);
        const atonement = JSON.parse(readFileSync(path.join(outputDir, "atonement.json"), "utf8"));
        expect(atonement.doctrine).toBe("atonement");
        expect(atonement.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "mission.json"))).toBe(true);
        const mission = JSON.parse(readFileSync(path.join(outputDir, "mission.json"), "utf8"));
        expect(mission.doctrine).toBe("mission");
        expect(mission.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "humanity.json"))).toBe(true);
        const humanity = JSON.parse(readFileSync(path.join(outputDir, "humanity.json"), "utf8"));
        expect(humanity.doctrine).toBe("humanity");
        expect(humanity.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "providence.json"))).toBe(true);
        const providence = JSON.parse(readFileSync(path.join(outputDir, "providence.json"), "utf8"));
        expect(providence.doctrine).toBe("providence");
        expect(providence.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "kingdom.json"))).toBe(true);
        const kingdom = JSON.parse(readFileSync(path.join(outputDir, "kingdom.json"), "utf8"));
        expect(kingdom.doctrine).toBe("kingdom");
        expect(kingdom.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "ethics.json"))).toBe(true);
        const ethics = JSON.parse(readFileSync(path.join(outputDir, "ethics.json"), "utf8"));
        expect(ethics.doctrine).toBe("ethics");
        expect(ethics.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "resurrection.json"))).toBe(true);
        const resurrection = JSON.parse(readFileSync(path.join(outputDir, "resurrection.json"), "utf8"));
        expect(resurrection.doctrine).toBe("resurrection");
        expect(resurrection.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "sabbath.json"))).toBe(true);
        const sabbath = JSON.parse(readFileSync(path.join(outputDir, "sabbath.json"), "utf8"));
        expect(sabbath.doctrine).toBe("sabbath");
        expect(sabbath.published.passages).toEqual([]);
        expect(existsSync(path.join(outputDir, "marriage-family.json"))).toBe(true);
        const marriageFamily = JSON.parse(readFileSync(path.join(outputDir, "marriage-family.json"), "utf8"));
        expect(marriageFamily.doctrine).toBe("marriage-family");
        expect(marriageFamily.published.passages).toEqual([]);
        const gate = checkAllDoctrineGates({
            researchDir, generatedDir: outputDir, doctrines: ["trinity", "salvation", "christology", "ecclesiology", "pneumatology", "eschatology", "scripture", "angels", "prayer-worship", "god", "imago-dei", "law-covenants", "sin", "creation", "atonement", "mission", "humanity", "providence", "kingdom", "ethics", "resurrection", "sabbath", "marriage-family"],
        });
        expect(gate.failures).toEqual([]);
    });

    it("generateAll rejects an empty doctrine list", () => {
        expect(() => generateAllDoctrineContent({ researchDir: "/nope", outputDir: "/nope", doctrines: [] }))
            .toThrow(/non-empty/);
    });
});
