import { Text } from "./Text";

/** Serialisable so navigation can compare a header without comparing React elements. */
export interface TextMark {
  readonly text: string;
  readonly color: string;
}

/** Colour the given words in order. Keep the original string for accessibility,
 * translations and truncation, including when redaction removed a reference. */
export function markedText(text: string, marks?: ReadonlyArray<TextMark>) {
  if (!marks?.length) return text;
  const pieces = [];
  let offset = 0;
  for (const mark of marks) {
    const at = text.indexOf(mark.text, offset);
    if (at < 0 || mark.text.length === 0) return text;
    pieces.push(
      text.slice(offset, at),
      <Text key={at} style={{ color: mark.color }}>
        {mark.text}
      </Text>,
    );
    offset = at + mark.text.length;
  }
  return [...pieces, text.slice(offset)];
}
