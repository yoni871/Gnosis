import { Component } from "react";

// Keep a failed editor chunk inside the notes pane. Reloading creates a fresh
// browser module map, so a previously rejected dynamic import can be retried.
export default class NotesEditorErrorBoundary extends Component {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    render() {
        if (!this.state.failed) return this.props.children;
        return <div className="flex h-full min-h-0 flex-col items-start justify-center gap-3 px-5 py-4 text-sm text-[var(--text-primary)]" role="alert">
            <p>The note editor couldn’t load. Your reader is still available.</p>
            <button type="button" onClick={this.props.onRetry}
                className="rounded-md border border-[var(--color-brand)] px-4 py-2 font-semibold text-[var(--color-brand)]">
                Retry editor
            </button>
        </div>;
    }
}
