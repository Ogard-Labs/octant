/**
 * A file's address in the editor: its own key, which names nothing of the file.
 * The TypeScript engine tells markup in code from types by an address' ending
 * alone, and marked every element in a `.tsx` file as a mistake.
 */
export function editorAddress(key: string, path: string): string {
  return path.toLowerCase().endsWith(".tsx") ? `${key}.tsx` : key;
}
