import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

// The official Claude in Chrome Web Store id. Claude itself checks extension
// state, account eligibility, organization policy and site permissions.
const EXTENSION = "fcoeoabgfenejglbffodgkkbkcdhcgfn";

function profileRoots(home: string, platform: NodeJS.Platform): readonly string[] {
  if (platform === "darwin") {
    return [
      "Google/Chrome",
      "Microsoft Edge",
      "BraveSoftware/Brave-Browser",
      "Arc/User Data",
      "Chromium",
      "Vivaldi",
      "com.operasoftware.Opera",
    ].map((name) => join(home, "Library", "Application Support", name));
  }
  if (platform === "linux") {
    return [
      "google-chrome",
      "microsoft-edge",
      "BraveSoftware/Brave-Browser",
      "chromium",
      "vivaldi",
      "opera",
    ].map((name) => join(home, ".config", name));
  }
  if (platform === "win32") {
    return ["Google/Chrome", "Microsoft/Edge", "BraveSoftware/Brave-Browser", "Chromium", "Vivaldi"]
      .map((name) => join(home, "AppData", "Local", name, "User Data"))
      .concat(join(home, "AppData", "Roaming", "Opera Software", "Opera Stable"));
  }
  return [];
}

async function subfolders(path: string): Promise<readonly string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** Check the installed version's manifest path only. No browser data or profile names leave the probe. */
export async function claudeChromeInstalled(
  home: string,
  platform: NodeJS.Platform,
): Promise<boolean> {
  for (const root of profileRoots(home, platform)) {
    const folders = await subfolders(root);
    const profiles = folders.filter((name) => /^(Default|Profile \d+)$/.test(name));
    if (folders.includes("Extensions")) profiles.push("");
    for (const profile of profiles) {
      const extension = join(root, profile, "Extensions", EXTENSION);
      for (const version of await subfolders(extension)) {
        // Chromium names installations <version>_<revision>. Claude requires 1.0.36+.
        if (!/^\d+\.\d+\.\d+(?:\.\d+)?_\d+$/.test(version)) continue;
        const [major = 0, minor = 0, patch = 0] =
          version.split("_")[0]?.split(".").map(Number) ?? [];
        if (major < 1 || (major === 1 && minor === 0 && patch < 36)) continue;
        const manifest = await lstat(join(extension, version, "manifest.json")).catch(
          () => undefined,
        );
        if (manifest?.isFile()) return true;
      }
    }
  }
  return false;
}
