import { describe, expect, it, vi } from "vitest";
import { decodeEventActor, decodeWindowId } from "@octant/contracts";
import {
  decodeBrowserCredentialCandidateList,
  decodeBrowserCredentialCommand,
  decodeBrowserCredentialMetadata,
  decodeBrowserCredentialTarget,
  type BrowserCredentialResult,
  decodeBrowserCredentialNativeResult,
  decodeBrowserCredentialHostResult,
  type BrowserCredentialHostCommand,
} from "@octant/contracts/browser-credential-use";
import {
  createBrowserCredentialUseService,
  type BrowserCredentialUseOptions,
} from "./browserCredentialUseService";
import { ProcessAuthorityClock } from "../processAuthorityClock";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const windowId = decodeWindowId(id(1));
const context = { contextId: id(2), threadId: id(3), mode: "code" as const };
const item = {
  store: "onepassword" as const,
  accountId: "a".repeat(26),
  vaultId: "v".repeat(26),
  itemId: "i".repeat(26),
};
function fixture(
  fill?: (
    readTarget: () => Promise<{
      readonly kind: "browser-credential-target";
      readonly target: ReturnType<typeof decodeBrowserCredentialTarget>;
    }>,
  ) => NonNullable<BrowserCredentialUseOptions["fill"]>,
  additionalOrigins: ReadonlyArray<string> = [],
  clock?: () => number,
  wallNow?: () => number,
) {
  let now = Date.parse("2026-11-03T10:00:00Z");
  let sequence = 10;
  let target = decodeBrowserCredentialTarget({
    ...context,
    projectId: id(4),
    profile: { kind: "project", projectId: id(4) },
    topOrigin: "https://login.example:8443",
    frame: { kind: "top", origin: "https://login.example:8443" },
  });
  let metadata = decodeBrowserCredentialMetadata({
    item,
    title: "Fixture login",
    version: 1,
    websiteOrigins: [target.topOrigin, ...additionalOrigins],
    storeRevision: "link-1",
  });
  const record = vi.fn();
  const readMetadata = vi.fn(async () => ({ status: "described" as const, metadata }));
  const readTarget = vi.fn(async () => ({ kind: "browser-credential-target" as const, target }));
  const service = createBrowserCredentialUseService({
    currentTarget: readTarget,
    ...(fill === undefined ? {} : { fill: fill(readTarget) }),
    metadata: readMetadata,
    record,
    now: () => clock?.() ?? now,
    ...(wallNow === undefined ? {} : { wallNow }),
    uuid: () => id(sequence++),
  });
  const review = () =>
    service.execute(
      windowId,
      decodeBrowserCredentialCommand({ kind: "review-browser-credential", ...context, item }),
    );
  const allow = (reviewId: string, scope = "project") =>
    service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "allow-browser-credential",
        ...context,
        reviewId,
        scope,
      }),
    );
  const list = () =>
    service.execute(
      windowId,
      decodeBrowserCredentialCommand({ kind: "list-browser-credential-grants", ...context }),
    );
  return {
    service,
    review,
    allow,
    list,
    record,
    readMetadata,
    readTarget,
    metadata: () => metadata,
    setMetadata: (next: unknown) => {
      metadata = decodeBrowserCredentialMetadata(next);
    },
    target: () => target,
    setTarget: (next: unknown) => {
      target = decodeBrowserCredentialTarget(next);
    },
    setNow: (next: number) => {
      now = next;
    },
  };
}
function reviewId(result: BrowserCredentialResult): string {
  if (result.kind !== "browser-credential-review") throw new Error("Expected review");
  return result.reviewId;
}

