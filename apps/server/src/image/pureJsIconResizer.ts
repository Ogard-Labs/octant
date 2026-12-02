import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { PNG } from "pngjs";
import { GifReader } from "omggif";
import { decode as decodeJpeg, encode as encodeJpeg } from "jpeg-js";
import { resampleRgbaYielding, type RgbaImage } from "./resampleRgba";
import { carryPngColour } from "./pngOpacity";
import type { IconSetResizer } from "./iconSetRenderer";

/** No icon is larger than this, so a source bigger than it is prescaled once. */
const LARGEST_ICON_PIXELS = 1024;
/** Idle lifetime before terminating the shared image codec worker thread. */
const IMAGE_WORKER_IDLE_MS = 15_000;

interface ImageWorkerRequest {
  readonly id: number;
  readonly op: "decode" | "encode-png" | "encode-jpeg";
  readonly buffer: ArrayBuffer;
  readonly mime?: string;
  readonly width?: number;
  readonly height?: number;
  readonly quality?: number;
}

interface ImageWorkerResponse {
  readonly id: number;
  readonly ok: boolean;
  readonly buffer?: ArrayBuffer;
  readonly width?: number;
  readonly height?: number;
}

const IMAGE_CODEC_WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { createRequire } = require("node:module");
const req = createRequire(workerData.baseUrl);
const { PNG } = req("pngjs");
const { GifReader } = req("omggif");
const { decode: decodeJpeg, encode: encodeJpeg } = req("jpeg-js");

