/**
 * Format a byte count into a human-readable file size string.
 * Returns "—" for null/undefined/zero values.
 */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || bytes === 0) return '—';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }

  // Show decimals only when needed (e.g. "1.5 KB" but "512 B")
  const formatted = unitIndex === 0 ? value.toString() : value.toFixed(1);
  return `${formatted} ${units[unitIndex]}`;
}

/**
 * Format a Unix epoch (seconds) into a relative time string.
 * Returns "—" for null/undefined values.
 */
export function formatRelativeTime(epoch: number | null | undefined): string {
  if (epoch == null) return '—';

  const now = Date.now() / 1000;
  const diff = now - epoch;

  if (diff < 0) return 'just now';

  const seconds = Math.floor(diff);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);

  if (seconds < 60) return 'just now';
  if (minutes === 1) return '1 min ago';
  if (minutes < 60) return `${minutes} min ago`;
  if (hours === 1) return '1 hour ago';
  if (hours < 24) return `${hours} hours ago`;
  if (days === 1) return '1 day ago';
  if (days < 7) return `${days} days ago`;
  // 7-29 days: show weeks
  const weeks = Math.floor(days / 7);
  if (weeks === 1) return '1 week ago';
  if (days < 30) return `${weeks} weeks ago`;
  // 30+ days: show months and years
  if (months === 1) return '1 month ago';
  if (months < 12) return `${months} months ago`;
  if (years === 1) return '1 year ago';
  return `${years} years ago`;
}

/** When something changed, in as few letters as a list has room for: "today",
 *  "yesterday", a weekday in the last week, then the date. */
export function formatShortDate(epoch: number | null | undefined, now: Date = new Date()): string {
  if (epoch == null) return '';
  const date = new Date(epoch * 1000);
  const day = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
  const ago = day(now) - day(date);
  if (ago <= 0) return 'today';
  if (ago === 1) return 'yesterday';
  if (ago < 7) return date.toLocaleDateString(undefined, { weekday: 'short' });
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' });
}

/**
 * Format an ISO 8601 timestamp into a relative time string.
 * Returns the original string on parse failure; returns "—" for null/undefined.
 */
export function formatRelativeTimeISO(iso: string | null | undefined): string {
  if (iso == null) return '—';
  try {
    const epoch = new Date(iso).getTime() / 1000;
    if (Number.isNaN(epoch)) return iso;
    return formatRelativeTime(epoch);
  } catch {
    return iso;
  }
}

/**
 * Render a Date into a daily-note name using a token-based format string.
 *
 * Tokens (case-sensitive):
 *  - `YYYY` — 4-digit year
 *  - `MM`   — 2-digit month (01-12)
 *  - `DD`   — 2-digit day of month (01-31)
 *  - `HH`   — 2-digit hour (00-23)
 *  - `mm`   — 2-digit minute (00-59)
 *
 * All other characters pass through verbatim, including `/` which produces
 * folder separators (e.g. `YYYY/MM/DD` → `2026/06/18`). Unknown letter
 * sequences also pass through unchanged.
 *
 * No date-library dependency — uses the same `padStart(2, '0')` precedent
 * as `siyuanDb.ts`. Deterministic and locale-independent.
 */
export function formatDailyNoteName(format: string, d: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return format
    .replace(/YYYY/g, String(d.getFullYear()))
    .replace(/MM/g, pad(d.getMonth() + 1))
    .replace(/DD/g, pad(d.getDate()))
    .replace(/HH/g, pad(d.getHours()))
    .replace(/mm/g, pad(d.getMinutes()));
}
