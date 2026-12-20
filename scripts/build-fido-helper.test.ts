import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFidoHelper, fidoHelperBuildArgs, shouldBuildFidoHelper } from "./build-fido-helper";

const repositoryRoot = resolve(import.meta.dirname, "..");

describe("fidoHelperBuildArgs", () => {
  it("builds the IOKit FIDO HID helper for Apple Silicon macOS 14 regardless of the builder", () => {
    expect(fidoHelperBuildArgs("/repo/helper.swift", "/repo/dist/helper")).toEqual([
      "swiftc",
      "-O",
      "-target",
      "arm64-apple-macos14.0",
      "-framework",
      "IOKit",
      "-framework",
      "CoreFoundation",
      "-framework",
      "Foundation",
      "-o",
      "/repo/dist/helper",
      "/repo/helper.swift",
    ]);
  });

  it("skips the Swift FIDO helper off macOS so Linux and Windows builds do not require swiftc", () => {
    expect(shouldBuildFidoHelper("darwin")).toBe(true);
    expect(shouldBuildFidoHelper("linux")).toBe(false);
    expect(shouldBuildFidoHelper("win32")).toBe(false);
  });

  it("restricts IOHIDManager strictly to the FIDO usage page (0xF1D0 / 0x01) without seizing", async () => {
    const source = await readFile(
      resolve(repositoryRoot, "apps/desktop/native/fido-helper/OctantFidoHelper.swift"),
      "utf8",
    );
    expect(source).toContain("private let fidoUsagePage = 0xF1D0");
    expect(source).toContain("private let fidoUsage = 0x01");
    expect(source).toContain("kIOHIDDeviceUsagePageKey");
    expect(source).toContain("kIOHIDDeviceUsageKey");
    expect(source).not.toContain("kIOHIDOptionsTypeSeizeDevice");
  });

  it.runIf(process.platform === "darwin")(
    "compiles and emits ready without opening keyboards or requesting Input Monitoring",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "octant-fido-helper-test-"));
      try {
        const binary = join(dir, "octant-fido-helper");
        await buildFidoHelper(
          resolve(repositoryRoot, "apps/desktop/native/fido-helper/OctantFidoHelper.swift"),
          binary,
        );
        const stdout = await new Promise<string>((resolveOut, rejectOut) => {
          const child = execFile(binary, [], { timeout: 10_000 }, (error, out) => {
            if (error !== null) rejectOut(error);
            else resolveOut(out);
          });
          child.stdin?.end('{"type":"quit"}\n');
        });
        const lines = stdout
          .trim()
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => JSON.parse(line) as { readonly type?: string });
        expect(lines.some((line) => line.type === "ready")).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    // A cold Swift compile on hosted macOS runners has taken over 30s.
    120_000,
  );
});
