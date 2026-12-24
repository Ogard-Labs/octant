import { describe, expect, it } from "vitest";
import { checkLinuxBinaries, type LinuxCommand } from "./headless-linux-package";

const binaries = [
  { role: "runtime", path: "lib/runtime/bun" },
  { role: "native-module", path: "lib/server/native/octant-mediation" },
  { role: "native-module", path: "lib/server/native/octant-sandbox-launch" },
  { role: "native-module", path: "node_modules/pty.node" },
  { role: "native-module", path: "node_modules/libopentui.so" },
] as const;

function fixture(arm: boolean): LinuxCommand {
  return (command, args) => {
    if (command === "/usr/bin/uname") return arm ? "aarch64" : "x86_64";
    if (command === "/usr/bin/getconf") return "glibc 2.39";
    const loader = arm ? "/lib/ld-linux-aarch64.so.1" : "/lib64/ld-linux-x86-64.so.2";
    if (command === loader) return "libc.so.6 => /lib/libc.so.6 (0x123)";
    expect(command).toBe("/usr/bin/readelf");
    const file = args.at(-1)!;
    const helper = file.includes("lib/server/native/");
    return `  Class: ELF64
  Data: 2's complement, little endian
  Machine: ${arm ? "AArch64" : "Advanced Micro Devices X86-64"}
  Type: ${helper ? "EXEC" : "DYN"} (ELF file)
  LOAD 0x0000
  ${file.endsWith("bun") ? `[Requesting program interpreter: ${loader}]` : ""}
  ${helper ? "There is no dynamic section in this file." : "0x01 (NEEDED) Shared library: [libc.so.6]"}`;
  };
}

describe("1. Signed Linux package compatibility", () => {
  it.each(["x64", "arm64"] as const)("checks every packaged %s native file", (arch) => {
    const checked: string[] = [];
    const run: LinuxCommand = (command, args) => {
      if (command.endsWith("readelf")) checked.push(args.at(-1)!);
      return fixture(arch === "arm64")(command, args);
    };
    expect(checkLinuxBinaries("/build", binaries, arch, run)).toEqual({
      glibc: "2.39",
      nativeFiles: binaries.length,
    });
    expect(checked).toEqual(binaries.map(({ path }) => `/build/${path}`));
  });

  it.each([
    ["uname", "aarch64"],
    ["getconf", "musl 1.2.5"],
    ["getconf", "glibc 2.34"],
    ["getconf", ""],
    ["ld-linux-x86-64.so.2", "libc.so.6 => not found"],
    ["ld-linux-x86-64.so.2", ""],
  ])("rejects a mismatched or missing %s result (%s)", (name, result) => {
    expect(() =>
      checkLinuxBinaries("/build", binaries, "x64", (command, args) =>
        command.endsWith(name) ? result : fixture(false)(command, args),
      ),
    ).toThrow();
  });

  it.each([
    ["bun", "ld-linux-x86-64.so.2", "ld-musl-x86_64.so.1"],
    ["pty.node", "X86-64", "AArch64"],
    ["libopentui.so", "ELF64", "ELF32"],
    ["octant-mediation", "little endian", "big endian"],
    ["octant-sandbox-launch", "LOAD", ""],
  ])("refuses an incompatible %s even with a matching manifest", (file, from, to) => {
    expect(() =>
      checkLinuxBinaries("/build", binaries, "x64", (command, args) => {
        const output = fixture(false)(command, args);
        return args.at(-1)?.endsWith(file) ? output.replace(from, to) : output;
      }),
    ).toThrow();
  });

  it("requires both packaged executables and native libraries", () => {
    for (const subset of [binaries.slice(1), binaries.slice(0, 3)]) {
      expect(() => checkLinuxBinaries("/build", subset, "x64", fixture(false))).toThrow();
    }
  });
});
