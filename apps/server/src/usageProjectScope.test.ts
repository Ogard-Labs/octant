import { createHash } from "node:crypto";
import { decodeWindowId, type WindowWorkspace } from "@octant/contracts";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { describe, expect, it, vi } from "vitest";
import {
  AGENT_ACCESS_ORIGIN,
  createRemoteDevicePrincipal,
  type ClientPrincipal,
} from "./clientPrincipal";
import { isOutsideUsageScope, resolveUsageProjectScope } from "./usageProjectScope";

const projectA = "66000000-0000-4000-8000-00000000000a";
const projectB = "66000000-0000-4000-8000-00000000000b";

const window = {
  kind: "local-window",
  windowId: "66000000-0000-4000-8000-000000000001",
} as unknown as ClientPrincipal;

const device = (input: {
  readonly origin?: string;
  readonly admittedBy?: "host-person" | "hub-roster";
  readonly accessLevel?: "approve-and-steer" | "read-only";
}) =>
  createRemoteDevicePrincipal({
    hostId: "66000000-0000-4000-8000-000000000002" as never,
    deviceId: "66000000-0000-4000-8000-000000000003" as never,
    credentialGeneration: 1,
    origin: "https://remote.octant.local",
    protocolVersion: 1,
    capabilityDigest: createHash("sha256").update("device").digest("hex"),
    sessionId: "66000000-0000-4000-8000-000000000004" as never,
    ...input,
  });

/** A workspace with Code open on Project A. */
function workspaceOnA(): WindowWorkspace {
  const workspace = defaultWindowWorkspace(decodeWindowId(String(projectB)));
  return {
    ...workspace,
    contextByMode: {
      ...workspace.contextByMode,
      code: { ...workspace.contextByMode.code, projectId: projectA },
    },
  } as never;
}

describe("resolveUsageProjectScope", () => {
  it("lets the host's own person read every Project, whichever one is open", () => {
    const readWorkspace = vi.fn(workspaceOnA);

    for (const principal of [window, device({ admittedBy: "host-person" })]) {
      expect(resolveUsageProjectScope(principal, readWorkspace)).toEqual({ kind: "host" });
    }
    expect(readWorkspace).not.toHaveBeenCalled();
  });

  it("holds every other reader to the Projects of its own workspace", () => {
    for (const principal of [
      device({ admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      device({ admittedBy: "host-person", accessLevel: "read-only" }),
      device({ admittedBy: "hub-roster" }),
      device({}),
      device({ admittedBy: "host-person", origin: AGENT_ACCESS_ORIGIN }),
    ]) {
      expect(resolveUsageProjectScope(principal, workspaceOnA)).toEqual({
        kind: "projects",
        projectIds: [projectA],
      });
      // Bound to nothing is not authority over everything.
      expect(resolveUsageProjectScope(principal, () => undefined)).toEqual({ kind: "unfiled" });
    }
  });
});

describe("isOutsideUsageScope", () => {
  it("refuses a named Project the scope does not hold, and never an unnamed one", () => {
    const scopes = [
      { kind: "host" },
      { kind: "unfiled" },
      { kind: "projects", projectIds: [projectA] },
    ] as const;

    expect(scopes.map((scope) => isOutsideUsageScope(scope, projectB))).toEqual([
      false,
      true,
      true,
    ]);
    expect(isOutsideUsageScope(scopes[2], projectA)).toBe(false);
    expect(scopes.map((scope) => isOutsideUsageScope(scope, undefined))).toEqual([
      false,
      false,
      false,
    ]);
  });
});
