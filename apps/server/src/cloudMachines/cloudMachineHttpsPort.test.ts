import { describe, expect, it } from "vitest";
import {
  createCloudMachineCredentialHandles,
  type CloudMachineHttpsFetch,
} from "./cloudMachineHttpsPort";

const REF = "a1000000-0000-4000-8000-000000000001";
const MISSING_REF = "a1000000-0000-4000-8000-000000000002";
const HOSTS = ["api.cloud.example", "*.vms.cloud.example"];

function harness(
  answer: (url: string, init: RequestInit) => Response | Promise<Response> = () =>
    new Response("{}"),
  options: { readonly timeoutMs?: number; readonly maxResponseBytes?: number } = {},
) {
  const secrets = new Map<string, string>([[REF, "cloud-secret-token"]]);
  const seen: Array<{
    readonly method: string | undefined;
    readonly url: string;
    readonly headers: Headers;
    readonly redirect: RequestRedirect | undefined;
  }> = [];
  let seq = 0;
  const handles = createCloudMachineCredentialHandles({
    store: {
      has: async (ref) => secrets.has(ref),
      resolve: async (ref) => {
        const value = secrets.get(ref);
        if (value === undefined) throw new Error("missing");
        return value;
      },
    },
    uuid: () => `handle-${++seq}`,
  });
  const fetch: CloudMachineHttpsFetch = async (url, init) => {
    seen.push({
      method: init.method,
      url,
      headers: new Headers(init.headers),
      redirect: init.redirect,
    });
    const signal = init.signal;
    return Promise.race([
      Promise.resolve(answer(url, init)),
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
    ]);
  };
  const port = handles.createPort({
    targetId: "vendor/cloud-a",
    hosts: () => HOSTS,
    fetch,
    ...options,
  });
  return { handles, port, seen, secrets };
}

describe("cloud machine HTTPS port", () => {
  it.each([
    "http://api.cloud.example/v1/vms",
    "https://api.cloud.example:8443/v1/vms",
    "https://user:pass@api.cloud.example/v1/vms",
    "https://elsewhere.example/v1/vms",
    "https://127.0.0.1/v1/vms",
  ])("refuses %s before reading any credential", async (url) => {
    const { handles, port, seen } = harness();
    const handle = await handles.issue({
      reference: REF,
      targetId: "vendor/cloud-a",
      act: "create",
    });
    if (handle === undefined) throw new Error("Expected a handle");
    await expect(
      port.request({
        method: "GET",
        url,
        credential: { handle, header: "Authorization", scheme: "Bearer" },
        maxResponseBytes: 1_024,
      }),
    ).resolves.toEqual({ status: "refused", reason: "host-not-declared" });
    expect(seen).toEqual([]);
  });

  it("attaches the secret only for an active handle issued to this target and refuses it once released", async () => {
    const { handles, port, seen } = harness();
    expect(
      await handles.issue({ reference: MISSING_REF, targetId: "vendor/cloud-a", act: "create" }),
    ).toBeUndefined();

    const otherTargetHandle = await handles.issue({
      reference: REF,
      targetId: "vendor/cloud-b",
      act: "create",
    });
    if (otherTargetHandle === undefined) throw new Error("Expected a handle for cloud-b");
    await expect(
      port.request({
        method: "POST",
        url: "https://api.cloud.example/v1/vms",
        body: "{}",
        credential: { handle: otherTargetHandle, header: "Authorization", scheme: "Bearer" },
        maxResponseBytes: 1_024,
      }),
    ).resolves.toEqual({ status: "refused", reason: "credential-not-permitted" });
    expect(seen).toEqual([]);

    const handle = await handles.issue({
      reference: REF,
      targetId: "vendor/cloud-a",
      act: "create",
    });
    if (handle === undefined) throw new Error("Expected a handle");
    await expect(
      port.request({
        method: "POST",
        url: "https://api.cloud.example/v1/vms",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "box" }),
        credential: { handle, header: "Authorization", scheme: "Bearer" },
        maxResponseBytes: 1_024,
      }),
    ).resolves.toMatchObject({ status: "answered", httpStatus: 200 });
    expect(seen[0]?.headers.get("authorization")).toBe("Bearer cloud-secret-token");
    expect(seen[0]?.redirect).toBe("manual");

    handles.release(handle);
    await expect(
      port.request({
        method: "GET",
        url: "https://api.cloud.example/v1/vms/1",
        credential: { handle, header: "Authorization", scheme: "Bearer" },
        maxResponseBytes: 1_024,
      }),
    ).resolves.toEqual({ status: "refused", reason: "credential-not-permitted" });
  });

  it("refuses host-owned headers, redirects, and responses past the bound", async () => {
    const { port, seen } = harness((url) =>
      url.includes("redirect")
        ? new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } })
        : new Response(new Uint8Array(2_048)),
    );
    await expect(
      port.request({
        method: "GET",
        url: "https://api.cloud.example/v1/vms",
        headers: { Cookie: "session=x" },
        maxResponseBytes: 1_024,
      }),
    ).resolves.toEqual({ status: "refused", reason: "request-invalid" });
    expect(seen).toEqual([]);

    await expect(
      port.request({
        method: "GET",
        url: "https://api.cloud.example/v1/redirect",
        maxResponseBytes: 1_024,
      }),
    ).resolves.toEqual({ status: "failed", reason: "redirected" });

    await expect(
      port.request({
        method: "GET",
        url: "https://api.cloud.example/v1/big",
        maxResponseBytes: 1_024,
      }),
    ).resolves.toEqual({ status: "failed", reason: "response-too-large" });
  });
});
