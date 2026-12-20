/**
 * The bounded reader every Office import shares. An Office file is a ZIP of
 * XML parts; an import is untrusted, so the reader caps the file's size, the
 * number of parts, the bytes they inflate to, and each part's compression
 * ratio, refuses a DOCTYPE or entity declaration, and refuses a relationship
 * that points outside the file, other than a hyperlink, before anything is
 * read from it. It follows no reference and fetches nothing.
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
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0];
    if (!/\bTargetMode="External"/.test(tag)) continue;
    if (/\bType="[^"]*\/hyperlink"/.test(tag)) continue;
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
  for (const entry of zip.entries) {
    if (entry.name.endsWith("/")) continue;
    const textPart = entry.name.endsWith(".xml") || entry.name.endsWith(".rels");
    let raw: Uint8Array;
    if (entry.method === 0) {
      raw = entry.data;
    } else if (entry.method === 8) {
      const remaining = limits.maxInflatedBytes - inflated;
      if (remaining <= 0) return tooLarge;
      if (inflateRaw === undefined) {
        return zipRefusal("unreadable", `This ${limits.label} could not be read here.`);
      }
      const unpacked = inflateRaw(entry.data, remaining);
      if (!unpacked.ok) {
        return unpacked.reason === "too-large"
          ? tooLarge
          : zipRefusal("unreadable", `This ${limits.label} could not be read.`);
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

/** The text of an XML text node or attribute, with the five entities and numeric references read. */
export function ooxmlText(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_all, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[entity] ?? "";
  });
}

/** An attribute of a start tag, read as text; undefined when the tag does not carry it. */
export function ooxmlAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name.replace(":", "\\:")}="([^"]*)"`).exec(tag);
  return match?.[1] === undefined ? undefined : ooxmlText(match[1]);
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
  for (const match of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0];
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
