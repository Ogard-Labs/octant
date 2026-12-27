import { describe, expect, it } from "vitest";
import * as ApplePolicy from "./appleToolchainPolicy";
import {
  evaluateAppleBuildRequest,
  evaluateAppleSimulatorRequest,
  isCoreAppleCapability,
  isAppleSimulatorInputKind,
  isAppleSimulatorOpenInputKind,
  appleActionOpensInputGrant,
  redactedAppleInputDiagnostic,
  boundedDeviceLogTail,
  DEVICE_LOG_BUDGET,
} from "./appleToolchainPolicy";
import type {
  AppleBuildRequest,
  AppleSimulatorRecord,
  AppleToolchainDiscovery,
  ToolActionAuthority,
} from "@octant/contracts";

const authority: ToolActionAuthority = {
  hostId: "00000000-0000-4000-8000-000000000004" as any,
  mode: "code",
  projectId: "00000000-0000-4000-8000-000000000005" as any,
  providerInstanceId: "00000000-0000-4000-8000-000000000006" as any,
  extension: { kind: "core" },
};

const availableToolchain: AppleToolchainDiscovery = {
  toolchainId: "00000000-0000-4000-8000-000000000001" as any,
  xcodeVersion: "16.0",
  sdks: [],
  available: true,
  discoveredAt: "2026-07-24T12:00:00.000Z" as any,
};

const unavailableToolchain: AppleToolchainDiscovery = {
  toolchainId: "00000000-0000-4000-8000-000000000002" as any,
  available: false,
  sdks: [],
  discoveredAt: "2026-07-24T12:00:00.000Z" as any,
};

function makeRequest(overrides?: Partial<AppleBuildRequest>): AppleBuildRequest {
  return {
    actionId: "00000000-0000-4000-8000-000000000002" as any,
    correlationId: "00000000-0000-4000-8000-000000000003" as any,
    authority,
    threadId: "00000000-0000-4000-8000-000000000007" as any,
    checkoutId: "00000000-0000-4000-8000-000000000008" as any,
    kind: "build",
    platform: "ios",
    projectPath: "MyApp.xcodeproj",
    timeoutMs: 60_000,
    approval: {
      kind: "approved",
      approvalId: "00000000-0000-4000-8000-000000000009" as any,
    },
    ...overrides,
  };
}

function executionScope(overrides?: Partial<Parameters<typeof evaluateAppleBuildRequest>[2]>) {
  const request = makeRequest();
  return {
    authority,
    threadId: request.threadId,
    checkoutId: request.checkoutId,
    executionPolicy: "full-access" as const,
    approvalValid: true,
    ...overrides,
  };
}

