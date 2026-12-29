import { describe, expect, it } from "vitest";
import { decodeCodeRelativePath, type CodeCheckoutId } from "@octant/contracts/checkout-threads";
import {
  CodeDebugStartRefusalReason,
  decodeCodeDebugConfiguration,
  type CodeDebugConfiguration,
  type CodeDebugConfigurationDigest,
} from "@octant/contracts/code-debug";
import type { ExtensionComponentId, ExtensionContentDigest } from "@octant/contracts/extensions";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import type { ToolExtensionId } from "@octant/contracts/tool-actions";
import {
  canonicalDebugConfigurationText,
  decideDebugSessionStart,
  type DebugAdapterPackageState,
  type DebugConfigurationApproval,
  type DebugSessionHostPlatform,
  type DebugSessionStarter,
  type DebugSessionStartRequest,
} from "./debugSessionStartPolicy";

const checkoutId = "30000000-0000-4000-8000-000000000002" as CodeCheckoutId;
const otherCheckoutId = "30000000-0000-4000-8000-000000000009" as CodeCheckoutId;
const configurationDigest = `sha256:${"c".repeat(64)}` as CodeDebugConfigurationDigest;
const adapter: DebugAdapterPackageState = {
  extensionId: "10000000-0000-4000-8000-000000000001" as ToolExtensionId,
  componentId: "adapter" as ExtensionComponentId,
  packageDigest: `sha256:${"a".repeat(64)}` as ExtensionContentDigest,
  lifecycleVersion: 4,
};
const covering: DebugConfigurationApproval = {
  configurationDigest,
  adapter,
  scope: { kind: "checkout", checkoutId },
};

/** Approvals a Project may hold, named for whether they cover this start. */
const approvalStates: ReadonlyArray<{
  readonly name: string;
  readonly approvals: ReadonlyArray<DebugConfigurationApproval>;
  readonly covers: boolean;
}> = [
  { name: "none", approvals: [], covers: false },
  { name: "this checkout", approvals: [covering], covers: true },
  { name: "the Project", approvals: [{ ...covering, scope: { kind: "project" } }], covers: true },
  {
    name: "another checkout",
    approvals: [{ ...covering, scope: { kind: "checkout", checkoutId: otherCheckoutId } }],
    covers: false,
  },
  {
    name: "an edited configuration",
    approvals: [
      {
        ...covering,
        configurationDigest: `sha256:${"d".repeat(64)}` as CodeDebugConfigurationDigest,
      },
    ],
    covers: false,
  },
  {
    name: "an updated package",
    approvals: [
      {
        ...covering,
        adapter: {
          ...adapter,
          packageDigest: `sha256:${"b".repeat(64)}` as ExtensionContentDigest,
        },
      },
    ],
    covers: false,
  },
  {
    name: "a switched, trusted, or reinstalled package",
    approvals: [{ ...covering, adapter: { ...adapter, lifecycleVersion: 3 } }],
    covers: false,
  },
  {
    name: "another component of the package",
    approvals: [
      { ...covering, adapter: { ...adapter, componentId: "other" as ExtensionComponentId } },
    ],
    covers: false,
  },
];

const platforms: ReadonlyArray<DebugSessionHostPlatform> = ["macos", "linux", "windows", "other"];
const modes: ReadonlyArray<ThreadRoute> = ["chat", "work", "code"];
const postures: ReadonlyArray<ProviderExecutionPolicy> = [
  "plan",
  "approval-gated",
  "auto-accept-edits",
  "full-access",
];
const starters: ReadonlyArray<DebugSessionStarter> = [
  "local-window",
  "person-paired-device",
  "remote-device",
  "agent",
];
/** The host's own person: at a window of the host, or on a device they paired. */
const hostPerson: ReadonlyArray<DebugSessionStarter> = ["local-window", "person-paired-device"];
const configurationStates = ["resolve", "unresolved"] as const;
const debugPortCounts = [0, 1] as const;

function request(overrides: Partial<DebugSessionStartRequest> = {}): DebugSessionStartRequest {
  return {
    platform: "linux",
    mode: "code",
    posture: "approval-gated",
    startedBy: "local-window",
    checkoutId,
    configurationDigest,
    adapter,
    approvals: [covering],
    answeredInThread: false,
    configurationPaths: "resolve",
    debugPorts: 0,
    adapterRuntimes: ["node"],
    ...overrides,
  };
}

