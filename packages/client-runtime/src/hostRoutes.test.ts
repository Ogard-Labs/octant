import { describe, expect, it, vi } from "vitest";
import { ListenerTrustRefused, ListenerUnreachable } from "./remoteListenerTrust";
import { createHostRouteMemory, createRouteFallbackFetch } from "./hostRouteChoice";
import { dialledOriginOf, hostRoutesFromResponse, hostRoutesOf } from "./hostRoutes";
import { diagnoseConnectionFailure, formatHostConnectionReport } from "./hostConnectionDiagnosis";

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
      relayed: () => relay,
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
      relayed: () => relay,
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
      [LAN]: () => Promise.reject(new TypeError("The listener connection failed.")),
      [TAILNET]: answered("tailnet"),
    });
    const fetch = createRouteFallbackFetch({
      primary: LAN,
      routes: [LAN, TAILNET],
      directFor,
      relayed: () => relay,
    });
    await expect(fetch(`${LAN}/api/chat/threads`, { method: "POST", body: "{}" })).rejects.toThrow(
      "The listener connection failed.",
    );
    expect(calls.map((each) => each.origin)).toEqual([LAN]);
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
      relayed: () => relay,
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
      relayed: () => relay,
    });
    const response = await fetch(`${LAN}/api/remote/hello`);
    expect(await response.text()).toBe("relayed");
    expect(dialledOriginOf(response)).toBe(LAN);
    expect(calls.map((each) => each.origin)).toEqual([LAN, TAILNET]);
    // The relay carries the request to the primary origin, unchanged.
    expect(relay.mock.calls[0]?.[0]).toBe(`${LAN}/api/remote/hello`);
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
      relayed: () => relay,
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
      relayed: () => relay,
      memory,
    });
    expect(await (await fetch(`${LAN}/api/chat/threads`)).text()).toBe("relayed");
    expect(calls.map((each) => each.origin)).toEqual([LAN]);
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
