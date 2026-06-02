/**
 * useResize — generic horizontal drag-to-resize logic.
 *
 * Replaces the two duplicated `startResize` / `startChatResize` handlers
 * that previously lived in App.svelte.
 *
 * The "is the user currently dragging?" boolean lives in a Svelte $state
 * inside the calling component (because Svelte 5 runes can't host
 * state in plain functions or in `.ts` modules without a `.svelte.ts`
 * file that's compiled by the Svelte plugin). This function takes the
 * state setter as a parameter and returns:
 *   - `isResizing`: a getter returning the current value
 *   - `startResize`: an `onmousedown` handler to attach to the resize handle
 *
 * The caller wires the getter to a `$derived` or to the state directly:
 *
 *   ```ts
 *   let isResizing = $state(false);
 *   const sidebar = useResize({
 *     direction: 1,
 *     getWidth: getSidebarWidth,
 *     setWidth: setSidebarWidth,
 *     setResizing: (v) => { isResizing = v; },
 *   });
 *
 *   <div
 *     class="resize-handle"
 *     class:active={isResizing}
 *     onmousedown={sidebar.startResize}
 *   />
 *   ```
 */

export interface ResizeOptions {
  /** +1 = handle on the right edge, -1 = handle on the left edge. */
  direction: 1 | -1;
  /** Read the current width in pixels. */
  getWidth: () => number;
  /** Write the new width in pixels (clamping is the caller's responsibility). */
  setWidth: (width: number) => void;
  /**
   * Update the local "is dragging" flag. Called once on mousedown (true)
   * and once on mouseup (false). The caller wires this to their
   * component's `$state` so the flag drives the `class:active` styling.
   */
  setResizing: (value: boolean) => void;
}

export interface ResizeHandle {
  /** Attach to the resize handle element's `onmousedown` event. */
  startResize: (event: MouseEvent) => void;
}

export function useResize(options: ResizeOptions): ResizeHandle {
  return {
    startResize: (event: MouseEvent): void => {
      event.preventDefault();
      options.setResizing(true);
      const startX = event.clientX;
      const startWidth = options.getWidth();

      const onMouseMove = (e: MouseEvent): void => {
        const delta = (e.clientX - startX) * options.direction;
        options.setWidth(startWidth + delta);
      };

      const onMouseUp = (): void => {
        options.setResizing(false);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
  };
}
