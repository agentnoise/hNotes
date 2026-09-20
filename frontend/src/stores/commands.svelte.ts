/**
 * §65 Command registry + palette state.
 *
 * Mirrors the settings-section registry: features call `registerCommand` once
 * at startup, and the ⌘/ command palette is just a fuzzy list over the
 * registry. `keybinding` is display-only for v1 (the chord is wired in
 * `useKeyboardShortcuts`); `when` hides a command when its predicate is false.
 */

export interface Command {
  /** Unique id (also the de-dupe key on re-register). */
  id: string;
  /** Display label shown in the palette. */
  title: string;
  /** Group label (e.g. "Appearance", "View") shown beside the title. */
  group: string;
  /** Invoked when the command is chosen. */
  run: () => void;
  /** Optional keybinding shown on the row (display only in v1). */
  keybinding?: string;
  /** Optional visibility predicate — command is hidden when it returns false. */
  when?: () => boolean;
}

let registry = $state<Command[]>([]);
let open = $state(false);

/** Register (or replace, by id) a command. */
export function registerCommand(command: Command): void {
  const i = registry.findIndex((c) => c.id === command.id);
  if (i >= 0) {
    registry[i] = command;
  } else {
    registry = [...registry, command];
  }
}

/** Remove a command by id (no-op if absent). Used to clean up a plugin's
 *  commands on unload (§69). */
export function unregisterCommand(id: string): void {
  registry = registry.filter((c) => c.id !== id);
}

/** All currently-visible commands (respecting each `when`). */
export function getCommands(): Command[] {
  return registry.filter((c) => !c.when || c.when());
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Fuzzy-rank visible commands against `query`. Every whitespace-separated term
 * must appear (substring) in the command's "group title" haystack; results are
 * ranked by how directly the full query hits the title.
 */
export function filterCommands(query: string): Command[] {
  const commands = getCommands();
  const q = query.trim().toLowerCase();
  if (!q) return commands;

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: { command: Command; score: number }[] = [];
  for (const command of commands) {
    const title = command.title.toLowerCase();
    const hay = `${command.group.toLowerCase()} ${title}`;
    if (!tokens.every((t) => hay.includes(t))) continue;
    let score: number;
    if (title.startsWith(q)) score = 100;
    else if (title.includes(q)) score = 70;
    else if (new RegExp(`\\b${escapeRegExp(tokens[0])}`).test(title)) score = 50;
    else score = 30;
    scored.push({ command, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.command);
}

export function isPaletteOpen(): boolean {
  return open;
}

export function openCommandPalette(): void {
  open = true;
}

export function closeCommandPalette(): void {
  open = false;
}

export function toggleCommandPalette(): void {
  open = !open;
}

/** Test isolation: clear the registry and close the palette. */
export function resetStore(): void {
  registry = [];
  open = false;
}