describe("evaluateAppleBuildRequest", () => {
  it("allows matching authority with available toolchain", () => {
    expect(
      evaluateAppleBuildRequest(makeRequest(), availableToolchain, executionScope()).kind,
    ).toBe("allowed");
  });

  it("denies a mismatched thread or checkout before any side effect", () => {
    expect(
      evaluateAppleBuildRequest(
        makeRequest(),
        availableToolchain,
        executionScope({
          threadId: "10000000-0000-4000-8000-000000000001",
        } as any),
      ),
    ).toMatchObject({ kind: "denied", reason: "thread-mismatch" });
  });

  it("denies side effects in Plan and unapproved approval-gated execution", () => {
    const scope = executionScope({
      executionPolicy: "plan",
      approvalValid: false,
    });
    expect(evaluateAppleBuildRequest(makeRequest(), availableToolchain, scope)).toMatchObject({
      kind: "denied",
      reason: "read-only-policy",
    });
    expect(
      evaluateAppleBuildRequest(makeRequest(), availableToolchain, {
        ...scope,
        executionPolicy: "approval-gated",
      }),
    ).toMatchObject({ kind: "denied", reason: "approval-required" });
  });

  it("rejects an extension-owned request for the core Apple capability", () => {
    const extensionAuthority: ToolActionAuthority = {
      ...authority,
      extension: {
        kind: "trusted-extension",
        extensionId: "10000000-0000-4000-8000-000000000001" as any,
      },
    };
    expect(
      evaluateAppleBuildRequest(
        makeRequest({ authority: extensionAuthority }),
        availableToolchain,
        executionScope({ authority: extensionAuthority }),
      ),
    ).toMatchObject({ kind: "denied", reason: "core-capability-required" });
  });

  it("denies mismatched authority", () => {
    const other: ToolActionAuthority = { ...authority, mode: "chat" };
    expect(
      evaluateAppleBuildRequest(
        makeRequest(),
        availableToolchain,
        executionScope({ authority: other }),
      ).kind,
    ).toBe("denied");
  });

  it("denies unavailable toolchain", () => {
    expect(
      evaluateAppleBuildRequest(makeRequest(), unavailableToolchain, executionScope()).kind,
    ).toBe("denied");
  });

  it("denies archive for watchos", () => {
    expect(
      evaluateAppleBuildRequest(
        makeRequest({ kind: "archive", platform: "watchos" }),
        availableToolchain,
        executionScope(),
      ).kind,
    ).toBe("denied");
  });

  it("allows archive for ios", () => {
    expect(
      evaluateAppleBuildRequest(
        makeRequest({ kind: "archive", platform: "ios" }),
        availableToolchain,
        executionScope(),
      ).kind,
    ).toBe("allowed");
  });

  it("keeps an invalid, unavailable, or cross-platform build destination distinct", () => {
    const simulator: AppleSimulatorRecord = {
      simulatorId: "20000000-0000-4000-8000-000000000001" as any,
      name: "iPhone 16",
      platform: "ios",
      runtimeVersion: "18.0",
      state: "shutdown",
      udid: "20000000-0000-4000-8000-000000000001",
    };
    expect(
      evaluateAppleBuildRequest(
        makeRequest({ kind: "run", simulatorId: "20000000-0000-4000-8000-000000000002" as any }),
        availableToolchain,
        executionScope(),
        [simulator],
      ),
    ).toMatchObject({ kind: "denied", reason: "invalid-destination" });
    expect(
      evaluateAppleBuildRequest(
        makeRequest({ kind: "test", simulatorId: simulator.simulatorId }),
        availableToolchain,
        executionScope(),
        [{ ...simulator, state: "unavailable" }],
      ),
    ).toMatchObject({ kind: "denied", reason: "destination-unavailable" });
    expect(
      evaluateAppleBuildRequest(
        makeRequest({ kind: "run", platform: "tvos", simulatorId: simulator.simulatorId }),
        availableToolchain,
        executionScope(),
        [simulator],
      ),
    ).toMatchObject({ kind: "denied", reason: "invalid-destination" });
  });
});

describe("evaluateAppleSimulatorRequest", () => {
  it("keeps invalid destination and unavailable state distinct", () => {
    const evaluate = (ApplePolicy as unknown as Record<string, unknown>)
      .evaluateAppleSimulatorRequest;
    expect(evaluate).toBeTypeOf("function");
    const request = {
      actionId: "10000000-0000-4000-8000-000000000001",
      correlationId: "10000000-0000-4000-8000-000000000002",
      authority,
      threadId: makeRequest().threadId,
      checkoutId: makeRequest().checkoutId,
      kind: "boot",
      simulatorId: "10000000-0000-4000-8000-000000000003",
      timeoutMs: 30_000,
      approval: makeRequest().approval,
    } as const;
    const scope = {
      authority,
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      executionPolicy: "full-access" as const,
      approvalValid: true,
    };
    expect((evaluate as Function)(request, scope, [])).toMatchObject({
      kind: "denied",
      reason: "invalid-destination",
    });
    expect(
      (evaluate as Function)(request, scope, [
        {
          simulatorId: request.simulatorId,
          name: "iPhone 16",
          platform: "ios",
          runtimeVersion: "18.0",
          state: "unavailable",
          udid: "ABCD-1234",
        },
      ]),
    ).toMatchObject({ kind: "denied", reason: "destination-unavailable" });
  });
});

