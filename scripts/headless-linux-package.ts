import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type {
  HeadlessArtifactArch,
  HeadlessArtifactComponent,
  HeadlessArtifactManifest,
} from "@octant/host-runtime";
import type { LinuxHeadlessTarget } from "./package-headless-deb";

export class LinuxEvidenceMismatch extends Error {}

export type LinuxCommand = (command: string, args: readonly string[]) => string;

/** Never include a process's output, paths or environment in the evidence. */
export function linuxCommand(command: string, args: readonly string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 15_000,
    env: { PATH: "/usr/bin:/bin", LC_ALL: "C", XDG_RUNTIME_DIR: `/run/user/${process.getuid?.()}` },
  });
  if (
    result.status !== null &&
    (result.status !== 0 || result.stderr.trim() !== "") &&
    (command.endsWith("readelf") || command.includes("ld-linux"))
  ) {
    throw new LinuxEvidenceMismatch("ELF inspection or glibc dependency resolution failed.");
  }
  if (result.status !== 0 || result.stderr.trim() !== "") {
    throw new Error("A required Linux probe failed or reported a warning.");
  }
  return result.stdout.trim();
}

export function checkLinuxPackage(
  root: string,
  manifest: HeadlessArtifactManifest,
  target: LinuxHeadlessTarget,
) {
  if (
    target !== `${process.platform}-${process.arch}` ||
    target !== `${manifest.target.platform}-${manifest.target.arch}`
  ) {
    throw new LinuxEvidenceMismatch(
      "The requested target, signed package and native Linux runtime must agree.",
    );
  }
  return checkLinuxBinaries(root, manifest.components, manifest.target.arch, linuxCommand);
}

/** Only inspect a verified signed tree. Use the system loader in list mode, never ldd on a download. */
export function checkLinuxBinaries(
  root: string,
  components: readonly Pick<HeadlessArtifactComponent, "role" | "path">[],
  arch: HeadlessArtifactArch,
  run: LinuxCommand,
) {
  const arm = arch === "arm64";
  if (run("/usr/bin/uname", ["-m"]) !== (arm ? "aarch64" : "x86_64")) {
    throw new LinuxEvidenceMismatch("The Linux kernel architecture does not match the package.");
  }
  const glibc = /^glibc (2\.(\d+))$/.exec(run("/usr/bin/getconf", ["GNU_LIBC_VERSION"]));
  if (!glibc?.[1] || Number(glibc[2]) < 35)
    throw new LinuxEvidenceMismatch("This check requires glibc 2.35 or later.");
  const loader = arm ? "/lib/ld-linux-aarch64.so.1" : "/lib64/ld-linux-x86-64.so.2";
  const machine = arm ? "AArch64" : "Advanced Micro Devices X86-64";
  const openTui = `node_modules/@opentui/core-linux-${arch}`;
  const files = components.filter(
    ({ role, path }) =>
      role === "runtime" || role === "native-module" || /\.(?:node|so(?:\.\d+)*)$/.test(path),
  );
  if (
    !files.some(({ role, path }) => role === "runtime" && path === "lib/runtime/bun") ||
    !files.some(({ path }) => path === "lib/server/native/octant-sandbox-launch") ||
    !files.some(({ path }) => path === "lib/server/native/octant-mediation") ||
    !files.some(
      ({ path }) =>
        path === "node_modules/node-pty/build/Release/pty.node" ||
        path === `node_modules/node-pty/prebuilds/linux-${arch}/pty.node`,
    ) ||
    !files.some(({ path }) => path === `${openTui}/libopentui.so`)
  ) {
    throw new LinuxEvidenceMismatch("The package lacks its Linux runtime or native libraries.");
  }
  for (const { path, role } of files) {
    const absolute = join(root, path);
    const elf = run("/usr/bin/readelf", ["-W", "-h", "-l", "-d", absolute]);
    const library = /\.(?:node|so(?:\.\d+)*)$/.test(path);
    // Packaging can stage both OpenTUI variants. Check the optional sibling's
    // ELF architecture too, but only the default library runs under glibc.
    const optionalMusl = path === `${openTui}-musl/libopentui.so`;
    const interpreter = /\[Requesting program interpreter: ([^\]]+)\]/.exec(elf)?.[1];
    const needed = Array.from(
      elf.matchAll(/\(NEEDED\)\s+Shared library: \[([^\]]+)\]/g),
      (match) => match[1],
    );
    const dynamic = needed.length > 0;
    if (
      !/^\s*Class:\s+ELF64\s*$/m.test(elf) ||
      !/^\s*Data:\s+2's complement, little endian\s*$/m.test(elf) ||
      /^\s*Machine:\s+(.+)$/m.exec(elf)?.[1]?.trim() !== machine ||
      !/^\s*Type:\s+(EXEC|DYN)\b/m.test(elf) ||
      !/^\s*LOAD\s/m.test(elf) ||
      (role === "runtime" && interpreter !== loader) ||
      (library && elf.includes("There is no dynamic section")) ||
      (library && !/^\s*Type:\s+DYN\b/m.test(elf)) ||
      (interpreter !== undefined && interpreter !== loader) ||
      (!library && dynamic && interpreter === undefined) ||
      (!dynamic &&
        !elf.includes("There is no dynamic section") &&
        !elf.includes("Dynamic section at offset")) ||
      (!optionalMusl && /musl/i.test(elf))
    ) {
      throw new LinuxEvidenceMismatch("Invalid or incompatible Linux ELF file.");
    }
    // Static helpers need no loader. For dynamic files the glibc loader checks
    // the whole dependency chain, including symbol version requirements.
    if (dynamic && !optionalMusl) {
      const dependencies = run(loader, ["--list", absolute]);
      const resolved = dependencies.split("\n").map((line) => line.trim());
      if (
        /not found|musl/i.test(dependencies) ||
        needed.some(
          (name) =>
            !resolved.some(
              (line) =>
                line.startsWith(`${name} => /`) ||
                (line.startsWith(loader + " ") && loader.endsWith("/" + name)),
            ),
        )
      ) {
        throw new LinuxEvidenceMismatch("Unresolved Linux dependencies.");
      }
    }
  }
  return { glibc: glibc[1], nativeFiles: files.length };
}
