import { describe, expect, it, vi } from "vitest";
import { ProcessAuthorityClock } from "../processAuthorityClock";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { BrowserToolApprovalService } from "./browserToolApprovalService";

const windowId = "10000000-0000-4000-8000-000000000001" as never;
const authority = {
  hostId: "20000000-0000-4000-8000-000000000001",
  mode: "chat",
  providerInstanceId: "30000000-0000-4000-8000-000000000001",
  extension: { kind: "core" },
} as never;

describe("BrowserToolApprovalService", () => {
  it("uses the host's account label and refuses a missing or revoked account lookup", async () => {
    let label: string | undefined = "Work account";
    let current = true;
    const service = new BrowserToolApprovalService({
      uuid: () => crypto.randomUUID(),
      now: Date.now,
      authorityIsCurrent: () => current,
      profileLabel: async () => label,
    });
    const input = {
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
      profile: {
        kind: "account" as const,
        profileId: "40000000-0000-4000-8000-000000000002" as never,
      },
    };
    const first = service.request(input);
    await vi.waitFor(() => expect(service.list(windowId)).toHaveLength(1));
    const view = service.list(windowId)[0];
    if (view === undefined) throw Error("Missing profile prompt");
    expect(view.profileLabel).toBe("Work account");
    service.decide(windowId, { approvalId: view.approvalId, decision: "approved" });
    expect(await first).toBe("approved");
    label = undefined;
    expect(await service.request(input)).toBe("denied");
    label = "Work account";
    current = false;
    expect(await service.request(input)).toBe("denied");
    expect(service.list(windowId)).toEqual([]);
    service.close();
  });

  it("keeps a prompt waiting however much time passes and states its request time from the authority clock", async () => {
    let wallClockMs = Date.parse("2026-09-09T10:00:00.000Z");
    let elapsedMs = 1_000;
    const clock = new ProcessAuthorityClock({
      wallClock: () => wallClockMs,
      suspendAwareElapsedSource: () => elapsedMs,
    });
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-0000000000b1",
      now: clock.now(),
      authorityIsCurrent: () => true,
    });
    elapsedMs += 60_000;
    wallClockMs -= 60 * 60_000;
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    });
    await Promise.resolve();
    // The wall clock went back an hour; the request time still moved forward.
    expect(service.list(windowId)[0]?.requestedAt).toBe("2026-09-09T10:01:00.000Z");
    elapsedMs += 24 * 60 * 60_000;

    expect(service.list(windowId)).toHaveLength(1);
    expect(
      service.decide(windowId, {
        approvalId: "40000000-0000-4000-8000-0000000000b1" as never,
        decision: "approved",
      }),
    ).toBe(true);
    await expect(pending).resolves.toBe("approved");
    service.close();
  });

  it("binds one approval to its requesting window and exact origin", async () => {
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-09-09T10:00:00.000Z"),
      authorityIsCurrent: () => true,
    });
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    });
    expect(service.list(windowId)).toEqual([
      expect.objectContaining({
        approvalId: "40000000-0000-4000-8000-000000000001",
        threadId: "50000000-0000-4000-8000-000000000001",
        mode: "chat",
        origin: "https://example.com",
      }),
    ]);
    expect(
      service.decide("60000000-0000-4000-8000-000000000001" as never, {
        approvalId: "40000000-0000-4000-8000-000000000001" as never,
        decision: "approved",
      }),
    ).toBe(false);
    expect(
      service.decide(windowId, {
        approvalId: "40000000-0000-4000-8000-000000000001" as never,
        decision: "approved",
      }),
    ).toBe(true);
    await expect(pending).resolves.toBe("approved");
    expect(service.list(windowId)).toEqual([]);
  });

  it("never remembers a script answer or lets a paired device answer it", async () => {
    const rememberOrigin = vi.fn();
    const service = new BrowserToolApprovalService({
      uuid: () => crypto.randomUUID(),
      now: Date.now,
      authorityIsCurrent: () => true,
      isLocalWindow: (id) => id === windowId,
      rememberOrigin,
    });
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
      script: { source: "42" },
    });
    expect(service.list("60000000-0000-4000-8000-000000000001" as never)).toEqual([]);
    const prompt = service.list(windowId)[0];
    if (prompt === undefined) throw Error("Expected script prompt");
    expect(prompt.script?.source).toBe("42");
    expect(
      service.decide(windowId, {
        approvalId: prompt.approvalId,
        decision: "approved",
        remember: true,
      }),
    ).toBe(true);
    await expect(pending).resolves.toBe("approved");
    expect(rememberOrigin).not.toHaveBeenCalled();
    service.close();
  });

  it("never remembers a secret-input answer or lets a restricted device answer it", async () => {
    const rememberOrigin = vi.fn();
    const service = new BrowserToolApprovalService({
      uuid: () => crypto.randomUUID(),
      now: Date.now,
      authorityIsCurrent: () => true,
      isLocalWindow: (id) => id === windowId,
      rememberOrigin,
    });
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://staging.example.com",
      secretInput: { label: "Staging password" },
    });
    expect(service.list("60000000-0000-4000-8000-000000000001" as never)).toEqual([]);
    const prompt = service.list(windowId)[0];
    if (prompt === undefined) throw Error("Expected secretInput prompt");
    expect(prompt.secretInput).toEqual({ label: "Staging password" });
    expect(
      service.decide(windowId, {
        approvalId: prompt.approvalId,
        decision: "approved",
        remember: true,
      }),
    ).toBe(true);
    await expect(pending).resolves.toBe("approved");
    expect(rememberOrigin).not.toHaveBeenCalled();
    service.close();
  });

  it("reports a new prompt and every way it leaves the waiting list", async () => {
    vi.useFakeTimers();
    try {
      const lists: Array<number> = [];
      const service = new BrowserToolApprovalService({
        uuid: () => crypto.randomUUID(),
        now: Date.now,
        authorityIsCurrent: () => true,
        onChanged: () => lists.push(service.list(windowId).length),
      });
      const ask = (origin: string, signal?: AbortSignal) =>
        service.request({
          windowId,
          threadId,
          authority,
          origin,
          ...(signal === undefined ? {} : { signal }),
        });
      const controller = new AbortController();
      const threadId = "50000000-0000-4000-8000-000000000001";
      const first = ask("https://one.example");
      expect(lists).toEqual([1]);
      service.decide(windowId, {
        approvalId: service.list(windowId)[0]?.approvalId as never,
        decision: "approved",
      });
      await expect(first).resolves.toBe("approved");
      expect(lists).toEqual([1, 0]);

      const second = ask("https://two.example", controller.signal);
      controller.abort();
      await expect(second).resolves.toBe("cancelled");
      expect(lists).toEqual([1, 0, 1, 0]);

      const third = ask("https://three.example");
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
      expect(service.list(windowId)).toHaveLength(1);
      service.withdrawThread(threadId);
      await expect(third).resolves.toBe("cancelled");
      expect(lists).toEqual([1, 0, 1, 0, 1, 0]);

      const fourth = ask("https://four.example");
      service.revokeWindow(windowId);
      await expect(fourth).resolves.toBe("cancelled");
      expect(lists).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);

      const fifth = ask("https://five.example");
      service.close();
      await expect(fifth).resolves.toBe("cancelled");
      expect(lists).toEqual([1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("remembers the whole profile when the person allows all its sites, and only on a profile page", async () => {
    const remembered: Array<unknown> = [];
    let next = 0;
    const service = new BrowserToolApprovalService({
      uuid: () => `40000000-0000-4000-8000-00000000001${String(next++)}`,
      now: () => Date.parse("2026-11-12T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      rememberOrigin: (origin, _scope, profile) => remembered.push([origin, profile]),
    });
    const ask = (profile?: { readonly kind: "personal" }) =>
      service.request({
        windowId,
        threadId: "50000000-0000-4000-8000-000000000002",
        authority,
        origin: "https://example.com",
        ...(profile === undefined ? {} : { profile }),
      });

    const onProfile = ask({ kind: "personal" });
    service.decide(windowId, {
      approvalId: "40000000-0000-4000-8000-000000000010" as never,
      decision: "approved",
      rememberProfile: true,
    });
    await expect(onProfile).resolves.toBe("approved");
    expect(remembered).toEqual([["*", { kind: "personal" }]]);

    // A Private page has no profile: the wider answer remembers nothing there.
    const onPrivate = ask();
    service.decide(windowId, {
      approvalId: "40000000-0000-4000-8000-000000000011" as never,
      decision: "approved",
      rememberProfile: true,
    });
    await expect(onPrivate).resolves.toBe("approved");
    expect(remembered).toHaveLength(1);

    const denied = ask({ kind: "personal" });
    service.decide(windowId, {
      approvalId: "40000000-0000-4000-8000-000000000012" as never,
      decision: "denied",
      rememberProfile: true,
    });
    await expect(denied).resolves.toBe("denied");
    expect(remembered).toHaveLength(1);
  });

  it("a browser approval from a routine's folder turn reaches an open local window", async () => {
    const otherProjectWindow = "60000000-0000-4000-8000-000000000002" as never;
    const remembered: Array<unknown> = [];
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000002",
      now: () => Date.parse("2026-09-09T10:00:00.000Z"),
      // The routine's thread lives in the Project the open window is bound to;
      // the host scope runs the thread; another Project's window cannot see it.
      authorityIsCurrent: (_threadId, _authority, scope) =>
        String(scope) === String(windowId) || isRoutineHostScope(scope),
      rememberOrigin: (origin, scope) => remembered.push([origin, scope]),
      isHostScope: isRoutineHostScope,
    });
    const pending = service.request({
      windowId: ROUTINE_HOST_SCOPE_ID,
      threadId: "50000000-0000-4000-8000-000000000002",
      authority,
      origin: "https://example.com",
    });

    expect(service.list(windowId)).toEqual([
      expect.objectContaining({ approvalId: "40000000-0000-4000-8000-000000000002" }),
    ]);
    expect(service.list(otherProjectWindow)).toEqual([]);
    const decision = {
      approvalId: "40000000-0000-4000-8000-000000000002" as never,
      decision: "approved" as const,
      remember: true,
    };
    expect(service.decide(otherProjectWindow, decision)).toBe(false);
    expect(service.decide(windowId, decision)).toBe(true);
    await expect(pending).resolves.toBe("approved");
    expect(remembered).toEqual([["https://example.com", windowId]]);
  });

  it("never remembers an origin from the answer to a sign-in request, and waits for it a day later", async () => {
    vi.useFakeTimers();
    try {
      const remembered: Array<unknown> = [];
      const service = new BrowserToolApprovalService({
        uuid: () => "40000000-0000-4000-8000-000000000010",
        now: () => Date.now(),
        authorityIsCurrent: () => true,
        rememberOrigin: (origin) => remembered.push(origin),
      });
      const pending = service.request({
        windowId,
        threadId: "50000000-0000-4000-8000-000000000002",
        authority,
        origin: "https://example.com",
        signIn: { reason: "The dashboard needs your account." },
      });
      expect(service.list(windowId)).toEqual([
        expect.objectContaining({ signIn: { reason: "The dashboard needs your account." } }),
      ]);
      vi.advanceTimersByTime(24 * 60 * 60_000);
      expect(service.list(windowId)).toHaveLength(1);
      expect(
        service.decide(windowId, {
          approvalId: "40000000-0000-4000-8000-000000000010" as never,
          decision: "approved",
          remember: true,
        }),
      ).toBe(true);
      await expect(pending).resolves.toBe("approved");
      expect(remembered).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never remembers an origin from an answer to an upload", async () => {
    const remembered: Array<unknown> = [];
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000009",
      now: () => Date.parse("2026-09-09T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      rememberOrigin: (origin) => remembered.push(origin),
    });
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000002",
      authority,
      origin: "https://example.com",
      upload: [{ name: "notes.txt", sizeBytes: 5 }],
    });
    expect(service.list(windowId)).toEqual([
      expect.objectContaining({ upload: { files: [{ name: "notes.txt", sizeBytes: 5 }] } }),
    ]);
    expect(
      service.decide(windowId, {
        approvalId: "40000000-0000-4000-8000-000000000009" as never,
        decision: "approved",
        remember: true,
      }),
    ).toBe(true);
    await expect(pending).resolves.toBe("approved");
    expect(remembered).toEqual([]);
  });

  it("shows what a download is and never remembers an origin from an answer to one", async () => {
    const remembered: Array<unknown> = [];
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-00000000000a",
      now: () => Date.parse("2026-09-09T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      rememberOrigin: (origin) => remembered.push(origin),
    });
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000002",
      authority,
      origin: "https://example.com",
      download: {
        name: "report.pdf",
        sizeBytes: 1_258_291,
        mediaType: "application/pdf",
        source: {
          kind: "https-origin-chain",
          origins: ["https://example.com", "https://files.example.com"],
        },
      },
    });
    expect(service.list(windowId)).toEqual([
      expect.objectContaining({
        origin: "https://example.com",
        download: {
          name: "report.pdf",
          sizeBytes: 1_258_291,
          mediaType: "application/pdf",
          source: {
            kind: "https-origin-chain",
            origins: ["https://example.com", "https://files.example.com"],
          },
        },
      }),
    ]);
    expect(
      service.decide(windowId, {
        approvalId: "40000000-0000-4000-8000-00000000000a" as never,
        decision: "approved",
        remember: true,
      }),
    ).toBe(true);
    await expect(pending).resolves.toBe("approved");
    expect(remembered).toEqual([]);
  });

  it("keeps a window's own approval from every other window, the host scope included", () => {
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000003",
      now: () => Date.parse("2026-09-09T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      isHostScope: isRoutineHostScope,
    });
    void service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    });
    expect(service.list(ROUTINE_HOST_SCOPE_ID)).toEqual([]);
    expect(service.list("60000000-0000-4000-8000-000000000002" as never)).toEqual([]);
    service.close();
  });

  it("cancels pending approvals on abort, window revocation, and the thread's archive", async () => {
    const service = new BrowserToolApprovalService({
      uuid: () => crypto.randomUUID(),
      now: Date.now,
      authorityIsCurrent: () => true,
    });
    const controller = new AbortController();
    const cancelled = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
      signal: controller.signal,
    });
    controller.abort();
    await expect(cancelled).resolves.toBe("cancelled");
    const revoked = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    });
    service.revokeWindow(windowId);
    await expect(revoked).resolves.toBe("cancelled");
    const archived = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
      signIn: {},
    });
    service.withdrawThread("50000000-0000-4000-8000-000000000009");
    expect(service.list(windowId)).toHaveLength(1);
    service.withdrawThread("50000000-0000-4000-8000-000000000001");
    await expect(archived).resolves.toBe("cancelled");
  });

  it("denies a pending approval when its window loses Project scope", async () => {
    let scopeAvailable = true;
    const service = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000004",
      now: () => Date.parse("2026-09-09T10:00:00.000Z"),
      authorityIsCurrent: (_threadId, _authority, candidateWindowId) =>
        scopeAvailable && candidateWindowId === windowId,
    });
    const pending = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    });
    scopeAvailable = false;
    expect(
      service.decide(windowId, {
        approvalId: "40000000-0000-4000-8000-000000000004" as never,
        decision: "approved",
      }),
    ).toBe(false);
    await expect(pending).resolves.toBe("denied");
  });

  it("keeps a site, an upload and a download approval waiting a day later and takes the answer then", async () => {
    let now = Date.parse("2026-09-09T10:00:00.000Z");
    let next = 0;
    const ids = [
      "40000000-0000-4000-8000-000000000005",
      "40000000-0000-4000-8000-000000000006",
      "40000000-0000-4000-8000-000000000007",
    ];
    const service = new BrowserToolApprovalService({
      uuid: () => ids[next++] ?? crypto.randomUUID(),
      now: () => now,
      authorityIsCurrent: () => true,
    });
    const ask = {
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    };
    const waiting = [
      service.request(ask),
      service.request({ ...ask, upload: [{ name: "notes.txt", sizeBytes: 5 }] }),
      service.request({
        ...ask,
        download: { name: "report.pdf", sizeBytes: 9, mediaType: "application/pdf" },
      }),
    ];
    await Promise.resolve();
    now += 24 * 60 * 60_000;
    expect(service.list(windowId)).toHaveLength(3);
    for (const approvalId of ids) {
      expect(
        service.decide(windowId, { approvalId: approvalId as never, decision: "approved" }),
      ).toBe(true);
    }
    await expect(Promise.all(waiting)).resolves.toEqual(["approved", "approved", "approved"]);
  });

  it("remembers an origin only when an approved answer asks to", async () => {
    const remembered: Array<{ origin: string; window: string }> = [];
    const service = new BrowserToolApprovalService({
      uuid: () => crypto.randomUUID(),
      now: Date.now,
      authorityIsCurrent: () => true,
      rememberOrigin: (origin, rememberedWindowId) =>
        remembered.push({ origin, window: rememberedWindowId }),
      isOriginRemembered: (origin) => remembered.some((entry) => entry.origin === origin),
    });
    const first = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://example.com",
    });
    service.decide(windowId, {
      approvalId: service.list(windowId)[0]?.approvalId as never,
      decision: "approved",
      remember: true,
    });
    await expect(first).resolves.toBe("approved");
    expect(remembered).toEqual([{ origin: "https://example.com", window: windowId }]);
    expect(service.isRemembered("https://example.com")).toBe(true);
    expect(service.isRemembered("https://other.example")).toBe(false);

    const second = service.request({
      windowId,
      threadId: "50000000-0000-4000-8000-000000000001",
      authority,
      origin: "https://second.example",
    });
    service.decide(windowId, {
      approvalId: service.list(windowId)[0]?.approvalId as never,
      decision: "denied",
      remember: true,
    });
    await expect(second).resolves.toBe("denied");
    expect(remembered).toHaveLength(1);
  });
});

