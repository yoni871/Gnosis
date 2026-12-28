import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import NotesEditorArea from "./NotesEditorArea";

vi.mock("./NotesEditor", () => { throw new Error("editor chunk unavailable"); });

afterEach(() => vi.restoreAllMocks());

test("a failed editor chunk stays inside Notes and its retry reloads the document", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const retryEditor = vi.fn();
    const note = { id: 7, updated_at: "2026-10-02T09:00:00" };
    const saved = { title: "My note", content: "Draft text" };
    const notesState = {
        notes: [note], editingNoteId: 7, documents: { 7: { ...saved, saved } },
        deletingNoteId: null, changeDocument: vi.fn(), saveDocument: vi.fn(),
        cancelDocument: vi.fn(), handleDeleteNote: vi.fn(),
    };
    render(<NotesEditorArea notesState={notesState} books={[]} editorRef={{ current: null }} retryEditor={retryEditor} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("The note editor couldn’t load.");
    expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("My note");
    expect(screen.getByText("Drafts stay here when you switch notes.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry editor" }));
    await waitFor(() => expect(retryEditor).toHaveBeenCalledOnce());
});
