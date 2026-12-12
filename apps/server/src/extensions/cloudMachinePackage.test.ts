import { Schema } from "effect";
import { ExtensionSource } from "@octant/contracts/extensions";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readCloudMachinePackage } from "./cloudMachinePackage";
import { ExtensionPackageStore } from "./extensionPackageStore";
import { inspectExtensionPackage, type ExtensionArchiveEntry } from "./packageInspector";
import { signPackageEntries } from "./packageSignatureTestFixtures";
import { loadPluginDirectory } from "./pluginDirectoryLoader";

function reading(
  sign?: (entries: ReadonlyArray<ExtensionArchiveEntry>) => ReadonlyArray<ExtensionArchiveEntry>,
) {
  const manifest = {
    provenance: { publisher: "Example Cloud", canonicalUrl: "https://example.test/cloud" },
    manifestVersion: 1,
    slug: "example-cloud",
    displayName: "Example Cloud",
    version: "1.0.0",
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: ["work", "code"],
      providerFamilies: [],
    },
    declaredCapabilities: ["network", "credentials"],
    components: [
      {
        id: "cloud-machine",
        kind: "cloud-machine-target",
        displayName: "Example Cloud",
        declaredCapabilities: ["network", "credentials"],
        entryPoint: "target.mjs",
        cloudMachineTarget: {
          targetId: "example.cloud/machines",
          hosts: ["api.example.test"],
        },
      },
    ],
  };
  return readCloudMachinePackage({
    layout: "cloud-machine-package",
    source: Schema.decodeUnknownSync(ExtensionSource)({
      kind: "local-folder",
      sourceRef: "local-cloud-machine",
    }),
    format: "directory",
    archiveBytes: 1024,
    entries: (sign ?? ((entries) => entries))([
      {
        path: "octant-cloud-machine.json",
        kind: "file",
        content: Buffer.from(JSON.stringify({ manifest })),
      },
      {
        path: "target.mjs",
        kind: "file",
        content: Buffer.from("export function createCloudMachineTarget() { return {}; }"),
      },
    ]),
    appVersion: "1.0.0",
    platform: "darwin",
  });
}

describe("a signed cloud machine target package", () => {
  it("records the publisher key that signed it and refuses an invalid signature or executable entry", () => {
    let fingerprint = "";
    const signed = reading((entries) => {
      const signature = signPackageEntries(entries, { name: "example-cloud", version: "1.0.0" });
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
        signPackageEntries(entries.slice(0, 1), { name: "example-cloud", version: "1.0.0" }).entry,
      ]),
    ).toEqual({ status: "refused", reason: "signature-invalid" });

    expect(
      reading((entries) =>
        entries.map((entry) =>
          entry.path === "target.mjs" ? { ...entry, executable: true } : entry,
        ),
      ),
    ).toEqual({ status: "refused", reason: "ships-executable" });
  });

  it("is detected as cloud-machine-package by loadPluginDirectory even beside a plugin.json", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-cloud-dir-"));
    try {
      await writeFile(join(root, "octant-cloud-machine.json"), "{}");
      await writeFile(join(root, "plugin.json"), "{}");
      expect((await loadPluginDirectory(root)).format).toBe("cloud-machine-package");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("installed cloud machine target modules", () => {
  it("verifies a non-executable module and admits only the fixed confined worker launch", async () => {
    const value = reading();
    if (value.status !== "accepted") throw new Error("expected package acceptance");
    const inspected = inspectExtensionPackage(value.resolved);
    const directory = await mkdtemp(join(tmpdir(), "octant-cloud-store-"));
    try {
      const runtime = { kind: "bun", path: "/host/bun" } as const;
      const worker = "/host/cloudMachineWorker.mjs";
      const store = new ExtensionPackageStore({
        dataDirectory: directory,
        uuid: randomUUID,
        outsideDriverRuntime: runtime,
        cloudMachineWorkerEntryPoint: worker,
      });
      await store.initialize();
      const target = await store.promote(await store.stage(inspected));
      const entry = await store.verifiedModuleEntry(
        target,
        "cloud-machine",
        "cloud-machine-target",
      );
      if (entry === undefined) throw new Error("expected verified entry");
      const input = {
        ...target,
        componentId: "cloud-machine",
        entryPoint: entry.entryPoint,
        command: runtime.path,
        args: [worker, entry.entryPoint],
        cwd: entry.packageRoot,
        sandbox: {
          kind: "cloud-machine",
          runtime: runtime.kind,
          instanceId: "act-1",
          packageRoot: entry.packageRoot,
          temporaryDirectory: "/private/tmp/cloud-machine",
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
          sandbox: { ...input.sandbox, kind: "canvas-export" },
        }),
      ).toBe(false);
      expect(await store.verifiedEntryPoint(target, "cloud-machine")).toBeUndefined();
    } finally {
      const writable = async (path: string): Promise<void> => {
        await chmod(path, 0o700);
        for (const entry of await readdir(path, { withFileTypes: true })) {
          if (entry.isDirectory()) await writable(join(path, entry.name));
          else await chmod(join(path, entry.name), 0o600);
        }
      };
      await writable(directory);
      await rm(directory, { recursive: true, force: true });
    }
  });
});
