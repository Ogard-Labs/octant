import type { ProviderCliInstallDriverKind } from "@octant/contracts";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import { failureMessage } from "../lib/failureMessage";

/** What came of installing a missing runtime: installed, or the host's sentence. */
export type ProviderCliInstallOutcome =
  | { readonly status: "installed" }
  | { readonly status: "failed"; readonly message: string };

const PROVIDER_UNAVAILABLE = "Octant Provider service is unavailable.";

export async function installProviderCli(
  client: ProviderClient,
  driverKind: ProviderCliInstallDriverKind,
): Promise<ProviderCliInstallOutcome> {
  try {
    // The host answers "installing" before a connection could idle out;
    // asking again, waiting, joins the same installer and never starts another.
    let result = await client.execute({ kind: "install-provider-cli", driverKind });
    while (result.kind === "provider-cli-installed" && result.status === "installing") {
      result = await client.execute({ kind: "install-provider-cli", driverKind, waiting: true });
    }
    if (result.kind !== "provider-cli-installed") {
      throw new Error("Provider returned an invalid install result.");
    }
    return result.status === "installed"
      ? { status: "installed" }
      : { status: "failed", message: result.message };
  } catch (error) {
    return { status: "failed", message: failureMessage(error, PROVIDER_UNAVAILABLE) };
  }
}

export async function stopProviderCliInstall(
  client: ProviderClient,
  driverKind: ProviderCliInstallDriverKind,
): Promise<void> {
  await client.execute({ kind: "stop-provider-cli-install", driverKind }).catch(() => undefined);
}
