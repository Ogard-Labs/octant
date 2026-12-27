import { describe, expect, it } from "vitest";
import {
  evaluateAndroidEmulatorRequest,
  isAndroidEmulatorInputKind,
  isAndroidEmulatorOpenInputKind,
  redactedAndroidInputDiagnostic,
} from "./androidToolchainPolicy";
import type {
  AndroidEmulatorRecord,
  AndroidEmulatorRequest,
  AndroidSdkDiscovery,
  ToolActionAuthority,
} from "@octant/contracts";

const authority: ToolActionAuthority = {
  hostId: "00000000-0000-4000-8000-000000000004" as never,
  mode: "code",
  projectId: "00000000-0000-4000-8000-000000000005" as never,
  providerInstanceId: "00000000-0000-4000-8000-000000000006" as never,
  extension: { kind: "core" },
};

const sdk: AndroidSdkDiscovery = {
  sdkId: "00000000-0000-4000-8000-000000000001" as never,
  available: true,
  discoveredAt: "2026-09-20T12:00:00.000Z" as never,
};

const booted: AndroidEmulatorRecord = {
  emulatorId: "Pixel_8_API_34" as never,
  name: "Pixel 8",
  state: "booted",
  serial: "emulator-5554",
};

const tap: AndroidEmulatorRequest = {
  actionId: "10000000-0000-4000-8000-000000000001" as never,
  correlationId: "10000000-0000-4000-8000-000000000002" as never,
  authority,
  threadId: "10000000-0000-4000-8000-000000000007" as never,
  checkoutId: "10000000-0000-4000-8000-000000000008" as never,
  kind: "tap",
  emulatorId: booted.emulatorId,
  requestedBy: { kind: "local-user", actorId: "10000000-0000-4000-8000-000000000099" as never },
  point: { x: 12, y: 34 },
  timeoutMs: 30_000,
  approval: { kind: "approved", approvalId: "10000000-0000-4000-8000-000000000009" as never },
};

const scope = {
  authority,
  threadId: tap.threadId,
  checkoutId: tap.checkoutId,
  executionPolicy: "approval-gated" as const,
  approvalValid: true,
};

