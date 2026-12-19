import {
  decodeProviderInstanceId,
  type AcpAgentProviderInstance,
  type ProviderInstanceId,
} from "@octant/contracts";
import { createHash } from "node:crypto";
import { join } from "node:path";

/** The managed home may already belong to a previous sign-in. Only the public
 * instance UUID determines the subfolder. Keep the exact spelling so IDs that
 * differ only by case remain distinct on case-insensitive volumes. */
export function acpAccountHome(
  managedHome: string,
  instanceId: ProviderInstanceId,
  authentication: AcpAgentProviderInstance["configuration"]["authentication"],
): string {
  if (authentication !== "isolated-google" && authentication !== "isolated-account") {
    return managedHome;
  }
  const uuid = decodeProviderInstanceId(instanceId);
  const suffix = createHash("sha256").update(uuid).digest("hex").slice(0, 32);
  const prefix = authentication === "isolated-google" ? "google-" : "account-";
  return join(managedHome, prefix + suffix);
}
