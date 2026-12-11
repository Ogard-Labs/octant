import { describe, expect, it } from "vitest";
import { readCloudMachinePackageDocument } from "./cloudMachinePackage";

function entry(hosts: ReadonlyArray<string> = ["api.example.test", "*.compute.example.test"]) {
  return {
    manifest: {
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
          entryPoint: "dist/target.mjs",
          cloudMachineTarget: {
            targetId: "example.cloud/machines",
            hosts,
          },
        },
      ],
    },
  };
}

describe("Cloud machine package documents", () => {
  it("accepts a portable author-owned module with explicit HTTPS host patterns", () => {
    expect(readCloudMachinePackageDocument(entry()).status).toBe("accepted");
  });

  it.each([
    "https://api.example.test",
    "api.example.test:8443",
    "api.example.test/v1",
    "*.test",
    "localhost",
    "127.0.0.1",
    "*.127.0.0.1",
    "user@api.example.test",
  ])("refuses an invalid declared host pattern: %s", (host) => {
    expect(readCloudMachinePackageDocument(entry([host])).status).toBe("refused");
  });

  it("refuses host-assigned fields, missing network capability, disallowed capabilities, and non-JS entry points", () => {
    const value = entry();
    expect(
      readCloudMachinePackageDocument({
        manifest: { ...value.manifest, extensionId: "30000000-0000-4000-8000-000000000001" },
      }),
    ).toMatchObject({ status: "refused", reason: "host-assigned-field" });

    expect(
      readCloudMachinePackageDocument({
        manifest: {
          ...value.manifest,
          declaredCapabilities: ["credentials"],
          components: [{ ...value.manifest.components[0], declaredCapabilities: ["credentials"] }],
        },
      }),
    ).toMatchObject({ status: "refused", reason: "declares-capabilities" });

    expect(
      readCloudMachinePackageDocument({
        manifest: {
          ...value.manifest,
          declaredCapabilities: ["network", "filesystem"],
          components: [
            { ...value.manifest.components[0], declaredCapabilities: ["network", "filesystem"] },
          ],
        },
      }),
    ).toMatchObject({ status: "refused", reason: "declares-capabilities" });

    expect(
      readCloudMachinePackageDocument({
        manifest: {
          ...value.manifest,
          components: [{ ...value.manifest.components[0], entryPoint: "bin/target.sh" }],
        },
      }),
    ).toMatchObject({ status: "refused", reason: "entry-point-invalid" });
  });
});
