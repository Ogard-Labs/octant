import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { locateCitedFile, readCitedHostFile } from "./citedFile";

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
});
