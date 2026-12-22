import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";
import {
  createHostRouteMemory,
  createRouteFallbackFetch,
  DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS,
  HOST_ROUTE_STAGGER_MS,
} from "./hostRouteChoice";
import { RELAY_LOOK_HOME_MS, createRelayAwayMemory } from "./pairedHostRelay";
import { dialledOriginOf, hostRoutesFromResponse, hostRoutesOf } from "./hostRoutes";
import {
  carriedByRelay,
  diagnoseConnectionFailure,
  formatHostConnectionReport,
} from "./hostConnectionDiagnosis";

const LAN = "https://192.168.1.20:9443";
const TAILNET = "https://100.64.0.7:9443";
const OTHER_LAN = "https://10.0.0.4:9443";

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function routeFetches(answers: Readonly<Record<string, () => Promise<Response>>>) {
  const calls: Array<{
    readonly origin: string;
    readonly url: string;
    readonly sentOrigin: string | null;
  }> = [];
  const directFor =
    (origin: string): Fetch =>
    async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ origin, url, sentOrigin: new Headers(init?.headers).get("origin") });
      const answer = answers[origin];
      if (answer === undefined) throw new Error(`No answer for ${origin}`);
      return answer();
    };
  return { calls, directFor };
}

const unreachable = () => Promise.reject(new ListenerUnreachable("reach"));
const answered = (body: string) => () => Promise.resolve(new Response(body));

