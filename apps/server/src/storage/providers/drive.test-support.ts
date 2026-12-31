import { randomUUID } from "node:crypto";
import { expect, onTestFinished, vi } from "vitest";

export function nativeReport() {
  const setup = {
    provider: "google-drive",
    clientId: "approved.apps.googleusercontent.com",
    write: true,
  } as const;
  const attemptId = randomUUID();
  const candidates = ["report"];
  const grant = {
    route: "personal",
    service: "drive",
    clientId: setup.clientId,
    offline: false,
    picker: true,
    permission: "read-write",
    account: "verified-user",
    generation: 1,
    connectionId: randomUUID(),
    candidates,
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  };
  const broker = "http://127.0.0.1:9999";
  const authorizationUrl = "https://accounts.google.com/o/oauth2/v2/auth?request=fixture";
  const bearer = "fixture-provider-bearer";
  const credentialBrokerToken = "fixture-broker-only";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (address: URL, init: RequestInit) => {
      expect(address.origin).toBe(broker);
      expect(new Headers(init.headers).get("x-octant-credential-broker-token")).toBe(
        credentialBrokerToken,
      );
      switch (address.pathname) {
        case "/v1/cloud-documents/start":
          return Response.json({ attemptId, authorizationUrl });
        case "/v1/cloud-documents/status":
          return Response.json({ status: "connected", grant, candidates });
        case "/v1/cloud-documents/receipt":
        case "/v1/cloud-documents/disconnect":
          return Response.json(true);
        case "/v1/cloud-documents/access":
          return Response.json({ ...grant, accessToken: bearer });
        default:
          throw new Error("Unexpected broker route");
      }
    }),
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  let revision = 1;
  let paragraph = "report";
  const transport = vi.fn(async (address: string, init: RequestInit) => {
    const url = new URL(address);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + bearer);
    switch (url.pathname) {
      case "/drive/v3/about":
        return Response.json({ user: { permissionId: grant.account } });
      case "/drive/v3/files/report":
        return Response.json({
          id: "report",
          name: ".2026-03: Q1/Q2 Report?",
          mimeType: "application/vnd.google-apps.document",
          version: String(revision),
          trashed: false,
          isAppAuthorized: true,
          capabilities: { canEdit: true, canModifyContent: true, canCopy: true },
        });
      case "/v1/documents/report":
        return Response.json({
          documentId: "report",
          revisionId: "r" + revision,
          body: {
            content: [
              {
                startIndex: 1,
                endIndex: 2 + paragraph.length,
                paragraph: { elements: [{ textRun: { content: paragraph + "\n" } }] },
              },
              {
                startIndex: 2 + paragraph.length,
                endIndex: 8 + paragraph.length,
                paragraph: { elements: [{ textRun: { content: "other\n" } }] },
              },
            ],
          },
        });
      case "/v1/documents/report:batchUpdate": {
        const text = revision === 1 ? "reviewed" : "report";
        expect(JSON.parse(String(init.body))).toEqual({
          writeControl: { requiredRevisionId: "r" + revision },
          requests: [
            { deleteContentRange: { range: { startIndex: 1, endIndex: 1 + paragraph.length } } },
            { insertText: { location: { index: 1 }, text } },
          ],
        });
        paragraph = text;
        revision++;
        return Response.json({
          documentId: "report",
          writeControl: { requiredRevisionId: "r" + revision },
        });
      }
      default:
        throw new Error("Unexpected request.");
    }
  });
  return {
    setup,
    transport,
    contents: () => paragraph,
    writes: () => revision - 1,
    broker: { credentialBrokerUrl: broker, credentialBrokerToken },
  };
}
