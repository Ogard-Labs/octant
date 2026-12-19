import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppReleaseRing, AppUpdateRelease, AppVersion } from "@octant/contracts/app-updates";
import { canonicalReleaseBytes } from "@octant/domain";
import { encodeOwnerReceipt } from "@octant/host-runtime/owner-receipt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFeedVerifier } from "./appUpdateFeed";
import {
  createNightlyInstaller,
  LINUX_NIGHTLY_RECEIPT_FILENAME,
  NIGHTLY_BUNDLE_IDENTIFIER,
  NIGHTLY_LINUX_IMAGE_NAME,
  nativeRefusal,
  nightlyInstallerAuthority,
  nightlyInstallLocation,
  refreshLinuxNightlyReceipt,
  type LinuxNightlyInstallerOptions,
  type NightlyInstallerRole,
} from "./nightlyInstaller";
import {
  REPLACED_PROCESS_VARIABLE,
  createNodePortableImageFiles,
  type PortableImageChild,
  type PortableImageSpawnOptions,
} from "./portableImageUpdate";

const stableKeys = generateKeyPairSync("ed25519");
const previewKeys = generateKeyPairSync("ed25519");
const strangerKeys = generateKeyPairSync("ed25519");
const exported = (pair: typeof stableKeys) =>
  pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");
const trust = {
  stable: [exported(stableKeys)],
  preview: [exported(previewKeys), exported(stableKeys)],
  candidate: [exported(previewKeys), exported(stableKeys)],
};

const archiveBytes = Buffer.from("octant-nightly-0.3.0-preview-arm64.zip");
const nightlyRelease = {
  product: "octant-nightly",
  version: "0.3.0-preview.20261105.2",
  platform: "darwin",
  arch: "arm64",
  ring: "preview",
  url: "https://downloads.example.test/Octant-Nightly-0.3.0-preview.20261105.2-arm64.zip",
  sha256: createHash("sha256").update(archiveBytes).digest("hex"),
  releasedAt: "2026-11-05T02:00:00.000Z",
};

