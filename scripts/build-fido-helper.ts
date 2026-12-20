import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const repositoryRoot = resolve(import.meta.dirname, "..");
const defaultSource = resolve(
  repositoryRoot,
  "apps/desktop/native/fido-helper/OctantFidoHelper.swift",
);
const defaultDestination = resolve(repositoryRoot, "apps/desktop/dist/native/octant-fido-helper");

export const fidoHelperBuildArgs = (source: string, destination: string) => [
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
  destination,
  source,
];

/** The FIDO HID helper is Darwin-only; Linux reads hidraw directly and Windows uses WinWebAuthn. */
export function shouldBuildFidoHelper(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "darwin";
}

function optionValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

export async function buildFidoHelper(
  source = optionValue("--source") ?? defaultSource,
  destination = optionValue("--destination") ?? defaultDestination,
): Promise<void> {
  if (!shouldBuildFidoHelper()) return;
  const resolvedSource = resolve(repositoryRoot, source);
  const resolvedDestination = resolve(repositoryRoot, destination);
  await mkdir(dirname(resolvedDestination), { recursive: true });
  const [command, ...args] = fidoHelperBuildArgs(resolvedSource, resolvedDestination);
  if (command === undefined) throw new Error("Missing swiftc build command.");
  const child = spawn(command, args, {
    stdio: ["ignore", "inherit", "inherit"],
  });
  const [exitCode] = (await once(child, "exit")) as [number | null];
  if (exitCode !== 0) throw new Error("Octant FIDO HID helper build failed.");
  await chmod(resolvedDestination, 0o755);
}

if (import.meta.main) await buildFidoHelper();
