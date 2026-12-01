import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { encode as encodeJpeg } from "jpeg-js";
import { PNG } from "pngjs";
import { runSips, SIPS_PATH } from "./iconSetRenderer";
import { decodeIconSource } from "./pureJsIconResizer";
import { resampleRgbaYielding, type RgbaImage } from "./resampleRgba";

export const ATTACHMENT_PICTURE_SIZES = ["small", "large"] as const;
/** `small` is drawn in a transcript; `large` is what opens when it is tapped. */
export type AttachmentPictureSize = (typeof ATTACHMENT_PICTURE_SIZES)[number];

/**
 * The long edge of each size, in pixels. A transcript draws a picture about
 * 128 points across, which is 384 pixels on a phone's densest screen; 1,600
 * fills a phone's screen with room to zoom and stays a few hundred kilobytes.
 */
export const ATTACHMENT_PICTURE_LONG_EDGE: Readonly<Record<AttachmentPictureSize, number>> = {
  small: 384,
  large: 1600,
};

/**
 * The most pixels the JavaScript decoders are handed. A decode holds the
 * host for its whole length and needs four bytes a pixel, several times over
 * for a JPEG; 24 million covers a 12-megapixel photo and a 5K screenshot.
 */
export const MAX_ATTACHMENT_PICTURE_SOURCE_PIXELS = 24_000_000;

/** How much the host keeps of the pictures it has made, in bytes. */
const DEFAULT_KEPT_BYTES = 32 * 1024 * 1024;

const JPEG_QUALITY = 82;

export interface AttachmentPicture {
  readonly mediaType: "image/jpeg" | "image/png";
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export function decodeAttachmentPictureSize(value: string | null): AttachmentPictureSize {
  if (value === "small" || value === "large") return value;
  throw new Error("Attachment picture size is not one this host makes.");
}

/**
 * A smaller copy of an attached picture, made from its pixels alone: it fits
 * the size's long edge with the picture's proportions, stands the way the
 * source's orientation tag says, and carries none of the source's metadata
 * (a photo's place and time stay with the original). A picture with no
 * transparency is a JPEG, since a photo as PNG is many times the size; one
 * with any is a PNG. Never larger than the source. Undefined where the bytes
 * are not a PNG, JPEG, WebP or GIF the host can read, or hold more pixels
 * than it will decode.
 */
export async function renderAttachmentPicture(input: {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly size: AttachmentPictureSize;
}): Promise<AttachmentPicture | undefined> {
  const declared = declaredPixels(input.bytes, input.mediaType);
  if (declared !== undefined && declared > MAX_ATTACHMENT_PICTURE_SOURCE_PIXELS) return undefined;
  // A WebP's decoder allocates the whole raster before it answers, so one
  // whose size cannot be read from its header is not handed to it.
  if (declared === undefined && input.mediaType === "image/webp") return undefined;
  // A boundary before the decode, which cannot be interrupted once begun.
  await new Promise<void>((resolve) => setImmediate(resolve));
  const decoded = await decodeIconSource(input.bytes, input.mediaType);
  if (decoded === undefined || decoded.width <= 0 || decoded.height <= 0) return undefined;
  if (decoded.width * decoded.height > MAX_ATTACHMENT_PICTURE_SOURCE_PIXELS) return undefined;
  const edge = ATTACHMENT_PICTURE_LONG_EDGE[input.size];
  const scale = Math.min(1, edge / Math.max(decoded.width, decoded.height));
  const fitted: RgbaImage =
    scale === 1
      ? decoded
      : await (async () => {
          const width = Math.max(1, Math.round(decoded.width * scale));
          const height = Math.max(1, Math.round(decoded.height * scale));
          return { width, height, data: await resampleRgbaYielding(decoded, width, height) };
        })();
  const upright =
    input.mediaType === "image/jpeg" ? turned(fitted, jpegOrientation(input.bytes)) : fitted;
  const data = Buffer.from(upright.data.buffer, upright.data.byteOffset, upright.data.byteLength);
  if (opaque(upright)) {
    const jpeg = encodeJpeg({ data, width: upright.width, height: upright.height }, JPEG_QUALITY);
    return {
      mediaType: "image/jpeg",
      bytes: new Uint8Array(jpeg.data),
      width: upright.width,
      height: upright.height,
    };
  }
  const png = new PNG({ width: upright.width, height: upright.height });
  png.data = data;
  return {
    mediaType: "image/png",
    bytes: new Uint8Array(PNG.sync.write(png)),
    width: upright.width,
    height: upright.height,
  };
}

function opaque(image: RgbaImage): boolean {
  for (let index = 3; index < image.data.byteLength; index += 4) {
    if ((image.data[index] ?? 0) < 255) return false;
  }
  return true;
}

/**
 * How many pixels a file says it holds, read from its header without
 * decoding it, so a small file that declares an enormous picture is refused
 * before a decoder allocates for it. Undefined where the header is not one
 * of the type named; the decoded size is checked as well.
 */
export function declaredPixels(bytes: Uint8Array, mediaType: string): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mediaType === "image/webp") return declaredWebpPixels(bytes, view);
  if (mediaType === "image/png") {
    return bytes.byteLength < 24 ? undefined : view.getUint32(16) * view.getUint32(20);
  }
  if (mediaType === "image/gif") {
    return bytes.byteLength < 10 ? undefined : view.getUint16(6, true) * view.getUint16(8, true);
  }
  if (mediaType !== "image/jpeg") return undefined;
  for (const segment of jpegSegments(bytes)) {
    // A start-of-frame marker, which carries the height and width; C4, C8
    // and CC share the range and are tables, not frames.
    const frame =
      segment.marker >= 0xc0 &&
      segment.marker <= 0xcf &&
      segment.marker !== 0xc4 &&
      segment.marker !== 0xc8 &&
      segment.marker !== 0xcc;
    if (frame && segment.length >= 5) {
      return view.getUint16(segment.start + 1) * view.getUint16(segment.start + 3);
    }
  }
  return undefined;
}