describe("evaluateAndroidEmulatorRequest", () => {
  it("lets a live grant cover taps and still asks for Allow input and shutdown", () => {
    const granted = { ...scope, inputGranted: true };
    const withoutToken = { ...tap, approval: { kind: "not-required" as const } };
    expect(evaluateAndroidEmulatorRequest(withoutToken, granted, [booted], sdk)).toEqual({
      kind: "allowed",
    });
    expect(evaluateAndroidEmulatorRequest(withoutToken, scope, [booted], sdk)).toMatchObject({
      reason: "approval-required",
    });
    const openInput = {
      ...tap,
      kind: "open-input" as const,
      point: undefined,
      approval: { kind: "not-required" as const },
    };
    expect(isAndroidEmulatorOpenInputKind("open-input")).toBe(true);
    expect(isAndroidEmulatorInputKind("open-input")).toBe(false);
    expect(evaluateAndroidEmulatorRequest(openInput, granted, [booted], sdk)).toMatchObject({
      reason: "approval-required",
    });
    expect(
      evaluateAndroidEmulatorRequest(
        { ...withoutToken, kind: "shutdown", point: undefined, requestedBy: undefined },
        granted,
        [booted],
        sdk,
      ),
    ).toMatchObject({ reason: "approval-required" });
  });

  it("shuts down an emulator with no card outside Strict, and still asks for a tap", () => {
    const outside = { ...scope, outsideStrict: true };
    const unasked = { ...tap, approval: { kind: "not-required" as const } };
    const shutdown = {
      ...unasked,
      kind: "shutdown" as const,
      point: undefined,
      requestedBy: undefined,
    };
    expect(evaluateAndroidEmulatorRequest(shutdown, outside, [booted], sdk)).toEqual({
      kind: "allowed",
    });
    expect(evaluateAndroidEmulatorRequest(unasked, outside, [booted], sdk)).toMatchObject({
      reason: "approval-required",
    });
    // A scope that does not say it is outside Strict asks as it does under Strict.
    expect(evaluateAndroidEmulatorRequest(shutdown, scope, [booted], sdk)).toMatchObject({
      reason: "approval-required",
    });
    expect(
      evaluateAndroidEmulatorRequest(
        shutdown,
        { ...outside, executionPolicy: "plan" as const },
        [booted],
        sdk,
      ),
    ).toMatchObject({ reason: "read-only-policy" });
  });

  it("asks for nothing the host has settled, and settles nothing in Plan", () => {
    const unasked = { ...tap, approval: { kind: "not-required" as const } };
    const settled = { ...scope, settled: true };
    expect(evaluateAndroidEmulatorRequest(unasked, settled, [booted], sdk)).toEqual({
      kind: "allowed",
    });
    expect(
      evaluateAndroidEmulatorRequest(
        unasked,
        { ...settled, executionPolicy: "plan" as const },
        [booted],
        sdk,
      ),
    ).toMatchObject({ reason: "read-only-policy" });
  });

  it("describes the screen and reads an app's log under Plan, and only on a booted emulator", () => {
    const plan = { ...scope, executionPolicy: "plan" as const, approvalValid: false };
    const read = {
      ...tap,
      point: undefined,
      requestedBy: undefined,
      approval: { kind: "not-required" as const },
    };
    const describeUi = { ...read, kind: "describe-ui" as const };
    const logs = { ...read, kind: "logs" as const, packageName: "com.example.app" };
    expect(evaluateAndroidEmulatorRequest(describeUi, plan, [booted], sdk)).toEqual({
      kind: "allowed",
    });
    expect(evaluateAndroidEmulatorRequest(logs, plan, [booted], sdk)).toEqual({ kind: "allowed" });
    const shutDown = { ...booted, state: "shutdown" as const };
    expect(evaluateAndroidEmulatorRequest(describeUi, plan, [shutDown], sdk)).toMatchObject({
      reason: "destination-not-booted",
    });
    expect(evaluateAndroidEmulatorRequest(logs, plan, [shutDown], sdk)).toMatchObject({
      reason: "destination-not-booted",
    });
  });

  it("asks before a tap on a named element exactly as before a tap at a point", () => {
    const byTarget = {
      ...tap,
      point: undefined,
      target: "com.example:id/sign_in",
      approval: { kind: "not-required" as const },
    };
    expect(evaluateAndroidEmulatorRequest(byTarget, scope, [booted], sdk)).toMatchObject({
      reason: "approval-required",
    });
    expect(
      evaluateAndroidEmulatorRequest(byTarget, { ...scope, inputGranted: true }, [booted], sdk),
    ).toEqual({ kind: "allowed" });
    expect(
      evaluateAndroidEmulatorRequest(
        byTarget,
        { ...scope, executionPolicy: "plan" },
        [booted],
        sdk,
      ),
    ).toMatchObject({ reason: "read-only-policy" });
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
    const effects: ReadonlyArray<AndroidEmulatorRequest> = [
      { ...base, kind: "open-url", url: "https://example.com/" as never },
      { ...base, kind: "rotate", orientation: "landscape" },
      { ...base, kind: "start-recording" },
    ];
    for (const effect of effects) {
      const asked = { ...effect, requestedBy: agent };
      expect(
        evaluateAndroidEmulatorRequest(
          { ...asked, approval: unasked },
          { ...scope, executionPolicy: "full-access" },
          [booted],
          sdk,
        ),
      ).toEqual({ kind: "allowed" });
      expect(evaluateAndroidEmulatorRequest(asked, scope, [booted], sdk)).toEqual({
        kind: "allowed",
      });
      expect(
        evaluateAndroidEmulatorRequest({ ...asked, approval: unasked }, scope, [booted], sdk),
      ).toMatchObject({ kind: "denied", reason: "approval-required" });
      expect(
        evaluateAndroidEmulatorRequest(asked, { ...scope, executionPolicy: "plan" }, [booted], sdk),
      ).toMatchObject({ kind: "denied", reason: "read-only-policy" });
    }
  });

  it("refuses a device effect the host asks for on its own, at Full access too", () => {
    const host = { kind: "system" as const, actorId: tap.actionId as never };
    const { point: _point, ...base } = tap;
    expect(
      evaluateAndroidEmulatorRequest(
        { ...base, kind: "rotate", orientation: "landscape", requestedBy: host },
        { ...scope, executionPolicy: "full-access" },
        [booted],
        sdk,
      ),
    ).toEqual({ kind: "denied", reason: "person-or-agent-required" });
  });

  it("names the element a tap was aimed at alongside the point it landed on", () => {
    expect(
      redactedAndroidInputDiagnostic({ kind: "tap", target: "Sign in", point: { x: 5, y: 9 } })
        .message,
    ).toBe("tap completed (target=Sign in, x=5, y=9)");
  });

  it("redacts typed characters from durable diagnostic copy", () => {
    expect(redactedAndroidInputDiagnostic({ kind: "type-text", text: "secret" }).message).toBe(
      "type-text completed (length=6; redacted); the emulator does not report what the field received, so check the screen",
    );
    expect(
      redactedAndroidInputDiagnostic({ kind: "type-text", text: "secret" }).message,
    ).not.toContain("secret");
  });
});