describe("BrowserToolApprovalService for signed-in pages", () => {
  const threadId = "50000000-0000-4000-8000-000000000001";
  const personal = { kind: "personal" } as const;

  type Remember = (origin: string, windowId: never, profile: unknown) => void;
  function service(rememberOrigin: Remember, remembered: Array<string> = []) {
    return new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-10-31T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      rememberOrigin: rememberOrigin as never,
      isOriginRemembered: (origin, profile) =>
        remembered.includes(`${origin}|${profile?.kind ?? "private"}`),
      isHostScope: isRoutineHostScope,
    });
  }

  it("names the profile in the prompt the person sees", async () => {
    const approvals = service(vi.fn<Remember>());
    void approvals.request({
      windowId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });

    expect(approvals.list(windowId)).toEqual([
      expect.objectContaining({ origin: "https://github.com", profile: personal }),
    ]);
  });

  it("remembers the pair on Always allow and tells the grant which profile it covers", async () => {
    const rememberOrigin = vi.fn<Remember>();
    const approvals = service(rememberOrigin);
    const pending = approvals.request({
      windowId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });

    approvals.decide(windowId, {
      approvalId: approvals.list(windowId)[0]?.approvalId as never,
      decision: "approved",
      remember: true,
    });

    await expect(pending).resolves.toBe("approved");
    expect(rememberOrigin).toHaveBeenCalledWith("https://github.com", windowId, personal);
  });

  it("does not remember anything for approve once", async () => {
    const rememberOrigin = vi.fn<Remember>();
    const approvals = service(rememberOrigin);
    void approvals.request({
      windowId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });

    approvals.decide(windowId, {
      approvalId: approvals.list(windowId)[0]?.approvalId as never,
      decision: "approved",
    });

    expect(rememberOrigin).not.toHaveBeenCalled();
  });

  it("answers isRemembered for the exact pair only", () => {
    const approvals = service(vi.fn<Remember>(), [
      "https://github.com|personal",
      "https://example.com|private",
    ]);

    expect(approvals.isRemembered("https://github.com", personal)).toBe(true);
    expect(approvals.isRemembered("https://github.com")).toBe(false);
    expect(approvals.isRemembered("https://example.com", personal)).toBe(false);
    expect(approvals.isRemembered("https://example.com")).toBe(true);
  });

  it("tells the person how many extensions are on in the profile, and nothing for a page with none", () => {
    const approvals = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000001",
      now: () => Date.parse("2026-10-31T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      extensionsEnabledIn: (profile) => (profile.kind === "personal" ? 2 : 0),
    });
    void approvals.request({
      windowId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });

    expect(approvals.list(windowId)).toEqual([expect.objectContaining({ extensionCount: 2 })]);
    approvals.close();

    const none = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000002",
      now: () => Date.parse("2026-10-31T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      extensionsEnabledIn: () => 0,
    });
    void none.request({
      windowId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });
    expect(none.list(windowId)[0]).not.toHaveProperty("extensionCount");
    none.close();
  });

  it("knows the routine host scope is unattended and a window is not", () => {
    const approvals = service(vi.fn<Remember>());

    expect(approvals.isUnattendedScope(ROUTINE_HOST_SCOPE_ID)).toBe(true);
    expect(approvals.isUnattendedScope(windowId)).toBe(false);
  });
});