describe("a Simulator screenshot", () => {
  const booted: AppleSimulatorRecord = {
    simulatorId: "10000000-0000-4000-8000-000000000003" as never,
    name: "iPhone 16",
    platform: "ios",
    runtimeVersion: "18.0",
    state: "booted",
    udid: "ABCD-1234",
  };
  const request = {
    actionId: "10000000-0000-4000-8000-000000000001" as never,
    correlationId: "10000000-0000-4000-8000-000000000002" as never,
    authority,
    threadId: makeRequest().threadId,
    checkoutId: makeRequest().checkoutId,
    kind: "screenshot" as const,
    simulatorId: booted.simulatorId,
    timeoutMs: 30_000,
    approval: { kind: "not-required" as const },
  };
  const scope = {
    authority,
    threadId: request.threadId,
    checkoutId: request.checkoutId,
    executionPolicy: "approval-gated" as const,
    approvalValid: false,
  };

  it("reads the screen of a booted Simulator without an approval, like reading its logs", () => {
    expect(evaluateAppleSimulatorRequest(request, scope, [booted])).toEqual({ kind: "allowed" });
  });

  it("stays available in Plan mode because it changes nothing", () => {
    expect(
      evaluateAppleSimulatorRequest(request, { ...scope, executionPolicy: "plan" }, [booted]),
    ).toEqual({ kind: "allowed" });
  });

  it("refuses a Simulator that is not booted, which has no screen to read", () => {
    expect(
      evaluateAppleSimulatorRequest(request, scope, [{ ...booted, state: "shutdown" }]),
    ).toMatchObject({ kind: "denied", reason: "destination-not-booted" });
  });

  it("still refuses a screenshot the user explicitly denied", () => {
    expect(
      evaluateAppleSimulatorRequest(
        {
          ...request,
          approval: { kind: "denied" as const },
        },
        scope,
        [booted],
      ),
    ).toMatchObject({ kind: "denied", reason: "approval-denied" });
  });
});

describe("a device log read", () => {
  it("keeps the newest lines within the line budget and says the rest was left out", () => {
    const log = Array.from({ length: 600 }, (_unused, index) => `line ${index}`).join("\n");
    const bounded = boundedDeviceLogTail(log, DEVICE_LOG_BUDGET);
    expect(bounded.lines).toBe(500);
    expect(bounded.truncated).toBe(true);
    expect(bounded.text.split("\n")[0]).toBe("line 100");
    expect(bounded.text.endsWith("line 599")).toBe(true);
  });

  it("keeps the newest lines within the byte budget and shortens one overlong line", () => {
    const long = "x".repeat(5_000);
    const bounded = boundedDeviceLogTail(`old\n${long}\nnew\n`, { lines: 10, bytes: 2_055 });
    expect(bounded.text).toBe(`${"x".repeat(2_048)}\nnew`);
    expect(bounded.truncated).toBe(true);
  });

  it("shortens an overlong line before a character the limit would split, not inside it", () => {
    const bounded = boundedDeviceLogTail(`${"x".repeat(2_047)}😀tail`, DEVICE_LOG_BUDGET);
    expect(bounded.text).toBe("x".repeat(2_047));
    expect(bounded.truncated).toBe(true);
  });

  it("returns a short log whole and unmarked", () => {
    expect(boundedDeviceLogTail("a\r\nb\n", DEVICE_LOG_BUDGET)).toEqual({
      text: "a\nb",
      lines: 2,
      truncated: false,
    });
  });
});

