import type { ProviderCliInstallDriverKind, ProviderDriverKind } from "@octant/contracts";

/** The runtimes Octant can install on request. */
export function installableDriverKind(
  driverKind: ProviderDriverKind,
): ProviderCliInstallDriverKind | undefined {
  return driverKind === "claude" || driverKind === "codex" || driverKind === "antigravity"
    ? driverKind
    : undefined;
}

const INSTALLER_SITE: Record<ProviderCliInstallDriverKind, string> = {
  claude: "claude.ai",
  codex: "chatgpt.com",
  antigravity: "antigravity.google",
};

/** Says, before the click, what runs and where it comes from. */
export function providerCliInstallSentence(
  driverKind: ProviderCliInstallDriverKind,
  name: string,
): string {
  return `Downloads ${name}'s installer from ${INSTALLER_SITE[driverKind]} and runs it on this computer as you, then switches ${name} on. Octant cannot check the installer.`;
}
