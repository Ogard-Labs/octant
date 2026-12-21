/**
 * The bounded reader every Office import shares. An Office file is a ZIP of
 * XML parts; an import is untrusted, so the reader caps the file's size, the
 * number of parts, the bytes they inflate to, and each part's compression
 * ratio, refuses a DOCTYPE or entity declaration, and refuses a relationship
 * that points outside the file, other than a hyperlink, before anything is
 * read from it. It follows no reference and fetches nothing.
 *
 * Every reading of a part goes through one tag scanner that finds each `<`
 * and `>` with indexOf and never returns to text it has read, and an
 * attribute reader that reads a tag once: a part costs what its length costs,
 * however its tags are nested, repeated, or left open. Why: the import runs
 * on the host's own thread, and a pattern that scans to the end of a part
 * from every unclosed tag would hold it for minutes on a crafted file.
 */

/**
 * Inflates a raw deflate stream, stopping at `maxOutputBytes`; the host
 * supplies it. `too-large`: the stream unpacks past the bound. `unreadable`:
 * the stream is not deflate.
 */
export type OoxmlInflateRaw = (
  compressed: Uint8Array,
  maxOutputBytes: number,
) =>
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "too-large" | "unreadable" };

export interface OoxmlArchiveLimits {
  /** What the file is called in a refusal: "Word document" or "PowerPoint file". */
  readonly label: string;
  readonly maxBytes: number;
  readonly maxInflatedBytes: number;
  readonly maxEntries: number;
  /** The largest inflated-to-compressed ratio a part above 64 KiB may have. */
  readonly maxRatio: number;
  /** The most any one part may hold unpacked, stored or deflated. */
  readonly maxPartBytes: number;
}

/** Why an Office file was refused, for the person's message and the result's reason. */
export type OoxmlArchiveRefusal = "too-large" | "unreadable" | "external-reference" | "unsafe-xml";

export type OoxmlArchive =
  | {
      readonly ok: true;
      /** Every XML part, by its path in the archive without a leading slash. */
      readonly xml: ReadonlyMap<string, string>;
    }
  | { readonly ok: false; readonly reason: OoxmlArchiveRefusal; readonly message: string };

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly data: Uint8Array;
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

type ZipEntries =
  | { readonly ok: true; readonly entries: ReadonlyArray<ZipEntry> }
  | Extract<OoxmlArchive, { readonly ok: false }>;

function zipRefusal(
  reason: OoxmlArchiveRefusal,
  message: string,
): Extract<OoxmlArchive, { readonly ok: false }> {
  return { ok: false, reason, message };
}

function zipEntries(bytes: Uint8Array, limits: OoxmlArchiveLimits): ZipEntries {
  let end = -1;
  for (let pos = bytes.length - 22; pos >= Math.max(0, bytes.length - 65_557); pos -= 1) {
    if (readU32(bytes, pos) === 0x06054b50) {
      end = pos;
      break;
    }
  }
  const unreadable = zipRefusal("unreadable", `This ${limits.label} could not be read.`);
  if (end < 0) return unreadable;
  const count = readU16(bytes, end + 10);
  if (count > limits.maxEntries) {
    return zipRefusal(
      "too-large",
      `This ${limits.label} has more than ${String(limits.maxEntries)} parts, the most Octant reads.`,
    );
  }
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let cursor = readU32(bytes, end + 16);
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || readU32(bytes, cursor) !== 0x02014b50) return unreadable;
    const method = readU16(bytes, cursor + 10);
    const size = readU32(bytes, cursor + 20);
    const nameLength = readU16(bytes, cursor + 28);
    const local = readU32(bytes, cursor + 42);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + readU16(bytes, cursor + 30) + readU16(bytes, cursor + 32);
    if (local + 30 > bytes.length || readU32(bytes, local) !== 0x04034b50) return unreadable;
    const start = local + 30 + readU16(bytes, local + 26) + readU16(bytes, local + 28);
    if (start + size > bytes.length) return unreadable;
    entries.push({
      name: name.replace(/^\/+/, ""),
      method,
      data: bytes.subarray(start, start + size),
    });
  }
  return { ok: true, entries };
}