describe("Simulator frame input", () => {
  const booted: AppleSimulatorRecord = {
    simulatorId: "10000000-0000-4000-8000-000000000003" as never,
    name: "iPhone 16",
    platform: "ios",
    runtimeVersion: "18.0",
    state: "booted",
    udid: "ABCD-1234",
  };
  const actor = {
    kind: "local-user" as const,
    actorId: "10000000-0000-4000-8000-000000000099" as never,
  };
  const tap = {
    actionId: "10000000-0000-4000-8000-000000000001" as never,
    correlationId: "10000000-0000-4000-8000-000000000002" as never,
    authority,
    threadId: makeRequest().threadId,
    checkoutId: makeRequest().checkoutId,
    kind: "tap" as const,
    simulatorId: booted.simulatorId,
    requestedBy: actor,
    point: { x: 12, y: 34 },
    timeoutMs: 30_000,
    approval: {
      kind: "approved" as const,
      approvalId: "10000000-0000-4000-8000-000000000009" as never,
    },
  };
  const scope = {
    authority,
    threadId: tap.threadId,
    checkoutId: tap.checkoutId,
    executionPolicy: "approval-gated" as const,
    approvalValid: true,
  };

  it("lets a Simulator the host holds open take input without a one-shot approval, and nothing else", () => {
    const granted = { ...scope, inputGranted: true };
    const withoutToken = { ...tap, approval: { kind: "not-required" as const } };
    const decide = (request: unknown, scoped: unknown) =>
      ApplePolicy.evaluateAppleSimulatorRequest(request as never, scoped as never, [booted]);

    // The pane sends no approval when the host says the Simulator is open.
    expect(decide(withoutToken, granted)).toEqual({ kind: "allowed" });
    // Without the host's grant the same request is refused, as before.
    expect(decide(withoutToken, scope)).toMatchObject({ reason: "approval-required" });
    // The grant covers input. Shutting the Simulator down still asks.
    const shutdown = {
      ...withoutToken,
      kind: "shutdown" as const,
      point: undefined,
      requestedBy: undefined,
    };
    expect(decide(shutdown, granted)).toMatchObject({ reason: "approval-required" });
    // A denial still wins, and Plan mode is still read-only.
    expect(
      decide({ ...withoutToken, approval: { kind: "denied" as const } }, granted),
    ).toMatchObject({ reason: "approval-denied" });
    expect(decide(withoutToken, { ...granted, executionPolicy: "plan" as const })).toMatchObject({
      reason: "read-only-policy",
    });
  });

  it("boots, shuts down and records a Simulator with no card outside Strict, and still asks for input", () => {
    const outside = { ...scope, outsideStrict: true };
    const unasked = { ...tap, approval: { kind: "not-required" as const } };
    const decide = (request: unknown, scoped: unknown) =>
      ApplePolicy.evaluateAppleSimulatorRequest(request as never, scoped as never, [booted]);
    const lifecycle = (kind: "shutdown" | "start-recording" | "rotate") => ({
      ...unasked,
      kind,
      point: undefined,
      requestedBy: undefined,
    });

    expect(decide(lifecycle("shutdown"), outside)).toEqual({ kind: "allowed" });
    // Recording names who asked for it, as it does at every level.
    expect(decide({ ...lifecycle("start-recording"), requestedBy: actor }, outside)).toEqual({
      kind: "allowed",
    });
    // Input is not lifecycle: it still asks outside Strict.
    expect(decide(unasked, outside)).toMatchObject({ reason: "approval-required" });
    // A scope that does not say it is outside Strict asks as it does under Strict.
    expect(decide(lifecycle("shutdown"), scope)).toMatchObject({ reason: "approval-required" });
    // Plan stays read-only.
    expect(
      decide(lifecycle("shutdown"), { ...outside, executionPolicy: "plan" as const }),
    ).toMatchObject({ reason: "read-only-policy" });
  });

  it("asks for nothing the host has settled, and settles nothing in Plan or over a denial", () => {
    const settled = { ...scope, settled: true };
    const unasked = { ...tap, approval: { kind: "not-required" as const } };
    const decide = (request: unknown, scoped: unknown) =>
      ApplePolicy.evaluateAppleSimulatorRequest(request as never, scoped as never, [booted]);
    const uninstall = {
      ...unasked,
      kind: "uninstall",
      point: undefined,
      bundleIdentifier: "app.octant.fixture",
    };

    expect(decide(unasked, settled)).toEqual({ kind: "allowed" });
    expect(decide(uninstall, settled)).toEqual({ kind: "allowed" });
    expect(decide(uninstall, scope)).toMatchObject({ reason: "approval-required" });
    expect(decide(unasked, { ...settled, executionPolicy: "plan" })).toMatchObject({
      reason: "read-only-policy",
    });
    expect(decide({ ...unasked, approval: { kind: "denied" } }, settled)).toMatchObject({
      reason: "approval-denied",
    });
    // The host itself asked for this one; no answer in the thread covers that.
    expect(
      decide({ ...uninstall, requestedBy: { kind: "system", actorId: actor.actorId } }, settled),
    ).toMatchObject({ reason: "person-or-agent-required" });

    const build = makeRequest({ approval: { kind: "not-required" } });
    const gated = executionScope({ executionPolicy: "approval-gated" });
    expect(evaluateAppleBuildRequest(build, availableToolchain, gated)).toMatchObject({
      reason: "approval-required",
    });
    expect(
      evaluateAppleBuildRequest(build, availableToolchain, { ...gated, settled: true }),
    ).toEqual({ kind: "allowed" });
  });

  it("lists the apps in Plan, and folds or restyles with no card outside Strict", () => {
    const unasked = { ...tap, point: undefined, approval: { kind: "not-required" as const } };
    const decide = (request: unknown, scoped: unknown) =>
      ApplePolicy.evaluateAppleSimulatorRequest(request as never, scoped as never, [booted]);
    expect(
      decide({ ...unasked, kind: "list-apps" }, { ...scope, executionPolicy: "plan" }),
    ).toEqual({ kind: "allowed" });
    for (const request of [
      { ...unasked, kind: "fold", degrees: 180 },
      { ...unasked, kind: "set-appearance", appearance: "dark" },
    ]) {
      expect(decide(request, { ...scope, outsideStrict: true })).toEqual({ kind: "allowed" });
      expect(decide(request, scope)).toMatchObject({ reason: "approval-required" });
    }
  });

  it("lets an agent repair input on a Simulator the host holds open, and refuses it without the grant", () => {
    const agent = {
      kind: "agent" as const,
      actorId: "10000000-0000-4000-8000-000000000098" as never,
      providerInstanceId: "10000000-0000-4000-8000-000000000097" as never,
      threadId: tap.threadId,
    };
    const repair = {
      ...tap,
      kind: "repair-input" as const,
      point: undefined,
      requestedBy: agent,
      approval: { kind: "not-required" as const },
    };
    const decide = (scoped: unknown) =>
      ApplePolicy.evaluateAppleSimulatorRequest(repair as never, scoped as never, [booted]);

    expect(decide({ ...scope, inputGranted: true })).toEqual({ kind: "allowed" });
    expect(decide(scope)).toMatchObject({ reason: "approval-required" });
    expect(decide({ ...scope, inputGranted: true, executionPolicy: "plan" })).toMatchObject({
      reason: "read-only-policy",
    });
  });

  it("treats Allow input as the confirmation that opens a Simulator, not as a click", () => {
    const openInput = {
      ...tap,
      kind: "open-input" as const,
      point: undefined,
    };
    const withoutToken = { ...openInput, approval: { kind: "not-required" as const } };
    expect(isAppleSimulatorOpenInputKind("open-input")).toBe(true);
    expect(isAppleSimulatorInputKind("open-input")).toBe(false);
    expect(evaluateAppleSimulatorRequest(openInput, scope, [booted])).toEqual({ kind: "allowed" });
    expect(
      evaluateAppleSimulatorRequest(withoutToken, { ...scope, inputGranted: true }, [booted]),
    ).toMatchObject({ reason: "approval-required" });
    expect(
      evaluateAppleSimulatorRequest(openInput, scope, [{ ...booted, state: "shutdown" }]),
    ).toMatchObject({ kind: "denied", reason: "destination-not-booted" });
  });

  it("treats tap, type-text, and key-press as destination effects that need a booted Simulator", () => {
    expect(isAppleSimulatorInputKind("tap")).toBe(true);
    expect(evaluateAppleSimulatorRequest(tap, scope, [booted])).toEqual({ kind: "allowed" });
    expect(
      evaluateAppleSimulatorRequest(tap, scope, [{ ...booted, state: "shutdown" }]),
    ).toMatchObject({ kind: "denied", reason: "destination-not-booted" });
  });

  it("treats a swipe as input like a tap, and records where it went without anything typed", () => {
    const swipe = { ...tap, kind: "swipe" as const, toPoint: { x: 12, y: 300 } };
    expect(isAppleSimulatorInputKind("swipe")).toBe(true);
    expect(isAppleSimulatorInputKind("open-input")).toBe(false);
    expect(isAppleSimulatorOpenInputKind("open-input")).toBe(true);
    expect(appleActionOpensInputGrant("open-input")).toBe(true);
    expect(appleActionOpensInputGrant("tap")).toBe(true);
    expect(appleActionOpensInputGrant("shutdown")).toBe(false);
    expect(evaluateAppleSimulatorRequest(swipe, scope, [booted])).toEqual({ kind: "allowed" });
    expect(
      evaluateAppleSimulatorRequest(swipe, { ...scope, executionPolicy: "plan" }, [booted]),
    ).toMatchObject({ kind: "denied", reason: "read-only-policy" });
    expect(redactedAppleInputDiagnostic(swipe).message).toBe(
      "swipe completed (x=12, y=34 to x=12, y=300)",
    );
  });

  it("refuses Plan mode and missing actor attribution for injected input", () => {
    expect(
      evaluateAppleSimulatorRequest(tap, { ...scope, executionPolicy: "plan" }, [booted]),
    ).toMatchObject({ kind: "denied", reason: "read-only-policy" });
    const { requestedBy: _omit, ...withoutActor } = tap;
    expect(
      evaluateAppleSimulatorRequest(withoutActor as typeof tap, scope, [booted]),
    ).toMatchObject({ kind: "denied", reason: "actor-required" });
  });

  it("lets an agent request a device effect unasked at Full access, asked below it, and never in Plan", () => {
    const agent = {
      kind: "agent" as const,
      actorId: "10000000-0000-4000-8000-000000000098" as never,
      providerInstanceId: authority.providerInstanceId as never,
      threadId: tap.threadId as never,
    };
    const { point: _point, ...base } = tap;
    const unasked = { kind: "not-required" as const };
    const effects = [
      { ...base, kind: "open-url" as const, url: "https://example.com/" as never },
      { ...base, kind: "rotate" as const },
      { ...base, kind: "start-recording" as const },
      { ...base, kind: "repair-input" as const },
    ];
    for (const effect of effects) {
      const asked = { ...effect, requestedBy: agent };
      expect(
        evaluateAppleSimulatorRequest(
          { ...asked, approval: unasked },
          { ...scope, executionPolicy: "full-access" },
          [booted],
        ),
      ).toEqual({ kind: "allowed" });
      expect(evaluateAppleSimulatorRequest(asked, scope, [booted])).toEqual({ kind: "allowed" });
      expect(
        evaluateAppleSimulatorRequest({ ...asked, approval: unasked }, scope, [booted]),
      ).toMatchObject({ kind: "denied", reason: "approval-required" });
      expect(
        evaluateAppleSimulatorRequest(asked, { ...scope, executionPolicy: "plan" }, [booted]),
      ).toMatchObject({ kind: "denied", reason: "read-only-policy" });
    }
  });

  it("refuses a device effect the host asks for on its own, at Full access too", () => {
    const host = { kind: "system" as const, actorId: actor.actorId };
    const { point: _point, ...base } = tap;
    for (const kind of ["open-url", "rotate", "start-recording"] as const) {
      expect(
        evaluateAppleSimulatorRequest(
          {
            ...base,
            kind,
            requestedBy: host,
            ...(kind === "open-url" ? { url: "https://example.com/" as never } : {}),
          },
          { ...scope, executionPolicy: "full-access" },
          [booted],
        ),
      ).toEqual({ kind: "denied", reason: "person-or-agent-required" });
    }
  });

  it("allows describe-ui as a read under Plan on a booted Simulator and refuses it when shut down", () => {
    const { point: _point, requestedBy: _requestedBy, ...readBase } = tap;
    const describeUi = {
      ...readBase,
      kind: "describe-ui" as const,
      approval: { kind: "not-required" as const },
    };
    expect(
      evaluateAppleSimulatorRequest(
        describeUi,
        { ...scope, executionPolicy: "plan", approvalValid: false },
        [booted],
      ),
    ).toEqual({ kind: "allowed" });
    expect(
      evaluateAppleSimulatorRequest(
        describeUi,
        { ...scope, executionPolicy: "plan", approvalValid: false },
        [{ ...booted, state: "shutdown" }],
      ),
    ).toEqual({ kind: "denied", reason: "destination-not-booted" });
  });

  it("names both the target and resolved point in tap diagnostics when both are recorded", () => {
    expect(
      redactedAppleInputDiagnostic({
        kind: "tap",
        target: "Sign in",
        point: { x: 603, y: 958 },
      }).message,
    ).toBe("tap completed (target=Sign in, x=603, y=958)");
  });

  it("redacts typed characters from durable diagnostic copy", () => {
    expect(
      redactedAppleInputDiagnostic({
        kind: "type-text",
        text: "super-secret-password",
      }).message,
    ).toBe("type-text completed (length=21; redacted)");
    expect(redactedAppleInputDiagnostic({ kind: "type-text", text: "octant 42" }).message).toBe(
      "type-text completed (length=9; redacted)",
    );
    expect(
      redactedAppleInputDiagnostic({
        kind: "type-text",
        text: "super-secret-password",
      }).message,
    ).not.toContain("super-secret");
  });
});

