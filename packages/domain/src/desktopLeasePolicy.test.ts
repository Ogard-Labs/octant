import { describe, expect, it } from "vitest";
import type { DesktopLeaseOwner } from "@octant/contracts";
import {
  DESKTOP_LEASE_SETTINGS_DEFAULTS,
  decideDesktopArtifactPath,
  decideDesktopArtifactTransfer,
  decideDesktopLeaseAcquire,
  decideDesktopLeaseExtension,
  desktopInputOperation,
  desktopLeaseClockEnds,
  desktopLeaseFits,
  desktopLeaseTransitionAllowed,
  desktopProviderExpiryHolds,
  decideDesktopBilledSpend,
  desktopLeaseSpendEstimate,
  desktopLeaseSpent,
  desktopMonthSpent,
  desktopLeaseSettingsChangeAllowed,
  desktopSpendCapChangeAllowed,
  desktopSpendMonth,
} from "./desktopLeasePolicy";

const owner = (threadId: string): DesktopLeaseOwner => ({ mode: "code", threadId });
const threadA = owner("a0000000-0000-4000-8000-000000000001");
const threadB = owner("a0000000-0000-4000-8000-000000000002");
const minute = 60_000;

const caps = DESKTOP_LEASE_SETTINGS_DEFAULTS;

