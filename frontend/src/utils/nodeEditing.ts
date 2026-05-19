import { getEditingNodeId, stopEditing } from '@stores/diagramEdit.svelte';
import type { DiagramNodeData } from '@app-types/index';

export function shouldEnterEditing(id: string, editing: boolean, data: DiagramNodeData): { shouldEdit: boolean; label: string } {
  if (getEditingNodeId() === id && !editing) {
    return { shouldEdit: true, label: data.label };
  }
  return { shouldEdit: false, label: '' };
}

export function commitNodeEdit(editing: boolean, editText: string, data: DiagramNodeData, id: string, updateNodeData: (id: string, data: Partial<DiagramNodeData>) => void): boolean {
  if (!editing) return false;
  stopEditing();
  const trimmed = editText.trim();
  if (trimmed && trimmed !== data.label) {
    updateNodeData(id, { label: trimmed });
  }
  return true;
}

export function handleNodeKeydown(e: KeyboardEvent, editing: boolean, commitFn: () => void): void {
  if (!editing) return;
  if (e.key === 'Escape' || e.key === 'Enter') {
    e.preventDefault();
    commitFn();
  }
}