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
