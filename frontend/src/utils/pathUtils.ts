// Cross-platform path helpers for the folder-browse / workspace UI.
//
// Paths handed to the frontend are opaque strings produced by the **backend's**
// filesystem: POSIX (`/home/user/notes`) when the backend runs on Linux/macOS,
// Windows (`C:\Users\You\notes`) when it runs on the desktop build on Windows.
// The frontend must never assume a single separator — it derives everything
// from the shape of the path it was given.

/** True when the path looks like a Windows path (drive letter, UNC, or any `\`). */
export function isWindowsPath(path: string): boolean {
  return /^[a-zA-Z]:/.test(path) || path.startsWith('\\\\') || path.includes('\\');
}

/** The native separator for the platform the given path came from. */
export function pathSeparator(path: string): '\\' | '/' {
  return isWindowsPath(path) ? '\\' : '/';
}

/** Join a base directory with a single child segment using the base's separator. */
export function joinPath(base: string, child: string): string {
  const sep = pathSeparator(base);
  return base.endsWith(sep) ? base + child : base + sep + child;
}

/** The final segment of a path (folder or file name), separator-agnostic. */
export function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/** True when the path is absolute on its platform (POSIX `/…`, Windows `C:\…` or UNC `\\…`). */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

/** Break a path into clickable breadcrumb segments (label + cumulative path). */
export function pathBreadcrumbs(path: string): { label: string; path: string }[] {
  if (!path) return [];

  if (isWindowsPath(path)) {
    // First segment is the drive/UNC root (e.g. "C:"); anchor it with a trailing
    // backslash so navigating to it lists the drive root rather than the CWD.
    const sep = '\\';
    const parts = path.split(/[\\/]+/).filter(Boolean);
    const segs: { label: string; path: string }[] = [];
    let accum = '';
    parts.forEach((p, i) => {
      accum = i === 0 ? p + sep : `${accum}${accum.endsWith(sep) ? '' : sep}${p}`;
      segs.push({ label: p, path: accum });
    });
    return segs;
  }

  const parts = path.split('/').filter(Boolean);
  const segs: { label: string; path: string }[] = [{ label: '/', path: '/' }];
  let accum = '';
  for (const p of parts) {
    accum += '/' + p;
    segs.push({ label: p, path: accum });
  }
  return segs;
}
