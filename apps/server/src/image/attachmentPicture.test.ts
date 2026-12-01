import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  declaredPixels,
  hostAttachmentPictures,
  jpegOrientation,
  renderAttachmentPicture,
  sipsAttachmentPictureShrink,
  type AttachmentPicture,
} from "./attachmentPicture";

/** A picture whose left half is red and right half blue, so a turn can be seen. */
function raster(width: number, height: number, alpha = 255) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = x < width / 2 ? 255 : 0;
      data[at + 2] = x < width / 2 ? 0 : 255;
      data[at + 3] = alpha;
    }
  }
  return { data, width, height };
}
function png(width: number, height: number, alpha = 255): Uint8Array {
  const image = new PNG({ width, height });
  image.data = raster(width, height, alpha).data;
  return new Uint8Array(PNG.sync.write(image));
}
function jpeg(width: number, height: number): Uint8Array {
  return new Uint8Array(encodeJpeg(raster(width, height), 90).data);
}
/** The JPEG with an Exif segment that names `orientation` and a place it was taken. */
function tagged(source: Uint8Array, orientation: number): Uint8Array {
  const tiff = Buffer.concat([
    Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01]),
    Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00]),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
    Buffer.from("GPS 59.91N 10.75E"),
  ]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), tiff]);
  const segment = Buffer.concat([
    Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff]),
    exif,
  ]);
  return new Uint8Array(Buffer.concat([source.subarray(0, 2), segment, source.subarray(2)]));
}
const pixel = (picture: AttachmentPicture, x: number, y: number) => {
  const decoded = decodeJpeg(picture.bytes, { useTArray: true, formatAsRGBA: true });
  const at = (y * decoded.width + x) * 4;
  return { red: decoded.data[at] ?? 0, blue: decoded.data[at + 2] ?? 0 };
};

describe("a smaller picture of an attachment", () => {
  it("fits the long edge and keeps the picture's proportions", async () => {
    const wide = await renderAttachmentPicture({
      bytes: png(1000, 500),
      mediaType: "image/png",
      size: "small",
    });
    expect(wide).toMatchObject({ mediaType: "image/jpeg", width: 384, height: 192 });
    const tall = await renderAttachmentPicture({
      bytes: jpeg(600, 2400),
      mediaType: "image/jpeg",
      size: "large",
    });
    expect(tall).toMatchObject({ mediaType: "image/jpeg", width: 400, height: 1600 });
  });

  it("stays a PNG where the picture has transparency", async () => {
    const picture = await renderAttachmentPicture({
      bytes: png(800, 800, 128),
      mediaType: "image/png",
      size: "small",
    });
    expect(picture).toMatchObject({ mediaType: "image/png", width: 384, height: 384 });
    expect(PNG.sync.read(Buffer.from(picture?.bytes ?? [])).data[3]).toBe(128);
  });

  it("is never larger than the picture it is made from", async () => {
    expect(
      await renderAttachmentPicture({ bytes: png(100, 50), mediaType: "image/png", size: "large" }),
    ).toMatchObject({ width: 100, height: 50 });
  });

  it("stands a photo the way its orientation tag says and carries none of its metadata", async () => {
    const photo = tagged(jpeg(400, 200), 6);
    expect(jpegOrientation(photo)).toBe(6);
    const picture = await renderAttachmentPicture({
      bytes: photo,
      mediaType: "image/jpeg",
      size: "large",
    });
    // Stored on its side, 400 across; shown upright, 200 across.
    expect(picture).toMatchObject({ width: 200, height: 400 });
    if (picture === undefined) throw new Error("No picture.");
    // A quarter turn clockwise puts the stored left half (red) at the top.
    expect(pixel(picture, 100, 20).red).toBeGreaterThan(200);
    expect(pixel(picture, 100, 380).blue).toBeGreaterThan(200);
    expect(Buffer.from(picture.bytes).includes("GPS")).toBe(false);
    expect(Buffer.from(picture.bytes).includes("Exif")).toBe(false);
  });

  it("has none for a type the host does not read, or bytes that are not the type named", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(
      await renderAttachmentPicture({ bytes: svg, mediaType: "image/svg+xml", size: "small" }),
    ).toBeUndefined();
    expect(
      await renderAttachmentPicture({ bytes: svg, mediaType: "image/png", size: "small" }),
    ).toBeUndefined();
    expect(
      await renderAttachmentPicture({ bytes: png(10, 10), mediaType: "image/jpeg", size: "small" }),
    ).toBeUndefined();
  });

  it("has none for a file that declares more pixels than the host decodes", async () => {
    const huge = png(8, 8);
    const view = new DataView(huge.buffer, huge.byteOffset, huge.byteLength);
    view.setUint32(16, 20_000);
    view.setUint32(20, 20_000);
    expect(
      await renderAttachmentPicture({ bytes: huge, mediaType: "image/png", size: "small" }),
    ).toBeUndefined();
  });
});

