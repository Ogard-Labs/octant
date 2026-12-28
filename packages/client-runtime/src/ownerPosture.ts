import {
  decodeOwnerPostureTargets,
  decodeOwnerPostureChangeRequest,
  type OwnerPostureTarget,
  type OwnerPosture,
} from "@octant/contracts";
import { accessLevelName } from "@octant/domain/access-level-names";
import { ownerActionNotice } from "./ownerAlerts";
import type { OwnerAdministrationClient, OwnerActionResult } from "./hubOwnerClient";

export type OwnerPostureReading =
  | { readonly status: "read"; readonly targets: ReadonlyArray<OwnerPostureTarget> }
  | { readonly status: "problem"; readonly message: string };
export async function readOwnerPostures(
  client: Partial<Pick<OwnerAdministrationClient, "listPostures">>,
): Promise<OwnerPostureReading> {
  try {
    if (client.listPostures === undefined)
      return { status: "problem", message: "Access recovery is unavailable on this client." };
    const result = await client.listPostures();
    if (
      result.status === "done" &&
      typeof result.body === "object" &&
      result.body !== null &&
      "targets" in result.body
    ) {
      return { status: "read", targets: decodeOwnerPostureTargets(result.body.targets) };
    }
    return { status: "problem", message: ownerActionNotice(result, "").message };
  } catch {
    return { status: "problem", message: "Could not read access levels. Refresh to try again." };
  }
}
/** Uses only the authoritative reading the person selected; never retries a write. */
export async function changeOwnerPosture(
  client: Partial<Pick<OwnerAdministrationClient, "changePosture">>,
  before: OwnerPosture,
  posture: OwnerPosture["posture"],
): Promise<OwnerActionResult> {
  if (!ownerPostureLevels(before).includes(posture))
    return { status: "refused", kind: "unsupported" };
  try {
    if (client.changePosture === undefined) return { status: "refused", kind: "unsupported" };
    if (before.subject.kind === "thread.folder") {
      return await client.changePosture(
        decodeOwnerPostureChangeRequest({
          subject: before.subject,
          expectedVersion: before.version,
          posture,
        }),
      );
    }
    return await client.changePosture(
      decodeOwnerPostureChangeRequest({
        subject: before.subject,
        expectedVersion: before.version,
        posture,
        persistence:
          posture === "full-access" || before.subject.kind === "project"
            ? posture === "full-access"
              ? "project-default"
              : "current-session"
            : (("persistence" in before ? before.persistence : undefined) ?? "current-session"),
      }),
    );
  } catch {
    return { status: "unreachable" };
  }
}

/** A reviewer stays as the thread chose it; changing posture does not grant one. */
export function ownerPostureLabel(posture: OwnerPosture, requested = posture.posture): string {
  if (posture.subject.kind === "project")
    return requested === "full-access" ? "Remember Full access" : "Do not remember Full access";
  return accessLevelName(requested, "autoApprove" in posture && posture.autoApprove === true);
}

/** Work has its own Auto level, takes Plan as Code does, and has no remembered Project default. */
export function ownerPostureLevels(
  posture: OwnerPosture | undefined,
): ReadonlyArray<OwnerPosture["posture"]> {
  return posture?.subject.kind === "thread.folder"
    ? ["ask-first", "auto-accept-edits", "auto", "plan", "full-access"]
    : posture?.subject.kind === "project"
      ? ["approval-gated", "full-access"]
      : ["approval-gated", "auto-accept-edits", "plan", "full-access"];
}