describe("explicit Browser credential filling", () => {
  it("refuses an unlisted form destination before private custody even after permission was saved", async () => {
    const host = vi.fn();
    const cancel = vi.fn(async () => undefined);
    const f = fixture(
      (readTarget) => ({
        prepare: async () => {
          const result = decodeBrowserCredentialNativeResult({
            status: "prepared",
            planId: id(99),
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: "https://identity.example:8443",
            expiresAt: "2026-11-03T10:03:00.000Z",
          });
          if (result.status !== "prepared") throw new Error("Expected form");
          return result;
        },
        hold: () => ({
          kind: "held",
          current: readTarget,
          signal: new AbortController().signal,
          release: () => undefined,
        }),
        host,
        cancel,
        submit: async () => ({ status: "authentication-required", effect: "completed" }),
      }),
      ["https://identity.example"],
    );
    const reviewed = await f.review();
    const allowed = await f.allow(reviewId(reviewed));
    if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
      throw new Error("Expected grant");
    expect(
      await f.service.execute(
        windowId,
        decodeBrowserCredentialCommand({
          kind: "prepare-browser-credential-fill",
          ...context,
          grantId: allowed.grants[0].grantId,
        }),
      ),
    ).toMatchObject({ kind: "browser-credential-refused", reason: "site-mismatch" });
    expect(host).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(["revoke", "cancel"])(
    "invalidates a submit still awaiting native validation when the person chooses %s",
    async (action) => {
      let finish: (() => void) | undefined;
      let cancelled = false;
      const cancel = vi.fn(async () => {
        cancelled = true;
        return { status: "cancelled" as const, effect: "none" as const };
      });
      const f = fixture(
        (readTarget) => ({
          prepare: async () => {
            const result = decodeBrowserCredentialNativeResult({
              status: "prepared",
              planId: id(99),
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://identity.example",
              expiresAt: "2026-11-03T10:03:00.000Z",
            });
            if (result.status !== "prepared") throw new Error("Expected form");
            return result;
          },
          hold: () => ({
            kind: "held",
            current: readTarget,
            signal: new AbortController().signal,
            release: () => undefined,
          }),
          host: async (command) =>
            decodeBrowserCredentialHostResult(
              command.kind === "stage-browser-credential-fill"
                ? { status: "ready", custodyId: id(90) }
                : { status: "filled", effect: "completed" },
            ),
          cancel,
          submit: async () => {
            await new Promise<void>((resolve) => {
              finish = resolve;
            });
            return cancelled
              ? { status: "cancelled", effect: "none" }
              : { status: "authentication-required", effect: "completed" };
          },
        }),
        ["https://identity.example"],
      );
      const reviewed = await f.review();
      if (reviewed.kind !== "browser-credential-review") throw new Error("Expected review");
      const allowed = await f.allow(reviewed.reviewId);
      if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
        throw new Error("Expected grant");
      const grantId = allowed.grants[0].grantId;
      const plan = await f.service.execute(
        windowId,
        decodeBrowserCredentialCommand({
          kind: "prepare-browser-credential-fill",
          ...context,
          grantId,
        }),
      );
      if (plan.kind !== "browser-credential-fill-review") throw new Error("Expected form plan");
      await f.service.execute(
        windowId,
        decodeBrowserCredentialCommand({
          kind: "confirm-browser-credential-fill",
          ...context,
          planId: plan.planId,
        }),
      );
      const pending = f.service.execute(
        windowId,
        decodeBrowserCredentialCommand({
          kind: "submit-browser-credential-fill",
          ...context,
          planId: plan.planId,
        }),
      );
      await vi.waitFor(() => expect(finish).toBeDefined());
      const result = await f.service.execute(
        windowId,
        decodeBrowserCredentialCommand(
          action === "revoke"
            ? { kind: "revoke-browser-credential", ...context, grantId }
            : { kind: "cancel-browser-credential-fill", ...context, planId: plan.planId },
        ),
      );
      if (action === "cancel")
        expect(result).toMatchObject({ status: "cancelled", effect: "none" });
      expect(cancel).toHaveBeenCalled();
      finish?.();
      expect(await pending).toMatchObject({ status: "cancelled", effect: "none" });
    },
  );

  it("requires a current form review and a separate submit while reporting no authentication success", async () => {
    const host = vi.fn(async (command: BrowserCredentialHostCommand) =>
      decodeBrowserCredentialHostResult(
        command.kind === "stage-browser-credential-fill"
          ? { status: "ready", custodyId: id(90) }
          : command.kind === "commit-browser-credential-fill"
            ? { status: "filled", effect: "completed" }
            : { status: "cancelled", effect: "none" },
      ),
    );
    const release = vi.fn();
    const f = fixture(
      (readTarget) => ({
        prepare: async () => {
          const result = decodeBrowserCredentialNativeResult({
            status: "prepared",
            planId: id(99),
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: "https://identity.example",
            expiresAt: "2026-11-03T10:03:00.000Z",
          });
          if (result.status !== "prepared") throw new Error("Expected plan");
          return result;
        },
        hold: () => ({
          kind: "held",
          current: readTarget,
          signal: new AbortController().signal,
          release,
        }),
        host,
        cancel: async () => undefined,
        submit: async () => ({ status: "authentication-required", effect: "completed" }),
      }),
      ["https://identity.example"],
    );
    const reviewed = await f.review();
    if (reviewed.kind !== "browser-credential-review") throw new Error("Expected review");
    const allowed = await f.allow(reviewed.reviewId);
    if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
      throw new Error("Expected grant");
    const plan = await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "prepare-browser-credential-fill",
        ...context,
        grantId: allowed.grants[0].grantId,
      }),
    );
    expect(plan).toMatchObject({
      kind: "browser-credential-fill-review",
      submissionOrigin: "https://identity.example",
    });
    expect(host).not.toHaveBeenCalled();
    if (plan.kind !== "browser-credential-fill-review") throw new Error("Expected form review");
    const filled = await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "confirm-browser-credential-fill",
        ...context,
        planId: plan.planId,
      }),
    );
    expect(filled).toMatchObject({
      kind: "browser-credential-fill-outcome",
      status: "filled",
      effect: "completed",
    });
    expect(JSON.stringify(filled)).not.toContain("signed-in");
    expect(host.mock.calls.map(([command]) => command.kind)).toEqual([
      "stage-browser-credential-fill",
      "commit-browser-credential-fill",
    ]);
    const submitted = await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "submit-browser-credential-fill",
        ...context,
        planId: plan.planId,
      }),
    );
    expect(submitted).toMatchObject({ status: "authentication-required", effect: "completed" });
    expect(release).toHaveBeenCalledTimes(2);
  });
  it("keeps a fresh fill usable and sends the desktop its own wall deadline after the wall clock was set back", async () => {
    let wallClockMs = Date.parse("2026-11-03T10:00:00Z");
    let elapsedMs = 1_000;
    const clock = new ProcessAuthorityClock({
      wallClock: () => wallClockMs,
      suspendAwareElapsedSource: () => elapsedMs,
    });
    const host = vi.fn(async (command: BrowserCredentialHostCommand) =>
      decodeBrowserCredentialHostResult(
        command.kind === "stage-browser-credential-fill"
          ? { status: "ready", custodyId: id(90) }
          : command.kind === "commit-browser-credential-fill"
            ? { status: "filled", effect: "completed" }
            : { status: "cancelled", effect: "none" },
      ),
    );
    const submit = vi.fn(async () => ({
      status: "authentication-required" as const,
      effect: "completed" as const,
    }));
    const f = fixture(
      (readTarget) => ({
        // The desktop stamps its plan from its own wall clock.
        prepare: async () => {
          const result = decodeBrowserCredentialNativeResult({
            status: "prepared",
            planId: id(99),
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: "https://identity.example",
            expiresAt: new Date(wallClockMs + 180_000).toISOString(),
          });
          if (result.status !== "prepared") throw new Error("Expected plan");
          return result;
        },
        hold: () => ({
          kind: "held",
          current: readTarget,
          signal: new AbortController().signal,
          release: () => undefined,
        }),
        host,
        cancel: async () => undefined,
        submit,
      }),
      ["https://identity.example"],
      clock.now(),
      () => wallClockMs,
    );
    const allowed = await f.allow(reviewId(await f.review()));
    if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
      throw new Error("Expected grant");
    wallClockMs -= 60 * 60_000;
    const plan = await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "prepare-browser-credential-fill",
        ...context,
        grantId: allowed.grants[0].grantId,
      }),
    );
    if (plan.kind !== "browser-credential-fill-review") throw new Error("Expected form review");
    elapsedMs += 60_000;
    wallClockMs += 60_000;
    const filled = await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "confirm-browser-credential-fill",
        ...context,
        planId: plan.planId,
      }),
    );
    expect(filled).toMatchObject({ status: "filled", effect: "completed" });
    const staged = host.mock.calls[0]?.[0];
    expect(staged).toMatchObject({ kind: "stage-browser-credential-fill" });
    expect(staged && "expiresAt" in staged ? Date.parse(staged.expiresAt ?? "") : NaN).toBe(
      wallClockMs + 120_000,
    );
    await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "submit-browser-credential-fill",
        ...context,
        planId: plan.planId,
      }),
    );
    expect(submit).toHaveBeenCalledWith(
      windowId,
      expect.anything(),
      plan.planId,
      new Date(wallClockMs + 120_000).toISOString(),
    );
  });
  it("cancels a private read when permission is revoked and never commits its late receipt", async () => {
    let finish: (() => void) | undefined;
    const host = vi.fn(async (command: BrowserCredentialHostCommand) => {
      if (command.kind === "stage-browser-credential-fill") {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return decodeBrowserCredentialHostResult({ status: "ready", custodyId: id(90) });
      }
      return decodeBrowserCredentialHostResult({ status: "cancelled", effect: "none" });
    });
    const f = fixture((readTarget) => ({
      prepare: async () => {
        const result = decodeBrowserCredentialNativeResult({
          status: "prepared",
          planId: id(99),
          usernameLabel: "Email",
          passwordLabel: "Password",
          submissionOrigin: "https://login.example:8443",
          expiresAt: "2026-11-03T10:03:00.000Z",
        });
        if (result.status !== "prepared") throw new Error("Expected plan");
        return result;
      },
      hold: () => ({
        kind: "held",
        current: readTarget,
        signal: new AbortController().signal,
        release: () => undefined,
      }),
      host,
      cancel: async () => undefined,
      submit: async () => ({ status: "authentication-required", effect: "completed" }),
    }));
    const review = await f.review();
    if (review.kind !== "browser-credential-review") throw new Error("Expected review");
    const allowed = await f.allow(review.reviewId);
    if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
      throw new Error("Expected grant");
    const grantId = allowed.grants[0].grantId;
    const plan = await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "prepare-browser-credential-fill",
        ...context,
        grantId,
      }),
    );
    if (plan.kind !== "browser-credential-fill-review") throw new Error("Expected plan");
    const pending = f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({
        kind: "confirm-browser-credential-fill",
        ...context,
        planId: plan.planId,
      }),
    );
    await vi.waitFor(() => expect(finish).toBeDefined());
    await f.service.execute(
      windowId,
      decodeBrowserCredentialCommand({ kind: "revoke-browser-credential", ...context, grantId }),
    );
    finish?.();
    expect(await pending).toMatchObject({ status: "cancelled", effect: "none" });
    expect(
      host.mock.calls.some(([command]) => command.kind === "commit-browser-credential-fill"),
    ).toBe(false);
  });
});

