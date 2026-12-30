/** Clamps and trims a string safely to a contract `BoundedText(maxLength)` limit. */
export function clampBoundedText(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  if (maxLength <= 1) return trimmed.slice(0, maxLength).trim();
  const body = trimmed.slice(0, maxLength - 1).trimEnd();
  return body.length > 0 ? `${body}…` : trimmed.slice(0, maxLength).trim();
}

export function optionalBoundedText(
  text: string | undefined,
  maxLength: number,
): string | undefined {
  if (text === undefined) return undefined;
  const clamped = clampBoundedText(text, maxLength);
  return clamped.length > 0 ? clamped : undefined;
}
