import type { AcpAgentProviderInstance } from "@octant/contracts";
import { createHash } from "node:crypto";
import { join } from "node:path";

/** A previous launch under another sign-in may already have populated the
 * managed home. Also distinguish UUIDs that differ only by case on volumes
 * that treat them as one folder. Never accept an account path from a client. */
export function acpAccountHome(managedHome: string, instance: AcpAgentProviderInstance): string {
  if (instance.configuration.authentication !== "isolated-google") return managedHome;
  const key = createHash("sha256").update(instance.id).digest("hex").slice(0, 32);
  return join(managedHome, "google-" + key);
}
