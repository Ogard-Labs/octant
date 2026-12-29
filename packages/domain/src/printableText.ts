/**
 * Text that draws as it reads. A control or direction mark could draw one
 * command and run another, or wipe a line of a terminal, and one that takes no
 * room could hide in a name, so each is written out instead of taking effect.
 * Line breaks and tabs stay.
 */
export function printableText(text: string): string {
  return text.replaceAll("\r\n", "\n").replace(
    // oxlint-disable-next-line no-control-regex -- the marks this function exists to show
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/g,
    (mark) => `\\u${(mark.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );
}
