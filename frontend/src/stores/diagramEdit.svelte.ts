let editingNodeId = $state<string | null>(null);

export function startEditing(nodeId: string): void {
  editingNodeId = nodeId;
}

export function stopEditing(): void {
  editingNodeId = null;
}

export function getEditingNodeId(): string | null {
  return editingNodeId;
}