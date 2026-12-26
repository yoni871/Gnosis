// Council/controversy body panels. They deliberately reuse the
// workspace's existing left/right section classes, so the sectioning
// and independent desktop scrolling stay exactly as they are: primary
// text occupies the Scripture section and the explanation occupies
// the interpretation section.
function milestoneMeta(milestone) {
    return [milestone.date?.label, milestone.type].filter(Boolean).join(" · ");
}

export function DoctrineCouncilPrimaryPanel({ milestone }) {
    if (!milestone) {
        return (
            <section className="doctrine-scripture-panel doctrine-council-panel" aria-label="Council primary text">
                <header className="doctrine-panel-header">
                    <p className="doctrine-panel-eyebrow">Primary Text</p>
                    <h2 className="doctrine-panel-title">Councils &amp; Controversies</h2>
                </header>
                <p className="doctrine-council-empty" role="status">
                    No council or controversy milestones have been published yet.
                </p>
            </section>
        );
    }

    const primaryText = milestone.primaryText;
    return (
        <section
            className="doctrine-scripture-panel doctrine-council-panel"
            aria-label={`Primary text: ${milestone.title}`}
        >
            <header className="doctrine-panel-header">
                <p className="doctrine-panel-eyebrow">{primaryText?.displayMode === "summary-only" ? "Summary" : "Primary Text"}</p>
                <h2 className="doctrine-panel-title">{milestone.title}</h2>
                <p className="doctrine-council-meta">{milestoneMeta(milestone)}</p>
            </header>
            <div className="doctrine-council-body">
                {primaryText ? (
                    <figure className="doctrine-council-primary-text">
                        {primaryText.displayMode === "summary-only" ? (
                            <p className="doctrine-council-summary">
                                <span>Summary — no primary text displayed: </span>
                                {primaryText.summary}
                            </p>
                        ) : (
                            <blockquote>
                                <p>{primaryText.text}</p>
                            </blockquote>
                        )}
                        {primaryText.displayMode === "paraphrase" && primaryText.summary && (
                            <p className="doctrine-council-gloss">
                                <span>Editorial paraphrase: </span>
                                {primaryText.summary}
                            </p>
                        )}
                        {primaryText.gloss && (
                            <p className="doctrine-council-gloss">
                                <span>Editorial gloss: </span>
                                {primaryText.gloss}
                            </p>
                        )}
                        <figcaption>
                            <span>{primaryText.edition}</span>
                            {primaryText.language && <span> · {primaryText.language}</span>}
                            {primaryText.publicDomainBasis && (
                                <span> · Public domain: {primaryText.publicDomainBasis}</span>
                            )}
                        </figcaption>
                    </figure>
                ) : (
                    <p className="doctrine-placeholder" role="status">
                        Primary text pending verification — no version-exact text has been
                        approved for this milestone yet.
                    </p>
                )}
            </div>
        </section>
    );
}

export function DoctrineCouncilExplanationPanel({ milestone }) {
    if (!milestone) {
        return (
            <section className="doctrine-interpretation-panel doctrine-council-panel" aria-label="Council explanation">
                <header className="doctrine-panel-header">
                    <p className="doctrine-panel-eyebrow">Councils &amp; Controversies</p>
                </header>
                <p className="doctrine-council-empty" role="status">
                    Milestones will appear here once research is verified and editorially approved.
                </p>
            </section>
        );
    }

    return (
        <section
            className="doctrine-interpretation-panel doctrine-council-panel"
            aria-label={`Council explanation: ${milestone.title}`}
        >
            <header className="doctrine-panel-header">
                <p className="doctrine-panel-eyebrow">Councils &amp; Controversies</p>
            </header>
            <h2 className="doctrine-interpretation-name">{milestone.title}</h2>
            <p className="doctrine-council-meta">{milestoneMeta(milestone)}</p>
            <div className="doctrine-council-explanation">
                {milestone.explanation ? (
                    <p>{milestone.explanation}</p>
                ) : (
                    <p className="doctrine-placeholder" role="status">
                        Explanation pending verification.
                    </p>
                )}
            </div>
            {milestone.keyPassages?.length > 0 && (
                <div className="doctrine-council-key-passages">
                    <h3>Key passages</h3>
                    <ul>
                        {milestone.keyPassages.map((passage) => (
                            <li key={passage.id}>{passage.label}</li>
                        ))}
                    </ul>
                </div>
            )}
            {milestone.sources?.length > 0 && (
                <div className="doctrine-council-sources">
                    <h3>Sources</h3>
                    <ul>
                        {milestone.sources.map((source) => (
                            <li key={source}>{source}</li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}
