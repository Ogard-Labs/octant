// What stands before a path is kept: a web address or a relative path also
// holds "/home/", and there it is no one's folder. A path can follow a short
// flag (-I/Users/…) or an escaped line break. A pattern for a name (/Users/*)
// means everyone's folder, so it stays as written.
const HOME_FOLDER =
  /(^|[^\w.~-]|\s-[A-Za-z]|\\[nrt])(?:\/(?:Users(?!\/Shared\b)|home)\/(?![^/\s]*[*?[{])[^/\s"'`<>:;,|&)\]}]+|[A-Za-z]:\\+Users\\+(?!Public\b|[^\\/\s]*[*?])(?:[^\\/\s"'<>:]+(?: [^\\/\s"'<>:]+)*(?=\\)|[^\\/\s"'<>]+))/g;

/**
 * Text from the computer with a person's home folder written `~`, so a
 * screenshot of a thread does not carry their account name. All other words
 * stay: a call or a file shown without them cannot be told from the next one.
 */
export function shortenHomeFolder(value: string, maxLength = Number.POSITIVE_INFINITY): string {
  const text = value.replace(HOME_FOLDER, "$1~");
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).trimEnd()}…`;
}