/** A relationship part's targets that leave the file, other than hyperlinks. */
function externalReference(rels: string): boolean {
  for (const tag of ooxmlTags(rels)) {
    if (tag.name !== "Relationship" || tag.kind === "close") continue;
    const text = rels.slice(tag.start, tag.end);
    if (ooxmlAttribute(text, "TargetMode") !== "External") continue;
    if (ooxmlAttribute(text, "Type")?.endsWith("/hyperlink") === true) continue;
    return true;
  }
  return false;
}

/**
 * Reads an Office file's XML parts within `limits`. Media parts are counted
 * against the inflated bound but not kept: an import reads text, never pictures.
 */
export function readOoxmlArchive(
  bytes: Uint8Array,
  limits: OoxmlArchiveLimits,
  inflateRaw: OoxmlInflateRaw | undefined,
): OoxmlArchive {
  if (bytes.byteLength > limits.maxBytes) {
    return zipRefusal(
      "too-large",
      `This ${limits.label} is larger than ${String(Math.round(limits.maxBytes / 1024 / 1024))} MB, the most Octant imports.`,
    );
  }
  const zip = zipEntries(bytes, limits);
  if (!zip.ok) return zip;
  const decoder = new TextDecoder();
  const xml = new Map<string, string>();
  let inflated = 0;
  const tooLarge = zipRefusal(
    "too-large",
    `This ${limits.label} unpacks to more than ${String(Math.round(limits.maxInflatedBytes / 1024 / 1024))} MB, the most Octant reads.`,
  );
  const partTooLarge = zipRefusal(
    "too-large",
    `This ${limits.label} has a part that unpacks to more than ${String(Math.round(limits.maxPartBytes / 1024 / 1024))} MB, the most Octant reads.`,
  );
  for (const entry of zip.entries) {
    if (entry.name.endsWith("/")) continue;
    const textPart = entry.name.endsWith(".xml") || entry.name.endsWith(".rels");
    let raw: Uint8Array;
    if (entry.method === 0) {
      // A stored part is its own size: the ratio check below never reaches
      // it, so the part bound does.
      if (entry.data.byteLength > limits.maxPartBytes) return partTooLarge;
      raw = entry.data;
    } else if (entry.method === 8) {
      const remaining = limits.maxInflatedBytes - inflated;
      if (remaining <= 0) return tooLarge;
      if (inflateRaw === undefined) {
        return zipRefusal("unreadable", `This ${limits.label} could not be read here.`);
      }
      const bound = Math.min(remaining, limits.maxPartBytes);
      const unpacked = inflateRaw(entry.data, bound);
      if (!unpacked.ok) {
        if (unpacked.reason !== "too-large") {
          return zipRefusal("unreadable", `This ${limits.label} could not be read.`);
        }
        return bound < remaining ? partTooLarge : tooLarge;
      }
      raw = unpacked.bytes;
    } else {
      return zipRefusal("unreadable", `This ${limits.label} could not be read.`);
    }
    inflated += raw.byteLength;
    if (inflated > limits.maxInflatedBytes) return tooLarge;
    const ratio = entry.data.byteLength === 0 ? 1 : raw.byteLength / entry.data.byteLength;
    if (ratio > limits.maxRatio && raw.byteLength > 64 * 1024) return tooLarge;
    if (!textPart) continue;
    const text = decoder.decode(raw);
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text)) {
      return zipRefusal("unsafe-xml", `This ${limits.label} declares XML Octant does not read.`);
    }
    if (entry.name.endsWith(".rels") && externalReference(text)) {
      return zipRefusal(
        "external-reference",
        `This ${limits.label} draws on files outside it, which Octant does not follow.`,
      );
    }
    xml.set(entry.name, text);
  }
  return { ok: true, xml };
}

/**
 * A character a numeric reference names, when XML allows it: a tab, a line
 * break, or a character outside the surrogates, U+FFFE, and U+FFFF, up to
 * U+10FFFF. Anything else reads as U+FFFD, the replacement character, rather
 * than throwing.
 */
function referencedCharacter(code: number): string {
  const allowed =
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff);
  return allowed ? String.fromCodePoint(code) : "\uFFFD";
}

