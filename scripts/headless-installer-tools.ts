import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

// Exercise the installer without a developer runtime. Apple’s system LibreSSL
// lacks Ed25519 -rawin, so use a compatible OpenSSL keg on macOS if available.
const candidates =
  process.platform === "darwin"
    ? [
        "/opt/homebrew/opt/openssl/bin",
        "/opt/homebrew/opt/openssl@3/bin",
        "/usr/local/opt/openssl@3/bin",
        "/usr/bin",
      ]
    : ["/usr/bin"];
export const verifier = candidates
  .map((dir) => join(dir, "openssl"))
  .find((path) => {
    if (!existsSync(path)) return false;
    const result = spawnSync(path, ["pkeyutl", "-help"], { encoding: "utf8" });
    return result.status === 0 && (result.stdout + result.stderr).includes("-rawin");
  });
export const installerPath =
  verifier && dirname(verifier) !== "/usr/bin"
    ? `${dirname(verifier)}:/usr/bin:/bin`
    : "/usr/bin:/bin";
