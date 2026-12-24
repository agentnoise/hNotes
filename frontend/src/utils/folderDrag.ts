/**
 * Dragging a folder's tab or line to another place among its neighbours. A line
 * (`data-drop`) shows where it will go.
 */
import { moveFolder } from '@stores/fileActions.svelte';

const TYPE = 'application/x-hnotes-folder';
let dragged: string | null = null;

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Whether what is dragged goes before or after the thing under the pointer. */
export function dropSide(y: number, box: { top: number; height: number }): 'before' | 'after' {
  return y < box.top + box.height / 2 ? 'before' : 'after';
}

/** Svelte action for the row of `folder`; null when the row is no folder. */
export function folderDrag(node: HTMLElement, folder: string | null): { update: (next: string | null) => void; destroy: () => void } {
  let path = folder;
  const allow = (): void => {
    node.draggable = path !== null;
  };
  const clear = (): void => {
    delete node.dataset.drop;
  };
  const fits = (): boolean => path !== null && dragged !== null && dragged !== path && parentOf(dragged) === parentOf(path);

  function start(e: DragEvent): void {
    if (path === null || !e.dataTransfer) return;
    e.stopPropagation();
    dragged = path;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(TYPE, path);
  }
  function over(e: DragEvent): void {
    if (!fits()) return;
    e.preventDefault();
    node.dataset.drop = dropSide(e.clientY, node.getBoundingClientRect());
  }
  function drop(e: DragEvent): void {
    clear();
    if (!fits() || dragged === null || path === null) return;
    e.preventDefault();
    e.stopPropagation();
    moveFolder(dragged, path, dropSide(e.clientY, node.getBoundingClientRect()));
  }
  function end(): void {
    dragged = null;
  }

  const on = { dragstart: start, dragover: over, dragleave: clear, drop, dragend: end } as const;
  for (const [name, run] of Object.entries(on)) node.addEventListener(name, run as EventListener);
  allow();
  return {
    update(next) {
      path = next;
      allow();
    },
    destroy() {
      for (const [name, run] of Object.entries(on)) node.removeEventListener(name, run as EventListener);
      if (dragged === path) dragged = null;
    },
  };
}