describe("deviceEffectIsSettled", () => {
  const settled = (overrides: Partial<Parameters<typeof ApplePolicy.deviceEffectIsSettled>[0]>) =>
    ApplePolicy.deviceEffectIsSettled({
      kind: "tap",
      strict: false,
      origin: "agent",
      autoApprove: false,
      allowedForSession: false,
      ...overrides,
    });

  it("asks for an agent's effect unless the thread is on Auto or a person allowed the session", () => {
    expect(settled({})).toBe(false);
    expect(settled({ autoApprove: true })).toBe(true);
    expect(settled({ allowedForSession: true })).toBe(true);
  });

  it("takes a person's own click as the decision, whatever it does", () => {
    expect(settled({ origin: "person" })).toBe(true);
    expect(settled({ origin: "person", kind: "uninstall" })).toBe(true);
  });

  it("stops Auto at what destroys an app's data, and lets a session answer cover it", () => {
    expect(settled({ kind: "uninstall", autoApprove: true })).toBe(false);
    expect(settled({ kind: "uninstall", allowedForSession: true })).toBe(true);
  });

  it("settles nothing under Strict", () => {
    expect(settled({ strict: true, origin: "person" })).toBe(false);
    expect(settled({ strict: true, autoApprove: true, allowedForSession: true })).toBe(false);
  });
});

