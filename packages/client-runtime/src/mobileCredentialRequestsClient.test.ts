import { describe, expect, it, vi } from "vitest";
import { decodeCommandCredentialCommand } from "@octant/contracts/command-credentials";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  answerMobileCredentialRequest,
  executeMobileCommandCredential,
  listMobileCredentialRequests,
  readMobileCommandCredentials,
} from "./mobileCredentialRequestsClient";
import { createPairedCredentialRequestsClient } from "./pairedCredentialRequestsClient";

const card = {
  id: "00000000-0000-4000-8000-000000000011",
  threadId: "00000000-0000-4000-8000-000000000012",
  label: "Linear API key",
  reason: "Verify Linear access",
  consumer: "Linear",
  destination: "https://api.linear.app",
  actionLabel: "Check access",
  state: "pending" as const,
};

const binding = {
  kind: "command-credential-binding" as const,
  bindingId: "00000000-0000-4000-8000-000000000021",
  revision: 1,
  definition: {
    label: "Deploy check",
    projectId: "00000000-0000-4000-8000-000000000022",
    executable: "/usr/bin/client",
    args: ["status"],
    directory: "",
    accountId: "a".repeat(26),
    environment: [
      {
        name: "API_TOKEN",
        vaultId: "v".repeat(26),
        itemId: "i".repeat(26),
        fieldId: "credential",
      },
    ],
    timeoutMs: 1000,
  },
  executableDigest: "a".repeat(64),
  credentialExecutable: "/usr/local/bin/op",
  credentialExecutableDigest: "b".repeat(64),
  credentialVersion: "2.33.0",
};

describe("paired and mobile credential request clients", () => {
  it("lists and answers one-use credential cards over a paired browser port without a window capability header", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ status: "accepted" });
      return Response.json({ requests: [card] });
    });
    const client = createPairedCredentialRequestsClient({
      baseUrl: "http://127.0.0.1",
      fetch,
    });

    await expect(client.read(card.threadId)).resolves.toEqual({ requests: [card] });
    expect(fetch).toHaveBeenCalledWith(
      `http://127.0.0.1/api/credential-requests?threadId=${card.threadId}`,
      expect.objectContaining({ method: "GET", cache: "no-store", redirect: "error" }),
    );
    const firstHeaders = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(firstHeaders.has("x-octant-window-capability")).toBe(false);

    await expect(
      client.answer({ id: card.id, action: "allow", secret: "one-use-token" }),
    ).resolves.toBe(true);
    expect(fetch).toHaveBeenLastCalledWith(
      "http://127.0.0.1/api/credential-requests",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
    );
  });

  it("lists and answers one-use credential cards and saved-command runs over mobile authenticatedFetch", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.path === "/api/credential-requests" && req.method === "GET") {
        return Response.json({ requests: [card] });
      }
      if (req.path === "/api/credential-requests" && req.method === "POST") {
        return Response.json({ status: "accepted" });
      }
      if (req.path === "/api/secret-stores/command-bindings" && req.method === "GET") {
        return Response.json({
          kind: "command-credential-view",
          bindings: [binding],
          requests: [],
          receipts: [],
        });
      }
      return Response.json({
        kind: "command-credential-receipt",
        requestId: "00000000-0000-4000-8000-000000000031",
        status: "exited",
        effect: "completed",
        exitCode: 0,
        output: "",
        truncated: false,
      });
    });
    const transport: MobileRemoteTransport = { hostId: "h1", authenticatedFetch };

    await expect(
      listMobileCredentialRequests({ transport, threadId: card.threadId }),
    ).resolves.toEqual([card]);
    await expect(
      answerMobileCredentialRequest({
        transport,
        answer: { id: card.id, action: "decline" },
      }),
    ).resolves.toBe(true);

    const view = await readMobileCommandCredentials({
      transport,
      projectId: binding.definition.projectId,
      threadId: card.threadId,
    });
    expect(view).toMatchObject({ kind: "command-credential-view", bindings: [binding] });

    const approveCommand = decodeCommandCredentialCommand({
      kind: "approve",
      requestId: "00000000-0000-4000-8000-000000000031",
    });
    if (approveCommand.kind !== "approve") throw new Error("Expected approve command");
    const receipt = await executeMobileCommandCredential({
      transport,
      command: approveCommand,
    });
    expect(receipt).toMatchObject({
      kind: "command-credential-receipt",
      status: "exited",
      effect: "completed",
    });
  });

  it("returns false for 4xx credential replies and throws on malformed excess fields", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.method === "POST") return Response.json({ status: "refused" }, { status: 403 });
      return Response.json({ requests: [{ ...card, leaked: "nope" }] });
    });
    const transport: MobileRemoteTransport = { hostId: "h1", authenticatedFetch };

    await expect(
      answerMobileCredentialRequest({
        transport,
        answer: { id: card.id, action: "decline" },
      }),
    ).resolves.toBe(false);
    await expect(
      listMobileCredentialRequests({ transport, threadId: card.threadId }),
    ).rejects.toThrow();
  });
});
