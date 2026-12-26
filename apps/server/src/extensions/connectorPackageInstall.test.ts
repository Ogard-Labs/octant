import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { createConnectorPackageInstaller } from "./connectorPackageInstall";
import type { PackageFetch } from "./packageHttps";

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

const NAME = "@scope/demo-mcp";
const TARBALL_URL = "https://registry.npmjs.org/@scope/demo-mcp/-/demo-mcp-1.0.0.tgz";

function tarballWith(entryText: string): Uint8Array {
  return buildGzipTar([
    { path: "package/package.json", content: '{"name":"@scope/demo-mcp","version":"1.0.0"}' },
    { path: "package/dist/stdio.bundle.mjs", content: entryText },
  ]);
}

function integrityOf(bytes: Uint8Array): string {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

function registry(served: Uint8Array): { fetch: PackageFetch; calls: string[] } {
  const calls: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === TARBALL_URL) return new Response(served as unknown as BodyInit);
    return Response.json({
      versions: { "1.0.0": { version: "1.0.0", dist: { tarball: TARBALL_URL, shasum: "x" } } },
    });
  }) as PackageFetch;
  return { fetch, calls };
}

async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "octant-connector-install-"));
  folders.push(path);
  return path;
}

describe("installing a connector's pinned package", () => {
  it("unpacks the exact tarball the catalog pinned and nothing else", async () => {
    const pinned = tarballWith("export {};\n");
    const { fetch } = registry(pinned);
    const destination = await folder();
    await createConnectorPackageInstaller({ fetch, isFetchAllowed: () => true })({
      package: { name: NAME, version: "1.0.0", integrity: integrityOf(pinned) },
      folder: destination,
    });
    expect(
      await readFile(
        join(destination, "node_modules/@scope/demo-mcp/dist/stdio.bundle.mjs"),
        "utf8",
      ),
    ).toBe("export {};\n");
  });

  it.each([
    { path: "package/bad\u001fpath", content: "control character" },
    { path: "package/../escape", content: "outside" },
    { path: "package/link", kind: "symlink" as const, linkTarget: "target" },
    { path: "package/main.js", content: "duplicate" },
  ])("rejects unsafe member $path before writing any files", async (entry) => {
    const pinned = buildGzipTar([{ path: "package/main.js", content: "safe" }, entry]);
    const { fetch } = registry(pinned);
    const destination = await folder();
    await expect(
      createConnectorPackageInstaller({ fetch, isFetchAllowed: () => true })({
        package: { name: NAME, version: "1.0.0", integrity: integrityOf(pinned) },
        folder: destination,
      }),
    ).rejects.toThrow(/unsafe|unsupported|duplicate/);
    expect(await readdir(destination)).toEqual([]);
  });

  it("installs nothing when the registry serves other bytes than the pin", async () => {
    const pinned = tarballWith("export {};\n");
    const { fetch } = registry(tarballWith("process.exit(1);\n"));
    const destination = await folder();
    await expect(
      createConnectorPackageInstaller({ fetch, isFetchAllowed: () => true })({
        package: { name: NAME, version: "1.0.0", integrity: integrityOf(pinned) },
        folder: destination,
      }),
    ).rejects.toThrow(/integrity/);
    expect(await readdir(destination)).toEqual([]);
  });

  it("sends no request when package downloads are off", async () => {
    const pinned = tarballWith("export {};\n");
    const { fetch, calls } = registry(pinned);
    await expect(
      createConnectorPackageInstaller({ fetch, isFetchAllowed: () => false })({
        package: { name: NAME, version: "1.0.0", integrity: integrityOf(pinned) },
        folder: await folder(),
      }),
    ).rejects.toThrow(/turned off/);
    expect(calls).toEqual([]);
  });
});

interface TarFixtureEntry {
  readonly path: string;
  readonly content?: string | Uint8Array;
  readonly kind?: "file" | "directory" | "symlink";
  readonly linkTarget?: string;
  /** Unix permission bits; defaults to 0o644. */
  readonly mode?: number;
}

function buildGzipTar(entries: ReadonlyArray<TarFixtureEntry>): Uint8Array {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const kind = entry.kind ?? "file";
    const content = kind === "file" ? Buffer.from(entry.content ?? "") : Buffer.alloc(0);
    const header = Buffer.alloc(512, 0);
    header.write(entry.path.slice(0, 100), 0, "utf8");
    header.write(`${(entry.mode ?? 0o644).toString(8).padStart(7, "0")}\0`, 100, "utf8");
    header.write("0000000\0", 108, "utf8");
    header.write("0000000\0", 116, "utf8");
    header.write(`${content.byteLength.toString(8).padStart(11, "0")}\0`, 124, "utf8");
    header.write("00000000000\0", 136, "utf8");
    header.write("        ", 148, "utf8");
    header.write(kind === "symlink" ? "2" : kind === "directory" ? "5" : "0", 156, "utf8");
    if (kind === "symlink") header.write(entry.linkTarget ?? "", 157, "utf8");
    header.write("ustar\0", 257, "utf8");
    header.write("00", 263, "utf8");
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "utf8");
    chunks.push(header);
    if (content.byteLength > 0) {
      chunks.push(content);
      const padding = (512 - (content.byteLength % 512)) % 512;
      if (padding > 0) chunks.push(Buffer.alloc(padding, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks));
}