describe("BrowserToolApprovalService for a phone-started turn", () => {
  const threadId = "50000000-0000-4000-8000-000000000001";
  const phone = "60000000-0000-4000-8000-0000000000aa" as never;
  const personal = { kind: "personal" } as const;
  const personPhone = "60000000-0000-4000-8000-0000000000bb" as never;

  function service(rememberTransfer?: (transfer: unknown, windowId: unknown) => void) {
    return new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000009",
      now: () => Date.parse("2026-10-31T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      ...(rememberTransfer === undefined ? {} : { rememberTransfer }),
      isHostScope: isRoutineHostScope,
      // Only the one window is a window of this computer; any other scope that is
      // not the host is a paired device.
      isLocalWindow: (scope) => String(scope) === String(windowId),
    });
  }

  it("holds a signed-in approval from a phone's turn for a local window and keeps it from the phone", async () => {
    const approvals = service();
    const pending = approvals.request({
      windowId: phone,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });

    expect(approvals.list(phone)).toEqual([]);
    expect(approvals.list(windowId)).toEqual([
      expect.objectContaining({ origin: "https://github.com", profile: personal }),
    ]);
    const decision = {
      approvalId: "40000000-0000-4000-8000-000000000009" as never,
      decision: "approved" as const,
    };
    expect(approvals.decide(phone, decision)).toBe(false);
    expect(approvals.decide(windowId, decision)).toBe(true);
    await expect(pending).resolves.toBe("approved");
  });

  it.each([
    ["upload", { upload: [{ name: "notes.txt", sizeBytes: 5 }] }],
    ["download", { download: { name: "report.pdf", sizeBytes: 4, mediaType: "application/pdf" } }],
  ] as const)(
    "remembers an Always allow answer to an %s for that site and workspace when a local window gives it, and never when a restricted paired device does",
    async (direction, ask) => {
      const rememberTransfer = vi.fn();
      const rememberOrigin = vi.fn();
      const approvals = new BrowserToolApprovalService({
        uuid: () => "40000000-0000-4000-8000-000000000009",
        now: () => Date.parse("2026-10-31T10:00:00.000Z"),
        authorityIsCurrent: () => true,
        rememberTransfer,
        rememberOrigin,
        isHostScope: isRoutineHostScope,
        isLocalWindow: (scope) => String(scope) === String(windowId),
        // The phone is restricted or hub-introduced; the person's phone is
        // not, so it acts as the person.
        isRestrictedDevice: (scope) => String(scope) !== String(windowId) && scope !== personPhone,
      });
      const decision = {
        approvalId: "40000000-0000-4000-8000-000000000009" as never,
        decision: "approved" as const,
        remember: true,
      };
      const request = (scope: never) =>
        approvals.request({
          windowId: scope,
          threadId,
          authority,
          origin: "https://example.com",
          workspaceRoot: "/projects/brief",
          ...ask,
        });

      const fromPhone = request(phone);
      expect(approvals.decide(phone, decision)).toBe(true);
      await expect(fromPhone).resolves.toBe("approved");
      expect(rememberTransfer).not.toHaveBeenCalled();

      // A device the host's own person paired is remembered as a window is,
      // and the answer names that device.
      const fromPersonPhone = request(personPhone);
      expect(approvals.decide(personPhone, decision)).toBe(true);
      await expect(fromPersonPhone).resolves.toBe("approved");
      expect(rememberTransfer).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ direction, origin: "https://example.com", privatePage: true }),
        personPhone,
      );
      rememberTransfer.mockClear();

      const once = request(windowId);
      expect(approvals.decide(windowId, { ...decision, remember: false })).toBe(true);
      await expect(once).resolves.toBe("approved");
      expect(rememberTransfer).not.toHaveBeenCalled();

      const always = request(windowId);
      expect(approvals.decide(windowId, decision)).toBe(true);
      await expect(always).resolves.toBe("approved");
      expect(rememberTransfer).toHaveBeenCalledExactlyOnceWith(
        {
          direction,
          origin: "https://example.com",
          workspaceRoot: "/projects/brief",
          // No profile was named, so the page is a Private one, and the answer says so.
          privatePage: true,
        },
        windowId,
      );
      // The answer is about files, never a grant to open the site.
      expect(rememberOrigin).not.toHaveBeenCalled();

      // On a page in a profile the answer is kept for that profile.
      const inProfile = approvals.request({
        windowId,
        threadId,
        authority,
        origin: "https://example.com",
        workspaceRoot: "/projects/brief",
        profile: personal,
        ...ask,
      });
      await vi.waitFor(() => expect(approvals.list(windowId)).toHaveLength(1));
      expect(approvals.decide(windowId, decision)).toBe(true);
      await expect(inProfile).resolves.toBe("approved");
      expect(rememberTransfer).toHaveBeenLastCalledWith(
        {
          direction,
          origin: "https://example.com",
          workspaceRoot: "/projects/brief",
          profile: personal,
        },
        windowId,
      );
    },
  );

  it("still lets the phone answer an approval for a page with no stored profile", () => {
    const approvals = service();
    void approvals.request({ windowId: phone, threadId, authority, origin: "https://example.com" });

    expect(approvals.list(phone)).toHaveLength(1);
    expect(approvals.list(windowId)).toEqual([]);
    approvals.close();
  });

  it("never shows a local window's signed-in approval to a restricted paired device, while a person-paired device sees and answers profile approvals and sign-in cards", async () => {
    const restrictedPhone = "50000000-0000-4000-8000-000000000077" as never;
    const personPhone = "50000000-0000-4000-8000-000000000088" as never;
    const remembered: Array<{ readonly origin: string; readonly profile: unknown }> = [];
    const approvals = new BrowserToolApprovalService({
      uuid: () => "40000000-0000-4000-8000-000000000009",
      now: () => Date.parse("2026-10-31T10:00:00.000Z"),
      authorityIsCurrent: () => true,
      rememberOrigin: (origin, _windowId, profile) => remembered.push({ origin, profile }),
      isHostScope: isRoutineHostScope,
      isLocalWindow: (scope) => String(scope) === String(windowId),
      isRestrictedDevice: (scope) => String(scope) === String(restrictedPhone),
    });

    const pendingProfile = approvals.request({
      windowId,
      threadId,
      authority,
      origin: "https://github.com",
      profile: personal,
    });

    expect(approvals.list(restrictedPhone)).toEqual([]);
    expect(approvals.list(personPhone)).toHaveLength(1);
    expect(approvals.list(windowId)).toHaveLength(1);
    expect(
      approvals.decide(personPhone, {
        approvalId: "40000000-0000-4000-8000-000000000009" as never,
        decision: "approved",
        remember: true,
      }),
    ).toBe(true);
    await expect(pendingProfile).resolves.toBe("approved");
    expect(remembered).toEqual([{ origin: "https://github.com", profile: personal }]);
    approvals.close();
  });
});