describe("desktop lease policy", () => {
  it("writes released only from a release attempt, never straight from a running lease", () => {
    expect(desktopLeaseTransitionAllowed("ready", "released")).toBe(false);
    expect(desktopLeaseTransitionAllowed("ready", "releasing")).toBe(true);
    expect(desktopLeaseTransitionAllowed("releasing", "released")).toBe(true);
    expect(desktopLeaseTransitionAllowed("release-failed", "released")).toBe(true);
    expect(desktopLeaseTransitionAllowed("released", "releasing")).toBe(false);
  });

  it("refuses in Plan and makes a person confirm every billed lease, Full access included", () => {
    expect(
      decideDesktopLeaseAcquire({
        executionPolicy: "plan",
        billed: false,
        locality: "host-local",
        initiator: "local-user",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "refused", reason: "plan-mode" });
    expect(
      decideDesktopLeaseAcquire({
        executionPolicy: "full-access",
        billed: true,
        locality: "cloud",
        initiator: "agent",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "ask", asks: "billed" });
    expect(
      decideDesktopLeaseAcquire({
        executionPolicy: "full-access",
        billed: true,
        locality: "cloud",
        initiator: "local-user",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "ask", asks: "billed" });
  });

  it("asks in the thread below Full access and proceeds for Full access on a host-local desktop", () => {
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(
        decideDesktopLeaseAcquire({
          executionPolicy,
          billed: false,
          locality: "host-local",
          initiator: "agent",
          confirmBilledDesktops: true,
        }),
      ).toEqual({ kind: "ask", asks: "in-thread" });
    }
    expect(
      decideDesktopLeaseAcquire({
        executionPolicy: "full-access",
        billed: false,
        locality: "host-local",
        initiator: "agent",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "proceed" });
    expect(
      decideDesktopLeaseAcquire({
        executionPolicy: "approval-gated",
        billed: false,
        locality: "host-local",
        initiator: "remote-device",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "proceed" });
  });

  it("makes a person confirm every lease that runs off this machine, Full access and their own Start included", () => {
    for (const initiator of ["agent", "local-user", "remote-device"] as const) {
      for (const executionPolicy of [
        "approval-gated",
        "auto-accept-edits",
        "full-access",
      ] as const) {
        expect(
          decideDesktopLeaseAcquire({
            executionPolicy,
            billed: false,
            locality: "cloud",
            initiator,
            confirmBilledDesktops: true,
          }),
        ).toEqual({ kind: "ask", asks: "off-machine" });
      }
    }
    expect(
      decideDesktopLeaseAcquire({
        executionPolicy: "plan",
        billed: false,
        locality: "cloud",
        initiator: "local-user",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "refused", reason: "plan-mode" });
  });

  it("caps a thread at two leases and the host at two host-local ones, counting failed releases", () => {
    const two = [
      { owner: threadA, locality: "cloud", state: "ready" },
      { owner: threadA, locality: "cloud", state: "release-failed" },
    ] as const;
    expect(desktopLeaseFits({ holdings: two, owner: threadA, locality: "cloud", caps })).toBe(
      false,
    );
    expect(desktopLeaseFits({ holdings: two, owner: threadB, locality: "cloud", caps })).toBe(true);

    const hostLocal = [
      { owner: threadA, locality: "host-local", state: "ready" },
      { owner: threadB, locality: "host-local", state: "provisioning" },
    ] as const;
    const third = owner("a0000000-0000-4000-8000-000000000003");
    expect(
      desktopLeaseFits({ holdings: hostLocal, owner: third, locality: "host-local", caps }),
    ).toBe(false);
    expect(desktopLeaseFits({ holdings: hostLocal, owner: third, locality: "cloud", caps })).toBe(
      true,
    );
    expect(
      desktopLeaseFits({
        holdings: [{ owner: threadA, locality: "host-local", state: "released" }],
        owner: threadA,
        locality: "host-local",
        caps,
      }),
    ).toBe(true);
  });

  it("fits a third lease once a person raises the thread's and the host's counts", () => {
    const two = [
      { owner: threadA, locality: "host-local", state: "ready" },
      { owner: threadA, locality: "host-local", state: "ready" },
    ] as const;
    const raised = { leasesPerThread: 3, hostLocalLeasesPerHost: 3 };
    expect(
      desktopLeaseFits({ holdings: two, owner: threadA, locality: "host-local", caps: raised }),
    ).toBe(true);
    expect(
      desktopLeaseFits({
        holdings: two,
        owner: threadA,
        locality: "host-local",
        caps: { leasesPerThread: 3, hostLocalLeasesPerHost: 2 },
      }),
    ).toBe(false);
    expect(
      desktopLeaseFits({
        holdings: two.slice(0, 1),
        owner: threadA,
        locality: "cloud",
        caps: { leasesPerThread: 1, hostLocalLeasesPerHost: 2 },
      }),
    ).toBe(false);
  });

  it("follows the thread's level for a billed or off-machine lease once a person turns the confirmation off", () => {
    for (const terms of [
      { billed: true, locality: "cloud" },
      { billed: false, locality: "cloud" },
    ] as const) {
      const off = { ...terms, confirmBilledDesktops: false };
      expect(
        decideDesktopLeaseAcquire({ ...off, executionPolicy: "full-access", initiator: "agent" }),
      ).toEqual({ kind: "proceed" });
      expect(
        decideDesktopLeaseAcquire({
          ...off,
          executionPolicy: "approval-gated",
          initiator: "local-user",
        }),
      ).toEqual({ kind: "proceed" });
      expect(
        decideDesktopLeaseAcquire({
          ...off,
          executionPolicy: "approval-gated",
          initiator: "agent",
        }),
      ).toEqual({ kind: "ask", asks: "in-thread" });
      expect(
        decideDesktopLeaseAcquire({ ...off, executionPolicy: "plan", initiator: "local-user" }),
      ).toEqual({ kind: "refused", reason: "plan-mode" });
    }
  });

  it("ends a lease at its expiry, and when idle only while no tab is open", () => {
    const base = { expiresAt: 30 * minute, idleMinutes: 15, lastActivityAt: 0 };
    expect(desktopLeaseClockEnds({ ...base, now: 30 * minute, openTabs: 1 })).toBe("expired");
    expect(desktopLeaseClockEnds({ ...base, now: 16 * minute, openTabs: 1 })).toBeUndefined();
    expect(desktopLeaseClockEnds({ ...base, now: 16 * minute, openTabs: 0 })).toBe("idle");
    expect(desktopLeaseClockEnds({ ...base, now: 14 * minute, openTabs: 0 })).toBeUndefined();
  });

  it("lets a person extend any lease, and never past the recipe maximum", () => {
    const lease = {
      expiresAt: 30 * minute,
      maximumExpiresAt: 240 * minute,
      billed: true,
      locality: "cloud",
      executionPolicy: "approval-gated",
    } as const;
    expect(decideDesktopLeaseExtension({ ...lease, actor: "local-user", byMinutes: 30 })).toEqual({
      kind: "allowed",
      expiresAt: 60 * minute,
    });
    expect(
      decideDesktopLeaseExtension({ ...lease, actor: "remote-device", byMinutes: 211 }),
    ).toEqual({ kind: "refused", reason: "beyond-maximum" });
  });

  it("lets an agent extend a host-local lease as it would acquire one, and never a billed or off-machine one", () => {
    const lease = {
      expiresAt: 30 * minute,
      maximumExpiresAt: 240 * minute,
      actor: "agent",
      byMinutes: 30,
    } as const;
    const hostLocal = { ...lease, billed: false, locality: "host-local" } as const;
    expect(decideDesktopLeaseExtension({ ...hostLocal, executionPolicy: "full-access" })).toEqual({
      kind: "allowed",
      expiresAt: 60 * minute,
    });
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(decideDesktopLeaseExtension({ ...hostLocal, executionPolicy })).toEqual({
        kind: "ask",
        asks: "in-thread",
        expiresAt: 60 * minute,
      });
      // Outside Strict it extends with no card, as at Full access.
      expect(
        decideDesktopLeaseExtension({ ...hostLocal, executionPolicy, outsideStrict: true }),
      ).toEqual({ kind: "allowed", expiresAt: 60 * minute });
    }
    // Outside Strict, Plan still refuses and a billed or off-machine lease still cannot be extended.
    expect(
      decideDesktopLeaseExtension({ ...hostLocal, executionPolicy: "plan", outsideStrict: true }),
    ).toEqual({ kind: "refused", reason: "plan-mode" });
    expect(
      decideDesktopLeaseExtension({
        ...lease,
        billed: true,
        locality: "cloud",
        executionPolicy: "approval-gated",
        outsideStrict: true,
      }),
    ).toEqual({ kind: "refused", reason: "agent-cannot-extend" });
    expect(decideDesktopLeaseExtension({ ...hostLocal, executionPolicy: "plan" })).toEqual({
      kind: "refused",
      reason: "plan-mode",
    });
    expect(
      decideDesktopLeaseExtension({
        ...hostLocal,
        executionPolicy: "full-access",
        byMinutes: 211,
      }),
    ).toEqual({ kind: "refused", reason: "beyond-maximum" });
    for (const terms of [
      { billed: true, locality: "cloud" },
      { billed: false, locality: "cloud" },
    ] as const) {
      expect(
        decideDesktopLeaseExtension({ ...lease, ...terms, executionPolicy: "full-access" }),
      ).toEqual({ kind: "refused", reason: "agent-cannot-extend" });
    }
    expect(
      decideDesktopLeaseExtension({
        ...hostLocal,
        actor: "system",
        executionPolicy: "full-access",
      }),
    ).toEqual({ kind: "refused", reason: "agent-cannot-extend" });
  });

  it("refuses to keep a billed desktop whose provider-side expiry ends before the lease", () => {
    expect(
      desktopProviderExpiryHolds({ billed: true, expiresAt: 100, providerExpiresAt: undefined }),
    ).toBe(false);
    expect(
      desktopProviderExpiryHolds({ billed: true, expiresAt: 100, providerExpiresAt: 99 }),
    ).toBe(false);
    expect(
      desktopProviderExpiryHolds({ billed: true, expiresAt: 100, providerExpiresAt: 160 }),
    ).toBe(true);
    expect(
      desktopProviderExpiryHolds({ billed: false, expiresAt: 100, providerExpiresAt: undefined }),
    ).toBe(true);
  });

  it("names a transfer by one checkout-relative path and refuses absolute, escaping, and .git paths", () => {
    expect(decideDesktopArtifactPath("./dist//app.AppImage")).toEqual({
      kind: "relative",
      path: "dist/app.AppImage",
      segments: ["dist", "app.AppImage"],
      name: "app.AppImage",
    });
    expect(decideDesktopArtifactPath("/etc/passwd")).toEqual({
      kind: "refused",
      reason: "path-absolute",
    });
    for (const escaping of ["../secret", "dist/../../secret", "dist/../app"]) {
      expect(decideDesktopArtifactPath(escaping)).toEqual({
        kind: "refused",
        reason: "path-escapes-root",
      });
    }
    for (const inGit of [".git/config", "vendor/lib/.git/HEAD", ".GIT/config", ".git"]) {
      expect(decideDesktopArtifactPath(inGit)).toEqual({ kind: "refused", reason: "path-in-git" });
    }
    for (const invalid of ["", ".", "./", "dist/app\u0000x", `${"a".repeat(256)}`]) {
      expect(decideDesktopArtifactPath(invalid)).toEqual({
        kind: "refused",
        reason: "path-invalid",
      });
    }
  });

  it("refuses a transfer in Plan, asks below Full access, and always asks before data leaves the machine", () => {
    expect(
      decideDesktopArtifactTransfer({
        executionPolicy: "plan",
        locality: "host-local",
        initiator: "local-user",
        confirmBilledDesktops: true,
        answeredForThread: false,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "refused", reason: "plan-mode" });
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(
        decideDesktopArtifactTransfer({
          executionPolicy,
          locality: "host-local",
          initiator: "agent",
          confirmBilledDesktops: true,
          answeredForThread: false,
          answeredForProject: false,
        }),
      ).toEqual({ kind: "ask", asks: "in-thread" });
    }
    expect(
      decideDesktopArtifactTransfer({
        executionPolicy: "full-access",
        locality: "host-local",
        initiator: "agent",
        confirmBilledDesktops: true,
        answeredForThread: false,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "proceed" });
    expect(
      decideDesktopArtifactTransfer({
        executionPolicy: "approval-gated",
        locality: "host-local",
        initiator: "remote-device",
        confirmBilledDesktops: true,
        answeredForThread: false,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "proceed" });
    for (const initiator of ["agent", "local-user"] as const) {
      expect(
        decideDesktopArtifactTransfer({
          executionPolicy: "full-access",
          locality: "cloud",
          initiator,
          confirmBilledDesktops: true,
          answeredForThread: false,
          answeredForProject: false,
        }),
      ).toEqual({ kind: "ask", asks: "off-machine" });
    }
  });

  it("sends a file into a desktop on this computer with no card at Ask first when Strict is off, and still confirms one leaving the machine while that setting is on", () => {
    const outsideStrict = {
      locality: "host-local",
      initiator: "agent",
      confirmBilledDesktops: true,
      answeredForThread: false,
      answeredForProject: false,
      outsideStrict: true,
    } as const;
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(decideDesktopArtifactTransfer({ ...outsideStrict, executionPolicy })).toEqual({
        kind: "proceed",
      });
    }
    expect(decideDesktopArtifactTransfer({ ...outsideStrict, executionPolicy: "plan" })).toEqual({
      kind: "refused",
      reason: "plan-mode",
    });
    expect(
      decideDesktopArtifactTransfer({
        ...outsideStrict,
        executionPolicy: "approval-gated",
        locality: "cloud",
      }),
    ).toEqual({ kind: "ask", asks: "off-machine" });
    expect(
      decideDesktopArtifactTransfer({
        ...outsideStrict,
        executionPolicy: "approval-gated",
        locality: "cloud",
        confirmBilledDesktops: false,
      }),
    ).toEqual({ kind: "proceed" });
    // Under Strict, or where Strict is not known, it asks.
    expect(
      decideDesktopArtifactTransfer({
        ...outsideStrict,
        executionPolicy: "approval-gated",
        outsideStrict: false,
      }),
    ).toEqual({ kind: "ask", asks: "in-thread" });
  });

  it("lets an agent's transfer through below Full access once the person answered for the thread, and never in Plan or off the machine", () => {
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(
        decideDesktopArtifactTransfer({
          executionPolicy,
          locality: "host-local",
          initiator: "agent",
          confirmBilledDesktops: true,
          answeredForThread: true,
          answeredForProject: false,
        }),
      ).toEqual({ kind: "proceed" });
    }
    expect(
      decideDesktopArtifactTransfer({
        executionPolicy: "plan",
        locality: "host-local",
        initiator: "agent",
        confirmBilledDesktops: true,
        answeredForThread: true,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "refused", reason: "plan-mode" });
    expect(
      decideDesktopArtifactTransfer({
        executionPolicy: "approval-gated",
        locality: "cloud",
        initiator: "agent",
        confirmBilledDesktops: true,
        answeredForThread: true,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "ask", asks: "off-machine" });
  });

  it("lets a Project's answer cover an agent's transfer into a desktop on this machine and never into a cloud desktop", () => {
    const projectAnswered = {
      executionPolicy: "approval-gated",
      initiator: "agent",
      answeredForThread: false,
      answeredForProject: true,
    } as const;
    expect(
      decideDesktopArtifactTransfer({
        ...projectAnswered,
        locality: "host-local",
        confirmBilledDesktops: true,
      }),
    ).toEqual({ kind: "proceed" });
    expect(
      decideDesktopArtifactTransfer({
        ...projectAnswered,
        locality: "cloud",
        confirmBilledDesktops: false,
      }),
    ).toEqual({ kind: "ask", asks: "in-thread" });
  });

  it("journals a person's press, typing, key, and scroll, and not the pointer moving or letting go", () => {
    expect(
      desktopInputOperation({ kind: "pointer", action: "down", button: "left", x: 1, y: 2 }),
    ).toBe("click");
    expect(desktopInputOperation({ kind: "pointer", action: "move", x: 1, y: 2 })).toBeUndefined();
    expect(desktopInputOperation({ kind: "pointer", action: "up", x: 1, y: 2 })).toBeUndefined();
    expect(desktopInputOperation({ kind: "text", text: "hi" })).toBe("type");
    expect(desktopInputOperation({ kind: "key", action: "down", key: "Enter" })).toBe("press");
    expect(desktopInputOperation({ kind: "key", action: "up", key: "Enter" })).toBeUndefined();
    expect(desktopInputOperation({ kind: "scroll", x: 1, y: 2, deltaX: 0, deltaY: 120 })).toBe(
      "scroll",
    );
  });

  it("keeps billed desktops off until a cap is set, and starts one only when its whole estimate fits", () => {
    expect(
      decideDesktopBilledSpend({
        monthlyCapUsdCents: undefined,
        spentUsdCents: 0,
        estimateUsdCents: 1,
      }),
    ).toEqual({ kind: "refused", reason: "spend-cap-unset" });
    expect(
      decideDesktopBilledSpend({
        monthlyCapUsdCents: 1_000,
        spentUsdCents: 600,
        estimateUsdCents: 400,
      }),
    ).toEqual({ kind: "proceed" });
    expect(
      decideDesktopBilledSpend({
        monthlyCapUsdCents: 1_000,
        spentUsdCents: 601,
        estimateUsdCents: 400,
      }),
    ).toEqual({ kind: "refused", reason: "spend-cap-reached" });
    // A cap of zero is set, and refuses every billed lease.
    expect(
      decideDesktopBilledSpend({ monthlyCapUsdCents: 0, spentUsdCents: 0, estimateUsdCents: 1 }),
    ).toEqual({ kind: "refused", reason: "spend-cap-reached" });
  });

  it("estimates a billed lease over the longer of its maximum and its provider's stop if the host dies", () => {
    expect(desktopLeaseSpendEstimate({ hourlyCostUsdCents: 100, maximumLeaseMinutes: 240 })).toBe(
      400,
    );
    expect(
      desktopLeaseSpendEstimate({
        hourlyCostUsdCents: 100,
        maximumLeaseMinutes: 240,
        billedIfHostStopsMinutes: 1_440,
      }),
    ).toBe(2_400);
    expect(desktopLeaseSpendEstimate({ hourlyCostUsdCents: 7, maximumLeaseMinutes: 15 })).toBe(2);
  });

  it("counts a lease that may still bill at its estimate and an ended one at its running time", () => {
    const spend = { hourlyCostUsdCents: 60, estimateUsdCents: 240 };
    const at = (state: Parameters<typeof desktopLeaseSpent>[0]["state"], minutes: number) =>
      desktopLeaseSpent({ state, requestedAt: 0, updatedAt: minutes * minute, spend });
    expect(at("ready", 5)).toBe(240);
    expect(at("release-failed", 5)).toBe(240);
    expect(at("released", 5)).toBe(5);
    expect(at("failed", 0)).toBe(0);
    // A failed lease whose leftover desktop is not yet verified gone keeps its estimate.
    expect(
      desktopLeaseSpent({
        state: "failed",
        requestedAt: 0,
        updatedAt: 0,
        spend,
        unverifiedDesktop: true,
      }),
    ).toBe(240);
    expect(at("released", 10_000)).toBe(240);
    expect(desktopLeaseSpent({ state: "ready", requestedAt: 0, updatedAt: 0 })).toBe(0);
  });

  it("counts each lease toward the UTC month it was requested in, so a new month starts at zero", () => {
    const october = Date.parse("2026-10-31T23:59:00.000Z");
    const november = Date.parse("2026-11-01T00:00:00.000Z");
    expect(desktopSpendMonth(october)).toBe("2026-10");
    expect(desktopSpendMonth(november)).toBe("2026-11");
    const holdings = [
      {
        state: "ready" as const,
        requestedAt: october,
        updatedAt: october,
        spend: { hourlyCostUsdCents: 100, estimateUsdCents: 400 },
      },
    ];
    expect(desktopMonthSpent({ holdings, month: "2026-10" })).toBe(400);
    expect(desktopMonthSpent({ holdings, month: "2026-11" })).toBe(0);
  });

  it("sends a file to a cloud desktop under the thread's level once a person turns the confirmation off", () => {
    const off = { locality: "cloud", confirmBilledDesktops: false } as const;
    expect(
      decideDesktopArtifactTransfer({
        ...off,
        executionPolicy: "full-access",
        initiator: "agent",
        answeredForThread: false,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "proceed" });
    expect(
      decideDesktopArtifactTransfer({
        ...off,
        executionPolicy: "approval-gated",
        initiator: "agent",
        answeredForThread: false,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "ask", asks: "in-thread" });
    expect(
      decideDesktopArtifactTransfer({
        ...off,
        executionPolicy: "plan",
        initiator: "local-user",
        answeredForThread: false,
        answeredForProject: false,
      }),
    ).toEqual({ kind: "refused", reason: "plan-mode" });
  });

  it("lets a person at a local window or on a device they paired change the lease settings, never an agent or another device", () => {
    expect(desktopLeaseSettingsChangeAllowed("local-user", false)).toBe(true);
    expect(desktopLeaseSettingsChangeAllowed("remote-device", true)).toBe(true);
    expect(desktopLeaseSettingsChangeAllowed("remote-device", false)).toBe(false);
    expect(desktopLeaseSettingsChangeAllowed("agent", true)).toBe(false);
    expect(desktopLeaseSettingsChangeAllowed("system", true)).toBe(false);
  });

  it("lets a person at a local window or on a device they paired change the cap, never an agent or another device", () => {
    expect(desktopSpendCapChangeAllowed("local-user")).toBe(true);
    expect(desktopSpendCapChangeAllowed("remote-device", true)).toBe(true);
    expect(desktopSpendCapChangeAllowed("remote-device", false)).toBe(false);
    expect(desktopSpendCapChangeAllowed("remote-device")).toBe(false);
    expect(desktopSpendCapChangeAllowed("agent", true)).toBe(false);
    expect(desktopSpendCapChangeAllowed("system", true)).toBe(false);
  });

  it("keeps a billed placement with a declared stop without a provider expiry, and no other billed one", () => {
    expect(
      desktopProviderExpiryHolds({
        billed: true,
        expiresAt: 100,
        providerExpiresAt: undefined,
        billedIfHostStopsMinutes: 480,
      }),
    ).toBe(true);
    expect(
      desktopProviderExpiryHolds({
        billed: true,
        expiresAt: 100,
        providerExpiresAt: undefined,
        billedIfHostStopsMinutes: undefined,
      }),
    ).toBe(false);
  });
});
