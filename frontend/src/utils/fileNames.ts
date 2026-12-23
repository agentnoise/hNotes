/** A file name's extension with its dot, as written ('.PDF'); '' without one. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
}

/** `name` without `ext` at its end (any case); unchanged when it isn't there. */
export function stripExtension(name: string, ext: string): string {
  return ext && name.length > ext.length && name.toLowerCase().endsWith(ext.toLowerCase())
    ? name.slice(0, -ext.length)
    : name;
}
