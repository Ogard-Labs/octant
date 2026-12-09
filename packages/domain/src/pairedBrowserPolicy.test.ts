import { describe, expect, it } from "vitest";
import {
  decidePairedBrowserPrincipal,
  decidePairedBrowserTakeOver,
  evaluatePairedBrowserFrameTarget,
  evaluatePairedBrowserSequence,
  isForbiddenPairedBrowserKey,
} from "./pairedBrowserPolicy";

describe("paired browser hold policy", () => {
  it("admits only a person-paired device and refuses hub-introduced devices and agent grants", () => {
    expect(decidePairedBrowserPrincipal({ principalKind: "person-paired-device" })).toEqual({
      status: "allowed",
    });
    expect(decidePairedBrowserPrincipal({ principalKind: "remote-device" })).toEqual({
      status: "refused",
      reason: "remote-control-not-person",
    });
    expect(
      decidePairedBrowserPrincipal({ principalKind: "person-paired-device", isAgentGrant: true }),
    ).toEqual({
      status: "refused",
      reason: "remote-control-not-person",
    });
    expect(decidePairedBrowserPrincipal({ principalKind: "local-window" })).toEqual({
      status: "refused",
      reason: "remote-control-not-person",
    });
  });

  it("enforces one controller per page and one page per device, with no cap on leases per host", () => {
    const base = {
      principalKind: "person-paired-device" as const,
      pagePresent: true,
      authorityCurrent: true,
      pageHeldByAnother: false,
      deviceHoldsAnotherPage: false,
    };
    expect(decidePairedBrowserTakeOver(base)).toEqual({ status: "allowed" });
    expect(decidePairedBrowserTakeOver({ ...base, pagePresent: false })).toEqual({
      status: "refused",
      reason: "page-not-here",
    });
    expect(decidePairedBrowserTakeOver({ ...base, authorityCurrent: false })).toEqual({
      status: "refused",
      reason: "authority-ended",
    });
    expect(decidePairedBrowserTakeOver({ ...base, pageHeldByAnother: true })).toEqual({
      status: "refused",
      reason: "browser-page-held-elsewhere",
    });
    expect(decidePairedBrowserTakeOver({ ...base, deviceHoldsAnotherPage: true })).toEqual({
      status: "refused",
      reason: "browser-page-held-elsewhere",
    });
  });

  it("refuses host window and shell shortcuts while admitting normal page keys", () => {
    expect(isForbiddenPairedBrowserKey({ key: "q", code: "KeyQ", modifiers: { meta: true } })).toBe(
      true,
    );
    expect(isForbiddenPairedBrowserKey({ key: "w", code: "KeyW", modifiers: { meta: true } })).toBe(
      true,
    );
    expect(isForbiddenPairedBrowserKey({ key: "l", code: "KeyL", modifiers: { meta: true } })).toBe(
      true,
    );
    expect(
      isForbiddenPairedBrowserKey({ key: "i", code: "KeyI", modifiers: { meta: true, alt: true } }),
    ).toBe(true);
    expect(isForbiddenPairedBrowserKey({ key: "F12", code: "F12" })).toBe(true);
    expect(isForbiddenPairedBrowserKey({ key: "k", code: "KeyK", modifiers: { meta: true } })).toBe(
      true,
    );
    expect(
      isForbiddenPairedBrowserKey({ key: "Enter", code: "Enter", modifiers: { shift: true } }),
    ).toBe(false);
    expect(isForbiddenPairedBrowserKey({ key: "a", code: "KeyA" })).toBe(false);
  });

  it("rejects duplicate sequence numbers and pointer events aimed at stale frames", () => {
    expect(evaluatePairedBrowserSequence({ sequence: 2, lastAcceptedSequence: 1 })).toEqual({
      status: "allowed",
    });
    expect(evaluatePairedBrowserSequence({ sequence: 2, lastAcceptedSequence: 2 })).toEqual({
      status: "refused",
      reason: "stale-frame",
    });
    expect(
      evaluatePairedBrowserFrameTarget({
        events: [{ kind: "tap", frameId: 3, x: 0.5, y: 0.5 }],
        minValidFrameId: 4,
        latestFrameId: 5,
      }),
    ).toEqual({ status: "refused", reason: "stale-frame" });
    expect(
      evaluatePairedBrowserFrameTarget({
        events: [{ kind: "tap", frameId: 4, x: 0.5, y: 0.5 }],
        minValidFrameId: 4,
        latestFrameId: 5,
      }),
    ).toEqual({ status: "allowed" });
    expect(
      evaluatePairedBrowserFrameTarget({
        events: [{ kind: "text", text: "ok" }],
        minValidFrameId: 4,
        latestFrameId: 5,
      }),
    ).toEqual({ status: "allowed" });
  });
});