describe("the size a WebP declares", () => {
  const webp = (form: string, body: ReadonlyArray<number>) =>
    new Uint8Array([
      ...Buffer.from("RIFF"),
      0x40,
      0,
      0,
      0,
      ...Buffer.from("WEBP"),
      ...Buffer.from(form),
      ...body,
      ...new Array<number>(24).fill(0),
    ]);

  it("is read from each of the format's three headers without decoding it", () => {
    // Extended: 20,000 by 20,000, each side stored less one in three bytes.
    const side = [0x1f, 0x4e, 0x00];
    expect(
      declaredPixels(webp("VP8X", [10, 0, 0, 0, 0x10, 0, 0, 0, ...side, ...side]), "image/webp"),
    ).toBe(400_000_000);
    // Lossy: the start code, then 640 by 480.
    expect(
      declaredPixels(
        webp("VP8 ", [30, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01]),
        "image/webp",
      ),
    ).toBe(307_200);
    // Lossless: the signature byte, then 14 bits of each side less one (2 by 3).
    expect(
      declaredPixels(webp("VP8L", [10, 0, 0, 0, 0x2f, 0x01, 0x80, 0x00, 0x00]), "image/webp"),
    ).toBe(6);
  });

  it("gives no picture for a WebP that declares too many pixels, or none it can read", async () => {
    const side = [0x1f, 0x4e, 0x00];
    for (const bytes of [
      webp("VP8X", [10, 0, 0, 0, 0x10, 0, 0, 0, ...side, ...side]),
      webp("ALPH", [0, 0, 0, 0]),
    ]) {
      expect(
        await renderAttachmentPicture({ bytes, mediaType: "image/webp", size: "small" }),
      ).toBeUndefined();
    }
  });
});

describe("the host's pictures of attachments", () => {
  const made: string[] = [];
  afterEach(async () => {
    await Promise.all(made.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  });
  const workDirectory = async () => {
    const path = await mkdtemp(join(tmpdir(), "octant-pictures-"));
    made.push(path);
    return path;
  };
  const ask = { bytes: png(600, 300), digest: "a".repeat(64), mediaType: "image/png" } as const;

  it("makes a picture once for an attachment and size, however often it is asked", async () => {
    const render = vi.fn(renderAttachmentPicture);
    const pictures = hostAttachmentPictures({
      workDirectory: await workDirectory(),
      platform: "linux",
      render,
    });
    const [first, second] = await Promise.all([
      pictures.read({ ...ask, size: "small" }),
      pictures.read({ ...ask, size: "small" }),
    ]);
    expect(first).toMatchObject({ width: 384, height: 192 });
    expect(second).toBe(first);
    expect(await pictures.read({ ...ask, size: "small" })).toBe(first);
    expect(render).toHaveBeenCalledTimes(1);
    await pictures.read({ ...ask, size: "large" });
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("does not answer an ask that names the right type with one that named the wrong type", async () => {
    const pictures = hostAttachmentPictures({
      workDirectory: await workDirectory(),
      platform: "linux",
    });
    expect(
      await pictures.read({ ...ask, mediaType: "application/pdf", size: "small" }),
    ).toBeUndefined();
    expect(await pictures.read({ ...ask, size: "small" })).toMatchObject({ width: 384 });
  });

  it("forgets the oldest pictures past what it keeps", async () => {
    const render = vi.fn(renderAttachmentPicture);
    const pictures = hostAttachmentPictures({
      workDirectory: await workDirectory(),
      platform: "linux",
      render,
      keptBytes: 1,
    });
    await pictures.read({ ...ask, size: "small" });
    await pictures.read({ ...ask, digest: "b".repeat(64), size: "small" });
    await pictures.read({ ...ask, size: "small" });
    expect(render).toHaveBeenCalledTimes(3);
  });

  it("shrinks a large source with the system's tool first, and only a large one", async () => {
    const directory = await workDirectory();
    const calls: ReadonlyArray<string>[] = [];
    const run = vi.fn(async (args: ReadonlyArray<string>) => {
      calls.push(args);
      if (args[0] === "-g") return { stdout: "  pixelWidth: 4000\n  pixelHeight: 3000\n" };
      const { writeFile } = await import("node:fs/promises");
      await writeFile(args.at(-1) ?? "", png(384, 288));
      return { stdout: "" };
    });
    const shrink = sipsAttachmentPictureShrink({ workDirectory: directory, run });
    const shrunk = await shrink({ bytes: png(40, 30), mediaType: "image/png" }, 384);
    expect(calls[1]?.slice(0, 2)).toEqual(["-Z", "384"]);
    expect(PNG.sync.read(Buffer.from(shrunk.bytes)).width).toBe(384);
    // Its scratch copy of the attachment does not outlive the call.
    expect(await readdir(directory)).toEqual([]);

    run.mockClear();
    run.mockImplementationOnce(async () => ({ stdout: "pixelWidth: 300\npixelHeight: 200\n" }));
    const small = { bytes: png(30, 20), mediaType: "image/png" };
    expect(await shrink(small, 384)).toBe(small);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("makes the picture from the source itself when the system's tool fails", async () => {
    const pictures = hostAttachmentPictures({
      workDirectory: await workDirectory(),
      shrink: sipsAttachmentPictureShrink({
        workDirectory: await workDirectory(),
        run: async () => {
          throw new Error("sips is not here");
        },
      }),
    });
    expect(await pictures.read({ ...ask, size: "small" })).toMatchObject({
      width: 384,
      height: 192,
    });
  });
});