parentPort.on("message", (request) => {
  try {
    const input = new Uint8Array(request.buffer);
    if (request.op === "decode") {
      if (request.mime === "image/png") {
        const png = PNG.sync.read(Buffer.from(input.buffer, input.byteOffset, input.byteLength));
        const out = new Uint8Array(png.data);
        parentPort.postMessage(
          { id: request.id, ok: true, width: png.width, height: png.height, buffer: out.buffer },
          [out.buffer],
        );
        return;
      }
      if (request.mime === "image/jpeg") {
        const jpeg = decodeJpeg(input, {
          useTArray: true,
          formatAsRGBA: true,
          maxMemoryUsageInMB: 1024,
        });
        const out = new Uint8Array(jpeg.data);
        parentPort.postMessage(
          { id: request.id, ok: true, width: jpeg.width, height: jpeg.height, buffer: out.buffer },
          [out.buffer],
        );
        return;
      }
      if (request.mime === "image/gif") {
        const reader = new GifReader(Buffer.from(input.buffer, input.byteOffset, input.byteLength));
        const out = new Uint8Array(reader.width * reader.height * 4);
        reader.decodeAndBlitFrameRGBA(0, out);
        parentPort.postMessage(
          { id: request.id, ok: true, width: reader.width, height: reader.height, buffer: out.buffer },
          [out.buffer],
        );
        return;
      }
      parentPort.postMessage({ id: request.id, ok: false });
      return;
    }
    if (request.op === "encode-png") {
      const png = new PNG({ width: request.width, height: request.height });
      png.data = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
      const out = new Uint8Array(PNG.sync.write(png));
      parentPort.postMessage({ id: request.id, ok: true, buffer: out.buffer }, [out.buffer]);
      return;
    }
    if (request.op === "encode-jpeg") {
      const jpeg = encodeJpeg(
        {
          data: Buffer.from(input.buffer, input.byteOffset, input.byteLength),
          width: request.width,
          height: request.height,
        },
        request.quality,
      );
      const out = new Uint8Array(jpeg.data);
      parentPort.postMessage({ id: request.id, ok: true, buffer: out.buffer }, [out.buffer]);
      return;
    }
    parentPort.postMessage({ id: request.id, ok: false });
  } catch {
    parentPort.postMessage({ id: request.id, ok: false });
  }
});
`;

class ImageCodecWorkerPool {
  #worker: Worker | undefined;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #nextId = 1;
  #disabled = false;
  readonly #pending = new Map<
    number,
    {
      readonly resolve: (response: ImageWorkerResponse) => void;
      readonly reject: (error: unknown) => void;
    }
  >();

  run(request: Omit<ImageWorkerRequest, "id">): Promise<ImageWorkerResponse> | undefined {
    if (this.#disabled) return undefined;
    const worker = this.#ensureWorker();
    if (worker === undefined) return undefined;
    if (this.#idleTimer !== undefined) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    }
    const id = this.#nextId++;
    return new Promise<ImageWorkerResponse>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ ...request, id }, [request.buffer]);
      } catch (error) {
        this.#pending.delete(id);
        reject(error);
      }
    });
  }

  #ensureWorker(): Worker | undefined {
    if (this.#worker !== undefined) return this.#worker;
    try {
      const worker = new Worker(IMAGE_CODEC_WORKER_SOURCE, {
        eval: true,
        workerData: { baseUrl: import.meta.url },
      });
      worker.unref();
      worker.on("message", (message: ImageWorkerResponse) => {
        const waiter = this.#pending.get(message.id);
        if (waiter !== undefined) {
          this.#pending.delete(message.id);
          waiter.resolve(message);
        }
        this.#armIdle();
      });
      const failAll = (error: unknown) => {
        if (this.#worker === worker) this.#worker = undefined;
        if (this.#idleTimer !== undefined) {
          clearTimeout(this.#idleTimer);
          this.#idleTimer = undefined;
        }
        const entries = [...this.#pending.values()];
        this.#pending.clear();
        for (const entry of entries) entry.reject(error);
      };
      worker.on("error", (error) => {
        this.#disabled = true;
        failAll(error);
      });
      worker.on("exit", (code) => {
        if (code !== 0) failAll(new Error(`Image codec worker exited with code ${code}`));
        else if (this.#worker === worker) this.#worker = undefined;
      });
      this.#worker = worker;
      return worker;
    } catch {
      this.#disabled = true;
      return undefined;
    }
  }

  #armIdle(): void {
    if (this.#pending.size > 0 || this.#worker === undefined) return;
    if (this.#idleTimer !== undefined) clearTimeout(this.#idleTimer);
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#pending.size > 0 || this.#worker === undefined) return;
      const worker = this.#worker;
      this.#worker = undefined;
      void worker.terminate().catch(() => undefined);
    }, IMAGE_WORKER_IDLE_MS);
    this.#idleTimer.unref?.();
  }
}

const imageCodecWorker = new ImageCodecWorkerPool();

function copyToTransferableBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function encodeRgbaAsPng(image: RgbaImage): Promise<Uint8Array> {
  const offloaded = imageCodecWorker.run({
    op: "encode-png",
    buffer: copyToTransferableBuffer(
      new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    ),
    width: image.width,
    height: image.height,
  });
  if (offloaded !== undefined) {
    try {
      const result = await offloaded;
      if (result.ok && result.buffer !== undefined) return new Uint8Array(result.buffer);
    } catch {
      // Fall back to inline encoding below.
    }
  }
  const png = new PNG({ width: image.width, height: image.height });
  png.data = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  return new Uint8Array(PNG.sync.write(png));
}

export async function encodeRgbaAsJpeg(image: RgbaImage, quality: number): Promise<Uint8Array> {
  const offloaded = imageCodecWorker.run({
    op: "encode-jpeg",
    buffer: copyToTransferableBuffer(
      new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    ),
    width: image.width,
    height: image.height,
    quality,
  });
  if (offloaded !== undefined) {
    try {
      const result = await offloaded;
      if (result.ok && result.buffer !== undefined) return new Uint8Array(result.buffer);
    } catch {
      // Fall back to inline encoding below.
    }
  }
  const jpeg = encodeJpeg(
    {
      data: Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength),
      width: image.width,
      height: image.height,
    },
    quality,
  );
  return new Uint8Array(jpeg.data);
}

/**
 * The resizer hosts without `sips` use: pure JavaScript decoders (pngjs for
 * PNG, jpeg-js for JPEG, libwebp through a WebAssembly module for WebP,
 * omggif for a GIF's first frame), the in-repo resampler, and a PNG
 * re-encode through pngjs.
 */
export function pureJsIconResizer(input: {
  readonly bytes: Uint8Array;
  readonly mime: string;
}): IconSetResizer {
  let decodedSource: Promise<RgbaImage | undefined> | undefined;
  const source = () => (decodedSource ??= decodeIconSource(input.bytes, input.mime));
  let decodedScaled: Promise<RgbaImage | undefined> | undefined;
  const scaled = () =>
    (decodedScaled ??= source().then((image) =>
      image === undefined ? undefined : shrinkOversize(image),
    ));
  return {
    // The size and opacity checks read the decoded source, not the prescaled
    // raster: rounding would call a 2049×2048 source square, and averaging
    // would dilute a transparent speck below the refusal.
    measure: async () => {
      const image = await source();
      return image === undefined ? undefined : { width: image.width, height: image.height };
    },
    opaque: async () => {
      const image = await source();
      if (image === undefined) return undefined;
      for (let index = 3; index < image.data.byteLength; index += 4) {
        if ((image.data[index] ?? 0) < 255) return false;
      }
      return true;
    },
    png: async (pixels) => {
      // An awaited boundary before the resample lets a queued Stop or a level
      // drop land between outputs instead of after the whole set.
      await new Promise<void>((resolve) => setImmediate(resolve));
      const image = await scaled();
      if (image === undefined) return undefined;
      const resized = await resampleRgbaYielding(image, pixels, pixels);
      const encoded = await encodeRgbaAsPng({ width: pixels, height: pixels, data: resized });
      return carryPngColour(input.bytes, encoded);
    },
  };
}

/**
 * A source larger than the biggest icon is averaged down to it once, so a
 * 4K photo's resample work happens at 1024 for every size instead of again
 * from the whole raster for each one.
 */
async function shrinkOversize(image: RgbaImage): Promise<RgbaImage> {
  const biggest = Math.max(image.width, image.height);
  if (biggest <= LARGEST_ICON_PIXELS) return image;
  const scale = LARGEST_ICON_PIXELS / biggest;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  return { width, height, data: await resampleRgbaYielding(image, width, height) };
}

/**
 * The source's straight-alpha RGBA raster, or undefined where its bytes are
 * not a readable PNG, JPEG, WebP or GIF — the four formats a generated or
 * attached image can hold. Synchronous JS codecs run in a pooled worker thread
 * so large photo decodes do not block the host event loop.
 */
export async function decodeIconSource(
  bytes: Uint8Array,
  mime: string,
): Promise<RgbaImage | undefined> {
  if (mime === "image/webp") {
    const image = await decodeWebp(bytes);
    return image === undefined
      ? undefined
      : { width: image.width, height: image.height, data: image.data };
  }
  if (mime === "image/png" || mime === "image/jpeg" || mime === "image/gif") {
    const offloaded = imageCodecWorker.run({
      op: "decode",
      mime,
      buffer: copyToTransferableBuffer(bytes),
    });
    if (offloaded !== undefined) {
      try {
        const result = await offloaded;
        if (!result.ok) return undefined;
        if (
          result.buffer !== undefined &&
          result.width !== undefined &&
          result.height !== undefined
        ) {
          return {
            width: result.width,
            height: result.height,
            data: new Uint8Array(result.buffer),
          };
        }
        return undefined;
      } catch {
        // Fall through to inline decode when worker threads cannot run.
      }
    }
    return decodeIconSourceInline(bytes, mime);
  }
  return undefined;
}

function decodeIconSourceInline(bytes: Uint8Array, mime: string): RgbaImage | undefined {
  try {
    if (mime === "image/png") {
      const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
    }
    if (mime === "image/jpeg") {
      // `maxMemoryUsageInMB` keeps a hostile decompression bomb from
      // exhausting the host; the raster is straight-alpha RGBA as declared.
      const jpeg = decodeJpeg(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxMemoryUsageInMB: 1024,
      });
      return { width: jpeg.width, height: jpeg.height, data: jpeg.data };
    }
    if (mime === "image/gif") {
      // Only the first frame is the icon source, as `sips` reads it.
      const reader = new GifReader(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      const data = new Uint8Array(reader.width * reader.height * 4);
      reader.decodeAndBlitFrameRGBA(0, data);
      return { width: reader.width, height: reader.height, data };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * libwebp's decoder result. The decoder is written for the browser's
 * `ImageData`, a type Node does not declare; only these fields are read.
 */
interface DecodedWebp {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

let webpDecoderReady: Promise<typeof import("@jsquash/webp/decode.js")> | undefined;

/**
 * Instantiates the decoder's WebAssembly module once, from the `.wasm` beside
 * its glue in the installed package: the glue only locates the file itself on
 * the web, so on Node the binary is handed to it as `wasmBinary`. The package
 * stays external to the server bundle and is staged whole into the packaged
 * app, so the file is present beside its glue there too.
 */
function webpDecoder(): Promise<typeof import("@jsquash/webp/decode.js")> {
  return (webpDecoderReady ??= (async () => {
    const decoder = await import("@jsquash/webp/decode.js");
    const wasm = createRequire(import.meta.url).resolve("@jsquash/webp/codec/dec/webp_dec.wasm");
    await decoder.init({ wasmBinary: new Uint8Array(readFileSync(wasm)).buffer });
    return decoder;
  })());
}

async function decodeWebp(bytes: Uint8Array): Promise<DecodedWebp | undefined> {
  try {
    const decoder = await webpDecoder();
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const image: DecodedWebp = await decoder.default(buffer);
    return image;
  } catch {
    return undefined;
  }
}
