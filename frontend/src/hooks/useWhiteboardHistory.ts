/**
 * Whiteboard undo/redo history.
 *
 * Snapshot-based: each "committed" canvas change pushes the full
 * serialized board state onto a stack. Undo walks the cursor back and
 * the editor re-hydrates from the saved JSON; redo walks forward
 * again. New changes after an undo prune the redo tail (standard
 * branching semantics — you don't get "undo the redo of an undo").
 *
 * Why snapshots instead of command/inverse pairs:
 *   - The whiteboard already serializes via `serialize()` for the
 *     persist flow, so the work is essentially free per change.
 *   - Every mutation path (manual transforms, sketchy fills, gradients,
 *     applied patterns, frame drags, stylus strokes) ends up firing
 *     `object:added` / `object:modified` / `object:removed` exactly
 *     once at "settle time", which gives us one clean hook for all of
 *     them — no per-operation plumbing.
 *
 * State stack semantics: index 0 is the initial state, the cursor
 * tracks the current state. `canUndo` / `canRedo` map to whether the
 * cursor can move backwards / forwards. The stack is capped so a long
 * session doesn't grow memory unbounded; older entries fall off the
 * bottom and the cursor compensates.
 */

const DEFAULT_MAX = 50;

export class WhiteboardHistory {
  private states: string[] = [];
  private cursor = -1;
  private readonly max: number;
  private suppressed = false;

  constructor(max: number = DEFAULT_MAX) {
    this.max = Math.max(2, max);
  }

  /** Drop all history and seed the stack with a single baseline state.
   *  Call this once the board has finished its initial load — the
   *  baseline is what the user undoes back to. */
  initialize(state: string): void {
    this.states = [state];
    this.cursor = 0;
  }

  /** Push a new state on top of the current cursor, pruning anything
   *  past it (a new change branches off). Deduplicates against the
   *  current top so no-op events don't bloat the stack. */
  snapshot(state: string): void {
    if (this.suppressed) return;
    if (this.cursor >= 0 && this.states[this.cursor] === state) return;
    // Drop anything past the cursor — we're branching forward.
    this.states.length = this.cursor + 1;
    this.states.push(state);
    this.cursor++;
    if (this.states.length > this.max) {
      // Drop the oldest entry; cursor compensates so it still points
      // at the same current state.
      this.states.shift();
      this.cursor--;
    }
  }

  /** Move the cursor back and return the state to apply (or null if
   *  already at the bottom). */
  undo(): string | null {
    if (this.cursor <= 0) return null;
    this.cursor--;
    return this.states[this.cursor];
  }

  /** Move the cursor forward and return the state to apply (or null if
   *  already at the top). */
  redo(): string | null {
    if (this.cursor >= this.states.length - 1) return null;
    this.cursor++;
    return this.states[this.cursor];
  }

  get canUndo(): boolean {
    return this.cursor > 0;
  }
  get canRedo(): boolean {
    return this.cursor < this.states.length - 1;
  }

  /** Run `fn` with snapshots disabled — used to wrap the re-hydration
   *  during undo/redo so we don't record the replay as a new edit. */
  withSuppression<T>(fn: () => T): T {
    const prev = this.suppressed;
    this.suppressed = true;
    try {
      return fn();
    } finally {
      this.suppressed = prev;
    }
  }

  /** Async variant — `await`s `fn` with suppression active across the
   *  awaited boundary. Required because Fabric's `loadFromJSON` is
   *  async, and we need suppression to remain on while it dispatches
   *  the per-object `object:added` events during reload. */
  async withSuppressionAsync<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.suppressed;
    this.suppressed = true;
    try {
      return await fn();
    } finally {
      this.suppressed = prev;
    }
  }
}
