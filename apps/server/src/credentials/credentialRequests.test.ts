import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { CredentialRequests } from "./credentialRequests";
import {
  CredentialRequestView,
  type CredentialRequestReference,
  type ManagedCredentialBindingChoice,
} from "@octant/contracts/credential-request";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";

const operation: CredentialOperation = {
  id: "account-check",
  label: "API token",
  reason: "Check access",
  consumer: "Test",
  actionLabel: "Check access",
  request: { url: "https://api.example.com/account", body: "{}", authorization: "bearer" },
  accepted: (body) => body !== null,
};
function setup(
  resolveLinked?: NonNullable<ConstructorParameters<typeof CredentialRequests>[0]>["resolveLinked"],
) {
  let now = 0;
  let current = true;
  const fetch = vi.fn(async (_request: Request) => new Response('{"ok":true}'));
  const service = new CredentialRequests({
    fetch,
    now: () => now,
    ...(resolveLinked === undefined ? {} : { resolveLinked }),
  });
  const abort = new AbortController();
  const pending = service.request({
    windowId: "window",
    threadId: "thread",
    operation,
    current: () => current,
    signal: abort.signal,
  });
  const id = service.view("window", "thread").requests[0]?.id ?? "missing";
  return {
    service,
    fetch,
    pending,
    id,
    abort,
    expire: () => {
      now = 600_001;
    },
    revoke: () => {
      current = false;
    },
  };
}
describe("private credential requests", () => {
  it("tells of a card that appears, is answered or expires, and of nothing when one is read", async () => {
    let now = 0;
    const onChanged = vi.fn();
    const service = new CredentialRequests({
      fetch: async () => new Response('{"ok":true}'),
      now: () => now,
      onChanged,
    });
    const ask = () =>
      service.request({
        windowId: "window",
        threadId: "thread",
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
    const cardId = () => service.view("window", "thread").requests[0]?.id ?? "missing";

    void ask();
    expect(onChanged).toHaveBeenCalledTimes(1);
    service.view("window", "thread");
    service.view("window", "thread");
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(await service.answer("window", { id: cardId(), action: "allow", secret: "" })).toBe(
      false,
    );
    expect(onChanged).toHaveBeenCalledTimes(1);

    // In use, and then used.
    await service.answer("window", { id: cardId(), action: "allow", secret: "token" });
    expect(onChanged).toHaveBeenCalledTimes(3);

    void ask();
    expect(onChanged).toHaveBeenCalledTimes(4);
    now = 600_001;
    expect(service.view("window", "thread").requests[0]?.state).toBe("expired");
    expect(onChanged).toHaveBeenCalledTimes(5);
    now = 660_001;
    expect(service.view("window", "thread").requests).toEqual([]);
    expect(onChanged).toHaveBeenCalledTimes(6);
    service.close();
  });
  it("uses a submitted token once without returning it to the agent or card", async () => {
    const h = setup();
    expect(h.service.view("other", "thread").requests).toEqual([]);
    expect(
      await h.service.answer("other", { id: h.id, action: "allow", secret: "private-token" }),
    ).toBe(false);
    expect(
      await h.service.answer("window", { id: h.id, action: "allow", secret: "private-token" }),
    ).toBe(true);
    expect(await h.pending).toEqual({ status: "used" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    const request = h.fetch.mock.calls[0]?.[0];
    expect(request).toBeDefined();
    expect(JSON.stringify(h.service.view("window", "thread"))).not.toContain("private-token");
    expect(await h.service.answer("window", { id: h.id, action: "allow", secret: "again" })).toBe(
      false,
    );
    h.service.close();
  });
  it.each(["decline", "expire", "revoke", "abort"] as const)(
    "refuses use after %s",
    async (action) => {
      const h = setup();
      if (action === "decline") await h.service.answer("window", { id: h.id, action: "decline" });
      if (action === "expire") h.expire();
      if (action === "revoke") h.revoke();
      if (action === "abort") h.abort.abort();
      expect(await h.service.answer("window", { id: h.id, action: "allow", secret: "token" })).toBe(
        false,
      );
      expect((await h.pending).status).not.toBe("used");
      expect(h.fetch).not.toHaveBeenCalled();
      h.service.close();
    },
  );
  it("does not replay a failed request or expose an error containing the token", async () => {
    const h = setup();
    h.fetch.mockRejectedValueOnce(new Error("private-token"));
    await h.service.answer("window", { id: h.id, action: "allow", secret: "private-token" });
    expect(await h.pending).toEqual({ status: "failed" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.service.close();
  });
  it("claims the operation before a concurrent submission can send another token", async () => {
    const h = setup();
    const first = h.service.answer("window", { id: h.id, action: "allow", secret: "first" });
    const second = h.service.answer("window", { id: h.id, action: "allow", secret: "second" });
    expect(await second).toBe(false);
    await first;
    expect(await h.pending).toEqual({ status: "used" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    h.service.close();
  });
  it("cancels outstanding grants when the host closes", async () => {
    const h = setup();
    h.service.close();
    expect(await h.pending).toEqual({ status: "cancelled" });
    expect(await h.service.answer("window", { id: h.id, action: "allow", secret: "token" })).toBe(
      false,
    );
    expect(h.fetch).not.toHaveBeenCalled();
  });
});

describe("fixed credential reads", () => {
  it("sends one GET to the registered complete URL without a body or redirect following", async () => {
    const fetch = vi.fn(async (_request: Request) => new Response('{"value":[]}'));
    const service = new CredentialRequests({ fetch });
    const pending = service.request({
      windowId: "window",
      threadId: "thread",
      operation: {
        ...operation,
        request: {
          url: "https://management.azure.com/subscriptions?api-version=2022-12-01",
          method: "GET",
          authorization: "bearer",
        },
        accepted: () => true,
      },
      current: () => true,
      signal: new AbortController().signal,
    });
    try {
      const card = service.view("window", "thread").requests[0];
      if (card === undefined) throw new Error("No private credential card");
      expect(card.destination).toBe(
        "https://management.azure.com/subscriptions?api-version=2022-12-01",
      );
      await service.answer("window", {
        id: card.id,
        action: "allow",
        secret: "short-lived-fixture-token",
      });
      expect(await pending).toEqual({ status: "used" });
      const request = fetch.mock.calls[0]?.[0];
      expect(request?.method).toBe("GET");
      expect(request?.redirect).toBe("error");
      expect(request?.headers.get("authorization")).toBe("Bearer short-lived-fixture-token");
      expect(request?.body).toBeNull();
      expect(JSON.stringify(service.view("window", "thread"))).not.toContain(
        "short-lived-fixture-token",
      );
    } finally {
      service.close();
    }
  });
});

it("resolves only the submitted linked reference and uses it once", async () => {
  const resolve = vi.fn(async (_reference: CredentialRequestReference) => ({
    status: "read" as const,
    value: "linked-token",
  }));
  const h = setup(resolve);
  await h.service.answer("window", {
    id: h.id,
    action: "allow-linked",
    store: "onepassword",
    reference: "op://Private/Linear/credential",
  });
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(resolve.mock.calls[0]?.[0]).toEqual({
    store: "onepassword",
    reference: "op://Private/Linear/credential",
  });
  expect(h.fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe("Bearer linked-token");
  expect(await h.pending).toEqual({ status: "used" });
  expect(JSON.stringify(h.service.view("window", "thread"))).not.toContain("linked-token");
  h.service.close();
});
it.each(["abort", "revoke", "expire", "close"] as const)(
  "refuses late linked resolution after %s",
  async (cause) => {
    const resolved = Promise.withResolvers<{ status: "read"; value: string }>();
    const h = setup(() => resolved.promise);
    const first = h.service.answer("window", {
      id: h.id,
      action: "allow-linked",
      store: "onepassword",
      reference: "op://Private/Linear/credential",
    });
    expect(await h.service.answer("window", { id: h.id, action: "allow", secret: "second" })).toBe(
      false,
    );
    if (cause === "abort") h.abort.abort();
    if (cause === "revoke") h.revoke();
    if (cause === "expire") h.expire();
    if (cause === "close") h.service.close();
    resolved.resolve({ status: "read", value: "late-token" });
    await first;
    expect(h.fetch).not.toHaveBeenCalled();
    expect((await h.pending).status).not.toBe("used");
    h.service.close();
  },
);
it.each([
  "locked",
  "missing",
  "not-linked",
  "changed",
  "unavailable",
  "invalid-reference",
] as const)("explains %s without falling back to another credential", async (status) => {
  const h = setup(async () => ({ status }));
  await h.service.answer("window", {
    id: h.id,
    action: "allow-linked",
    store: "onepassword",
    reference: "op://Private/Linear/credential",
  });
  expect(await h.pending).toEqual({ status: "failed" });
  expect(h.service.view("window", "thread").requests[0]?.failure).toBe(status);
  expect(h.fetch).not.toHaveBeenCalled();
  h.service.close();
});

describe("managed 1Password one-use approvals", () => {
  const bindingId = "00000000-0000-4000-8000-0000000000aa";

  it("performs zero lookups while pending or declined, one lookup and one dispatch on Allow once, and records a redacted receipt", async () => {
    const receipts: Array<unknown> = [];
    const resolveManaged = vi.fn(async () => ({
      status: "read" as const,
      value: "managed-secret-value-99",
    }));
    const fetch = vi.fn(async (_request: Request) => new Response('{"ok":true}'));
    const service = new CredentialRequests({
      fetch,
      hostLabel: "Office computer",
      resolveManaged,
      verifyManagedBindingCurrent: async () => true,
      listManagedBindings: async () => [
        { bindingId, displayName: "Work account", bindingRevision: "rev-1" },
      ],
      recordReceipt: (receipt) => receipts.push(receipt),
    });
    try {
      // 1. Declined request -> zero lookups, zero dispatches.
      const declined = service.request({
        windowId: "desktop-window",
        threadId: "thread-1",
        threadRoute: THREAD_ROUTE.text,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      // Unauthorized viewer sees nothing and cannot trigger managed bindings.
      expect(
        await service.viewAsync("other-window", "thread-1", { ownerAuthorized: false }),
      ).toEqual({
        requests: [],
      });
      // Authorized owner on another device sees the same pending card and opaque binding choice.
      const phoneView = await service.viewAsync("phone-device", "thread-1", {
        ownerAuthorized: true,
      });
      expect(phoneView.requests).toHaveLength(1);
      expect(phoneView.requests[0]).toMatchObject({
        threadRoute: THREAD_ROUTE.text,
        hostLabel: "Office computer",
        managedBindings: [
          {
            bindingId,
            displayName: "Work account",
            bindingRevision: "rev-1",
            hostLabel: "Office computer",
          },
        ],
      });
      expect(resolveManaged).not.toHaveBeenCalled();
      expect(
        await service.answer(
          "phone-device",
          { id: phoneView.requests[0]?.id ?? "", action: "decline" },
          { ownerAuthorized: true },
        ),
      ).toBe(true);
      expect(await declined).toEqual({ status: "declined" });
      expect(resolveManaged).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();

      // 2. Allow once -> 1 lookup, 1 dispatch, redacted receipt with zero secrets.
      const allowed = service.request({
        windowId: "desktop-window",
        threadId: "thread-2",
        threadRoute: THREAD_ROUTE.folder,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const cardId =
        (await service.viewAsync("phone-device", "thread-2", { ownerAuthorized: true })).requests[0]
          ?.id ?? "";
      expect(
        await service.answer(
          "phone-device",
          { id: cardId, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
          { ownerAuthorized: true },
        ),
      ).toBe(true);
      expect(await allowed).toEqual({ status: "used" });
      expect(resolveManaged).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls[0]?.[0].headers.get("authorization")).toBe(
        "Bearer managed-secret-value-99",
      );
      expect(receipts).toHaveLength(2);
      expect(receipts[1]).toMatchObject({
        name: "managed-onepassword.operation-recorded",
        operationId: "account-check",
        threadId: "thread-2",
        threadRoute: THREAD_ROUTE.folder,
        bindingId,
        bindingRevision: "rev-1",
        outcome: "used",
      });
      expect(JSON.stringify(receipts)).not.toContain("managed-secret-value-99");
      expect(JSON.stringify(receipts)).not.toContain("op://");
    } finally {
      service.close();
    }
  });

  it("discards a resolved managed value and performs zero dispatches if unlinked mid-read", async () => {
    const resolved = Promise.withResolvers<{ status: "read"; value: string }>();
    let linked = true;
    const fetch = vi.fn(async (_request: Request) => new Response('{"ok":true}'));
    const service = new CredentialRequests({
      fetch,
      resolveManaged: () => resolved.promise,
      verifyManagedBindingCurrent: async () => linked,
    });
    try {
      const pending = service.request({
        windowId: "desktop",
        threadId: "thread-unlink",
        threadRoute: THREAD_ROUTE.checkout,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const id = service.view("desktop", "thread-unlink").requests[0]?.id ?? "";
      const answerPromise = service.answer(
        "phone",
        { id, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
        { ownerAuthorized: true },
      );
      // Owner unlinks the managed store before the lookup finishes.
      linked = false;
      resolved.resolve({ status: "read", value: "stale-secret-must-be-discarded" });
      await answerPromise;
      expect(await pending).toEqual({ status: "failed" });
      expect(service.view("desktop", "thread-unlink").requests[0]?.failure).toBe("changed");
      expect(fetch).not.toHaveBeenCalled();
      expect(JSON.stringify(service.view("desktop", "thread-unlink"))).not.toContain(
        "stale-secret-must-be-discarded",
      );
    } finally {
      service.close();
    }
  });

  it("lets only the first competing owner answer win across phone and desktop", async () => {
    const resolved = Promise.withResolvers<{ status: "read"; value: string }>();
    const resolveManaged = vi.fn(() => resolved.promise);
    const fetch = vi.fn(async (_request: Request) => new Response('{"ok":true}'));
    const service = new CredentialRequests({
      fetch,
      resolveManaged,
      verifyManagedBindingCurrent: async () => true,
    });
    try {
      const pending = service.request({
        windowId: "desktop",
        threadId: "thread-race",
        threadRoute: THREAD_ROUTE.text,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const id = service.view("desktop", "thread-race").requests[0]?.id ?? "";
      const phoneAllow = service.answer(
        "phone",
        { id, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
        { ownerAuthorized: true },
      );
      const desktopDecline = service.answer(
        "desktop",
        { id, action: "decline" },
        { ownerAuthorized: true },
      );
      expect(await desktopDecline).toBe(false);
      resolved.resolve({ status: "read", value: "race-winner-secret" });
      expect(await phoneAllow).toBe(true);
      expect(await pending).toEqual({ status: "used" });
      expect(resolveManaged).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      service.close();
    }
  });

  it.each([
    "invalid-token",
    "rate-limited",
    "host-unlock-required",
    "unverified-scope",
    "write-access-refused",
  ] as const)("surfaces %s with zero retries and zero destination dispatches", async (failure) => {
    const receipts: Array<unknown> = [];
    const resolveManaged = vi.fn(async () => ({ status: failure }));
    const fetch = vi.fn(async (_request: Request) => new Response('{"ok":true}'));
    const service = new CredentialRequests({
      fetch,
      resolveManaged,
      recordReceipt: (receipt) => receipts.push(receipt),
    });
    try {
      const pending = service.request({
        windowId: "desktop",
        threadId: `thread-${failure}`,
        threadRoute: THREAD_ROUTE.text,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const id = service.view("desktop", `thread-${failure}`).requests[0]?.id ?? "";
      await service.answer(
        "desktop",
        { id, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
        { ownerAuthorized: true },
      );
      expect(await pending).toEqual({ status: "failed" });
      expect(service.view("desktop", `thread-${failure}`).requests[0]?.failure).toBe(failure);
      expect(resolveManaged).toHaveBeenCalledTimes(1);
      expect(fetch).not.toHaveBeenCalled();
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toMatchObject({ outcome: "failed", failure });
    } finally {
      service.close();
    }
  });

  it("reports HTTP 429 from destination as rate-limited with zero retries", async () => {
    const fetch = vi.fn(async () => new Response("rate limit", { status: 429 }));
    const service = new CredentialRequests({
      fetch,
      resolveManaged: async () => ({ status: "read", value: "token-429" }),
    });
    try {
      const pending = service.request({
        windowId: "desktop",
        threadId: "thread-429",
        threadRoute: THREAD_ROUTE.text,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const id = service.view("desktop", "thread-429").requests[0]?.id ?? "";
      await service.answer(
        "desktop",
        { id, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
        { ownerAuthorized: true },
      );
      expect(await pending).toEqual({ status: "failed" });
      expect(service.view("desktop", "thread-429").requests[0]?.failure).toBe("rate-limited");
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      service.close();
    }
  });

  it("caps managedBindings at 16 so CredentialRequestView always decodes cleanly", async () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      bindingId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      displayName: `Binding ${index + 1}`,
      bindingRevision: `rev-${index + 1}`,
    }));
    const service = new CredentialRequests({
      listManagedBindings: async () => many,
    });
    try {
      void service.request({
        windowId: "desktop",
        threadId: "thread-cap",
        threadRoute: THREAD_ROUTE.text,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const view = await service.viewAsync("desktop", "thread-cap", { ownerAuthorized: true });
      expect(view.requests[0]?.managedBindings).toHaveLength(16);
      expect(() =>
        Schema.decodeUnknownSync(CredentialRequestView, { onExcessProperty: "error" })(view),
      ).not.toThrow();
    } finally {
      service.close();
    }
  });

  it("emits zero managed receipts on non-managed declines and exactly one accurate receipt on cancel-during-dispatch or 15s lookup timeout", async () => {
    // 1. Non-managed decline emits zero managed receipts even when resolveManaged & recordReceipt are wired.
    const declineReceipts: Array<unknown> = [];
    const noManagedService = new CredentialRequests({
      resolveManaged: async () => ({ status: "not-linked" }),
      listManagedBindings: async () => [],
      recordReceipt: (receipt) => declineReceipts.push(receipt),
    });
    try {
      const pending = noManagedService.request({
        windowId: "desktop",
        threadId: "thread-plain-decline",
        threadRoute: THREAD_ROUTE.checkout,
        ownerVisible: true,
        operation,
        current: () => true,
        signal: new AbortController().signal,
      });
      const view = await noManagedService.viewAsync("desktop", "thread-plain-decline", {
        ownerAuthorized: true,
      });
      await noManagedService.answer(
        "desktop",
        { id: view.requests[0]?.id ?? "", action: "decline" },
        { ownerAuthorized: true },
      );
      expect(await pending).toEqual({ status: "declined" });
      expect(declineReceipts).toHaveLength(0);
    } finally {
      noManagedService.close();
    }

    // 2. Cancel after destination dispatch — both when fetch rejects on abort AND when fetch ignores abort.
    for (const fetchIgnoresAbort of [false, true]) {
      const receipts: Array<unknown> = [];
      const fetchGate = Promise.withResolvers<Response>();
      const service = new CredentialRequests({
        resolveManaged: async () => ({ status: "read", value: "secret-in-flight" }),
        fetch: (request) => {
          if (!fetchIgnoresAbort) {
            request.signal.addEventListener("abort", () =>
              fetchGate.reject(new DOMException("aborted", "AbortError")),
            );
          }
          return fetchGate.promise;
        },
        recordReceipt: (receipt) => receipts.push(receipt),
      });
      try {
        const abort = new AbortController();
        const pending = service.request({
          windowId: "desktop",
          threadId: `thread-cancel-${String(fetchIgnoresAbort)}`,
          threadRoute: THREAD_ROUTE.text,
          ownerVisible: true,
          operation,
          current: () => true,
          signal: abort.signal,
        });
        const id =
          service.view("desktop", `thread-cancel-${String(fetchIgnoresAbort)}`).requests[0]?.id ??
          "";
        const answerPromise = service.answer(
          "desktop",
          { id, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
          { ownerAuthorized: true },
        );
        await vi.waitFor(() =>
          expect(
            service.view("desktop", `thread-cancel-${String(fetchIgnoresAbort)}`).requests[0]
              ?.state,
          ).toBe("using"),
        );
        // Yield once so resolveManaged resolves and fetch is invoked.
        await Promise.resolve();
        await Promise.resolve();
        abort.abort();
        if (fetchIgnoresAbort) {
          fetchGate.resolve(new Response('{"ok":true}'));
        }
        await answerPromise;
        expect(await pending).toEqual({ status: "cancelled" });
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ outcome: "cancelled" });
        expect((receipts[0] as { failure?: unknown }).failure).toBeUndefined();
      } finally {
        service.close();
      }
    }

    // 3. 15-second timeout during managed lookup settles as failed and emits a matching failed receipt.
    vi.useFakeTimers();
    try {
      const timeoutReceipts: Array<unknown> = [];
      const stuckLookup = Promise.withResolvers<{ status: "read"; value: string }>();
      const service = new CredentialRequests({
        resolveManaged: () => stuckLookup.promise,
        recordReceipt: (receipt) => timeoutReceipts.push(receipt),
      });
      try {
        const pending = service.request({
          windowId: "desktop",
          threadId: "thread-timeout",
          threadRoute: THREAD_ROUTE.text,
          ownerVisible: true,
          operation,
          current: () => true,
          signal: new AbortController().signal,
        });
        const id = service.view("desktop", "thread-timeout").requests[0]?.id ?? "";
        const answerPromise = service.answer(
          "desktop",
          { id, action: "allow-managed", bindingId, bindingRevision: "rev-1" },
          { ownerAuthorized: true },
        );
        await vi.advanceTimersByTimeAsync(15_001);
        stuckLookup.resolve({ status: "read", value: "too-late-secret" });
        await answerPromise;
        expect(await pending).toEqual({ status: "failed" });
        expect(service.view("desktop", "thread-timeout").requests[0]?.state).toBe("failed");
        expect(timeoutReceipts).toHaveLength(1);
        expect(timeoutReceipts[0]).toMatchObject({ outcome: "failed", failure: "unavailable" });
      } finally {
        service.close();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("rechecks thread eligibility after async binding listing in startPersonRequest and cancels when eligibility changed", async () => {
    let eligible = true;
    const gate = Promise.withResolvers<ReadonlyArray<ManagedCredentialBindingChoice>>();
    const service = new CredentialRequests({
      listManagedBindings: () => gate.promise,
    });
    try {
      const starting = service.startPersonRequest({
        windowId: "desktop",
        threadId: "thread-race",
        threadRoute: THREAD_ROUTE.text,
        operation,
        current: () => eligible,
      });
      // Thread loses eligibility (e.g. switched to Plan or Tools off) while bindings are loading.
      eligible = false;
      gate.resolve([]);
      expect(await starting).toBeUndefined();
      expect(service.view("desktop", "thread-race").requests[0]?.state).toBe("cancelled");
    } finally {
      service.close();
    }
  });
});
