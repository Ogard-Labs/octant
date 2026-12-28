import { THREAD_ROUTE, THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  THREAD_VISITOR_LINK_SHARE_PATH,
  THREAD_VISITOR_LINK_STOP_PATH,
  THREAD_VISITOR_LINKS_PATH,
} from "@octant/contracts/thread-visitor-links";
import type { SampleClock } from "./sampleClock";

type MockRequest = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];

/** A reserved address, so a copied sample link opens nothing anywhere. */
const SAMPLE_ENTRANCE = "https://visit.octant.invalid";
const CANVAS_ID = "88000000-0000-4000-8000-000000000001";
const VERSION_ID = "88000000-0000-4000-8000-000000000002";
const ACTOR_ID = "88000000-0000-4000-8000-000000000003";

/**
 * The sample computer's side of sharing a thread: visitor links kept in memory,
 * and the private copy Share as link makes. The sample sets no destination for
 * public links, so its Canvas says they are not configured.
 */
export function createMockThreadSharing(input: {
  readonly clock: SampleClock;
  readonly provider: { readonly id: string; readonly model: string };
}): (request: MockRequest) => unknown {
  const { clock, provider } = input;
  const links: Array<{
    readonly mode: string;
    readonly threadId: string;
    readonly linkId: string;
    readonly expiresAt: number;
  }> = [];
  let made = 0;
  let copy: { readonly mode: string; readonly threadId: string } | undefined;

  const card = (thread: { readonly mode: string; readonly threadId: string }) => {
    const authority = {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    };
    const shared = {
      schemaVersion: 1,
      canvasId: CANVAS_ID,
      versionId: VERSION_ID,
      originThreadId: thread.threadId,
      scope: {
        hostId: "local",
        mode: THREAD_ROUTE.text,
        workspace: { kind: THREAD_WORKSPACE.text, projectId: null },
      },
      title: "Thread copy",
      createdAt: clock.stamp(),
    };
    return {
      kind: "accepted",
      receipt: {
        ...shared,
        kind: "canvas-create-receipt",
        receiptId: "88000000-0000-4000-8000-000000000004",
        requestId: "88000000-0000-4000-8000-000000000005",
        intent: "blank",
        effectiveAuthority: authority,
        outcome: "ready",
      },
      card: {
        ...shared,
        kind: "canvas-reference-card",
        cardId: "88000000-0000-4000-8000-000000000006",
        status: "ready",
        authority,
        actorId: ACTOR_ID,
        providerInstanceId: provider.id,
        modelId: provider.model,
        actionCount: 0,
      },
    };
  };

  return (request) => {
    const [path, inline] = request.path.split("?");
    const query = new URLSearchParams(request.query ?? inline ?? "");
    const body = () => JSON.parse(String(request.body ?? "{}")) as Record<string, string & number>;
    if (request.method === "GET" && path === THREAD_VISITOR_LINKS_PATH)
      return {
        setup: "ready",
        published: true,
        links: links
          .filter(
            (link) => link.mode === query.get("mode") && link.threadId === query.get("threadId"),
          )
          .map(({ linkId, expiresAt }) => ({ linkId, expiresAt, scope: "read", opened: false })),
      };
    if (request.method === "POST" && path === THREAD_VISITOR_LINK_SHARE_PATH) {
      const { mode, threadId, lifetimeMs } = body();
      made += 1;
      const link = {
        mode: String(mode),
        threadId: String(threadId),
        linkId: `sample${String(made).padStart(16, "0")}`,
        expiresAt: Date.parse(clock.stamp()) + Number(lifetimeMs),
      };
      links.push(link);
      return {
        status: "shared",
        linkId: link.linkId,
        url: `${SAMPLE_ENTRANCE}/v/${link.linkId}#sample-secret-that-opens-nothing`,
        expiresAt: link.expiresAt,
        published: true,
      };
    }
    if (request.method === "POST" && path === THREAD_VISITOR_LINK_STOP_PATH) {
      const { linkId } = body();
      const at = links.findIndex((link) => link.linkId === linkId);
      if (at === -1) return { status: "refused", kind: "unknown-link" };
      links.splice(at, 1);
      return { status: "stopped" };
    }
    if (request.method === "POST" && path === "/api/threads/share-snapshot") {
      const { mode, threadId } = body();
      copy = { mode: String(mode), threadId: String(threadId) };
      return card(copy);
    }
    if (copy === undefined || request.method !== "GET" || query.get("canvasId") !== CANVAS_ID)
      return undefined;
    if (path === "/api/canvas/get")
      return {
        kind: "ready",
        version: {
          schemaVersion: 1,
          canvasId: CANVAS_ID,
          versionId: VERSION_ID,
          sequence: 1,
          createdBy: { kind: "local-user", actorId: ACTOR_ID },
          createdAt: clock.now,
          definition: {
            schemaVersion: 20,
            title: "Thread copy",
            provenance: {
              hostId: "local",
              mode: THREAD_ROUTE.text,
              projectId: null,
              threadId: copy.threadId,
              actor: { kind: "local-user", actorId: ACTOR_ID },
              providerInstanceId: provider.id,
              modelId: provider.model,
              createdAt: clock.now,
            },
            sourceManifest: [],
            blocks: [
              {
                schemaVersion: 1,
                blockId: "thread-1",
                kind: "rich-text",
                text: "You\nWhat is left before we can ship?\n\nAssistant\nThe release notes, and one last pass over the pairing screen.",
              },
            ],
          },
        },
      };
    if (path === "/api/canvas/public-shares")
      return {
        schemaVersion: 1,
        kind: "canvas-public-share-list",
        canvasId: CANVAS_ID,
        enabled: false,
        serviceUrl: "",
        shares: [],
      };
    return undefined;
  };
}
