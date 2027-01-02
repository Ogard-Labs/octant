const KINDS = {
  "image/png": ["PNG", ".png"],
  "image/jpeg": ["JPEG", ".jpg"],
  "image/webp": ["WebP", ".webp"],
  "image/gif": ["GIF", ".gif"],
} as const;

/**
 * What a person reads when a picture is another kind than its name says. A
 * window takes the kind from the name, and the host reads it from the bytes.
 */
export function misnamedPicture(kind: keyof typeof KINDS): string {
  const [name, ending] = KINDS[kind];
  return `That file is really a ${name}. Give it a name ending in ${ending} and add it again.`;
}