/**
 * A WebP's size from the first chunk of its container, in each of its three
 * forms: the extended header's canvas, a lossy frame's header, or a lossless
 * stream's first bits.
 */
function declaredWebpPixels(bytes: Uint8Array, view: DataView): number | undefined {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.byteLength < 30 || tag(0) !== "RIFF" || tag(8) !== "WEBP") return undefined;
  const form = tag(12);
  if (form === "VP8X") {
    const side = (at: number) => 1 + (view.getUint16(at, true) | ((bytes[at + 2] ?? 0) << 16));
    return side(24) * side(27);
  }
  if (form === "VP8 ") {
    // The frame's start code, then two 14-bit sizes.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return undefined;
    return (view.getUint16(26, true) & 0x3fff) * (view.getUint16(28, true) & 0x3fff);
  }
  if (form === "VP8L") {
    if (bytes[20] !== 0x2f) return undefined;
    const bits = view.getUint32(21, true);
    return ((bits & 0x3fff) + 1) * (((bits >>> 14) & 0x3fff) + 1);
  }
  return undefined;
}

/** A JPEG's segments before its image data: each marker and where its payload lies. */
function* jpegSegments(
  bytes: Uint8Array,
): Generator<{ readonly marker: number; readonly start: number; readonly length: number }> {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  let at = 2;
  while (at + 4 <= bytes.byteLength) {
    if (bytes[at] !== 0xff) return;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xda || marker === 0xd9) return;
    const size = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
    if (size < 2 || at + 2 + size > bytes.byteLength) return;
    yield { marker, start: at + 4, length: size - 2 };
    at += 2 + size;
  }
}