describe("evidence of the newer Simulator actions", () => {
  it("names what a hold and a pinch touched", () => {
    expect(
      redactedAppleInputDiagnostic({ kind: "long-press", target: "Photo", point: { x: 1, y: 2 } })
        .message,
    ).toBe("long-press completed (target=Photo, x=1, y=2, held=800 ms)");
    expect(
      redactedAppleInputDiagnostic({ kind: "pinch", point: { x: 1, y: 2 }, scale: 0.5 }).message,
    ).toBe("pinch completed (x=1, y=2, scale=0.5)");
  });

  it("records what was changed, but neither a notification's text nor a place", () => {
    const message = (request: Record<string, unknown>) =>
      ApplePolicy.redactedAppleManagementDiagnostic({
        bundleIdentifier: "app.octant.fixture",
        ...request,
      } as never).message;
    expect(message({ kind: "install", appPath: "build/App.app" })).toBe(
      "install completed (build/App.app)",
    );
    expect(message({ kind: "launch" })).toBe("launch completed (app.octant.fixture)");
    expect(
      message({ kind: "set-permission", permission: "photos", permissionChange: "revoke" }),
    ).toBe("set-permission completed (revoke photos for app.octant.fixture)");
    expect(message({ kind: "set-appearance", appearance: "dark", textSize: "large" })).toBe(
      "set-appearance completed (appearance=dark, text size=large)",
    );
    expect(message({ kind: "push", payload: '{"aps":{"alert":"482913"}}' })).not.toContain(
      "482913",
    );
    expect(
      message({ kind: "set-location", location: { latitude: 59.91, longitude: 10.75 } }),
    ).not.toMatch(/59|10\.75/);
  });
});

describe("isCoreAppleCapability", () => {
  it("returns true", () => {
    expect(isCoreAppleCapability()).toBe(true);
  });
});

describe("Simulator input grant", () => {
  it("reads a live grant for one Simulator from the host's snapshot and nothing from an expired or absent one", async () => {
    const { appleInputGrantIsLive } = await import("./appleToolchainPolicy");
    const now = Date.parse("2026-09-19T20:00:00.000Z");
    const snapshot = {
      inputGrants: [
        { simulatorId: "sim-live", expiresAt: "2026-09-19T20:10:00.000Z" },
        { simulatorId: "sim-expired", expiresAt: "2026-09-19T19:59:59.000Z" },
      ],
    } as never;
    expect(appleInputGrantIsLive(snapshot, "sim-live", now)).toBe(true);
    expect(appleInputGrantIsLive(snapshot, "sim-expired", now)).toBe(false);
    expect(appleInputGrantIsLive(snapshot, "sim-other", now)).toBe(false);
    expect(appleInputGrantIsLive(undefined, "sim-live", now)).toBe(false);
    expect(appleInputGrantIsLive({} as never, "sim-live", now)).toBe(false);
  });
});
