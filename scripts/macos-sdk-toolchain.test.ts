import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  findMacosToolchain,
  macosSwiftModuleCache,
  macosToolchainCandidates,
} from "./macos-sdk-toolchain";

describe("macOS SDK toolchain", () => {
  it.runIf(process.platform === "darwin")(
    "uses the physical module cache path when the temp directory has an alias",
    async () => {
      const fixture = await realpath(await mkdtemp(join(tmpdir(), "octant-swift-cache-")));
      try {
        const temporaryDirectory = join(fixture, "temp");
        const alias = join(fixture, "alias");
        await mkdir(temporaryDirectory);
        await symlink(temporaryDirectory, alias);
        expect(await macosSwiftModuleCache(alias)).toBe(
          await macosSwiftModuleCache(temporaryDirectory),
        );
      } finally {
        await rm(fixture, { recursive: true, force: true });
      }
    },
  );

  it("keeps the selected Xcode when it already has the macOS 26 SDK", async () => {
    expect(
      await findMacosToolchain(26, {
        listApplications: async () => ["Xcode_26.3.app"],
        sdkVersion: async (directory) => (directory === undefined ? "27.2" : "26.2"),
      }),
    ).toEqual({ kind: "selected" });
  });

  it("finds the newest released Xcode with the SDK when an older one is selected", async () => {
    const asked: Array<string | undefined> = [];
    expect(
      await findMacosToolchain(26, {
        listApplications: async () => [
          "Xcode.app",
          "Xcode_16.4.app",
          "Xcode_26.0.1.app",
          "Xcode_26.3.app",
          "Xcode_27.0_beta.app",
          "Safari.app",
        ],
        sdkVersion: async (directory) => {
          asked.push(directory);
          return directory === undefined ? "15.5" : "26.2";
        },
      }),
    ).toEqual({
      kind: "installed",
      developerDirectory: "/Applications/Xcode_26.3.app/Contents/Developer",
    });
    expect(asked).toEqual([undefined, "/Applications/Xcode_26.3.app/Contents/Developer"]);
  });

  it("finds the macOS 26 SDK in the unversioned Xcode when an older one is selected", async () => {
    expect(
      await findMacosToolchain(26, {
        listApplications: async () => ["Xcode.app", "Xcode_16.4.app", "Xcode-beta.app"],
        sdkVersion: async (directory) =>
          directory === "/Applications/Xcode.app/Contents/Developer" ? "26.2" : "15.5",
      }),
    ).toEqual({
      kind: "installed",
      developerDirectory: "/Applications/Xcode.app/Contents/Developer",
    });
  });

  it("reports no toolchain rather than building against an SDK without the API", async () => {
    expect(
      await findMacosToolchain(26, {
        listApplications: async () => ["Xcode_16.4.app"],
        sdkVersion: async () => "15.5",
      }),
    ).toEqual({ kind: "absent" });
    expect(macosToolchainCandidates(["Xcode_27.0_Release_Candidate.app"])).toEqual([]);
  });
});