/** The text of an XML text node or attribute, with the five entities and numeric references read. */
export function ooxmlText(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_all, entity: string) => {
    if (entity.startsWith("#x")) return referencedCharacter(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return referencedCharacter(Number.parseInt(entity.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[entity] ?? "";
  });
}

/** One tag of an XML part, as the scanner reads it. */
export interface OoxmlTag {
  /** Its name with its prefix, such as `w:p`. */
  readonly name: string;
  /** `open` for `<w:p>`, `close` for `</w:p>`, and `empty` for `<w:br/>`. */
  readonly kind: "open" | "close" | "empty";
  /** Where its `<` sits. */
  readonly start: number;
  /** Just past its `>`. */
  readonly end: number;
}

function isXmlSpace(code: number): boolean {
  return code === 0x20 || code === 0x9 || code === 0xa || code === 0xd;
}

/**
 * Every tag of `xml`, in order, in one pass: each `<` is found with indexOf
 * and its tag ends at the next `>`, so the scan never returns to text it has
 * read. A comment, a processing instruction, a declaration, and a CDATA
 * section are passed over whole, and a `<` with no `>` after it ends the scan.
 */
export function* ooxmlTags(xml: string): Generator<OoxmlTag, void, undefined> {
  let at = xml.indexOf("<");
  while (at !== -1) {
    const skipTo = xml.startsWith("<!--", at)
      ? "-->"
      : xml.startsWith("<![CDATA[", at)
        ? "]]>"
        : "";
    if (skipTo !== "") {
      const close = xml.indexOf(skipTo, at + 4);
      if (close === -1) return;
      at = xml.indexOf("<", close + skipTo.length);
      continue;
    }
    const end = xml.indexOf(">", at + 1);
    if (end === -1) return;
    const first = xml[at + 1];
    if (first !== "?" && first !== "!") {
      const closing = first === "/";
      const nameStart = closing ? at + 2 : at + 1;
      let nameEnd = nameStart;
      while (nameEnd < end) {
        const code = xml.charCodeAt(nameEnd);
        if (isXmlSpace(code) || code === 0x2f) break;
        nameEnd += 1;
      }
      yield {
        name: xml.slice(nameStart, nameEnd),
        kind: closing ? "close" : xml[end - 1] === "/" ? "empty" : "open",
        start: at,
        end: end + 1,
      };
    }
    at = xml.indexOf("<", end + 1);
  }
}

/**
 * An attribute of a start tag, read as text; undefined when the tag does not
 * carry it. The tag is read once, left to right, and a value may sit in
 * double or single quotes, as XML allows.
 */
export function ooxmlAttribute(tag: string, name: string): string | undefined {
  let at = 1;
  while (at < tag.length && !isXmlSpace(tag.charCodeAt(at)) && tag[at] !== ">") at += 1;
  while (at < tag.length) {
    while (at < tag.length && isXmlSpace(tag.charCodeAt(at))) at += 1;
    const nameStart = at;
    while (at < tag.length) {
      const char = tag[at];
      if (char === "=" || char === ">" || char === "/" || isXmlSpace(tag.charCodeAt(at))) break;
      at += 1;
    }
    if (at === nameStart) {
      at += 1;
      continue;
    }
    const attribute = tag.slice(nameStart, at);
    while (at < tag.length && isXmlSpace(tag.charCodeAt(at))) at += 1;
    if (tag[at] !== "=") continue;
    at += 1;
    while (at < tag.length && isXmlSpace(tag.charCodeAt(at))) at += 1;
    const quote = tag[at];
    if (quote !== '"' && quote !== "'") continue;
    const close = tag.indexOf(quote, at + 1);
    if (close === -1) return undefined;
    if (attribute === name) return ooxmlText(tag.slice(at + 1, close));
    at = close + 1;
  }
  return undefined;
}

/** The first start tag named `name` in `xml`, whole, or undefined. */
export function ooxmlStartTag(xml: string, name: string): string | undefined {
  for (const tag of ooxmlTags(xml)) {
    if (tag.name === name && tag.kind !== "close") return xml.slice(tag.start, tag.end);
  }
  return undefined;
}

/** The top-level `tags` elements of `xml`, each whole with what it nests, in order. */
export function ooxmlElements(
  xml: string,
  tags: ReadonlyArray<string>,
): ReadonlyArray<{ readonly tag: string; readonly xml: string }> {
  const wanted = new Set(tags);
  const found: { tag: string; xml: string }[] = [];
  let depth = 0;
  let start = 0;
  let open = "";
  for (const tag of ooxmlTags(xml)) {
    if (!wanted.has(tag.name)) continue;
    if (tag.kind === "empty") {
      if (depth === 0) found.push({ tag: tag.name, xml: xml.slice(tag.start, tag.end) });
      continue;
    }
    if (tag.kind === "open") {
      if (depth === 0) {
        start = tag.start;
        open = tag.name;
      }
      depth += 1;
      continue;
    }
    depth -= 1;
    if (depth === 0 && tag.name === open) {
      found.push({ tag: open, xml: xml.slice(start, tag.end) });
    }
    if (depth < 0) depth = 0;
  }
  return found;
}

/** One element of an XML part: its start tag, what it holds, and where it sits. */
export interface OoxmlElement {
  readonly startTag: string;
  readonly inner: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Each top-level `name` element of `xml`, in order, in the scanner's one
 * pass. An element that never closes is not one, and what it holds is not
 * read as top-level.
 */
export function* ooxmlEachElement(
  xml: string,
  name: string,
): Generator<OoxmlElement, void, undefined> {
  let depth = 0;
  let opened: OoxmlTag | undefined;
  for (const tag of ooxmlTags(xml)) {
    if (tag.name !== name) continue;
    if (tag.kind === "empty") {
      if (depth === 0) {
        yield {
          startTag: xml.slice(tag.start, tag.end),
          inner: "",
          start: tag.start,
          end: tag.end,
        };
      }
      continue;
    }
    if (tag.kind === "open") {
      if (depth === 0) opened = tag;
      depth += 1;
      continue;
    }
    if (depth === 0) continue;
    depth -= 1;
    if (depth === 0 && opened !== undefined) {
      yield {
        startTag: xml.slice(opened.start, opened.end),
        inner: xml.slice(opened.end, tag.start),
        start: opened.start,
        end: tag.end,
      };
      opened = undefined;
    }
  }
}

/** The first `name` element of `xml`, or undefined when none closes. */
export function ooxmlFirstElement(xml: string, name: string): OoxmlElement | undefined {
  for (const element of ooxmlEachElement(xml, name)) return element;
  return undefined;
}

/** The text of every `name` element of `xml` (`w:t` or `a:t`), read, in order. */
export function ooxmlTexts(xml: string, name: string): ReadonlyArray<string> {
  const texts: string[] = [];
  let from: number | undefined;
  for (const tag of ooxmlTags(xml)) {
    if (tag.name !== name) continue;
    if (tag.kind === "open") from = tag.end;
    else if (tag.kind === "close" && from !== undefined) {
      texts.push(ooxmlText(xml.slice(from, tag.start)));
      from = undefined;
    }
  }
  return texts;
}

/** A relationship part's ids and the parts they name, resolved against `base`'s folder. */
export function ooxmlRelationships(
  rels: string | undefined,
  base: string,
): ReadonlyMap<
  string,
  { readonly target: string; readonly type: string; readonly external: boolean }
> {
  const result = new Map<string, { target: string; type: string; external: boolean }>();
  if (rels === undefined) return result;
  const folder = base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : "";
  for (const scanned of ooxmlTags(rels)) {
    if (scanned.name !== "Relationship" || scanned.kind === "close") continue;
    const tag = rels.slice(scanned.start, scanned.end);
    const id = ooxmlAttribute(tag, "Id");
    const target = ooxmlAttribute(tag, "Target");
    if (id === undefined || target === undefined) continue;
    const external = ooxmlAttribute(tag, "TargetMode") === "External";
    result.set(id, {
      target: external ? target : resolvePart(folder, target),
      type: ooxmlAttribute(tag, "Type") ?? "",
      external,
    });
  }
  return result;
}

function resolvePart(folder: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = `${folder}${target}`.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "..") resolved.pop();
    else if (part !== "." && part !== "") resolved.push(part);
  }
  return resolved.join("/");
}
