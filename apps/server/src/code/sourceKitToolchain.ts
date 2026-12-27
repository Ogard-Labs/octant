import { mkdir, mkdtemp, realpath, stat, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";

const developerDirectories = [
  "/var/select/developer_dir",
  "/var/db/xcode_select_link",
  "/Applications/Xcode.app/Contents/Developer",
  "/Library/Developer/CommandLineTools",
];

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isFile() === true;
}

/** The system shim selects Xcode. A direct server uses its own toolchain. */
async function sourceKitBin(executable: string): Promise<string | undefined> {
  if (executable !== "/usr/bin/sourcekit-lsp") return dirname(executable);
  for (const developer of developerDirectories) {
    for (const subpath of ["Toolchains/XcodeDefault.xctoolchain/usr/bin", "usr/bin"]) {
      const bin = await realpath(join(developer, subpath)).catch(() => undefined);
      if (bin !== undefined && (await isFile(join(bin, "sourcekit-lsp")))) return bin;
    }
  }
  return undefined;
}

/**
 * Swift 6.4 prefers the XPC client, even when sourcekitdInProc is installed.
 * Give the server a private view of the same tools with only the in-process
 * library. The launch already recreates the whole temporary directory, so
 * no links from a previous server are reused. No sandbox roots are added.
 */
export async function macSourceKitEnvironment(
  executable: string,
  temporaryDirectory: string,
): Promise<NodeJS.ProcessEnv> {
  const environment = { SOURCEKIT_LSP_RUN_SOURCEKITD_IN_PROCESS: "1" };
  const bin = await sourceKitBin(executable);
  if (bin === undefined) return environment;
  const lib = join(dirname(bin), "lib");
  const framework = join(lib, "sourcekitdInProc.framework", "sourcekitdInProc");
  const dylib = "libsourcekitdInProc.dylib";
  let inProcess = framework;
  if (!(await isFile(framework))) {
    inProcess = join(lib, dylib);
    if (!(await isFile(inProcess))) return environment;
  }

  const toolchain = await mkdtemp(join(temporaryDirectory, "sourcekit-"));
  const libraries = join(toolchain, "lib");
  await mkdir(libraries, { mode: 0o700 });
  await symlink(bin, join(toolchain, "bin"));
  await symlink(inProcess, join(libraries, dylib));
  for (const name of [
    "libIndexStore.dylib",
    "libSwiftSourceKitClientPlugin.dylib",
    "libSwiftSourceKitPlugin.dylib",
  ]) {
    const path = join(lib, name);
    if (await isFile(path)) await symlink(path, join(libraries, name));
  }
  return { ...environment, SOURCEKIT_TOOLCHAIN_PATH: toolchain };
}
