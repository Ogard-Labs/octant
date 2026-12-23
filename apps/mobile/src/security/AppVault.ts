export type DeviceAuthenticationReason = "unlock" | "approve" | "reject" | "revoke";

export interface DeviceAuthenticator {
  readonly hasDeviceCredential: () => Promise<boolean>;
  readonly authenticate: (input: {
    readonly reason: DeviceAuthenticationReason;
    readonly promptMessage: string;
  }) => Promise<"confirmed" | "denied" | "unavailable">;
}

export type AppVaultUnlockResult =
  | { readonly status: "unlocked" }
  | { readonly status: "locked"; readonly reason: string };

const APP_SWITCH_GRACE_MS = 30_000;

/** Only a previously unlocked visit supplies a duration on return. */
export function canResumeAppVault(awayMs: number | undefined): boolean {
  return awayMs !== undefined && awayMs >= 0 && awayMs < APP_SWITCH_GRACE_MS;
}

export async function unlockAppVault(
  authenticator: DeviceAuthenticator,
  awayMs?: number,
): Promise<AppVaultUnlockResult> {
  let hasDeviceCredential: boolean;
  try {
    hasDeviceCredential = await authenticator.hasDeviceCredential();
  } catch {
    return {
      status: "locked",
      reason: "Device authentication is unavailable right now.",
    };
  }
  if (!hasDeviceCredential) {
    return {
      status: "locked",
      reason: "Set a device passcode or biometric before opening Octant.",
    };
  }
  if (canResumeAppVault(awayMs)) return { status: "unlocked" };
  let outcome: Awaited<ReturnType<DeviceAuthenticator["authenticate"]>>;
  try {
    outcome = await authenticator.authenticate({
      reason: "unlock",
      promptMessage: "Unlock Octant",
    });
  } catch {
    outcome = "unavailable";
  }
  if (outcome === "confirmed") return { status: "unlocked" };
  if (outcome === "denied") {
    return { status: "locked", reason: "Authentication cancelled." };
  }
  return {
    status: "locked",
    reason: "Device authentication is unavailable right now.",
  };
}