describe("selected Browser login permission", () => {
  it("reviews the exact metadata before journaling and reuses the Project permission across threads", async () => {
    const f = fixture();
    const reviewed = await f.review();
    expect(reviewed.kind).toBe("browser-credential-review");
    expect(f.record).not.toHaveBeenCalled();
    const result = await f.allow(reviewId(reviewed));
    expect(result.kind).toBe("browser-credential-grants");
    // A window names no actor, so the journal records the local person.
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({ name: "browser-credential.granted" }),
      undefined,
    );
    f.setTarget({
      ...f.target(),
      threadId: id(5) as typeof context.threadId,
      contextId: id(6) as typeof context.contextId,
    });
    expect(await f.list()).toMatchObject({
      kind: "browser-credential-grants",
      grants: [expect.objectContaining({ kind: "browser-credential-grant" })],
    });
  });

  it("still shows an earlier permission for the page after allowing another scope", async () => {
    const f = fixture();
    await f.allow(reviewId(await f.review()));
    const result = await f.allow(reviewId(await f.review()), "task");
    expect(result).toMatchObject({
      kind: "browser-credential-grants",
      grants: [
        expect.objectContaining({ scope: expect.objectContaining({ kind: "task" }) }),
        expect.objectContaining({ scope: expect.objectContaining({ kind: "project" }) }),
      ],
    });
  });

  it("refuses a changed page after the metadata await", async () => {
    const f = fixture();
    f.readMetadata.mockImplementation(async () => {
      f.setTarget({
        ...f.target(),
        topOrigin: "https://changed.example",
        frame: { kind: "top", origin: "https://changed.example" },
      });
      return { status: "described", metadata: f.metadata() };
    });
    expect(await f.review()).toMatchObject({ kind: "browser-credential-refused", reason: "stale" });
    expect(f.record).not.toHaveBeenCalled();
  });

  it.each(["version", "storeRevision"] as const)(
    "requires a new review after metadata %s changes",
    async (field) => {
      const f = fixture();
      const reviewed = await f.review();
      f.setMetadata({ ...f.metadata(), [field]: field === "version" ? 2 : "relinked" });
      expect(await f.allow(reviewId(reviewed))).toMatchObject({
        kind: "browser-credential-refused",
        reason: "stale",
      });
      expect(f.record).not.toHaveBeenCalled();
    },
  );

  it("keeps no permission when its journal write fails", async () => {
    const f = fixture();
    const reviewed = await f.review();
    f.record.mockImplementation(() => {
      throw new Error("fixture journal failed");
    });
    expect(await f.allow(reviewId(reviewed))).toMatchObject({
      kind: "browser-credential-refused",
      reason: "journal-unavailable",
    });
    expect(await f.list()).toMatchObject({ kind: "browser-credential-grants", grants: [] });
  });

  it("expires within eight hours and never revives permission from a new host session", async () => {
    const f = fixture();
    await f.allow(reviewId(await f.review()));
    f.setNow(Date.parse("2026-11-03T18:00:00Z"));
    expect(await f.list()).toMatchObject({ kind: "browser-credential-grants", grants: [] });
    const restarted = fixture();
    expect(await restarted.list()).toMatchObject({ kind: "browser-credential-grants", grants: [] });
  });

  it("ends permission after eight hours of elapsed time even though the wall clock was set back", async () => {
    let wallClockMs = Date.parse("2026-11-03T10:00:00Z");
    let elapsedMs = 1_000;
    const clock = new ProcessAuthorityClock({
      wallClock: () => wallClockMs,
      suspendAwareElapsedSource: () => elapsedMs,
    });
    const f = fixture(undefined, [], clock.now());
    await f.allow(reviewId(await f.review()));
    expect(await f.list()).toMatchObject({ grants: [expect.anything()] });
    elapsedMs += 8 * 60 * 60_000;
    wallClockMs -= 24 * 60 * 60_000;
    expect(await f.list()).toMatchObject({ kind: "browser-credential-grants", grants: [] });
  });

  it("does not return a usable permission when relinking occurs during the final page check", async () => {
    const f = fixture();
    const reviewed = await f.review();
    f.readTarget
      .mockImplementationOnce(async () => ({
        kind: "browser-credential-target",
        target: f.target(),
      }))
      .mockImplementationOnce(async () => {
        f.setMetadata({ ...f.metadata(), storeRevision: "relinked-during-target-await" });
        return { kind: "browser-credential-target", target: f.target() };
      });
    const recorded = await f.allow(reviewId(reviewed));
    expect(recorded.kind).toBe("browser-credential-grants");
    expect(await f.list()).toEqual({ kind: "browser-credential-grants", grants: [] });
    expect(f.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "browser-credential.revoked", reason: "changed" }),
      undefined,
    );
  });

  it("records no permission when its request is cancelled during metadata inspection", async () => {
    const f = fixture();
    const reviewed = await f.review();
    const abort = new AbortController();
    f.readMetadata.mockImplementation(async () => {
      abort.abort();
      return { status: "described", metadata: f.metadata() };
    });
    const command = decodeBrowserCredentialCommand({
      kind: "allow-browser-credential",
      ...context,
      reviewId: reviewId(reviewed),
      scope: "project",
    });
    expect(await f.service.execute(windowId, command, abort.signal)).toMatchObject({
      reason: "cancelled",
    });
    expect(f.record).not.toHaveBeenCalled();
  });

  it("clears saved permissions and pending reviews when their profile is cleared", async () => {
    const f = fixture();
    await f.allow(reviewId(await f.review()));
    const pending = await f.review();
    expect(f.service.invalidateProfile(f.target().profile)).toBe(true);
    expect(await f.list()).toMatchObject({ grants: [] });
    expect(await f.allow(reviewId(pending))).toMatchObject({ reason: "expired" });
  });

  it("limits Private permission to its exact task and context", async () => {
    const f = fixture();
    f.setTarget({ ...f.target(), profile: { kind: "private" } });
    expect(await f.allow(reviewId(await f.review()))).toMatchObject({
      kind: "browser-credential-refused",
    });
    await f.allow(reviewId(await f.review()), "task");
    f.setTarget({ ...f.target(), threadId: id(5) as typeof context.threadId });
    expect(await f.list()).toMatchObject({ kind: "browser-credential-grants", grants: [] });
  });
});