/**
 * The way a JPEG says it should stand, 1 to 8 as its Exif orientation tag
 * counts them; 1 (as stored) where it says nothing readable. A camera writes
 * the sensor's rows and names the turn, so a photo taken upright is stored on
 * its side.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  for (const segment of jpegSegments(bytes)) {
    if (segment.marker !== 0xe1 || segment.length < 14) continue;
    const header = String.fromCharCode(...bytes.subarray(segment.start, segment.start + 6));
    if (header !== "Exif\0\0") continue;
    const tiff = segment.start + 6;
    const end = segment.start + segment.length;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const order = view.getUint16(tiff);
    if (order !== 0x4949 && order !== 0x4d4d) return 1;
    const little = order === 0x4949;
    const directory = tiff + view.getUint32(tiff + 4, little);
    if (directory + 2 > end) return 1;
    const entries = view.getUint16(directory, little);
    for (let index = 0; index < entries; index += 1) {
      const entry = directory + 2 + index * 12;
      if (entry + 12 > end) return 1;
      if (view.getUint16(entry, little) !== 0x0112) continue;
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
    return 1;
  }
  return 1;
}

/** The raster stood the way an orientation tag names. */
function turned(image: RgbaImage, orientation: number): RgbaImage {
  if (orientation <= 1 || orientation > 8) return image;
  const { width: w, height: h } = image;
  const swaps = orientation >= 5;
  const width = swaps ? h : w;
  const height = swaps ? w : h;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [fromX, fromY] =
        orientation === 2
          ? [w - 1 - x, y]
          : orientation === 3
            ? [w - 1 - x, h - 1 - y]
            : orientation === 4
              ? [x, h - 1 - y]
              : orientation === 5
                ? [y, x]
                : orientation === 6
                  ? [y, h - 1 - x]
                  : orientation === 7
                    ? [w - 1 - y, h - 1 - x]
                    : [w - 1 - y, x];
      const from = (fromY * w + fromX) * 4;
      const to = (y * width + x) * 4;
      data[to] = image.data[from] ?? 0;
      data[to + 1] = image.data[from + 1] ?? 0;
      data[to + 2] = image.data[from + 2] ?? 0;
      data[to + 3] = image.data[from + 3] ?? 0;
    }
  }
  return { width, height, data };
}

const SIPS_EXTENSION: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export type AttachmentPictureSource = { readonly bytes: Uint8Array; readonly mediaType: string };

/**
 * Lets macOS's own image tool shrink a large source before the JavaScript
 * decoders see it. It runs as its own process, so a 12-megapixel photo does
 * not hold the host for the second its JavaScript decode takes, and it reads
 * sources past the JavaScript decoders' pixel limit. A JPEG stays a JPEG and
 * keeps its orientation tag (the tool leaves the pixels as stored), so the
 * render after it still stands the picture up and drops the metadata. The
 * tool enlarges when asked for more than the source, so a source already
 * within the edge is left alone. Any failure answers the source as it was.
 */
export function sipsAttachmentPictureShrink(input: {
  readonly workDirectory: string;
  readonly run?: (args: ReadonlyArray<string>) => Promise<{ readonly stdout: string }>;
}): (source: AttachmentPictureSource, edge: number) => Promise<AttachmentPictureSource> {
  const run = input.run ?? runSips;
  return async (source, edge) => {
    const extension = SIPS_EXTENSION[source.mediaType];
    if (extension === undefined) return source;
    let scratch: string | undefined;
    try {
      await mkdir(input.workDirectory, { recursive: true, mode: 0o700 });
      scratch = await mkdtemp(join(input.workDirectory, "picture-"));
      const from = join(scratch, `source.${extension}`);
      await writeFile(from, source.bytes, { mode: 0o600 });
      const probed = await run(["-g", "pixelWidth", "-g", "pixelHeight", from]);
      const width = Number(/pixelWidth:\s*(\d+)/.exec(probed.stdout)?.[1]);
      const height = Number(/pixelHeight:\s*(\d+)/.exec(probed.stdout)?.[1]);
      if (!(Math.max(width, height) > edge)) return source;
      // A GIF's first frame and a WebP leave as PNG, which keeps transparency.
      const kept = source.mediaType === "image/jpeg" || source.mediaType === "image/png";
      const to = join(scratch, kept ? `shrunk.${extension}` : "shrunk.png");
      await run([...(kept ? [] : ["-s", "format", "png"]), "-Z", String(edge), from, "--out", to]);
      return {
        bytes: new Uint8Array(await readFile(to)),
        mediaType: kept ? source.mediaType : "image/png",
      };
    } catch {
      return source;
    } finally {
      if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
    }
  };
}

/**
 * A route's reply for a picture: the picture with its own type, or 404 where
 * the attachment has none. The digest in the request pins the bytes, so the
 * caller may keep the reply. `headers` are the route's own (its CORS).
 */
export function attachmentPictureResponse(
  picture: AttachmentPicture | undefined,
  headers: Readonly<Record<string, string>>,
): Response {
  if (picture === undefined) {
    return Response.json(
      { error: "This attachment has no picture." },
      { status: 404, headers: { ...headers, "cache-control": "no-store" } },
    );
  }
  return new Response(Buffer.from(picture.bytes), {
    status: 200,
    headers: {
      ...headers,
      "content-type": picture.mediaType,
      "content-length": String(picture.bytes.byteLength),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=31536000, immutable",
    },
  });
}

