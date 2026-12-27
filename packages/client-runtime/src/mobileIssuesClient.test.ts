import type { IssueActionCommand } from "@octant/contracts/issue-actions";
import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  mobileGithubCatalogueReader,
  readMobileIssueActionContext,
  recordMobileRecentRepository,
  sendMobileIssueAction,
} from "./mobileIssuesClient";

type Send = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];

function transport(answer: (request: Send) => Promise<Response>) {
  const authenticatedFetch = vi.fn(answer);
  return {
    authenticatedFetch,
    transport: { hostId: "studio", authenticatedFetch } as unknown as MobileRemoteTransport,
  };
}

const issue = { forge: "github", owner: "acme", name: "octant", number: 412 } as const;
const comment = {
  ...issue,
  kind: "comment",
  requestId: "11111111-1111-4111-8111-111111111111",
  body: "Thanks",
} as unknown as IssueActionCommand;

describe("a phone's answers to an issue", () => {
  it("sends the exact command and returns what the computer did", async () => {
    const host = transport(async () => Response.json({ status: "done" }));
    await expect(sendMobileIssueAction(host.transport, comment)).resolves.toEqual({
      status: "answered",
      value: { status: "done" },
    });
    const sent = host.authenticatedFetch.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ method: "POST", path: "/api/issues/actions" });
    expect(JSON.parse(String(sent?.body))).toEqual(comment);
  });

  it("tells an older computer, a refused pairing and a lost answer apart", async () => {
    for (const [answer, status] of [
      [async () => new Response("missing", { status: 404 }), "needs-update"],
      [async () => new Response("no", { status: 403 }), "refused"],
      [async () => new Response("no", { status: 401 }), "refused"],
      [async () => new Response("busy", { status: 503 }), "no-answer"],
      [async () => Response.json({ status: "surprise" }), "no-answer"],
      [async () => Promise.reject(new Error("offline")), "no-answer"],
    ] as const) {
      const host = transport(answer);
      await expect(sendMobileIssueAction(host.transport, comment)).resolves.toEqual({ status });
      await expect(readMobileIssueActionContext(host.transport, issue)).resolves.toEqual({
        status,
      });
    }
  });

  it("sends nothing the contract does not know", () => {
    const host = transport(async () => Response.json({ status: "done" }));
    expect(() =>
      sendMobileIssueAction(host.transport, { ...comment, kind: "lock" } as never),
    ).toThrow();
    expect(host.authenticatedFetch).not.toHaveBeenCalled();
  });

  it("reads the catalogue for the merged list, and throws where the computer gives no page", async () => {
    const page = {
      kind: "unavailable",
      capability: "issues-read",
      reason: "unauthorized",
    };
    await expect(
      mobileGithubCatalogueReader(
        transport(async () => Response.json(page)).transport,
      ).readCatalogue({ kind: "assigned-work" }),
    ).resolves.toEqual(page);
    await expect(
      mobileGithubCatalogueReader(
        transport(async () => new Response("no", { status: 403 })).transport,
      ).readCatalogue({ kind: "assigned-work" }),
    ).rejects.toThrow();
  });

  it("records a chosen repository, and shrugs when the computer does not answer", async () => {
    const host = transport(async () => Promise.reject(new Error("offline")));
    await expect(recordMobileRecentRepository(host.transport, "R_kgDOG8x1Aa")).resolves.toBe(
      undefined,
    );
    const sent = host.authenticatedFetch.mock.calls[0]?.[0];
    expect(sent?.path).toBe("/api/github/catalogue/recents");
    expect(JSON.parse(String(sent?.body))).toEqual({
      kind: "record-recent-repository",
      nodeId: "R_kgDOG8x1Aa",
    });
  });
});
