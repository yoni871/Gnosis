// Launch-v1 publication transition: EXECUTED in the publication
// commit on PR #527 under owner merge/publication approval
// 2026-12-19 9:11 PM CST (approved head e65d7cc6, main/Preview,
// registration disabled). Printed effective date December 19, 2026;
// records carry the actual publication timestamp as effectiveAt
// (2026-12-20T03:11:43.638Z, not backdated). Publication takes
// effect on merge to main; Production promotion and registration
// enablement remain separate approvals. No notice was activated or
// sent (initial publication triggers no material-change notice).
//
// This module only transforms strings/objects in memory; it never
// writes files, sends notices, or enables registration. The
// transforms are retained as the exact record of the executed
// transition and fail closed on the now-published state (see
// launch-v1-publication-transition.test.js and
// docs/LaunchV1PublicationRunbook.md).

const PRINTED_EFFECTIVE_DATE = "December 19, 2026";
const OPERATIVE_CLAUSE =
    "operative only upon authorized publication and any required " +
    "notice/acceptance, regardless of the printed date";
const BANNER =
    `Approved launch-v1 text. Not yet in effect: effective date ` +
    `${PRINTED_EFFECTIVE_DATE}. These policies become ${OPERATIVE_CLAUSE}.`;

function replaceExactlyOnce(source, from, to, label) {
    const first = source.indexOf(from);
    if (first === -1 || source.indexOf(from, first + 1) !== -1) {
        throw new Error(`Publication transition: expected exactly one ${label}`);
    }
    return source.slice(0, first) + to + source.slice(first + from.length);
}

// Transform one unpublished launch-v1 policy page/archive source into
// its published form: banner replaced by a plain effective line,
// noindex removed, operative-upon-publication clause dropped (it is
// satisfied by the authorized publication itself), header comment
// updated. The printed date is retained verbatim.
function publishPolicySource(source, kind) {
    if (!["terms", "privacy"].includes(kind)) {
        throw new Error(`Publication transition: unknown policy kind ${kind}`);
    }
    if (source.includes("[EFFECTIVE DATE]")) {
        throw new Error("Publication transition: effective-date placeholder still present");
    }
    let out = replaceExactlyOnce(
        source,
        `<p className="privacy-updated">${BANNER}</p>`,
        `<p className="privacy-updated">Version launch-v1. Effective ${PRINTED_EFFECTIVE_DATE}.</p>`,
        "not-in-effect banner",
    );
    out = replaceExactlyOnce(
        out,
        `\n                robots="noindex, nofollow" />`,
        " />",
        "noindex robots prop",
    );
    out = replaceExactlyOnce(
        out,
        kind === "terms"
            ? `Version: launch-v1. Effective date: ${PRINTED_EFFECTIVE_DATE} — ${OPERATIVE_CLAUSE}.`
            : `Version launch-v1. Effective date ${PRINTED_EFFECTIVE_DATE} — ${OPERATIVE_CLAUSE}.`,
        kind === "terms"
            ? `Version: launch-v1. Effective date: ${PRINTED_EFFECTIVE_DATE}.`
            : `Version launch-v1. Effective date ${PRINTED_EFFECTIVE_DATE}.`,
        "operative-upon-publication clause",
    );
    out = replaceExactlyOnce(
        out,
        "// Approved launch-v1 text (owner approval 2026-12-19), NOT YET IN EFFECT.\n" +
            `// Printed effective date ${PRINTED_EFFECTIVE_DATE} (owner decision 2026-12-19).\n` +
            "// These policies become operative only upon authorized publication\n" +
            "// and any required notice/acceptance, regardless of the printed\n" +
            "// date. Keep the not-in-effect banner and noindex, and do not\n" +
            "// merge/enable registration, until the owner separately approves\n" +
            "// merge/publication. See docs/LaunchV1PublicationRunbook.md.",
        "// Approved launch-v1 text (owner approval 2026-12-19), published\n" +
            `// under separate owner publication approval. Printed effective\n` +
            `// date ${PRINTED_EFFECTIVE_DATE}; operative upon that authorized\n` +
            "// publication and any required notice/acceptance.",
        "unpublished header comment",
    );
    if (out.includes("Not yet in effect") || out.includes("noindex")) {
        throw new Error("Publication transition: unpublished markers remain after transform");
    }
    return out;
}

// Sitemap fix prepared for publication: /privacy is already listed
// (while still noindex pre-publication) and /terms is missing. At
// publication both pages become indexable and both must be listed;
// the generator is the source of truth and sitemap.xml is regenerated
// from it, never hand-edited.
function publishSitemapGenerator(source) {
    return replaceExactlyOnce(
        source,
        `["/", "/about", "/privacy", "/trace-the-doctrine"`,
        `["/", "/about", "/privacy", "/terms", "/trace-the-doctrine"`,
        "sitemap path list without /terms",
    );
}

// Records transition: launch-v1 draft -> effective. effectiveAt is
// the actual authorized publication timestamp supplied by the
// operator (not backdated to the printed date), and sha256 must be
// recomputed over the published archive sources. Draft records for
// older versions are untouched. Notice activation and registration
// enablement are separate steps and are not done here.
function publishPolicyRecords(manifest, publishedAtIso, archiveSha256ByKind) {
    if (!Number.isFinite(Date.parse(publishedAtIso))) {
        throw new Error("Publication transition: publishedAt must be a valid timestamp");
    }
    let transitioned = 0;
    const records = manifest.records.map((record) => {
        if (record.version !== "launch-v1") return record;
        if (record.status !== "draft" || record.effectiveAt !== null) {
            throw new Error(`Publication transition: launch-v1 ${record.kind} is not an unpublished draft`);
        }
        const sha256 = archiveSha256ByKind?.[record.kind];
        if (!/^[a-f0-9]{64}$/.test(sha256 ?? "")) {
            throw new Error(`Publication transition: missing published archive hash for ${record.kind}`);
        }
        transitioned += 1;
        return { ...record, status: "effective", effectiveAt: publishedAtIso, sha256 };
    });
    if (transitioned !== 2) {
        throw new Error(`Publication transition: expected 2 launch-v1 records, found ${transitioned}`);
    }
    return { ...manifest, records };
}

module.exports = {
    PRINTED_EFFECTIVE_DATE,
    OPERATIVE_CLAUSE,
    BANNER,
    publishPolicySource,
    publishSitemapGenerator,
    publishPolicyRecords,
};
