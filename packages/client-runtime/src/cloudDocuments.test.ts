import { describe, expect, it, vi } from "vitest";
import { decodeCloudDocumentRequest } from "@octant/contracts/cloud-documents";
import { createCloudDocumentClient, createCloudDocumentSetupClient } from "./cloudDocuments";

const context = decodeCloudDocumentRequest({
  context: {
    mode: "work",
    projectId: "644a026b-249c-4b99-b7dc-acb6ffce750d",
    threadId: "aa206546-8fbb-4624-81eb-e87fdeed6710",
  },
  command: { kind: "roots" },
}).context;
const attemptId = "e61933a5-595a-4c08-be42-2bceaabaecb1";
function fixture(reply: () => Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(reply);
  const onChange = vi.fn();
  const onAccessLost = vi.fn();
  const options = {
    baseUrl: "http://127.0.0.1:4762",
    windowCapability: "window-7",
    context,
    fetch,
    onAccessLost,
  };
  return {
    fetch,
    onAccessLost,
    client: createCloudDocumentClient(options),
    onChange,
    setup: createCloudDocumentSetupClient({ ...options, onChange }),
  };
}

describe("the document host client", () => {
  it("asks about a copy receipt when reopening an unsupported file without retrying the write", async () => {
    const opened = {
      outcome: "opened",
      content: { kind: "bytes", base64: "AQ==" },
      revision: "d51907ff-9ef7-47e3-88f7-b362286bf81b",
      pendingOperationId: attemptId,
      canCopy: false,
      canSave: false,
    };
    const { client, fetch } = fixture(async () => Response.json(opened));
    const input = { opaqueRef: "current", checkCopyId: attemptId };
    expect(await client.open(input)).toEqual(opened);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4762/api/cloud-documents",
      expect.objectContaining({
        body: JSON.stringify({ context, command: { ...input, kind: "open" } }),
      }),
    );
  });

  it.each([
    [{ outcome: "refused" }, { outcome: "refused" }],
    [
      { outcome: "write-refused", operation: "copy" },
      { outcome: "write-refused", operation: "copy" },
    ],
    [{ outcome: "write-refused" }, { outcome: "unconfirmed" }],
  ] as const)(
    "keeps the result of a status check distinct from a write refusal for %j",
    async (answer, expected) => {
      const { client, fetch, onAccessLost } = fixture(async () => Response.json(answer));
      expect(await client.reconcile({ operationId: attemptId, opaqueRef: "current" })).toEqual(
        expected,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(onAccessLost).toHaveBeenCalledTimes(expected.outcome === "unconfirmed" ? 0 : 1);
    },
  );

  it("sends a scoped edit only once and preserves uncertainty on a lost response", async () => {
    const { client, fetch } = fixture(async () => {
      throw new Error("offline");
    });
    const save = {
      operationId: attemptId,
      opaqueRef: "current",
      revision: "d51907ff-9ef7-47e3-88f7-b362286bf81b",
      edit: { kind: "paragraph", text: "New", anchor: "1" },
    } as const;
    expect(await client.save(save)).toEqual({ outcome: "unconfirmed" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:4762/api/cloud-documents",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        headers: expect.objectContaining({ "x-octant-window-capability": "window-7" }),
        body: JSON.stringify({ context, command: { ...save, kind: "save" } }),
      }),
    );
  });
  it.each([
    { outcome: "confirmed", disconnected: true },
    { outcome: "failed cleanup", disconnected: false },
    { outcome: "lost reply", disconnected: undefined },
  ])("refreshes access once after disconnect ($outcome)", async ({ disconnected }) => {
    const { setup, fetch, onChange } = fixture(async () => {
      if (disconnected === undefined) throw new Error("offline");
      return Response.json({ disconnected });
    });
    expect(await setup.disconnect("56bc0918-009a-4458-843c-4f724da0a3ed")).toBe(
      disconnected === true,
    );
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects a substituted consent origin and drops unknown fields in an answer", async () => {
    const { setup } = fixture(async () =>
      Response.json({
        attemptId,
        authorizationUrl: "https://login.microsoftonline.com.example.net/",
      }),
    );
    expect(
      await setup.start({
        clientId: "public-client",
        route: "personal",
        service: "drive",
        picker: true,
        offline: false,
        permission: "read-write",
      }),
    ).toBeUndefined();
    expect(
      await fixture(async () =>
        Response.json({ status: "connected", credential: "hidden" }),
      ).setup.status(attemptId),
    ).toEqual({ status: "connected" });
  });
});

it("rechecks account access when a write may have been dispatched before revocation", async () => {
  const onAccessLost = vi.fn();
  const { fetch } = fixture(async () => Response.json({ outcome: "unconfirmed" }));
  const client = createCloudDocumentClient({
    baseUrl: "http://127.0.0.1:4762",
    context,
    fetch,
    windowCapability: "window-7",
    onAccessLost,
  });
  expect(
    await client.save({
      operationId: attemptId,
      opaqueRef: "item",
      revision: "d51907ff-9ef7-47e3-88f7-b362286bf81b",
      edit: { kind: "paragraph", text: "New", anchor: "1" },
    }),
  ).toEqual({ outcome: "unconfirmed" });
  expect(onAccessLost).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("clears a retired selection once without recursively refreshing a refused account list", async () => {
  const onAccessLost = vi.fn();
  const { fetch } = fixture(async () => Response.json({ outcome: "refused" }, { status: 403 }));
  const client = createCloudDocumentClient({
    baseUrl: "http://127.0.0.1:4762",
    context,
    fetch,
    windowCapability: "window-7",
    onAccessLost,
  });
  await client.open({ opaqueRef: "item" });
  await client.roots();
  await client.open({ opaqueRef: "item" }, AbortSignal.abort());
  expect(onAccessLost).toHaveBeenCalledTimes(1);
});
