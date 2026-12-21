import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { HostHelloV1 } from "@octant/contracts/remote-access";
import { buildHostHelloSignaturePayload } from "@octant/domain";
import { askUnpairedHostHelloOver } from "./unpairedHostHelloNode";

const HOST_ID = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://100.64.0.2:8443";
const PIN = `sha256-${"a".repeat(43)}`;

/** A computer signing its hello with its own identity key, as a real host does. */
function host(overrides: Partial<Record<keyof HostHelloV1, unknown>> = {}) {
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = key.publicKey.export({ format: "der", type: "spki" });
  return (clientNonce: string): HostHelloV1 => {
    const facts = {
      productId: "octant" as const,
      hostId: HOST_ID,
      displayName: "Studio Mac",
      hostKeyFingerprint: createHash("sha256").update(spki).digest("hex"),
      serverBuildVersion: "0.1.0",
      supportedProtocolRange: { min: 1, max: 1 },
      authenticationProtocolVersions: [1],
      securityFloor: 1,
      remoteOrigin: ORIGIN,
      nonce: "host-nonce-1234567890",
      clientNonce,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      ...overrides,
    };
    const signature = sign(
      "sha256",
      Buffer.from(buildHostHelloSignaturePayload(facts as never), "utf8"),
      { key: key.privateKey, dsaEncoding: "ieee-p1363" },
    ).toString("base64url");
    return { ...facts, hostPublicKey: spki.toString("base64url"), signature } as never;
  };
}

describe("asking a computer this app has not paired with", () => {
  const over = (
    answer: (url: URL, init: RequestInit | undefined) => Response | Promise<Response>,
    served: Awaited<ReturnType<Parameters<typeof askUnpairedHostHelloOver>[1]["servedPin"]>> = {
      status: "served",
      pin: PIN,
    },
    helloTimeoutMs = 1_000,
  ) => {
    const fetchFor = vi.fn(
      () => async (input: RequestInfo | URL, init?: RequestInit) =>
        answer(new URL(String(input)), init),
    );
    return {
      fetchFor,
      asked: askUnpairedHostHelloOver(ORIGIN, {
        servedPin: async () => served,
        fetchFor,
        helloTimeoutMs,
      }),
    };
  };
  const helloFrom = (make: ReturnType<typeof host>) => (url: URL) =>
    Response.json(make(url.searchParams.get("clientNonce") ?? ""));

  it("asks only for the hello, held to the key just served, and says nothing about this app", async () => {
    const requests: Array<{ readonly url: URL; readonly init: RequestInit | undefined }> = [];
    const answer = helloFrom(host());
    const { asked, fetchFor } = over((url, init) => {
      requests.push({ url, init });
      return answer(url);
    });

    expect(await asked).toMatchObject({ displayName: "Studio Mac", remoteOrigin: ORIGIN });
    expect(fetchFor).toHaveBeenCalledWith(ORIGIN, { current: { kind: "pinned", pin: PIN } });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url.pathname).toBe("/api/remote/hello");
    expect([...(requests[0]?.url.searchParams.keys() ?? [])]).toEqual(["clientNonce"]);
    expect(Object.keys(requests[0]?.init ?? {})).toEqual(["signal"]);
  });

  it("sends no request where no key was served", async () => {
    const { asked, fetchFor } = over(() => Response.json({}), { status: "failed" });

    expect(await asked).toBeUndefined();
    expect(fetchFor).not.toHaveBeenCalled();
  });

  it.each([
    ["another product", () => Response.json({ name: "router" })],
    ["a page", () => new Response("<html></html>")],
    ["a refusal", () => new Response("no", { status: 404 })],
    ["a hello for another address", helloFrom(host({ remoteOrigin: "https://100.64.0.9:8443" }))],
    ["an expired hello", helloFrom(host({ expiresAt: "2020-01-01T00:00:00.000Z" }))],
    ["a recorded hello", () => Response.json(host()("a-nonce-from-another-request"))],
    [
      "a hello signed by another key",
      (url: URL) => {
        const nonce = url.searchParams.get("clientNonce") ?? "";
        return Response.json({ ...host()(nonce), signature: host()(nonce).signature });
      },
    ],
    ["far more than a hello", () => new Response("x".repeat(64 * 1024))],
  ])("does not count %s", async (_case, answer) => {
    expect(await over(answer).asked).toBeUndefined();
  });

  it("ends the connection of a computer that never finishes its answer", async () => {
    const cancelled = vi.fn();
    const { asked } = over(
      () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.enqueue(new TextEncoder().encode("{")),
            cancel: cancelled,
          }),
        ),
      undefined,
      20,
    );

    expect(await asked).toBeUndefined();
    expect(cancelled).toHaveBeenCalledOnce();
  });
});