describe("debug session start policy", () => {
  it("refuses in the specified order for every platform, mode, posture, starter, approval, and configuration state", () => {
    let combinations = 0;
    for (const platform of platforms) {
      for (const mode of modes) {
        for (const posture of postures) {
          for (const startedBy of starters) {
            for (const approval of approvalStates) {
              for (const configurationPaths of configurationStates) {
                for (const answeredInThread of [false, true]) {
                  const decision = decideDebugSessionStart(
                    request({
                      platform,
                      mode,
                      posture,
                      startedBy,
                      approvals: approval.approvals,
                      answeredInThread,
                      configurationPaths,
                    }),
                  );
                  // The first reason that applies, in the specification's order.
                  const expected =
                    platform !== "macos" && platform !== "linux"
                      ? "unsupported-platform"
                      : mode !== "code"
                        ? "mode-prohibited"
                        : posture === "plan"
                          ? "plan-read-only"
                          : startedBy !== "agent" && !hostPerson.includes(startedBy)
                            ? "local-host-required"
                            : posture !== "full-access" &&
                                !approval.covers &&
                                !(startedBy === "agent" && answeredInThread)
                              ? "approval-required"
                              : configurationPaths !== "resolve"
                                ? "configuration-invalid"
                                : "launch";
                  expect(
                    decision.status === "launch" ? "launch" : decision.reason,
                    `${platform} ${mode} ${posture} ${startedBy} ${approval.name} ${configurationPaths} ${answeredInThread}`,
                  ).toBe(expected);
                  combinations += 1;
                }
              }
            }
          }
        }
      }
    }
    expect(combinations).toBe(4 * 3 * 4 * starters.length * approvalStates.length * 2 * 2);
  });

  it("starts for an agent below Full access once the person answered that session's ask in the thread, with no confirmation on record", () => {
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      expect(
        decideDebugSessionStart(
          request({ startedBy: "agent", posture, approvals: [], answeredInThread: true }),
        ).status,
      ).toBe("launch");
      // The answer is the agent's ask; a window's Start still needs its confirmation.
      expect(
        decideDebugSessionStart(
          request({ startedBy: "local-window", posture, approvals: [], answeredInThread: true }),
        ),
      ).toEqual({ status: "refused", reason: "approval-required" });
    }
    expect(
      decideDebugSessionStart(
        request({ startedBy: "agent", posture: "plan", answeredInThread: true }),
      ),
    ).toEqual({ status: "refused", reason: "plan-read-only" });
  });

  it("starts for an agent unasked at Full access, only for a confirmed or answered configuration below it, and never in Plan", () => {
    const agent = { startedBy: "agent" as const, approvals: [] };
    expect(decideDebugSessionStart(request({ ...agent, posture: "full-access" })).status).toBe(
      "launch",
    );
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      expect(decideDebugSessionStart(request({ ...agent, posture }))).toEqual({
        status: "refused",
        reason: "approval-required",
      });
      expect(
        decideDebugSessionStart(request({ startedBy: "agent", posture, approvals: [covering] }))
          .status,
      ).toBe("launch");
    }
    expect(decideDebugSessionStart(request({ startedBy: "agent", posture: "plan" }))).toEqual({
      status: "refused",
      reason: "plan-read-only",
    });
  });

  it("starts for a person at a local window unasked at Full access, and never for a paired device", () => {
    expect(decideDebugSessionStart(request({ posture: "full-access", approvals: [] })).status).toBe(
      "launch",
    );
    for (const posture of ["approval-gated", "full-access"] as const) {
      expect(decideDebugSessionStart(request({ startedBy: "remote-device", posture }))).toEqual({
        status: "refused",
        reason: "local-host-required",
      });
    }
  });

  it("launches the adapter and program in one capsule that writes only the checkout and session state", () => {
    expect(decideDebugSessionStart(request())).toEqual({
      status: "launch",
      shape: {
        confinement: "bubblewrap",
        capsule: "adapter-and-program",
        checkout: "read-write",
        writes: "checkout-and-session-state",
        execution: "confined-as-terminal",
        network: "proxied-under-thread-rules",
        debugPort: "none",
      },
    });
  });

  it("follows the thread's posture for the network: proxied below Full access, open under it", () => {
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      const decision = decideDebugSessionStart(request({ posture, platform: "macos" }));
      expect(decision.status === "launch" ? decision.shape : undefined).toMatchObject({
        confinement: "seatbelt",
        network: "proxied-under-thread-rules",
      });
    }
    const full = decideDebugSessionStart(request({ posture: "full-access" }));
    expect(full.status === "launch" ? full.shape.network : undefined).toBe("allow");
  });

  it("keeps a debug port inside the capsule on Linux and opens only the session's own port on macOS", () => {
    for (const platform of ["macos", "linux"] as const) {
      for (const debugPorts of debugPortCounts) {
        const decision = decideDebugSessionStart(request({ platform, debugPorts }));
        expect(decision.status === "launch" ? decision.shape.debugPort : undefined).toBe(
          debugPorts === 0
            ? "none"
            : platform === "linux"
              ? "inside-capsule-namespace"
              : "host-chosen-localhost-port",
        );
      }
    }
  });

  it("starts a session unconfined on Windows outside Strict with the level's confirmation, and refuses under Strict", () => {
    expect(
      decideDebugSessionStart(
        request({ platform: "windows", strict: false, debugPorts: 1, adapterRuntimes: ["native"] }),
      ),
    ).toEqual({
      status: "launch",
      shape: {
        confinement: "none",
        capsule: "adapter-and-program",
        checkout: "read-write",
        writes: "checkout-and-session-state",
        execution: "confined-as-terminal",
        network: "allow",
        debugPort: "host-chosen-localhost-port",
      },
    });
    expect(
      decideDebugSessionStart(request({ platform: "windows", strict: false, approvals: [] })),
    ).toEqual({ status: "refused", reason: "approval-required" });
    expect(
      decideDebugSessionStart(request({ platform: "windows", strict: false, posture: "plan" })),
    ).toEqual({ status: "refused", reason: "plan-read-only" });
    for (const strict of [true, undefined]) {
      expect(decideDebugSessionStart(request({ platform: "windows", strict }))).toEqual({
        status: "refused",
        reason: "unsupported-platform",
      });
    }
  });

  it("refuses an adapter that debugs native code on macOS until its Seatbelt rights are measured, and starts it on Linux", () => {
    const native = { adapterRuntimes: ["native", "rust"] };
    expect(decideDebugSessionStart(request({ ...native, platform: "macos" }))).toEqual({
      status: "refused",
      reason: "unsupported-platform",
    });
    expect(decideDebugSessionStart(request({ ...native, platform: "linux" })).status).toBe(
      "launch",
    );
    expect(decideDebugSessionStart(request({ platform: "macos" })).status).toBe("launch");
  });

  it("digests a configuration by what it runs, so environment order is not an edit and every other change is", () => {
    const base = decodeCodeDebugConfiguration({
      name: "Run",
      adapter: "10000000-0000-4000-8000-000000000001/adapter",
      program: "src/main.py",
      args: ["--port", "8080"],
      env: [
        { key: "A", value: "1" },
        { key: "B", value: "2" },
      ],
      stopOnEntry: false,
    });
    const text = canonicalDebugConfigurationText(base);
    expect(canonicalDebugConfigurationText({ ...base, env: [...base.env].reverse() })).toBe(text);
    for (const edited of [
      { ...base, name: "Run it" },
      { ...base, args: ["8080", "--port"] },
      { ...base, program: decodeCodeRelativePath("src/other.py") },
      { ...base, cwd: decodeCodeRelativePath("src") },
      { ...base, stopOnEntry: true },
      { ...base, env: base.env.slice(0, 1) },
    ] satisfies ReadonlyArray<CodeDebugConfiguration>) {
      expect(canonicalDebugConfigurationText(edited)).not.toBe(text);
    }
  });

  it("refuses only with reasons a start refusal carries", () => {
    const reasons = new Set<string>(CodeDebugStartRefusalReason.literals);
    for (const platform of platforms) {
      for (const posture of postures) {
        const decision = decideDebugSessionStart(
          request({ platform, posture, startedBy: "agent", approvals: [] }),
        );
        if (decision.status === "refused") expect(reasons.has(decision.reason)).toBe(true);
      }
    }
  });
});
