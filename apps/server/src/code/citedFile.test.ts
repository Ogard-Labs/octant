import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  locateCitedFile,
  locateHostOnlyCitedFile,
  locateWorkCitedFile,
  readCitedHostFile,
} from "./citedFile";

let base: string;
let checkout: string;
let outside: string;

beforeEach(async () => {
  // Canonical from the start: on macOS the temp folder is reached through
  // the `/var` link, and the answers name canonical paths.
  base = await realpath(await mkdtemp(join(tmpdir(), "octant-cited-")));
  checkout = join(base, "checkout");
  outside = join(base, "scratch");
  await mkdir(join(checkout, "src"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(checkout, "src", "app.ts"), "export const app = 1;\n");
  await writeFile(join(outside, "concepts.html"), "<h1>Concepts</h1>\n");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const unprotected = () => undefined;

describe("placing a cited path", () => {
  it("hands back a file inside the checkout by its checkout-relative path, however the reply spelled it", async () => {
    for (const written of [
      join(checkout, "src", "app.ts"),
      "src/app.ts",
      "./src/app.ts",
      join(checkout, "src", "..", "src", "app.ts"),
    ]) {
      expect(await locateCitedFile(checkout, written)).toEqual({
        kind: "checkout",
        relativePath: "src/app.ts",
      });
    }
  });

  it("places a file elsewhere on the host by its canonical path", async () => {
    expect(await locateCitedFile(checkout, join(outside, "concepts.html"))).toEqual({
      kind: "host",
      path: join(outside, "concepts.html"),
    });
    expect(await locateCitedFile(checkout, "../scratch/concepts.html")).toEqual({
      kind: "host",
      path: join(outside, "concepts.html"),
    });
    expect(await locateCitedFile(checkout, "~/concepts.html", outside)).toEqual({
      kind: "host",
      path: join(outside, "concepts.html"),
    });
  });

  it("treats a link inside the checkout that leads out of it as the file it reaches", async () => {
    await symlink(join(outside, "concepts.html"), join(checkout, "linked.html"));
    expect(await locateCitedFile(checkout, "linked.html")).toEqual({
      kind: "host",
      path: join(outside, "concepts.html"),
    });
  });

  it("says a path that names nothing is missing", async () => {
    expect(await locateCitedFile(checkout, "src/gone.ts")).toEqual({ kind: "missing" });
    expect(await locateCitedFile(checkout, join(outside, "gone.html"))).toEqual({
      kind: "missing",
    });
  });
});

describe("reading a file outside the checkout", () => {
  it("reads a text file's bytes", async () => {
    const read = await readCitedHostFile(join(outside, "concepts.html"), {
      maximumBytes: 1024,
      protectedRefusal: unprotected,
    });
    expect(read.status).toBe("text");
    if (read.status !== "text") return;
    expect(new TextDecoder().decode(read.bytes)).toBe("<h1>Concepts</h1>\n");
  });

  it("refuses a path the protected files list covers before opening it", async () => {
    const read = await readCitedHostFile(join(outside, "concepts.html"), {
      maximumBytes: 1024,
      protectedRefusal: (path) => (path.endsWith(".html") ? "Protected by your list." : undefined),
    });
    expect(read).toEqual({
      status: "refused",
      reason: "protected",
      message: "Protected by your list.",
    });
  });

  it("answers read-only for a binary file and for one past the size limit, with no bytes", async () => {
    await writeFile(
      join(outside, "image.png"),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]),
    );
    expect(
      await readCitedHostFile(join(outside, "image.png"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toEqual({ status: "read-only", byteLength: 6, reason: "binary" });
    expect(
      await readCitedHostFile(join(outside, "concepts.html"), {
        maximumBytes: 4,
        protectedRefusal: unprotected,
      }),
    ).toEqual({ status: "read-only", byteLength: 18, reason: "oversized" });
  });

  it("refuses a folder and a file that is gone", async () => {
    expect(
      await readCitedHostFile(outside, { maximumBytes: 1024, protectedRefusal: unprotected }),
    ).toMatchObject({ status: "refused", reason: "not-a-file" });
    expect(
      await readCitedHostFile(join(outside, "gone.html"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toMatchObject({ status: "refused", reason: "not-found" });
  });

  it("refuses a path whose folder became a link after it was judged", async () => {
    await mkdir(join(base, "real"), { recursive: true });
    await writeFile(join(base, "real", "note.txt"), "hidden");
    await symlink(join(base, "real"), join(base, "swapped"));
    expect(
      await readCitedHostFile(join(base, "swapped", "note.txt"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toMatchObject({ status: "refused" });
  });

  it("reads verified raster images within the size limit and rejects oversized or non-image binaries", async () => {
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const webpBytes = new TextEncoder().encode("RIFF\x10\x00\x00\x00WEBP");
    const avifBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66,
    ]);
    const icoBytes = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
    await writeFile(join(outside, "diagram.png"), pngBytes);
    await writeFile(join(outside, "photo.jpg"), jpegBytes);
    await writeFile(join(outside, "banner.webp"), webpBytes);
    await writeFile(join(outside, "hero.avif"), avifBytes);
    await writeFile(join(outside, "favicon.ico"), icoBytes);
    await writeFile(
      join(outside, "blob.bin"),
      new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]),
    );

    const readPng = await readCitedHostFile(join(outside, "diagram.png"), {
      maximumBytes: 1024,
      protectedRefusal: unprotected,
    });
    expect(readPng).toMatchObject({ status: "image", mediaType: "image/png" });
    if (readPng.status === "image") expect(Buffer.compare(readPng.bytes, pngBytes)).toBe(0);

    expect(
      await readCitedHostFile(join(outside, "photo.jpg"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toMatchObject({ status: "image", mediaType: "image/jpeg" });
    expect(
      await readCitedHostFile(join(outside, "banner.webp"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toMatchObject({ status: "image", mediaType: "image/webp" });
    expect(
      await readCitedHostFile(join(outside, "hero.avif"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toMatchObject({ status: "image", mediaType: "image/avif" });
    expect(
      await readCitedHostFile(join(outside, "favicon.ico"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toMatchObject({ status: "image", mediaType: "image/x-icon" });

    // Oversized image returns read-only oversized without staging bytes.
    expect(
      await readCitedHostFile(join(outside, "diagram.png"), {
        maximumBytes: 4,
        protectedRefusal: unprotected,
      }),
    ).toEqual({ status: "read-only", byteLength: pngBytes.byteLength, reason: "oversized" });

    // Non-image binary stays behind the read-only binary notice.
    expect(
      await readCitedHostFile(join(outside, "blob.bin"), {
        maximumBytes: 1024,
        protectedRefusal: unprotected,
      }),
    ).toEqual({ status: "read-only", byteLength: 6, reason: "binary" });
  });
});

describe("placing cited paths for Work and Chat", () => {
  it("places Work cited paths inside main or extra folders as project files and links outside as host files", async () => {
    const extra = join(base, "extra-notes");
    await mkdir(extra, { recursive: true });
    await writeFile(join(extra, "brief.md"), "# Brief\n");
    await symlink(join(outside, "concepts.html"), join(checkout, "escape.html"));

    expect(
      await locateWorkCitedFile({
        mainRoot: checkout,
        written: "src/app.ts",
        extraFolders: [extra],
      }),
    ).toEqual({
      kind: "project",
      workPath: "src/app.ts",
      canonicalPath: join(checkout, "src", "app.ts"),
    });
    expect(
      await locateWorkCitedFile({
        mainRoot: checkout,
        written: join(extra, "brief.md"),
        extraFolders: [extra],
      }),
    ).toEqual({
      kind: "project",
      workPath: join(extra, "brief.md"),
      canonicalPath: join(extra, "brief.md"),
    });
    expect(
      await locateWorkCitedFile({
        mainRoot: checkout,
        written: "escape.html",
        extraFolders: [extra],
      }),
    ).toEqual({
      kind: "host",
      path: join(outside, "concepts.html"),
    });
  });

  it("refuses relative paths for Chat threads and canonicalizes absolute and tilde paths", async () => {
    expect(await locateHostOnlyCitedFile("notes/plan.md", outside)).toEqual({
      kind: "no-folder",
    });
    expect(await locateHostOnlyCitedFile("./concepts.html", outside)).toEqual({
      kind: "no-folder",
    });
    expect(await locateHostOnlyCitedFile("~/concepts.html", outside)).toEqual({
      kind: "host",
      path: join(outside, "concepts.html"),
    });
    expect(await locateHostOnlyCitedFile(join(outside, "gone.md"), outside)).toEqual({
      kind: "missing",
    });
  });
});
