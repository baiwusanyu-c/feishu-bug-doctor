/**
 * Client-side mirror of the Host prompt normalizer. Textareas already submit LF, but the same
 * rule keeps demo fixtures, Mock API and local dirty checks equivalent to real files on disk.
 */
export function normalizeSelfCheckPrompt(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}
