/**
 * Text that draws as it reads. A control or direction mark could draw one
 * command and run another, or wipe a line of a terminal, so it is written out
 * instead of taking effect. Line breaks and tabs stay.
 */
export function printableText(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(
    // oxlint-disable-next-line no-control-regex -- the marks this function exists to show
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    (mark) => `\\u${(mark.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );
}