describe("Login permission from a device that acts as the person", () => {
  const deviceId = id(70);
  const deviceScope = decodeWindowId(deviceId);
  const actor = decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });
  const device = (session: string, generation = 1) => ({
    actor,
    deviceSession: `${deviceId}:${session}:${generation}`,
  });
  const page = decodeBrowserCredentialTarget({
    ...context,
    projectId: id(4),
    profile: { kind: "project", projectId: id(4) },
    topOrigin: "https://login.example:8443",
    frame: { kind: "top", origin: "https://login.example:8443" },
  });
  const saved = decodeBrowserCredentialMetadata({
    item,
    title: "Fixture login",
    version: 1,
    websiteOrigins: [page.topOrigin, "https://other.example"],
    storeRevision: "link-1",
  });
  function deviceFixture(options: Partial<BrowserCredentialUseOptions> = {}) {
    let sequence = 10;
    const record = vi.fn();
    const service = createBrowserCredentialUseService({
      currentTarget: async () => ({ kind: "browser-credential-target", target: page }),
      metadata: async () => ({ status: "described", metadata: saved }),
      record,
      now: () => Date.parse("2026-11-03T10:00:00Z"),
      uuid: () => id(sequence++),
      ...options,
    });
    const run = (command: object, caller?: ReturnType<typeof device>, scope = deviceScope) =>
      service.execute(
        scope,
        decodeBrowserCredentialCommand({ ...context, ...command }),
        undefined,
        caller,
      );
    return { service, record, run };
  }

  it("binds a device's review to the session and credential generation that made it", async () => {
    const f = deviceFixture();
    const reviewed = await f.run({ kind: "review-browser-credential", item }, device("s1"));
    const allow = { kind: "allow-browser-credential", reviewId: reviewId(reviewed), scope: "task" };
    expect(await f.run(allow, device("s2"))).toMatchObject({ reason: "stale" });
    expect(await f.run(allow, device("s1", 2))).toMatchObject({ reason: "stale" });
    expect(await f.run(allow, undefined, windowId)).toMatchObject({ reason: "stale" });
    expect(f.record).not.toHaveBeenCalled();
    const allowed = await f.run(allow, device("s1"));
    expect(allowed).toMatchObject({ kind: "browser-credential-grants" });
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({ name: "browser-credential.granted", windowId: deviceScope }),
      actor,
    );
  });

  it("shows a device only the page's own site among the item's saved websites", async () => {
    const f = deviceFixture();
    const atWindow = await f.run({ kind: "review-browser-credential", item }, undefined, windowId);
    expect(atWindow).toMatchObject({
      metadata: { websiteOrigins: [page.topOrigin, "https://other.example"] },
    });
    const reviewed = await f.run({ kind: "review-browser-credential", item }, device("s1"));
    expect(reviewed).toMatchObject({ metadata: { websiteOrigins: [page.topOrigin] } });
    await f.run(
      { kind: "allow-browser-credential", reviewId: reviewId(reviewed), scope: "project" },
      device("s1"),
    );
    const listed = await f.run({ kind: "list-browser-credential-grants" }, device("s1"));
    expect(JSON.stringify(listed)).not.toContain("other.example");
    expect(listed).toMatchObject({
      grants: [{ metadata: { title: "Fixture login", websiteOrigins: [page.topOrigin] } }],
    });
    // The host keeps the item's whole record: only the device's answer is narrowed.
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({
        grant: expect.objectContaining({
          metadata: expect.objectContaining({
            websiteOrigins: [page.topOrigin, "https://other.example"],
          }),
        }),
      }),
      actor,
    );
  });

  it("journals a device's revocation with the device as the actor", async () => {
    const f = deviceFixture();
    const reviewed = await f.run({ kind: "review-browser-credential", item }, device("s1"));
    const allowed = await f.run(
      { kind: "allow-browser-credential", reviewId: reviewId(reviewed), scope: "task" },
      device("s1"),
    );
    if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
      throw new Error("Expected grant");
    const revoked = await f.run(
      { kind: "revoke-browser-credential", grantId: allowed.grants[0].grantId },
      device("s1"),
    );
    expect(revoked).toEqual({ kind: "browser-credential-grants", grants: [] });
    expect(f.record).toHaveBeenLastCalledWith(
      {
        name: "browser-credential.revoked",
        grantId: allowed.grants[0].grantId,
        reason: "revoked",
        windowId: deviceScope,
      },
      actor,
    );
  });

  it("lists saved logins for the page's exact site and refuses a locked or unlinked store", async () => {
    const candidate = { item, accountName: "Personal", vaultName: "Private", title: "Fixture" };
    let answer: Awaited<ReturnType<NonNullable<BrowserCredentialUseOptions["candidates"]>>> = {
      status: "listed",
      ...decodeBrowserCredentialCandidateList({ candidates: [candidate], truncated: true }),
    };
    const candidates = vi.fn(async () => answer);
    const f = deviceFixture({ candidates });
    expect(await f.run({ kind: "list-browser-credential-candidates" }, device("s1"))).toEqual({
      kind: "browser-credential-candidates",
      topOrigin: page.topOrigin,
      candidates: [candidate],
      truncated: true,
    });
    expect(candidates).toHaveBeenCalledWith(page.topOrigin);
    answer = { status: "locked" };
    expect(await f.run({ kind: "list-browser-credential-candidates" }, device("s1"))).toMatchObject(
      { kind: "browser-credential-refused", reason: "locked" },
    );
    answer = { status: "not-linked" };
    expect(await f.run({ kind: "list-browser-credential-candidates" }, device("s1"))).toMatchObject(
      { kind: "browser-credential-refused", reason: "not-linked" },
    );
    expect(
      await deviceFixture().run({ kind: "list-browser-credential-candidates" }, device("s1")),
    ).toMatchObject({ kind: "browser-credential-refused", reason: "unavailable" });
  });

  it("binds a device's fill plan to its session, so another session can neither fill nor cancel it", async () => {
    const host = vi.fn(async (command: BrowserCredentialHostCommand) =>
      decodeBrowserCredentialHostResult(
        command.kind === "stage-browser-credential-fill"
          ? { status: "ready", custodyId: id(90) }
          : { status: "filled", effect: "completed" },
      ),
    );
    const f = deviceFixture({
      fill: {
        // The native page answers to the window that owns it, also when the
        // device holding its lease asks.
        owner: (_scope, target) => ({ windowId, threadId: target.threadId }),
        prepare: async () => {
          const result = decodeBrowserCredentialNativeResult({
            status: "prepared",
            planId: id(99),
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: page.topOrigin,
            expiresAt: "2026-11-03T10:03:00.000Z",
          });
          if (result.status !== "prepared") throw new Error("Expected form");
          return result;
        },
        hold: () => ({
          kind: "held",
          current: async () => ({ kind: "browser-credential-target", target: page }),
          signal: new AbortController().signal,
          release: () => undefined,
        }),
        host,
        cancel: async () => undefined,
        submit: async () => ({ status: "authentication-required", effect: "completed" }),
      },
    });
    const reviewed = await f.run({ kind: "review-browser-credential", item }, device("s1"));
    const allowed = await f.run(
      { kind: "allow-browser-credential", reviewId: reviewId(reviewed), scope: "task" },
      device("s1"),
    );
    if (allowed.kind !== "browser-credential-grants" || allowed.grants[0] === undefined)
      throw new Error("Expected grant");
    const plan = await f.run(
      { kind: "prepare-browser-credential-fill", grantId: allowed.grants[0].grantId },
      device("s1"),
    );
    if (plan.kind !== "browser-credential-fill-review") throw new Error("Expected form plan");
    expect(plan.metadata.websiteOrigins).toEqual([page.topOrigin]);
    expect(
      await f.run({ kind: "confirm-browser-credential-fill", planId: plan.planId }, device("s2")),
    ).toMatchObject({ reason: "stale" });
    expect(
      await f.run({ kind: "cancel-browser-credential-fill", planId: plan.planId }, device("s2")),
    ).toMatchObject({ reason: "unauthorized" });
    expect(host).not.toHaveBeenCalled();
    expect(
      await f.run({ kind: "confirm-browser-credential-fill", planId: plan.planId }, device("s1")),
    ).toMatchObject({ kind: "browser-credential-fill-outcome", status: "filled" });
    expect(
      host.mock.calls.map(([command]) => [command.kind, String(command.owner.windowId)]),
    ).toEqual([
      ["stage-browser-credential-fill", String(windowId)],
      ["commit-browser-credential-fill", String(windowId)],
    ]);
    expect(f.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: "browser-credential.fill-recorded", windowId: deviceScope }),
      actor,
    );
  });

  it("streamlines review and grant-plus-fill outside Strict while keeping Strict on separate steps", async () => {
    let strictMode = false;
    let version = 1;
    let prepareRefused = false;
    const host = vi.fn(async (command: BrowserCredentialHostCommand) =>
      decodeBrowserCredentialHostResult(
        command.kind === "stage-browser-credential-fill"
          ? { status: "ready", custodyId: id(91) }
          : { status: "filled", effect: "completed" },
      ),
    );
    const cancel = vi.fn(async () => undefined);
    const submit = vi.fn(async () => ({
      status: "authentication-required" as const,
      effect: "completed" as const,
    }));
    let nextPlan = 200;
    const f = deviceFixture({
      strict: () => strictMode,
      candidates: async () => ({
        status: "listed",
        ...decodeBrowserCredentialCandidateList({
          candidates: [{ item, accountName: "Personal", vaultName: "Private", title: "Staging" }],
          truncated: false,
        }),
      }),
      metadata: async () => ({
        status: "described",
        metadata: { ...saved, version },
      }),
      fill: {
        prepare: async () => {
          if (prepareRefused) return { status: "refused", reason: "unavailable" };
          const result = decodeBrowserCredentialNativeResult({
            status: "prepared",
            planId: id(++nextPlan),
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: page.topOrigin,
            expiresAt: "2026-11-03T10:03:00.000Z",
          });
          if (result.status !== "prepared") throw new Error("Expected form");
          return result;
        },
        hold: () => ({
          kind: "held",
          current: async () => ({ kind: "browser-credential-target", target: page }),
          signal: new AbortController().signal,
          release: () => undefined,
        }),
        host,
        cancel,
        submit,
      },
    });

    // Outside Strict: candidates advertise streamlinedFill and review-fill returns a fill review with no grant yet.
    expect(await f.run({ kind: "list-browser-credential-candidates" }, device("s1"))).toMatchObject(
      { kind: "browser-credential-candidates", streamlinedFill: true },
    );
    const reviewed = await f.run({ kind: "review-browser-credential-fill", item }, device("s1"));
    expect(reviewed).toMatchObject({
      kind: "browser-credential-fill-review",
      usernameLabel: "Email",
      passwordLabel: "Password",
    });
    if (reviewed.kind !== "browser-credential-fill-review") throw new Error("Expected fill review");
    expect(reviewed.grantId).toBeUndefined();
    expect(f.record).not.toHaveBeenCalled();

    // Metadata version change before fill refuses with stale and writes neither grant nor fill.
    version = 2;
    expect(
      await f.run(
        { kind: "allow-and-fill-browser-credential", planId: reviewed.planId, scope: "project" },
        device("s1"),
      ),
    ).toMatchObject({ kind: "browser-credential-refused", reason: "stale" });
    expect(f.record).not.toHaveBeenCalled();
    expect(host.mock.calls.map(([cmd]) => cmd.kind)).toEqual(["cancel-browser-credential-fill"]);
    host.mockClear();

    // Fresh review + allow-and-fill grants, stages, commits, and transitions to submit-ready.
    const fresh = await f.run({ kind: "review-browser-credential-fill", item }, device("s1"));
    if (fresh.kind !== "browser-credential-fill-review") throw new Error("Expected fill review");
    const filled = await f.run(
      { kind: "allow-and-fill-browser-credential", planId: fresh.planId, scope: "project" },
      device("s1"),
    );
    expect(filled).toMatchObject({ kind: "browser-credential-fill-outcome", status: "filled" });
    expect(f.record.mock.calls.map(([record]) => record.name)).toEqual([
      "browser-credential.granted",
      "browser-credential.fill-recorded",
    ]);
    expect(host.mock.calls.map(([cmd]) => cmd.kind)).toEqual([
      "stage-browser-credential-fill",
      "commit-browser-credential-fill",
    ]);
    expect(
      await f.run({ kind: "submit-browser-credential-fill", planId: fresh.planId }, device("s1")),
    ).toMatchObject({
      kind: "browser-credential-fill-outcome",
      status: "authentication-required",
    });

    // Multi-step page with no password field yet falls back cleanly to browser-credential-review.
    prepareRefused = true;
    expect(
      await f.run({ kind: "review-browser-credential-fill", item }, device("s1")),
    ).toMatchObject({ kind: "browser-credential-review" });
    prepareRefused = false;

    // Turning Strict on mid-review refuses allow-and-fill, and Strict omits streamlinedFill & refuses review-fill.
    const beforeStrict = await f.run(
      { kind: "review-browser-credential-fill", item },
      device("s1"),
    );
    if (beforeStrict.kind !== "browser-credential-fill-review")
      throw new Error("Expected fill review");
    strictMode = true;
    expect(
      await f.run(
        {
          kind: "allow-and-fill-browser-credential",
          planId: beforeStrict.planId,
          scope: "project",
        },
        device("s1"),
      ),
    ).toMatchObject({ kind: "browser-credential-refused", reason: "unsupported" });
    expect(
      await f.run({ kind: "review-browser-credential-fill", item }, device("s1")),
    ).toMatchObject({ kind: "browser-credential-refused", reason: "unsupported" });
    const strictList = await f.run({ kind: "list-browser-credential-candidates" }, device("s1"));
    expect(strictList.kind).toBe("browser-credential-candidates");
    if (strictList.kind === "browser-credential-candidates") {
      expect(strictList.streamlinedFill).toBeUndefined();
    }

    // Stage failure or failed commit leaves no lingering 8-hour grant.
    strictMode = false;
    f.record.mockClear();
    const stageFailReview = await f.run(
      { kind: "review-browser-credential-fill", item },
      device("s1"),
    );
    if (stageFailReview.kind !== "browser-credential-fill-review")
      throw new Error("Expected fill review");
    host.mockImplementationOnce(async () => ({ status: "cancelled", effect: "none" }));
    expect(
      await f.run(
        {
          kind: "allow-and-fill-browser-credential",
          planId: stageFailReview.planId,
          scope: "task",
        },
        device("s1"),
      ),
    ).toMatchObject({ kind: "browser-credential-fill-outcome", status: "cancelled" });
    expect(f.record).not.toHaveBeenCalled();

    const commitFailReview = await f.run(
      { kind: "review-browser-credential-fill", item },
      device("s1"),
    );
    if (commitFailReview.kind !== "browser-credential-fill-review")
      throw new Error("Expected fill review");
    host
      .mockImplementationOnce(async () =>
        decodeBrowserCredentialHostResult({ status: "ready", custodyId: id(92) }),
      )
      .mockImplementationOnce(async () =>
        decodeBrowserCredentialHostResult({ status: "failed", effect: "none" }),
      );
    expect(
      await f.run(
        {
          kind: "allow-and-fill-browser-credential",
          planId: commitFailReview.planId,
          scope: "task",
        },
        device("s1"),
      ),
    ).toMatchObject({ kind: "browser-credential-fill-outcome", status: "failed" });
    expect(f.record.mock.calls.map(([record]) => record.name)).toContain(
      "browser-credential.revoked",
    );
    const grantsAfterFail = await f.run({ kind: "list-browser-credential-grants" }, device("s1"));
    expect(grantsAfterFail.kind).toBe("browser-credential-grants");
    if (grantsAfterFail.kind === "browser-credential-grants") {
      // Only the earlier succeeded fill's grant remains; neither failed fill left a grant.
      expect(grantsAfterFail.grants).toHaveLength(1);
    }

    // Aborting a review while fill.prepare is in flight cancels the prepared plan instead of storing an orphan.
    const abortController = new AbortController();
    cancel.mockClear();
    const abortedService = createBrowserCredentialUseService({
      currentTarget: async () => ({ kind: "browser-credential-target", target: page }),
      metadata: async () => ({ status: "described", metadata: saved }),
      record: vi.fn(),
      strict: () => false,
      now: () => Date.parse("2026-11-03T10:00:00.000Z"),
      uuid: () => id(99),
      fill: {
        prepare: async () => {
          abortController.abort();
          const prepared = decodeBrowserCredentialNativeResult({
            status: "prepared",
            planId: id(98),
            usernameLabel: "Email",
            passwordLabel: "Password",
            submissionOrigin: page.topOrigin,
            expiresAt: "2026-11-03T10:03:00.000Z",
          });
          if (prepared.status !== "prepared") throw new Error("Expected form");
          return prepared;
        },
        hold: () => ({
          kind: "held",
          current: async () => ({ kind: "browser-credential-target", target: page }),
          signal: new AbortController().signal,
          release: () => undefined,
        }),
        host,
        cancel,
        submit,
      },
    });
    expect(
      await abortedService.execute(
        windowId,
        decodeBrowserCredentialCommand({
          kind: "review-browser-credential-fill",
          contextId: page.contextId,
          threadId: page.threadId,
          mode: page.mode,
          item,
        }),
        abortController.signal,
      ),
    ).toMatchObject({ kind: "browser-credential-refused", reason: "stale" });
    expect(cancel).toHaveBeenCalledWith(windowId, page, id(98));
  });
});
