import { MAX_TURN_ATTACHMENT_TOTAL_BYTES } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ATTACHMENT_IMAGE_MAX_EDGE,
  attachmentCountRefusal,
  attachmentTotalRefusal,
  fitAttachmentImage,
  fittedImageSize,
} from "./attachmentImageFit";

function picture(type: string, bytes = 4_096, name = "screen.png"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

/** A browser that decodes every picture at `size` and encodes whatever it is asked for. */
function browserDecoding(size: { readonly width: number; readonly height: number }) {
  const close = vi.fn();
  const drawn: Array<{ readonly width: number; readonly height: number }> = [];
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ ...size, close })),
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        return {
          imageSmoothingQuality: "low",
          drawImage: () => drawn.push({ width: this.width, height: this.height }),
        };
      }
      convertToBlob(options: { readonly type: string }) {
        return Promise.resolve(new Blob([new Uint8Array(512)], { type: options.type }));
      }
    },
  );
  return { close, drawn };
}

afterEach(() => vi.unstubAllGlobals());

describe("an attached picture's size", () => {
  it("scales the longest edge to the bound and keeps the shape", () => {
    expect(fittedImageSize({ width: 5120, height: 2880 })).toEqual({ width: 2000, height: 1125 });
    expect(fittedImageSize({ width: 1179, height: 12_000 })).toEqual({ width: 197, height: 2000 });
    expect(fittedImageSize({ width: 20_000, height: 2 })).toEqual({ width: 2000, height: 1 });
  });

  it("leaves a picture that already fits as it is", () => {
    expect(fittedImageSize({ width: 1440, height: 900 })).toBeUndefined();
    expect(
      fittedImageSize({ width: ATTACHMENT_IMAGE_MAX_EDGE, height: ATTACHMENT_IMAGE_MAX_EDGE }),
    ).toBeUndefined();
  });
});

describe("the file a composer sends for an attached one", () => {
  it("sends a large screenshot scaled down, under its own name and type", async () => {
    const { close, drawn } = browserDecoding({ width: 5120, height: 2880 });
    const chosen = picture("image/png", 6_000_000);
    const sent = await fitAttachmentImage(chosen);
    expect(sent).not.toBe(chosen);
    expect(sent.name).toBe("screen.png");
    expect(sent.type).toBe("image/png");
    expect(sent.size).toBe(512);
    expect(drawn).toEqual([{ width: 2000, height: 1125 }]);
    expect(close).toHaveBeenCalledOnce();
  });

  it("sends a picture that already fits, and any other file, untouched", async () => {
    browserDecoding({ width: 1440, height: 900 });
    const small = picture("image/jpeg");
    await expect(fitAttachmentImage(small)).resolves.toBe(small);
    const log = picture("text/plain", 64, "build.log");
    await expect(fitAttachmentImage(log)).resolves.toBe(log);
    // A GIF may move; scaling it would keep one frame.
    const moving = picture("image/gif", 64, "demo.gif");
    await expect(fitAttachmentImage(moving)).resolves.toBe(moving);
    expect(createImageBitmap).toHaveBeenCalledOnce();
  });

  it("sends the file as it is when the browser cannot decode or encode it", async () => {
    const chosen = picture("image/png");
    // No decoder at all, as in a browser without `createImageBitmap`.
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(fitAttachmentImage(chosen)).resolves.toBe(chosen);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => Promise.reject(new Error("not a picture"))),
    );
    await expect(fitAttachmentImage(chosen)).resolves.toBe(chosen);
    // A browser that answers WebP with a PNG would send bytes its name denies.
    browserDecoding({ width: 4000, height: 3000 });
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return { imageSmoothingQuality: "low", drawImage: () => undefined };
        }
        convertToBlob() {
          return Promise.resolve(new Blob([new Uint8Array(8)], { type: "image/png" }));
        }
      },
    );
    const webp = picture("image/webp", 4_096, "photo.webp");
    await expect(fitAttachmentImage(webp)).resolves.toBe(webp);
  });
});

describe("a message's attachment limits", () => {
  it("says the rest can go in a follow-up message", () => {
    expect(attachmentCountRefusal(20)).toBe(
      "A message carries at most 20 attachments. Send the rest in a follow-up message.",
    );
  });

  it("refuses the file that takes a message past its total, by name", () => {
    expect(
      attachmentTotalRefusal(MAX_TURN_ATTACHMENT_TOTAL_BYTES - 10, { name: "a.png", size: 10 }),
    ).toBeUndefined();
    expect(
      attachmentTotalRefusal(MAX_TURN_ATTACHMENT_TOTAL_BYTES - 10, { name: "a.png", size: 11 }),
    ).toBe(
      "a.png would take this message past 50 MB of attachments. Send it in a follow-up message.",
    );
  });
});
