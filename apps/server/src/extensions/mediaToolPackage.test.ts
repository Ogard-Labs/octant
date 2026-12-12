import { Schema } from "effect";
import { ExtensionSource } from "@octant/contracts/extensions";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readMediaToolPackage } from "./mediaToolPackage";
import { ExtensionPackageStore } from "./extensionPackageStore";
import { inspectExtensionPackage, type ExtensionArchiveEntry } from "./packageInspector";
import { signPackageEntries } from "./packageSignatureTestFixtures";
import { loadPluginDirectory } from "./pluginDirectoryLoader";

function reading(
  sign?: (entries: ReadonlyArray<ExtensionArchiveEntry>) => ReadonlyArray<ExtensionArchiveEntry>,
) {
  const manifest = {
    provenance: { publisher: "Example Media", canonicalUrl: "https://example.test/media" },
    manifestVersion: 1,
    slug: "example-media-tool",
    displayName: "Example Media Tool",
    version: "1.0.0",
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux"],
      modes: ["chat", "work", "code"],
      providerFamilies: [],
    },
    declaredCapabilities: [],
    components: [
      {
        id: "captioner",
        kind: "media-tool",
        displayName: "Captioner",
        declaredCapabilities: [],
        entryPoint: "tool.mjs",
        mediaTool: {
          portCapabilities: ["image-description"],
          tools: [
            {
              name: "caption_image",
              description: "Describe an attached image using the host port.",
              inputSchema: {
                type: "object",
                properties: { attachmentId: { type: "string" } },
                required: ["attachmentId"],
              },
            },
          ],
        },
      },
    ],
  };
  return readMediaToolPackage({
    layout: "media-tool-package",
    source: Schema.decodeUnknownSync(ExtensionSource)({
      kind: "local-folder",
      sourceRef: "local-media-tool",
    }),
    format: "directory",
    archiveBytes: 1024,
    entries: (sign ?? ((entries) => entries))([
      {
        path: "octant-media-tool.json",
        kind: "file",
        content: Buffer.from(JSON.stringify({ manifest })),
      },
      {
        path: "tool.mjs",
        kind: "file",
        content: Buffer.from(
          'export const mediaToolPlugin = { kind: "media-tool", id: "captioner", modes: ["chat", "work", "code"], createTools: () => undefined };',
        ),
      },
    ]),
    appVersion: "1.0.0",
    platform: "darwin",
  });
}

describe("a signed third-party media-tool package", () => {
  it("records the publisher key that signed it and refuses an invalid signature or executable entry", () => {
    let fingerprint = "";
    const signed = reading((entries) => {
      const signature = signPackageEntries(entries, {
        name: "example-media-tool",
        version: "1.0.0",
      });
      fingerprint = signature.fingerprint;
      return [...entries, signature.entry];
    });
    if (signed.status !== "accepted") throw new Error("expected an accepted package");
    expect(inspectExtensionPackage(signed.resolved).manifest.provenance.publisherKey).toBe(
      fingerprint,
    );

    expect(
      reading((entries) => [
        ...entries,
        signPackageEntries(entries.slice(0, 1), { name: "example-media-tool", version: "1.0.0" })
          .entry,
      ]),
    ).toEqual({ status: "refused", reason: "signature-invalid" });

    expect(
      reading((entries) =>
        entries.map((entry) =>
          entry.path === "tool.mjs" ? { ...entry, executable: true } : entry,
        ),
      ),
    ).toEqual({ status: "refused", reason: "ships-executable" });
  });

  it("is detected as media-tool-package by loadPluginDirectory even beside a plugin.json", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-media-dir-"));
    try {
      await writeFile(join(root, "octant-media-tool.json"), "{}");
      await writeFile(join(root, "plugin.json"), "{}");
      expect((await loadPluginDirectory(root)).format).toBe("media-tool-package");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("installed third-party media-tool modules", () => {
  it("verifies a non-executable module and admits only the fixed confined media-tool worker launch", async () => {
    const value = reading();
    if (value.status !== "accepted") throw new Error("expected package acceptance");
    const inspected = inspectExtensionPackage(value.resolved);
    const directory = await mkdtemp(join(tmpdir(), "octant-media-store-"));
    try {
      const runtime = { kind: "bun", path: "/host/bun" } as const;
      const worker = "/host/mediaToolWorker.mjs";
      const store = new ExtensionPackageStore({
        dataDirectory: directory,
        uuid: randomUUID,
        outsideDriverRuntime: runtime,
        mediaToolWorkerEntryPoint: worker,
      });
      await store.initialize();
      const target = await store.promote(await store.stage(inspected));
      const entry = await store.verifiedModuleEntry(target, "captioner", "media-tool");
      if (entry === undefined) throw new Error("expected verified entry");
      const input = {
        ...target,
        componentId: "captioner",
        entryPoint: entry.entryPoint,
        command: runtime.path,
        args: [worker, entry.entryPoint],
        cwd: entry.packageRoot,
        sandbox: {
          kind: "media-tool",
          runtime: runtime.kind,
          instanceId: "turn-call-1",
          packageRoot: entry.packageRoot,
          temporaryDirectory: "/private/tmp/media-tool",
          workerEntryPoint: worker,
        },
      } as const;
      expect(await store.authorizeRuntimeLaunch(input)).toBe(true);
      expect(await store.authorizeRuntimeLaunch({ ...input, args: [entry.entryPoint] })).toBe(
        false,
      );
      expect(await store.authorizeRuntimeLaunch({ ...input, sandbox: undefined })).toBe(false);
      expect(
        await store.authorizeRuntimeLaunch({
          ...input,
          args: ["/host/other.mjs", entry.entryPoint],
        }),
      ).toBe(false);
      expect(
        await store.authorizeRuntimeLaunch({
          ...input,
          sandbox: { ...input.sandbox, kind: "cloud-machine" },
        }),
      ).toBe(false);
      expect(await store.verifiedEntryPoint(target, "captioner")).toBeUndefined();
    } finally {
      const writable = async (path: string): Promise<void> => {
        await chmod(path, 0o700);
        for (const item of await readdir(path, { withFileTypes: true })) {
          if (item.isDirectory()) await writable(join(path, item.name));
          else await chmod(join(path, item.name), 0o600);
        }
      };
      await writable(directory);
      await rm(directory, { recursive: true, force: true });
    }
  });
});
