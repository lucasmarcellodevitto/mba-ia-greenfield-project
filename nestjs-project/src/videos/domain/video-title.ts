/**
 * The title sent at upload start, trimmed; otherwise the filename without its
 * last extension, or the whole filename when that would leave it empty.
 */
export function resolveTitle(
  title: string | undefined,
  filename: string,
): string {
  const trimmed = title?.trim();
  if (trimmed) return trimmed;

  const dot = filename.lastIndexOf('.');
  const stem = dot === -1 ? filename : filename.slice(0, dot);
  return stem === '' ? filename : stem;
}