describe("reaching a host over its routes", () => {
  it("honors a preferred order only for known routes and only on the next hello", async () => {
    const { calls, directFor } = routeFetches({
      [LAN]: answered("lan"),
      [TAILNET]: answered("tailnet"),
    });
    const memory = createHostRouteMemory();
    memory.lastWorked = TAILNET;
    const fetch = createRouteFallbackFetch({
      primary: TAILNET,
      routes: [TAILNET, LAN],
      priority: [OTHER_LAN, LAN, LAN],
      directFor,
      memory,
    });
    const answer = await fetch(`${TAILNET}/api/remote/hello`);
    expect(dialledOriginOf(answer)).toBe(LAN);
    await fetch(`${TAILNET}/api/chat/threads`, { method: "POST", body: "{}" });
    expect(calls.map((each) => each.origin)).toEqual([LAN, TAILNET]);
  });

  it("connects on the second route when the first does not answer", async () => {
    const { calls, directFor } = routeFetches({ [LAN]: unreachable, [TAILNET]: answered("ok") });
    const memory = createHostRouteMemory();
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      memory,
    });
    const response = await fetch(`${LAN}/api/remote/hello`, {
      headers: { origin: LAN },
    });
    expect(await response.text()).toBe("ok");
    expect(dialledOriginOf(response)).toBe(TAILNET);
    expect(calls.map((each) => each.url)).toEqual([
      `${LAN}/api/remote/hello`,
      `${TAILNET}/api/remote/hello`,
    ]);
    expect(calls[1]?.sentOrigin).toBe(TAILNET);

    // The route that worked is tried first next time.
    calls.length = 0;
    await fetch(`${LAN}/api/remote/hello`);
    expect(calls.map((each) => each.origin)).toEqual([TAILNET]);
  });

  it("tries the next direct route after a pin mismatch and never the relay", async () => {
    const relay = vi.fn<Fetch>(answered("relayed"));
    const { calls, directFor } = routeFetches({
      [LAN]: () => Promise.reject(new ListenerTrustRefused("pin-mismatch")),
      [TAILNET]: answered("tailnet"),
    });
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      relays: () => [relay],
    });
    expect(await (await fetch(`${LAN}/api/remote/hello`)).text()).toBe("tailnet");
    expect(calls.map((each) => each.origin)).toEqual([LAN, TAILNET]);

    const allMismatch = routeFetches({
      [LAN]: () => Promise.reject(new ListenerTrustRefused("pin-mismatch")),
      [TAILNET]: unreachable,
    });
    const refused = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor: allMismatch.directFor,
      relays: () => [relay],
    });
    await expect(refused(`${LAN}/api/remote/hello`)).rejects.toMatchObject({
      name: "ListenerTrustRefused",
      reason: "pin-mismatch",
    });
    expect(relay).not.toHaveBeenCalled();
  });

  it("never sends a request again on another route once it may have left", async () => {
    const relay = vi.fn<Fetch>(answered("relayed"));
    const { calls, directFor } = routeFetches({
      [LAN]: answered("lan"),
      [TAILNET]: answered("tailnet"),
    });
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor: (origin) => (input, init) =>
        init?.method === "POST"
          ? directFor(origin)(input, init).then(() => {
              throw new TypeError("The listener connection failed.");
            })
          : directFor(origin)(input, init),
      relays: () => [relay],
    });
    await expect(fetch(`${LAN}/api/chat/threads`, { method: "POST", body: "{}" })).rejects.toThrow(
      "The listener connection failed.",
    );
    expect(calls.map((each) => each.url)).toEqual([`${LAN}/health`, `${LAN}/api/chat/threads`]);
    expect(relay).not.toHaveBeenCalled();
  });

  it("a hello from another host stops every route", async () => {
    // Once any route answers, nothing else is dialled; the connection then
    // refuses the answer as another host's (see the connection's own test).
    const relay = vi.fn<Fetch>(answered("relayed"));
    const { calls, directFor } = routeFetches({
      [LAN]: unreachable,
      [TAILNET]: answered("another host's hello"),
      [OTHER_LAN]: answered("ours"),
    });
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET, OTHER_LAN],
      directFor,
      relays: () => [relay],
    });
    const response = await fetch(`${LAN}/api/remote/hello`);
    expect(await response.text()).toBe("another host's hello");
    expect(calls.map((each) => each.origin)).toEqual([LAN, TAILNET]);
    expect(relay).not.toHaveBeenCalled();
  });

  it("tries the relay only after every direct route was unreachable", async () => {
    const relay = vi.fn<Fetch>(answered("relayed"));
    const { calls, directFor } = routeFetches({ [LAN]: unreachable, [TAILNET]: unreachable });
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      relays: () => [relay],
    });
    const response = await fetch(`${LAN}/api/remote/hello`);
    expect(await response.text()).toBe("relayed");
    expect(dialledOriginOf(response)).toBe(LAN);
    expect(calls.map((each) => each.origin)).toEqual([LAN, TAILNET]);
    // The relay carries the request to the primary origin, unchanged.
    expect(relay.mock.calls[0]?.[0]).toBe(`${LAN}/api/remote/hello`);
  });

  it("reaches the relay within the handshake's time when two saved addresses are dead", async () => {
    vi.useFakeTimers();
    try {
      // A dead address fails only when its 10 s dial times out, or when aborted.
      const dials: Array<{ readonly origin: string; readonly at: number }> = [];
      const directFor =
        (origin: string): Fetch =>
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            dials.push({ origin, at: Date.now() });
            const timer = setTimeout(() => reject(new ListenerUnreachable("reach")), 10_000);
            init?.signal?.addEventListener("abort", () => {
              clearTimeout(timer);
              reject(new ListenerUnreachable("reach"));
            });
          });
      const relay = vi.fn<Fetch>(answered("relayed"));
      const fetch = createRouteFallbackFetch({
        primary: LAN,
        routes: [LAN, TAILNET],
        directFor,
        relays: () => [relay],
      });
      const started = Date.now();
      const answer = fetch(`${LAN}/api/remote/hello`, { signal: AbortSignal.timeout(15_000) });
      await vi.advanceTimersByTimeAsync(DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS);
      const response = await answer;
      expect(await response.text()).toBe("relayed");
      // Both addresses were dialled at once, a stagger apart, not one after the other.
      expect(dials).toEqual([
        { origin: LAN, at: started },
        { origin: TAILNET, at: started + HOST_ROUTE_STAGGER_MS },
      ]);
      // The relay ran with more than half of the 15 s handshake left.
      expect(relay).toHaveBeenCalledTimes(1);
      expect(Date.now() - started).toBeLessThanOrEqual(DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("with an address that answers slowly", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const slowly = (outcome: () => Promise<Response>, after = 8_000): Fetch => {
      return (_input, init) =>
        new Promise<Response>((resolve, reject) => {
          setTimeout(() => void outcome().then(resolve, reject), after);
          init?.signal?.addEventListener("abort", () => reject(new ListenerUnreachable("reach")));
        });
    };
    const hello = (relays: () => ReadonlyArray<Fetch>, direct = slowly(answered("slow"))) => {
      const away = createRelayAwayMemory();
      const memory = createHostRouteMemory();
      const fetch = createRouteFallbackFetch({
        primary: LAN,
        routes: [LAN],
        directFor: () => direct,
        relays,
        away,
        memory,
      });
      const outcome = fetch(`${LAN}/api/remote/hello`).then(
        async (response) => ({ text: await response.text(), relayed: carriedByRelay(response) }),
        (error: unknown) => error,
      );
      return { away, memory, outcome };
    };

    it("waits for it when there is no other way", async () => {
      const relays = vi.fn<() => ReadonlyArray<Fetch>>(() => []);
      const { outcome } = hello(relays);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await outcome).toEqual({ text: "slow", relayed: false });
      // Asked once, when the direct share ran out, and never again.
      expect(relays).toHaveBeenCalledTimes(1);
    });

    it("still takes its answer when the relay fails, or is slower", async () => {
      for (const relay of [
        () => Promise.reject(new ListenerUnreachable("relay")),
        slowly(answered("relayed"), 6_000),
      ]) {
        const { away, outcome } = hello(() => [relay]);
        await vi.advanceTimersByTimeAsync(8_000);
        expect(await outcome).toEqual({ text: "slow", relayed: false });
        await vi.advanceTimersByTimeAsync(8_000);
        expect(away.away).toBe(false);
      }
    });

    it("takes the relay's answer when that comes first, and lets the slow one go", async () => {
      const { away, memory, outcome } = hello(() => [answered("relayed")]);
      await vi.advanceTimersByTimeAsync(DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS);
      expect(await outcome).toEqual({ text: "relayed", relayed: true });
      expect(away.away).toBe(true);
      expect(memory.offline).toEqual([LAN]);
    });

    it("ends with the computer's key refused, even beside a relay that is still trying", async () => {
      const refused = new ListenerTrustRefused("pin-mismatch");
      const { outcome } = hello(
        () => [slowly(answered("relayed"), 30_000)],
        slowly(() => Promise.reject(refused)),
      );
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await outcome).toBe(refused);
    });
  });

  it("never asks for the relay when an address answers or refuses the computer's key", async () => {
    const relays = vi.fn<() => ReadonlyArray<Fetch>>(() => [answered("relayed")]);
    const answering = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor: (origin) => () => (origin === LAN ? unreachable() : answered("tailnet")()),
      relays,
    });
    expect(await (await answering(`${LAN}/api/remote/hello`)).text()).toBe("tailnet");
    const refusing = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN],
      directFor: () => () => Promise.reject(new ListenerTrustRefused("pin-mismatch")),
      relays,
    });
    await expect(refusing(`${LAN}/api/remote/hello`)).rejects.toBeInstanceOf(ListenerTrustRefused);
    expect(relays).not.toHaveBeenCalled();
  });

  it("asks for the relay once when every address is unreachable", async () => {
    const relays = vi.fn<() => ReadonlyArray<Fetch>>(() => [answered("relayed")]);
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor: () => unreachable,
      relays,
    });
    expect(await (await fetch(`${LAN}/api/remote/hello`)).text()).toBe("relayed");
    expect(relays).toHaveBeenCalledTimes(1);
  });

  it("stops following the caller's deadline on every address that failed", async () => {
    const deadline = new AbortController();
    const added = vi.spyOn(deadline.signal, "addEventListener");
    const removed = vi.spyOn(deadline.signal, "removeEventListener");
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET, OTHER_LAN],
      directFor: (origin) => () =>
        origin === OTHER_LAN ? Promise.resolve(new Response("third")) : unreachable(),
    });
    const response = await fetch(`${LAN}/api/remote/hello`, { signal: deadline.signal });
    expect(await response.text()).toBe("third");
    expect(added.mock.calls.filter(([type]) => type === "abort")).toHaveLength(3);
    // The two dead addresses let go; the winner keeps the deadline for its body.
    expect(removed.mock.calls.filter(([type]) => type === "abort")).toHaveLength(2);
  });

  it("a pin mismatch on one address while another is still dialling never reaches the relay", async () => {
    vi.useFakeTimers();
    try {
      const relay = vi.fn<Fetch>(answered("relayed"));
      const fetch = createRouteFallbackFetch({
        primary: LAN,
        routes: [LAN, TAILNET],
        directFor: (origin) => (_input, init) =>
          origin === LAN
            ? Promise.reject(new ListenerTrustRefused("pin-mismatch"))
            : new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () =>
                  reject(new ListenerUnreachable("reach")),
                );
              }),
        relays: () => [relay],
      });
      const answer = fetch(`${LAN}/api/remote/hello`).then(
        () => "answered",
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(DIRECT_ROUTES_BUDGET_BEFORE_RELAY_MS);
      const outcome = await answer;
      expect(outcome).toBeInstanceOf(ListenerTrustRefused);
      expect(relay).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports one diagnosis per route when every route fails", async () => {
    const { directFor } = routeFetches({
      [LAN]: unreachable,
      [TAILNET]: () => Promise.reject(new ListenerUnreachable("certificate")),
    });
    const relay = vi.fn<Fetch>(() => Promise.reject(new ListenerUnreachable("relay")));
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      relays: () => [relay],
    });
    const failure = await fetch(`${LAN}/api/remote/hello`).catch((error: unknown) => error);
    const diagnosis = diagnoseConnectionFailure(failure, "direct");
    expect(diagnosis.routes).toEqual([
      {
        route: "direct",
        addressClass: "lan-private",
        failure: { stage: "reach", reason: "no-answer" },
      },
      {
        route: "direct",
        addressClass: "tailscale",
        failure: { stage: "certificate", reason: "handshake-failed" },
      },
      {
        route: "relay",
        addressClass: "lan-private",
        failure: { stage: "relay", reason: "relay-unavailable" },
      },
    ]);
    const report = formatHostConnectionReport(diagnosis, {
      appVersion: "1.0.0",
      at: new Date("2026-12-08T00:00:00.000Z"),
    });
    expect(report).toContain("Routes tried:");
    expect(report).not.toContain("192.168.1.20");
    expect(report).not.toContain("100.64.0.7");
  });

  it("sends a signed-in request on the primary origin to the primary or the relay, never another route", async () => {
    // A session answers only on the origin it was made on, so a primary-origin
    // request moved to another route would be refused there.
    const relay = vi.fn<Fetch>(answered("relayed"));
    const { calls, directFor } = routeFetches({
      [LAN]: unreachable,
      [TAILNET]: answered("tailnet"),
    });
    const memory = createHostRouteMemory();
    memory.lastWorked = TAILNET;
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      relays: () => [relay],
      memory,
    });
    expect(await (await fetch(`${LAN}/api/chat/threads`)).text()).toBe("relayed");
    expect(calls.map((each) => each.origin)).toEqual([LAN]);
  });

  it("connects on another private address once it answers, when the primary stays out of reach", async () => {
    const relay = vi.fn<Fetch>(answered("relayed"));
    let tailnetUp = false;
    const { directFor } = routeFetches({
      [LAN]: unreachable,
      [TAILNET]: () => (tailnetUp ? answered("tailnet")() : unreachable()),
    });
    const away = createRelayAwayMemory();
    let now = 0;
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      relays: () => [relay],
      away,
      now: () => now,
    });
    const read = async (path: string) => (await fetch(`${LAN}${path}`)).text();
    expect(await read("/api/remote/hello")).toBe("relayed");
    tailnetUp = true;
    now += RELAY_LOOK_HOME_MS;
    expect(await read("/api/chat/threads")).toBe("relayed");
    await vi.waitFor(() => expect(away.elsewhere).toBe(true));
    // The open session keeps its origin; the next connection takes the private address.
    expect(await read("/api/chat/threads")).toBe("relayed");
    expect(await read("/api/remote/hello")).toBe("tailnet");
  });

  it("sends a request on another of the host's origins to that route alone", async () => {
    const { calls, directFor } = routeFetches({ [LAN]: answered("lan"), [TAILNET]: unreachable });
    const fetch = createRouteFallbackFetch({ primary: LAN, routes: [LAN, TAILNET], directFor });
    await expect(fetch(`${TAILNET}/api/chat/threads`)).rejects.toBeInstanceOf(ListenerUnreachable);
    expect(calls.map((each) => each.origin)).toEqual([TAILNET]);
  });
});

describe("a host's saved routes", () => {
  it("a record saved before routes existed has its one origin as the only route", () => {
    expect(hostRoutesOf({ origin: LAN })).toEqual([LAN]);
    expect(hostRoutesOf({ origin: LAN, routes: [TAILNET, LAN, TAILNET] })).toEqual([LAN, TAILNET]);
  });

  it("keeps only private addresses from the host's answer", async () => {
    expect(
      await hostRoutesFromResponse(
        Response.json({ origins: [LAN, "https://203.0.113.9:9443", TAILNET] }),
      ),
    ).toEqual([LAN, TAILNET]);
    expect(await hostRoutesFromResponse(new Response(null, { status: 403 }))).toBe("unchanged");
  });
});