function signedBy(pair: typeof stableKeys, over: Partial<Record<string, unknown>> = {}): unknown {
  const release = { ...nightlyRelease, ...over } as unknown as AppUpdateRelease;
  return {
    schemaVersion: 1,
    release,
    signature: sign(null, canonicalReleaseBytes(release), pair.privateKey).toString("base64"),
  };
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "octant-nightly-installer-"));
  await mkdir(join(root, "Applications", "Octant.app", "Contents", "MacOS"), { recursive: true });
  await mkdir(join(root, "tmp"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A bundle on disk whose Info.plist stand-ins name one bundle id and, optionally, a version. */
async function bundle(path: string, identifier: string, version?: string): Promise<void> {
  await mkdir(join(path, "Contents"), { recursive: true });
  await writeFile(join(path, "Contents", "Info.plist"), identifier);
  if (version !== undefined) await writeFile(join(path, "Contents", "version"), version);
}

function installer(
  options: {
    readonly role?: Partial<NightlyInstallerRole>;
    readonly document?: unknown;
    readonly serves?: Buffer;
    readonly executablePath?: string;
    readonly verdict?: unknown;
    readonly openAnswer?: unknown;
    readonly running?: unknown;
    readonly extracts?: string;
    readonly stallDownloads?: boolean;
  } = {},
) {
  const nightlyPath = join(root, "Applications", "Octant Nightly.app");
  const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
    if (options.stallDownloads === true) {
      // A server that never finishes: only the deadline's abort ends it.
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    }
    if (input.includes("/preview/darwin-arm64.octant-nightly.json")) {
      return Response.json(options.document ?? signedBy(previewKeys));
    }
    if (input.startsWith(nightlyRelease.url)) {
      const bytes = options.serves ?? archiveBytes;
      return new Response(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      );
    }
    return new Response("", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
  const native = {
    verifyNightly: vi.fn(async (_path: string) => options.verdict ?? { kind: "verified" }),
    openNightly: vi.fn(async (_path: string) => options.openAnswer ?? { kind: "started" }),
    nightlyRunning: vi.fn(async () => options.running ?? { kind: "not-running" }),
  };
  const extract = vi.fn(async (_archive: string, destination: string) => {
    await bundle(
      join(destination, options.extracts ?? "Octant Nightly.app"),
      NIGHTLY_BUNDLE_IDENTIFIER,
      nightlyRelease.version,
    );
  });
  const trash = vi.fn(async (path: string) => {
    await rm(path, { recursive: true });
  });
  const role: NightlyInstallerRole = {
    packaged: true,
    flavor: "stable",
    platform: "darwin",
    ring: "candidate" as AppReleaseRing,
    ...options.role,
  };
  const subject = createNightlyInstaller({
    role: () => role,
    executablePath:
      options.executablePath ??
      join(root, "Applications", "Octant.app", "Contents", "MacOS", "Octant"),
    feedBaseUrl: "https://updates.example.test",
    app: { version: "0.2.0-candidate.20261101.1" as AppVersion, platform: "darwin", arch: "arm64" },
    temporaryDirectory: join(root, "tmp"),
    // Only the stalled-download test needs a short deadline; a slow CI runner
    // took longer than 50 ms to serve and hash an ordinary fake download.
    downloadDeadlineMs: options.stallDownloads === true ? 50 : 10_000,
    native: () => native,
    trash,
    verifier: createFeedVerifier(trust),
    fetchImpl,
    extract,
    readBundleIdentifier: async (path) => {
      try {
        return await readFile(join(path, "Contents", "Info.plist"), "utf8");
      } catch {
        return undefined;
      }
    },
    readBundleVersion: async (path) => {
      try {
        return await readFile(join(path, "Contents", "version"), "utf8");
      } catch {
        return undefined;
      }
    },
  });
  return { subject, fetchImpl, native, extract, trash, nightlyPath };
}

describe("where Nightly goes", () => {
  it("places Nightly beside the running Octant and nowhere else", () => {
    expect(nightlyInstallLocation("/Applications/Octant.app/Contents/MacOS/Octant")).toEqual({
      kind: "location",
      octant: "/Applications/Octant.app",
      nightly: "/Applications/Octant Nightly.app",
    });
  });

  it("refuses a launch that is not a plain Octant bundle or was translocated", () => {
    for (const path of [
      "/Applications/Other.app/Contents/MacOS/Octant",
      "relative/Octant.app/Contents/MacOS/Octant",
      "/private/var/folders/x/AppTranslocation/ABC/d/Octant.app/Contents/MacOS/Octant",
      "/Applications/../tmp/Octant.app/Contents/MacOS/Octant",
      "/usr/local/bin/octant",
    ]) {
      expect(nightlyInstallLocation(path)).toEqual({
        kind: "refused",
        refusal: "unsupported-install",
      });
    }
  });
});

describe("who may manage Nightly", () => {
  const base: NightlyInstallerRole = {
    packaged: true,
    flavor: "stable",
    platform: "darwin",
    ring: "candidate",
  };

  it("lets only packaged Octant on Preview install, and never Nightly itself", () => {
    expect(nightlyInstallerAuthority(base)).toEqual({ kind: "manage", install: "allowed" });
    expect(nightlyInstallerAuthority({ ...base, ring: "stable" })).toEqual({
      kind: "manage",
      install: "not-on-preview",
    });
    expect(nightlyInstallerAuthority({ ...base, platform: "linux" })).toEqual({
      kind: "manage",
      install: "allowed",
    });
    expect(nightlyInstallerAuthority({ ...base, platform: "win32" })).toEqual({
      kind: "manage",
      install: "unsupported-platform",
    });
    expect(nightlyInstallerAuthority({ ...base, flavor: "nightly", ring: "preview" })).toEqual({
      kind: "none",
    });
    expect(nightlyInstallerAuthority({ ...base, packaged: false })).toEqual({ kind: "none" });
  });
});

describe("installing Octant Nightly", () => {
  it("installs a preview-signed, hash-matching, Nightly-signed build beside Octant", async () => {
    const { subject, native, nightlyPath, fetchImpl } = installer();

    expect(await subject.state()).toEqual({ status: "not-installed" });
    expect(await subject.install()).toEqual({ status: "installed" });

    expect(await readFile(join(nightlyPath, "Contents", "Info.plist"), "utf8")).toBe(
      NIGHTLY_BUNDLE_IDENTIFIER,
    );
    // The requirement check ran on the extracted copy, before it was moved.
    const [checked] = native.verifyNightly.mock.calls[0] as [string];
    expect(checked).not.toBe(nightlyPath);
    expect(checked.endsWith("/Octant Nightly.app")).toBe(true);
    expect(vi.mocked(fetchImpl).mock.calls[0]?.[0]).toContain(
      "https://updates.example.test/preview/darwin-arm64.octant-nightly.json",
    );
    // No download or staging folder is left behind.
    expect(await readdir(join(root, "tmp"))).toEqual([]);
    expect((await readdir(join(root, "Applications"))).sort()).toEqual([
      "Octant Nightly.app",
      "Octant.app",
    ]);
  });

  it("refuses when Octant is not packaged Octant on Preview, before any request", async () => {
    for (const role of [
      { ring: "stable" as const },
      { packaged: false },
      { flavor: "nightly" as const, ring: "preview" as const },
    ]) {
      const { subject, fetchImpl } = installer({ role });
      const result = await subject.install();
      expect(result.status === "installed").toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
    const { subject } = installer({ role: { ring: "stable" } });
    expect(await subject.install()).toMatchObject({
      status: "not-installed",
      refusal: "not-on-preview",
    });
  });

  it("says installing is not supported on Windows and makes no request", async () => {
    const { subject, fetchImpl } = installer({ role: { platform: "win32" } });

    expect(await subject.state()).toEqual({ status: "unavailable" });
    expect(await subject.install()).toMatchObject({ refusal: "unsupported-platform" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a launch outside a plain Octant bundle without writing anywhere", async () => {
    const { subject, fetchImpl } = installer({
      executablePath: join(root, "Elsewhere", "Octant"),
    });

    expect(await subject.install()).toMatchObject({ refusal: "unsupported-install" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a feed signed for another ring, even by the stable key", async () => {
    const { subject, extract } = installer({
      document: signedBy(stableKeys, { version: "0.3.0-candidate.20261105.1", ring: "candidate" }),
    });

    expect(await subject.install()).toMatchObject({
      status: "not-installed",
      refusal: "wrong-ring",
    });
    expect(extract).not.toHaveBeenCalled();
  });

  it("refuses an Octant build published on the preview ring", async () => {
    const { subject, extract } = installer({
      document: signedBy(previewKeys, { product: "octant" }),
    });

    expect(await subject.install()).toMatchObject({
      status: "not-installed",
      refusal: "wrong-app",
    });
    expect(extract).not.toHaveBeenCalled();
  });

  it("refuses a feed signed by a key the preview ring does not trust", async () => {
    const { subject, extract } = installer({ document: signedBy(strangerKeys) });

    expect(await subject.install()).toMatchObject({ refusal: "untrusted-signature" });
    expect(extract).not.toHaveBeenCalled();
  });

  it("discards a download whose bytes do not match the signed hash", async () => {
    const { subject, extract, nightlyPath } = installer({ serves: Buffer.from("substituted") });

    expect(await subject.install()).toMatchObject({ refusal: "corrupt-artifact" });
    expect(extract).not.toHaveBeenCalled();
    await expect(readdir(nightlyPath)).rejects.toThrow();
  });

  it("never moves an app that fails Nightly's code requirement into place", async () => {
    const { subject, nightlyPath } = installer({
      verdict: { kind: "refused", reason: "invalid-peer" },
    });

    expect(await subject.install()).toMatchObject({
      status: "not-installed",
      refusal: "code-signature",
    });
    await expect(readdir(nightlyPath)).rejects.toThrow();
    expect(await readdir(join(root, "Applications"))).toEqual(["Octant.app"]);
  });

  it("says the signature check could not finish rather than blaming the publisher", async () => {
    const { subject } = installer({ verdict: { kind: "refused", reason: "deadline-exceeded" } });

    expect(await subject.install()).toMatchObject({ refusal: "check-unavailable" });
  });

  it("starts one install for two quick clicks", async () => {
    const { subject, fetchImpl } = installer();

    const [first, second] = await Promise.all([subject.install(), subject.install()]);

    expect(first).toEqual({ status: "installed" });
    expect(second.status === "installed" || second.status === "not-installed").toBe(true);
    expect(second.refusal).toBeUndefined();
    expect(
      vi
        .mocked(fetchImpl)
        .mock.calls.filter(([url]) => String(url).includes("octant-nightly.json")),
    ).toHaveLength(1);
  });

  it("refuses an archive that does not hold exactly Octant Nightly.app", async () => {
    const { subject, native } = installer({ extracts: "Something Else.app" });

    expect(await subject.install()).toMatchObject({ refusal: "code-signature" });
    expect(native.verifyNightly).not.toHaveBeenCalled();
  });

  it("leaves another app at the install location alone", async () => {
    const { subject, nightlyPath, fetchImpl } = installer();
    await bundle(nightlyPath, "com.example.other");

    expect(await subject.install()).toMatchObject({ refusal: "occupied" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await readFile(join(nightlyPath, "Contents", "Info.plist"), "utf8")).toBe(
      "com.example.other",
    );
  });

  it("replaces an installed Nightly with a strictly newer verified one", async () => {
    const { subject, nightlyPath } = installer();
    await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER, "0.3.0-preview.20261104.9");
    await writeFile(join(nightlyPath, "old-build"), "");

    expect(await subject.install()).toEqual({ status: "installed" });
    expect(await readdir(nightlyPath)).toEqual(["Contents"]);
    expect(await readFile(join(nightlyPath, "Contents", "version"), "utf8")).toBe(
      nightlyRelease.version,
    );
  });

  it("never downgrades or reinstalls an installed Nightly from a replayed feed", async () => {
    for (const installed of ["0.3.0-preview.20261105.2", "0.3.0-preview.20261106.1", "0.4.0"]) {
      const { subject, nightlyPath, extract } = installer();
      await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER, installed);

      expect(await subject.install()).toMatchObject({
        status: "installed",
        refusal: "not-newer",
      });
      expect(extract).not.toHaveBeenCalled();
      expect(await readFile(join(nightlyPath, "Contents", "version"), "utf8")).toBe(installed);
      await rm(nightlyPath, { recursive: true });
    }
  });

  it("refuses to replace an installed Nightly whose version cannot be read", async () => {
    for (const installed of [undefined, "", "nightly"]) {
      const { subject, nightlyPath, extract } = installer();
      await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER, installed);

      expect(await subject.install()).toMatchObject({
        status: "installed",
        refusal: "installed-version-unreadable",
      });
      expect(extract).not.toHaveBeenCalled();
      await rm(nightlyPath, { recursive: true });
    }
  });
});

describe("the Octant Nightly row after install", () => {
  it("keeps open and remove on Stable while Nightly is installed, and hides otherwise", async () => {
    const onStable = installer({ role: { ring: "stable" } });
    expect(await onStable.subject.state()).toEqual({ status: "unavailable" });

    await bundle(onStable.nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER);
    expect(await onStable.subject.state()).toEqual({ status: "installed" });

    expect(await onStable.subject.open()).toEqual({ status: "installed" });
    expect(onStable.native.openNightly).toHaveBeenCalledWith(onStable.nightlyPath);

    expect(await onStable.subject.remove()).toEqual({ status: "unavailable" });
    expect(onStable.trash).toHaveBeenCalledWith(onStable.nightlyPath);
  });

  it("never shows the row in Nightly", async () => {
    const { subject, nightlyPath } = installer({ role: { flavor: "nightly", ring: "preview" } });
    await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER);

    expect(await subject.state()).toEqual({ status: "unavailable" });
    expect(await subject.remove()).toEqual({ status: "unavailable" });
  });

  it("refuses to open or trash an app that is not Octant Nightly", async () => {
    const { subject, nightlyPath, native, trash } = installer();
    await bundle(nightlyPath, "com.example.other");

    expect(await subject.open()).toMatchObject({ refusal: "not-installed" });
    expect(await subject.remove()).toMatchObject({ refusal: "not-installed" });
    expect(native.openNightly).not.toHaveBeenCalled();
    expect(trash).not.toHaveBeenCalled();
  });
});

describe("native answers", () => {
  it("blames the signature only when the check ran and refused", () => {
    expect(nativeRefusal({ kind: "refused", reason: "invalid-peer" })).toBe("code-signature");
    expect(nativeRefusal({ kind: "refused", reason: "unsigned-build" })).toBe("code-signature");
    expect(nativeRefusal({ kind: "refused", reason: "incompatible-host" })).toBe("code-signature");
    expect(nativeRefusal({ kind: "refused", reason: "launch-failed" })).toBe("launch-failed");
    expect(nativeRefusal({ kind: "refused", reason: "not-installed" })).toBe("not-installed");
    for (const value of [
      { kind: "refused", reason: "deadline-exceeded" },
      { kind: "refused", reason: "native-unavailable" },
      undefined,
    ])
      expect(nativeRefusal(value)).toBe("check-unavailable");
  });
});

describe("protecting an installed Nightly", () => {
  it("moves the previous copy to the Trash after an upgrade instead of deleting it", async () => {
    const { subject, nightlyPath, trash } = installer();
    await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER, "0.3.0-preview.20261104.9");

    expect(await subject.install()).toEqual({ status: "installed" });
    const [trashed] = trash.mock.calls[0] as [string];
    expect(trashed.endsWith("/previous.app")).toBe(true);
  });

  it("refuses to replace or remove Nightly while it is running", async () => {
    const replace = installer({ running: { kind: "running" } });
    await bundle(replace.nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER, "0.3.0-preview.20261104.9");
    expect(await replace.subject.install()).toMatchObject({
      status: "installed",
      refusal: "nightly-running",
      message: expect.stringContaining("Quit Octant Nightly first"),
    });
    expect(replace.extract).not.toHaveBeenCalled();
    expect(await replace.subject.remove()).toMatchObject({ refusal: "nightly-running" });
    expect(replace.trash).not.toHaveBeenCalled();
  });

  it("refuses to remove when it cannot tell whether Nightly is running", async () => {
    const { subject, nightlyPath, trash } = installer({
      running: { kind: "refused", reason: "native-unavailable" },
    });
    await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER);

    expect(await subject.remove()).toMatchObject({ refusal: "check-unavailable" });
    expect(trash).not.toHaveBeenCalled();
  });

  it("trashes only a bundle that verifies as Nightly", async () => {
    const { subject, nightlyPath, trash } = installer({
      verdict: { kind: "refused", reason: "invalid-peer" },
    });
    await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER);

    expect(await subject.remove()).toMatchObject({
      status: "installed",
      refusal: "remove-unverified",
    });
    expect(trash).not.toHaveBeenCalled();
  });

  it("says macOS did not open Nightly rather than blaming its signature", async () => {
    const { subject, nightlyPath } = installer({
      openAnswer: { kind: "refused", reason: "launch-failed" },
    });
    await bundle(nightlyPath, NIGHTLY_BUNDLE_IDENTIFIER);

    expect(await subject.open()).toMatchObject({ refusal: "launch-failed" });
  });

  it("stops a download that does not finish within its deadline", async () => {
    const { subject, extract } = installer({ stallDownloads: true });

    expect(await subject.install()).toMatchObject({
      status: "not-installed",
      refusal: "timed-out",
    });
    expect(extract).not.toHaveBeenCalled();
    // The claim is released, so the person can try again.
    expect(await subject.state()).toEqual({ status: "not-installed" });
  });
});

function appImageBytes(marker: string): Buffer {
  const payload = Buffer.from(marker);
  const bytes = Buffer.alloc(11 + payload.byteLength);
  bytes[8] = 0x41;
  bytes[9] = 0x49;
  bytes[10] = 0x02;
  payload.copy(bytes, 11);
  return bytes;
}

describe("installing Octant Nightly on Linux AppImage", () => {
  async function linuxInstaller(
    options: {
      readonly role?: Partial<NightlyInstallerRole>;
      readonly version?: string;
      readonly bytes?: Buffer;
      readonly serves?: Buffer;
      readonly document?: unknown;
      readonly appImageEnv?: string | undefined;
      readonly octantFileName?: string;
      readonly extraEnv?: Readonly<Record<string, string | undefined>>;
      readonly writable?: boolean;
      readonly alivePids?: ReadonlySet<number>;
      readonly failSpawn?: boolean;
    } = {},
  ) {
    const appsDir = join(root, "linux-apps");
    const windowStorage = join(root, "nightly-config");
    const testHostData = join(root, "nightly-data");
    await mkdir(appsDir, { recursive: true });
    const octantPath = join(appsDir, options.octantFileName ?? "Octant.AppImage");
    await writeFile(octantPath, appImageBytes("stable-octant"));
    await chmod(octantPath, 0o755);
    const nightlyPath = join(appsDir, NIGHTLY_LINUX_IMAGE_NAME);
    const receiptPath = join(windowStorage, LINUX_NIGHTLY_RECEIPT_FILENAME);
    const image = options.bytes ?? appImageBytes("nightly-v1");
    const releaseUrl = "https://downloads.example.test/Octant-Nightly-linux-x64.AppImage";
    const document =
      options.document ??
      signedBy(previewKeys, {
        version: options.version ?? "0.3.0-preview.20261218.1",
        platform: "linux",
        arch: "x64",
        url: releaseUrl,
        sha256: createHash("sha256").update(image).digest("hex"),
      });
    const fetchImpl = vi.fn(async (input: string) => {
      if (input.includes("/preview/linux-x64.octant-nightly.json")) {
        return Response.json(document);
      }
      if (input.startsWith(releaseUrl)) {
        const bytes = options.serves ?? image;
        return new Response(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
        );
      }
      return new Response("", { status: 404 });
    }) as unknown as typeof globalThis.fetch;
    const spawned: Array<{ readonly path: string; readonly options: PortableImageSpawnOptions }> =
      [];
    const spawnImpl = (
      path: string,
      _args: readonly string[],
      spawnOptions: PortableImageSpawnOptions,
    ): PortableImageChild => {
      spawned.push({ path, options: spawnOptions });
      return {
        once: (event, listener) => {
          if (options.failSpawn === true) {
            if (event === "error") listener(new Error("exec failed"));
            return;
          }
          if (event === "spawn") listener();
        },
        unref: () => undefined,
      };
    };
    const trash = vi.fn(async (path: string) => {
      await rm(path, { recursive: true });
    });
    const baseFiles = createNodePortableImageFiles();
    const files =
      options.writable === undefined
        ? baseFiles
        : { ...baseFiles, canWrite: async () => options.writable === true };
    const env: Record<string, string | undefined> = {
      PATH: "/usr/bin",
      DISPLAY: ":99",
      APPDIR: "/tmp/.mount_octant",
      [REPLACED_PROCESS_VARIABLE]: "999",
      OCTANT_DATA_DIR: "/tmp/stable-data",
      OCTANT_SERVER_PORT: "13773",
      OCTANT_PACKAGED_RUNTIME: "1",
      ELECTRON_RUN_AS_NODE: "1",
      ...options.extraEnv,
      APPIMAGE: "appImageEnv" in options ? options.appImageEnv : octantPath,
    };
    const role: NightlyInstallerRole = {
      packaged: true,
      flavor: "stable",
      platform: "linux",
      ring: "candidate",
      ...options.role,
    };
    const linux: LinuxNightlyInstallerOptions = {
      windowStorageDirectory: windowStorage,
      testHostDataDirectory: testHostData,
      env,
      files,
      spawnImpl,
      isProcessAlive: (pid) => options.alivePids?.has(pid) ?? false,
    };
    const subject = createNightlyInstaller({
      role: () => role,
      executablePath: "/tmp/.mount_octant/octant",
      feedBaseUrl: "https://updates.example.test",
      app: { version: "0.2.0-candidate.20261201.1" as AppVersion, platform: "linux", arch: "x64" },
      temporaryDirectory: join(root, "tmp"),
      native: () => undefined,
      trash,
      linux,
      verifier: createFeedVerifier(trust),
      fetchImpl,
    });
    return {
      subject,
      appsDir,
      windowStorage,
      testHostData,
      octantPath,
      nightlyPath,
      receiptPath,
      image,
      fetchImpl,
      spawned,
      trash,
    };
  }

  it("installs a signed preview AppImage beside Octant, writes a private receipt, opens, and removes it", async () => {
    const ctx = await linuxInstaller();

    expect(await ctx.subject.state()).toEqual({ status: "not-installed" });
    expect(await ctx.subject.install()).toEqual({ status: "installed" });

    expect(vi.mocked(ctx.fetchImpl).mock.calls[0]?.[0]).toContain(
      "https://updates.example.test/preview/linux-x64.octant-nightly.json",
    );
    expect(await readFile(ctx.nightlyPath)).toEqual(ctx.image);
    expect((await stat(ctx.nightlyPath)).mode & 0o777).toBe(0o755);
    expect((await stat(ctx.receiptPath)).mode & 0o777).toBe(0o600);
    expect((await readdir(ctx.appsDir)).sort()).toEqual([
      NIGHTLY_LINUX_IMAGE_NAME,
      "Octant.AppImage",
    ]);

    expect(await ctx.subject.open()).toEqual({ status: "installed" });
    expect(ctx.spawned).toHaveLength(1);
    const launch = ctx.spawned[0];
    expect(launch).toBeDefined();
    if (launch === undefined) return;
    expect(launch.path).toBe(ctx.nightlyPath);
    expect(launch.options.detached).toBe(true);
    expect(launch.options.env.DISPLAY).toBe(":99");
    expect(launch.options.env.APPIMAGE).toBeUndefined();
    expect(launch.options.env.APPDIR).toBeUndefined();
    expect(launch.options.env[REPLACED_PROCESS_VARIABLE]).toBeUndefined();
    expect(launch.options.env.OCTANT_DATA_DIR).toBeUndefined();
    expect(launch.options.env.OCTANT_SERVER_PORT).toBeUndefined();
    expect(launch.options.env.OCTANT_PACKAGED_RUNTIME).toBeUndefined();
    expect(launch.options.env.ELECTRON_RUN_AS_NODE).toBeUndefined();

    expect(await ctx.subject.remove()).toEqual({ status: "not-installed" });
    expect(ctx.trash).toHaveBeenCalledWith(ctx.nightlyPath);
    await expect(lstat(ctx.receiptPath)).rejects.toThrow();
  });

  it("refuses installs outside an AppImage, in read-only folders, and when running as the target name", async () => {
    const notPortable = await linuxInstaller({ appImageEnv: undefined });
    expect(await notPortable.subject.install()).toMatchObject({
      refusal: "unsupported-install",
      message: expect.stringContaining("AppImage"),
    });
    expect(notPortable.fetchImpl).not.toHaveBeenCalled();

    const readOnly = await linuxInstaller({ writable: false });
    expect(await readOnly.subject.install()).toMatchObject({ refusal: "not-writable" });
    expect(readOnly.fetchImpl).not.toHaveBeenCalled();

    const sameName = await linuxInstaller({ octantFileName: NIGHTLY_LINUX_IMAGE_NAME });
    expect(await sameName.subject.install()).toMatchObject({ refusal: "occupied" });
    expect(sameName.fetchImpl).not.toHaveBeenCalled();
  });

  it("detects and opens an installed Nightly in a read-only folder while refusing remove", async () => {
    const initial = await linuxInstaller();
    expect(await initial.subject.install()).toEqual({ status: "installed" });

    const readOnly = await linuxInstaller({ writable: false });
    expect(await readOnly.subject.state()).toEqual({ status: "installed" });
    expect(await readOnly.subject.open()).toEqual({ status: "installed" });
    expect(readOnly.spawned).toHaveLength(1);
    expect(await readOnly.subject.remove()).toMatchObject({
      status: "installed",
      refusal: "not-writable",
    });
    expect(readOnly.trash).not.toHaveBeenCalled();
  });

  it("leaves unrelated files and symlinks alone at the target path", async () => {
    const ctx = await linuxInstaller();
    await writeFile(ctx.nightlyPath, appImageBytes("unmanaged-download"));
    expect(await ctx.subject.install()).toMatchObject({ refusal: "occupied" });
    expect(await ctx.subject.open()).toMatchObject({ refusal: "not-installed" });
    expect(await ctx.subject.remove()).toMatchObject({ refusal: "not-installed" });
    expect(ctx.fetchImpl).not.toHaveBeenCalled();

    await rm(ctx.nightlyPath);
    await symlink(ctx.octantPath, ctx.nightlyPath);
    expect(await ctx.subject.install()).toMatchObject({ refusal: "occupied" });
  });

  it("refuses a signed download that lacks the type-2 AppImage header", async () => {
    const ctx = await linuxInstaller({ bytes: Buffer.from("not-an-appimage-at-all") });
    expect(await ctx.subject.install()).toMatchObject({ refusal: "corrupt-artifact" });
    await expect(lstat(ctx.nightlyPath)).rejects.toThrow();
  });

  it("upgrades only to a strictly newer build and refuses downgrades or tampered files", async () => {
    const v1 = await linuxInstaller({ version: "0.3.0-preview.20261218.1" });
    expect(await v1.subject.install()).toEqual({ status: "installed" });

    const same = await linuxInstaller({ version: "0.3.0-preview.20261218.1" });
    expect(await same.subject.install()).toMatchObject({
      status: "installed",
      refusal: "not-newer",
    });

    const v2 = await linuxInstaller({
      version: "0.3.0-preview.20261218.2",
      bytes: appImageBytes("nightly-v2"),
    });
    expect(await v2.subject.install()).toEqual({ status: "installed" });
    expect(await readFile(v2.nightlyPath)).toEqual(appImageBytes("nightly-v2"));
    expect(v2.trash).toHaveBeenCalledTimes(1);

    // Tamper with the installed file in place (keeping type-2 header).
    await writeFile(v2.nightlyPath, appImageBytes("tampered-v2"));
    const v3 = await linuxInstaller({ version: "0.3.0-preview.20261218.3" });
    expect(await v3.subject.install()).toMatchObject({
      status: "installed",
      refusal: "installed-version-unreadable",
    });
    expect(await v3.subject.open()).toMatchObject({
      status: "installed",
      refusal: "code-signature",
    });
    expect(await v3.subject.remove()).toMatchObject({
      status: "installed",
      refusal: "remove-unverified",
    });
    expect(v3.trash).not.toHaveBeenCalled();
  });

  it("refuses replace and remove while SingletonLock or owner.json shows Nightly running, or fails closed on unreadable lock", async () => {
    const initial = await linuxInstaller({ version: "0.3.0-preview.20261218.1" });
    expect(await initial.subject.install()).toEqual({ status: "installed" });

    await symlink("devbox01-43210", join(initial.windowStorage, "SingletonLock"));
    const runningLock = await linuxInstaller({
      version: "0.3.0-preview.20261218.2",
      alivePids: new Set([43210]),
    });
    expect(await runningLock.subject.install()).toMatchObject({ refusal: "nightly-running" });
    expect(await runningLock.subject.remove()).toMatchObject({ refusal: "nightly-running" });

    // Non-symlink SingletonLock fails closed.
    await rm(join(initial.windowStorage, "SingletonLock"));
    await writeFile(join(initial.windowStorage, "SingletonLock"), "not-a-symlink");
    const badLock = await linuxInstaller({ version: "0.3.0-preview.20261218.2" });
    expect(await badLock.subject.remove()).toMatchObject({ refusal: "check-unavailable" });
    await rm(join(initial.windowStorage, "SingletonLock"));

    // Malformed owner receipt fails closed; valid live receipt refuses as running.
    await mkdir(join(initial.testHostData, "run"), { recursive: true });
    await writeFile(join(initial.testHostData, "run", "owner.json"), "{not-valid");
    const badOwner = await linuxInstaller({ version: "0.3.0-preview.20261218.2" });
    expect(await badOwner.subject.remove()).toMatchObject({ refusal: "check-unavailable" });

    await writeFile(
      join(initial.testHostData, "run", "owner.json"),
      encodeOwnerReceipt({
        schemaVersion: 1,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "22222222-2222-4222-8222-222222222222",
        endpoint: join(initial.testHostData, "run", "host.sock"),
        pid: 54321,
        processStart: "123456",
        serverVersion: "0.3.0-preview.20261218.1",
        wireVersion: "1",
        serviceMode: "desktop",
        nonceDigest: "a".repeat(64),
        createdAt: "2026-12-18T12:00:00.000Z",
      }),
    );
    const runningOwner = await linuxInstaller({
      version: "0.3.0-preview.20261218.2",
      alivePids: new Set([54321]),
    });
    expect(await runningOwner.subject.remove()).toMatchObject({ refusal: "nightly-running" });

    const failingOpen = await linuxInstaller({ failSpawn: true });
    expect(await failingOpen.subject.open()).toMatchObject({
      status: "installed",
      refusal: "launch-failed",
      message: expect.stringContaining("AppImage"),
    });
  });

  it("refreshes the receipt after Nightly self-updates the same path and ignores unmanaged paths", async () => {
    const initial = await linuxInstaller({ version: "0.3.0-preview.20261218.1" });
    expect(await initial.subject.install()).toEqual({ status: "installed" });

    const next = appImageBytes("self-updated-v2");
    await rm(initial.nightlyPath);
    await writeFile(initial.nightlyPath, next);
    await chmod(initial.nightlyPath, 0o755);

    await refreshLinuxNightlyReceipt({
      windowStorageDirectory: initial.windowStorage,
      imagePath: join(initial.appsDir, "Other.AppImage"),
      version: "0.3.0-preview.20261218.9",
      sha256: createHash("sha256").update(next).digest("hex"),
      size: next.byteLength,
    });
    await refreshLinuxNightlyReceipt({
      windowStorageDirectory: initial.windowStorage,
      imagePath: initial.nightlyPath,
      version: "0.3.0-preview.20261218.2",
      sha256: createHash("sha256").update(next).digest("hex"),
      size: next.byteLength,
    });

    const after = await linuxInstaller({ version: "0.3.0-preview.20261218.2" });
    expect(await after.subject.open()).toEqual({ status: "installed" });
    expect(await after.subject.install()).toMatchObject({
      status: "installed",
      refusal: "not-newer",
    });
  });
});