/** The host's pictures of its threads' attachments. */
export interface AttachmentPictures {
  /**
   * The picture of an attachment the caller has already been allowed to read
   * and whose bytes were checked against `digest`. Undefined where it has
   * none.
   */
  read(input: {
    readonly bytes: Uint8Array;
    readonly digest: string;
    readonly mediaType: string;
    readonly size: AttachmentPictureSize;
  }): Promise<AttachmentPicture | undefined>;
}

/**
 * Makes each picture once and keeps the recent ones in memory, by the
 * attachment's digest, the type it was read as, and the size asked. Nothing is written beside the
 * attachment, whose folder is read-only, and a restart makes them again.
 * One picture is made at a time, so a transcript full of photos decodes them
 * in turn rather than all at once. What was kept is only ever answered after
 * the caller's own read of the attachment, never from the digest alone: a
 * digest names content, not who may see it.
 */
export function hostAttachmentPictures(input: {
  readonly workDirectory: string;
  readonly platform?: NodeJS.Platform;
  readonly sipsExists?: () => boolean;
  readonly keptBytes?: number;
  readonly shrink?: (
    source: AttachmentPictureSource,
    edge: number,
  ) => Promise<AttachmentPictureSource>;
  readonly render?: typeof renderAttachmentPicture;
}): AttachmentPictures {
  const platform = input.platform ?? process.platform;
  const sipsExists = input.sipsExists ?? (() => existsSync(SIPS_PATH));
  const shrink =
    input.shrink ??
    (platform === "darwin" && sipsExists()
      ? sipsAttachmentPictureShrink({ workDirectory: input.workDirectory })
      : undefined);
  const render = input.render ?? renderAttachmentPicture;
  const keptBytes = input.keptBytes ?? DEFAULT_KEPT_BYTES;
  // Insertion order is age: a read moves its entry to the end.
  const kept = new Map<string, AttachmentPicture | undefined>();
  const making = new Map<string, Promise<AttachmentPicture | undefined>>();
  let held = 0;
  let turn: Promise<unknown> = Promise.resolve();
  const keep = (key: string, picture: AttachmentPicture | undefined) => {
    kept.set(key, picture);
    held += picture?.bytes.byteLength ?? 0;
    for (const [oldest, value] of kept) {
      if (held <= keptBytes || oldest === key) break;
      kept.delete(oldest);
      held -= value?.bytes.byteLength ?? 0;
    }
  };
  return {
    read: ({ bytes, digest, mediaType, size }) => {
      // The type is part of the name: Work and Code take it from the caller,
      // so an ask that names the wrong one must not answer for the right one.
      const key = `${digest}:${mediaType}:${size}`;
      if (kept.has(key)) {
        const picture = kept.get(key);
        kept.delete(key);
        kept.set(key, picture);
        return Promise.resolve(picture);
      }
      const underway = making.get(key);
      if (underway !== undefined) return underway;
      const make = async () => {
        const source =
          shrink === undefined
            ? { bytes, mediaType }
            : await shrink({ bytes, mediaType }, ATTACHMENT_PICTURE_LONG_EDGE[size]);
        return render({ ...source, size });
      };
      const work = turn.then(make, make);
      turn = work.catch(() => undefined);
      const made = work.then(
        (picture) => {
          making.delete(key);
          keep(key, picture);
          return picture;
        },
        () => {
          // A decoder that threw has no picture this time; it is not kept, so
          // the next ask tries again.
          making.delete(key);
          return undefined;
        },
      );
      making.set(key, made);
      return made;
    },
  };
}

const hostPictures = new Map<string, AttachmentPictures>();

/**
 * The one set of pictures a host keeps under its data directory. Chat, Work
 * and Code each serve their own attachments and share what has been made.
 */
export function hostAttachmentPicturesUnder(dataDirectory: string): AttachmentPictures {
  const existing = hostPictures.get(dataDirectory);
  if (existing !== undefined) return existing;
  const pictures = hostAttachmentPictures({
    workDirectory: join(dataDirectory, "attachment-pictures"),
  });
  hostPictures.set(dataDirectory, pictures);
  return pictures;
}
