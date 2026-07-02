/**
 * Tracks the current note editor's selected text, so components outside the
 * editor (e.g. the AI chat panel's prompt buttons) can use "the selection, or
 * the whole note" as context. Updated by the editor on selection change and
 * cleared when the editor unmounts.
 */
let selectionText = $state('');

/** The currently selected text in the note editor, or '' when nothing is selected. */
export function getEditorSelectionText(): string {
  return selectionText;
}

export function setEditorSelectionText(text: string): void {
  selectionText = text;
}

export function clearEditorSelectionText(): void {
  selectionText = '';
}
