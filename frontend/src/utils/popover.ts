/** Placing a small window beside what opened it. */

/** Height of the part of the window that a phone's keyboard leaves free. */
export function visibleHeight(): number {
  return window.visualViewport?.height ?? window.innerHeight;
}

/** Top left corner for a box next to `anchor`: under it when there is room,
 *  else above it, and always inside the window. */
export function placeBeside(
  anchor: { left: number; top: number; bottom: number },
  box: { width: number; height: number },
  room: { width: number; height: number },
  gap = 6,
): { left: number; top: number } {
  const under = anchor.bottom + gap;
  const top = under + box.height <= room.height - gap ? under : anchor.top - gap - box.height;
  return {
    left: Math.max(gap, Math.min(anchor.left, room.width - box.width - gap)),
    top: Math.max(gap, top),
  };
}

/** Svelte action: put a `position: fixed` box beside `anchor`, and keep it
 *  there while things scroll or change size. */
export function beside(node: HTMLElement, anchor: Element | null): { update: (next: Element | null) => void; destroy: () => void } {
  let current = anchor;
  const place = (): void => {
    const room = { width: window.innerWidth, height: visibleHeight() };
    const at = current?.getBoundingClientRect() ?? { left: room.width / 3, top: room.height / 3, bottom: room.height / 3 };
    const { left, top } = placeBeside(at, { width: node.offsetWidth, height: node.offsetHeight }, room);
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  };
  place();
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
  resized?.observe(node);
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
  return {
    update(next) {
      current = next;
      place();
    },
    destroy() {
      resized?.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    },
  };
}
