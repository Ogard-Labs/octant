import { validateBootstrapRelativePath } from "./repositoryBootstrapPolicy";

export const DEPENDENCY_CLONE_FOLDER_NAMES = [
  "node_modules",
  "Pods",
  ".turbo",
  ".next/cache",
] as const;

/** Git folds an ignored directory into a single entry. Never walk inside it. */
export function dependencyCloneFolders(
  ignoredDirectories: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const folders = new Set<string>();
  for (const entry of ignoredDirectories) {
    if (!entry.endsWith("/")) continue;
    const directory = entry.slice(0, -1);
    const candidate =
      directory === ".next" || directory.endsWith("/.next") ? `${directory}/cache` : directory;
    if (
      DEPENDENCY_CLONE_FOLDER_NAMES.some(
        (name) => candidate === name || candidate.endsWith(`/${name}`),
      ) &&
      validateBootstrapRelativePath(candidate).ok
    ) {
      folders.add(candidate);
    }
  }
  return [...folders];
}

// A key, certificate or credential file stays excluded even if it also
// carries an environment file prefix (notably .env.keys).
const EXCLUDED_ENV_NAME =
  /[._-](?:keys?|pem|p12|pfx|p8|ppk|crt|cer|der|cert(?:ificate)?s?|jks|keystore|kdbx|credentials?|id_(?:rsa|dsa|ecdsa|ed25519)|npmrc|pypirc|netrc|htpasswd|service[-_]?account|kubeconfig)(?:[._-]|$)/i;

export function envFilesToClone(ignoredFiles: ReadonlyArray<string>): ReadonlyArray<string> {
  return ignoredFiles.filter((path) => {
    const checked = validateBootstrapRelativePath(path);
    if (!checked.ok) return false;
    const name = checked.segments.at(-1) ?? "";
    return /^\.env(?:\.[^/]+)?$/.test(name) && !EXCLUDED_ENV_NAME.test(name);
  });
}
