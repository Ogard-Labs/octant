import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MOBILE_ATTACHMENT_MAX_BYTES,
  RESTRICTED_REMOTE_SESSION,
  type MobileInboxRow,
  type MobileModelOption,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  composerTextReplaced,
  forgetTypedComposerText,
  noteTypedComposerText,
  typedClaimFor,
} from "@octant/client-runtime/typed-composer-text";
import { OutboxStore } from "../outbox/outboxStore";
import { pendingAttachmentsReducer } from "../inbox/thread/pendingAttachments";
import { MOBILE_COPY } from "../copy";
import {
  combineComposerWithSharedText,
  evaluateShareHosts,
  listShareDestinations,
  mapShareForDestination,
  reconcileSelectedShareHost,
} from "./shareDestinations";
import { prepareShareForThread, sendSharedNewThread } from "./sendSharedNewThread";
import { newShareDelivery, type ShareDelivery } from "./shareDrafts";
import { SHARE_REFUSAL_MESSAGES, type ValidatedStagedShare } from "./shareValidation";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

const HOST_READY = { hostId: "host-ready", label: "Studio Mac" };
const HOST_STALE = { hostId: "host-stale", label: "Old Laptop" };
const HOST_WATCHING = { hostId: "host-watch", label: "Workstation" };

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\nbody");

const FOLDERLESS_ROW: MobileInboxRow = {
  hostId: HOST_READY.hostId,
  mode: "chat",
  threadId: "00000000-0000-4000-8000-000000000010",
  title: "Weekly notes",
  status: "active",
  freshness: "2026-11-28T11:00:00.000Z",
  version: 2,
  providerInstanceId: "p1",
};

const FOLDER_ROW: MobileInboxRow = {
  hostId: HOST_READY.hostId,
  mode: "work",
  threadId: "00000000-0000-4000-8000-000000000020",
  title: "Q4 budget review",
  status: "active",
  freshness: "2026-11-28T10:30:00.000Z",
  version: 1,
  projectId: "proj-1",
  providerInstanceId: "p1",
};

const CHECKOUT_ROW: MobileInboxRow = {
  hostId: HOST_READY.hostId,
  mode: "code",
  threadId: "00000000-0000-4000-8000-000000000030",
  title: "Fix upload retry",
  status: "active",
  freshness: "2026-11-28T10:00:00.000Z",
  version: 3,
  projectId: "proj-2",
  providerInstanceId: "p1",
};

function makeShare(overrides: Partial<ValidatedStagedShare> = {}): ValidatedStagedShare {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: "2026-11-28T11:55:00.000Z",
    textParts: ["https://octant.sh/docs"],
    attachments: [
      { kind: "image", displayName: "photo.png", mediaType: "image/png", bytes: PNG_BYTES },
    ],
    ...overrides,
  };
}

function makeTransport(
  hostId: string,
  handler: (input: {
    readonly method: string;
    readonly path: string;
    readonly body?: string | Uint8Array | undefined;
    readonly contentType?: string | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
  }) => Promise<Response> | Response,
): MobileRemoteTransport {
  return {
    hostId,
    authenticatedFetch: async (request) => handler(request),
  };
}

function answerQueue(path: string, threadId: string, body?: Record<string, unknown>) {
  const snapshot = { scope: { mode: "chat", threadId }, version: 1, paused: false, items: [] };
  if (path === "/api/thread-message-queue") {
    return Response.json({ status: "ready", snapshot });
  }
  if (path === "/api/thread-message-queue/commands") {
    return Response.json({
      status: "applied",
      requestId: body?.requestId,
      snapshot: { ...snapshot, version: 2 },
    });
  }
  return undefined;
}

afterEach(() => {
  forgetTypedComposerText();
});

describe("Send to… destination list, host eligibility, and mapping", () => {
  it("lists all paired computers and disables stale, unreachable, and restricted ones with a reason", () => {
    const dummyTransport = makeTransport(HOST_READY.hostId, () => new Response("{}"));
    const options = evaluateShareHosts({
      hosts: [HOST_READY, HOST_STALE, HOST_WATCHING],
      health: [
        { hostId: HOST_READY.hostId, label: HOST_READY.label, origin: "https://a", kind: "ready" },
        { hostId: HOST_STALE.hostId, label: HOST_STALE.label, origin: "https://b", kind: "stale" },
        {
          hostId: HOST_WATCHING.hostId,
          label: HOST_WATCHING.label,
          origin: "https://c",
          kind: "ready",
        },
      ],
      transportForHost: (hostId) => (hostId === HOST_STALE.hostId ? undefined : dummyTransport),
      standingForHost: (hostId) =>
        hostId === HOST_WATCHING.hostId
          ? { actsAsHostPerson: false, accessLevel: "read-only" }
          : { actsAsHostPerson: true },
    });

    expect(options).toEqual([
      { hostId: HOST_READY.hostId, label: HOST_READY.label, enabled: true },
      {
        hostId: HOST_STALE.hostId,
        label: HOST_STALE.label,
        enabled: false,
        disabledReason: MOBILE_COPY.shareComputerStale,
      },
      {
        hostId: HOST_WATCHING.hostId,
        label: HOST_WATCHING.label,
        enabled: false,
        disabledReason: MOBILE_COPY.shareComputerRestricted,
      },
    ]);
  });

  it("hides Tools off destinations and refuses an existing selection before upload", async () => {
    const row = { ...FOLDERLESS_ROW, toolsOff: true } as const;
    const destinations = listShareDestinations({ hostId: row.hostId, rows: [row], query: "" });
    expect(destinations.some((destination) => destination.kind === "thread")).toBe(false);
    const authenticatedFetch = vi.fn();
    const prepared = await prepareShareForThread({
      hostLabel: HOST_READY.label,
      health: { ...HOST_READY, origin: "https://a", kind: "ready" },
      transport: { hostId: row.hostId, authenticatedFetch },
      standing: { actsAsHostPerson: true },
      row,
      attachments: makeShare().attachments,
    });
    expect(prepared).toEqual({ status: "refused", message: MOBILE_COPY.toolsOffReadOnly });
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("offers New thread, loaded threads, and bots in one union and searches across all loaded titles", () => {
    const bots = [
      { hostId: HOST_READY.hostId, botId: "bot-1", title: "Release helper", subtitle: "Ops bot" },
    ];
    const all = listShareDestinations({
      hostId: HOST_READY.hostId,
      rows: [FOLDERLESS_ROW, FOLDER_ROW, CHECKOUT_ROW],
      bots,
      projectName: (row) => (row.projectId === "proj-1" ? "Finance" : undefined),
      query: "",
    });
    expect(all.map((item) => item.kind)).toEqual([
      "new-thread",
      "thread",
      "thread",
      "thread",
      "bot",
    ]);

    expect(
      listShareDestinations({
        hostId: HOST_READY.hostId,
        rows: [FOLDERLESS_ROW, FOLDER_ROW, CHECKOUT_ROW],
        bots,
        projectName: (row) => (row.projectId === "proj-1" ? "Finance" : undefined),
        query: "release",
      }).map((item) => item.kind),
    ).toEqual(["bot"]);

    expect(
      listShareDestinations({
        hostId: HOST_READY.hostId,
        rows: [FOLDERLESS_ROW, FOLDER_ROW, CHECKOUT_ROW],
        bots,
        projectName: (row) => (row.projectId === "proj-1" ? "Finance" : undefined),
        query: "finance",
      }).map((item) => (item.kind === "thread" ? item.threadId : "")),
    ).toEqual([FOLDER_ROW.threadId]);
  });

  it("refuses uncleanable images, oversized files, over-limit counts per mode, and models that do not take images", () => {
    const uncleanable = mapShareForDestination({
      share: makeShare({
        refusal: { reason: "uncleanable-image", message: SHARE_REFUSAL_MESSAGES.uncleanableImage },
      }),
      mode: "chat",
    });
    expect(uncleanable).toEqual({
      status: "refused",
      reason: SHARE_REFUSAL_MESSAGES.uncleanableImage,
    });

    const tooLarge = mapShareForDestination({
      share: makeShare({
        attachments: [
          {
            kind: "file",
            displayName: "big.pdf",
            mediaType: "application/pdf",
            bytes: new Uint8Array(MOBILE_ATTACHMENT_MAX_BYTES + 1),
          },
        ],
      }),
      mode: "chat",
    });
    expect(tooLarge).toEqual({ status: "refused", reason: SHARE_REFUSAL_MESSAGES.tooLarge });

    const files = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        kind: "file" as const,
        displayName: `f-${i}.pdf`,
        mediaType: "application/pdf",
        bytes: PDF_BYTES,
      }));
    // Every mode takes a message's twenty attachments, and refuses one more.
    for (const mode of ["chat", "work", "code"] as const) {
      expect(
        mapShareForDestination({ share: makeShare({ attachments: files(20) }), mode }).status,
      ).toBe("ready");
      expect(
        mapShareForDestination({ share: makeShare({ attachments: files(21) }), mode }),
      ).toEqual({ status: "refused", reason: MOBILE_COPY.attachLimit(20) });
    }

    const textOnlyModel: MobileModelOption = {
      id: "p1:text-only",
      providerInstanceId: "p1",
      modelId: "text-only",
      label: "Text only",
      detail: "Local",
      attachmentModalities: [],
    };
    expect(
      mapShareForDestination({
        share: makeShare(),
        mode: "chat",
        model: textOnlyModel,
      }),
    ).toEqual({
      status: "refused",
      reason: MOBILE_COPY.shareModelNoImages,
    });
  });
});

describe("Send to… execution, composer handoff, and stale computer refusal", () => {
  it("keeps an oversized edit changeable without starting delivery or opening an empty thread", async () => {
    const fetch = vi.fn(async () => new Response("{}"));
    const remember = vi.fn(async () => undefined);
    const cleanup = vi.fn(async () => undefined);
    const result = await sendSharedNewThread({
      hostId: HOST_READY.hostId,
      hostLabel: HOST_READY.label,
      health: {
        hostId: HOST_READY.hostId,
        label: HOST_READY.label,
        origin: "https://a",
        kind: "ready",
      },
      transport: makeTransport(HOST_READY.hostId, fetch),
      standing: { actsAsHostPerson: true },
      delivery: newShareDelivery(0),
      remember,
      stillWanted: () => true,
      prompt: "x".repeat(200_001),
      attachments: [],
      onCleanupStaged: cleanup,
    });
    expect(result).toEqual({
      status: "refused",
      message: expect.stringMatching(/Shorten your message/),
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(remember).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("a stale computer shows a refusal, sends nothing, keeps staged items, and leaves the outbox empty", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}"));
    const cleanupSpy = vi.fn(async () => undefined);
    const outbox = new OutboxStore({
      now: () => new Date("2026-11-28T12:00:00.000Z"),
      reasons: { tooOld: "old", otherComputer: "other", pairedAgain: "again" },
      load: async () => null,
      keep: async () => undefined,
      send: async () => ({ status: "unreachable" }),
    });

    const transport = makeTransport(HOST_STALE.hostId, fetchSpy);
    const result = await sendSharedNewThread({
      hostId: HOST_STALE.hostId,
      delivery: newShareDelivery(0),
      remember: async () => undefined,
      stillWanted: () => true,
      hostLabel: HOST_STALE.label,
      health: {
        hostId: HOST_STALE.hostId,
        label: HOST_STALE.label,
        origin: "https://b",
        kind: "stale",
      },
      transport,
      standing: { actsAsHostPerson: true },
      prompt: "Shared link",
      attachments: [],
      onCleanupStaged: cleanupSpy,
    });

    expect(result).toEqual({
      status: "refused",
      message: MOBILE_COPY.shareComputerStale,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(cleanupSpy).not.toHaveBeenCalled();
    expect(outbox.read().outbox.messages).toEqual([]);

    const restricted = await prepareShareForThread({
      hostLabel: HOST_WATCHING.label,
      health: {
        hostId: HOST_WATCHING.hostId,
        label: HOST_WATCHING.label,
        origin: "https://c",
        kind: "ready",
      },
      transport,
      standing: RESTRICTED_REMOTE_SESSION,
      row: { ...FOLDERLESS_ROW, hostId: HOST_WATCHING.hostId },
      attachments: makeShare().attachments,
    });
    expect(restricted.status).toBe("refused");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("New thread creates its thread on Send, uploads through /api/chat/attachments, sends without typedByPerson, and deletes staged items", async () => {
    const calls: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    const threadId = "00000000-0000-4000-8000-000000000099";
    const attachmentId = "00000000-0000-4000-8000-000000000199";
    const threadPayload = {
      id: threadId,
      title: "https://octant.sh/docs",
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-28T12:00:01.000Z",
      version: 1,
      lifecycle: "active",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "m1",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be clear.",
    };

    const transport = makeTransport(HOST_READY.hostId, (request) => {
      const parsedBody =
        typeof request.body === "string"
          ? (JSON.parse(request.body) as Record<string, unknown>)
          : undefined;
      calls.push({ method: request.method, path: request.path, body: parsedBody });
      if (calls.length === 1) return new Response(null, { status: 404 });
      const queue = answerQueue(request.path, threadId, parsedBody);
      if (queue !== undefined) return queue;
      if (
        request.path === "/api/chat/commands" &&
        parsedBody?.kind === WIRE_THREAD_COMMAND.text.create
      ) {
        return new Response(JSON.stringify({ kind: "thread-created", thread: threadPayload }));
      }
      if (request.path === "/api/chat/attachments") {
        return new Response(
          JSON.stringify({
            id: attachmentId,
            threadId,
            displayName: "photo.png",
            mediaType: "image/png",
            byteLength: PNG_BYTES.byteLength,
            digest: "a".repeat(64),
            status: "pending",
            createdAt: "2026-11-28T12:00:00.000Z",
          }),
        );
      }
      if (request.path.startsWith("/api/chat/threads/")) {
        return new Response(
          JSON.stringify({
            thread: { ...threadPayload, version: 2 },
            turns: [],
            contents: [],
            attachments: [],
            citations: [],
            workItems: [],
            workListVersion: 0,
            followUpVersion: 0,
            lastSequence: 2,
          }),
        );
      }
      return new Response("unexpected", { status: 404 });
    });

    const cleanupSpy = vi.fn(async () => undefined);
    const scope = "mobile-share-new-thread";
    // Shared text placed into composer without user typing must never claim typedByPerson.
    composerTextReplaced(scope, "https://octant.sh/docs");
    const claim = typedClaimFor(scope, "https://octant.sh/docs");
    expect(claim).toEqual({});

    const delivery = { ...newShareDelivery(0), threadId, attachmentIds: [attachmentId] };
    const outcome = await sendSharedNewThread({
      delivery,
      remember: async () => undefined,
      stillWanted: () => true,
      hostId: HOST_READY.hostId,
      hostLabel: HOST_READY.label,
      health: {
        hostId: HOST_READY.hostId,
        label: HOST_READY.label,
        origin: "https://a",
        kind: "ready",
      },
      transport,
      standing: { actsAsHostPerson: true },
      prompt: "https://octant.sh/docs",
      ...claim,
      attachments: makeShare().attachments,
      onCleanupStaged: cleanupSpy,
    });

    expect(outcome.status).toBe("sent");
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `GET /api/chat/threads/${threadId}`,
      "POST /api/chat/commands",
      "POST /api/chat/attachments",
      "GET /api/thread-message-queue",
      "POST /api/thread-message-queue/commands",
      `GET /api/chat/threads/${threadId}`,
    ]);
    expect(calls[4]?.body).toEqual(
      expect.objectContaining({
        kind: "enqueue",
        messageId: delivery.messageId,
        payload: { mode: "chat", prompt: "https://octant.sh/docs", attachmentIds: [attachmentId] },
      }),
    );
    expect(cleanupSpy).toHaveBeenCalledTimes(1);

    // If the person edits the text themselves, the composer's normal typing rule applies.
    noteTypedComposerText(scope, "Please summarize https://octant.sh/docs");
    expect(typedClaimFor(scope, "Please summarize https://octant.sh/docs")).toEqual({
      typedByPerson: true,
    });
  });

  it("populates an existing folder or checkout thread composer through its existing attachment route without auto-sending", async () => {
    const paths: string[] = [];
    const transport = makeTransport(HOST_READY.hostId, (request) => {
      paths.push(`${request.method} ${request.path}`);
      if (request.path === "/api/work/attachments") {
        return new Response(
          JSON.stringify({
            attachmentId: "00000000-0000-4000-8000-000000000201",
            displayName: "photo.png",
            mediaType: "image/png",
            byteLength: PNG_BYTES.byteLength,
            digest: "b".repeat(64),
          }),
        );
      }
      if (request.path === "/api/code/attachments") {
        return new Response("unsupported", { status: 415 });
      }
      return new Response("unexpected", { status: 404 });
    });

    const folderPrepared = await prepareShareForThread({
      hostLabel: HOST_READY.label,
      health: {
        hostId: HOST_READY.hostId,
        label: HOST_READY.label,
        origin: "https://a",
        kind: "ready",
      },
      transport,
      standing: { actsAsHostPerson: true },
      row: FOLDER_ROW,
      attachments: makeShare().attachments,
    });
    expect(folderPrepared).toEqual({
      status: "ready",
      uploaded: [{ id: "00000000-0000-4000-8000-000000000201", displayName: "photo.png" }],
    });
    // Only the attachment upload ran — no turn command was sent automatically.
    expect(paths).toEqual(["PUT /api/work/attachments"]);

    const pending = pendingAttachmentsReducer([], {
      type: "staged",
      attachments: folderPrepared.status === "ready" ? folderPrepared.uploaded : [],
    });
    expect(pending).toEqual([
      { id: "00000000-0000-4000-8000-000000000201", displayName: "photo.png" },
    ]);
    expect(combineComposerWithSharedText("Existing draft", "https://octant.sh/docs")).toBe(
      "Existing draft\n\nhttps://octant.sh/docs",
    );

    // An older host refusing a file with 415 returns a refusal so items stay for Retry or Discard.
    const olderHostRefused = await prepareShareForThread({
      hostLabel: HOST_READY.label,
      health: {
        hostId: HOST_READY.hostId,
        label: HOST_READY.label,
        origin: "https://a",
        kind: "ready",
      },
      transport,
      standing: { actsAsHostPerson: true },
      row: CHECKOUT_ROW,
      attachments: makeShare().attachments,
    });
    expect(olderHostRefused.status).toBe("refused");
  });

  it("reuses one reservation when creation, file upload, and acceptance are interrupted", async () => {
    const first = newShareDelivery(1);
    let kept: ShareDelivery = first;
    const cleaned = vi.fn(async () => undefined);
    let creations = 0;
    const uploads: Array<string | undefined> = [];
    const enqueues: string[] = [];
    let connected = true;
    let acknowledged = false;
    const transport = makeTransport(HOST_READY.hostId, (request) => {
      if (request.path.startsWith("/api/chat/threads/")) {
        return new Response("{}", { status: creations ? 200 : 404 });
      }
      if (request.path === "/api/chat/commands") {
        creations++;
        throw new Error("Created, but the reply was lost");
      }
      if (request.path === "/api/chat/attachments") {
        uploads.push(request.headers?.["x-octant-chat-attachment-id"]);
        if (uploads.length === 1) throw new Error("File upload interrupted");
        if (uploads.length === 2) connected = false;
        return new Response(null, { status: 409 });
      }
      const body = JSON.parse(String(request.body ?? "{}"));
      if (request.path === "/api/thread-message-queue/commands") {
        enqueues.push(body.messageId);
        if (!acknowledged) throw new Error("Accepted, but the reply was lost");
      }
      return answerQueue(request.path, first.threadId, body) ?? new Response(null, { status: 404 });
    });
    const send = () =>
      sendSharedNewThread({
        hostId: HOST_READY.hostId,
        hostLabel: HOST_READY.label,
        health: { ...HOST_READY, origin: "https://a", kind: "ready" },
        transport,
        standing: { actsAsHostPerson: true },
        prompt: "A note",
        attachments: makeShare().attachments,
        delivery: kept,
        remember: async (delivery) => {
          kept = structuredClone(delivery);
        },
        stillWanted: () => connected,
        onCleanupStaged: cleaned,
      });
    expect((await send()).status).toBe("refused");
    expect((await send()).status).toBe("refused");
    expect((await send()).status).toBe("refused");
    expect(kept.attempted).toBe(false);
    expect(enqueues).toEqual([]);
    connected = true;
    expect((await send()).status).toBe("refused");
    expect(cleaned).not.toHaveBeenCalled();
    expect(kept.attempted).toBe(true);
    acknowledged = true;
    expect((await send()).status).toBe("sent");
    expect(creations).toBe(1);
    expect(uploads).toEqual(Array(3).fill(first.attachmentIds[0]));
    expect(enqueues).toEqual(Array(3).fill(first.messageId));
    expect(cleaned).toHaveBeenCalledTimes(1);
  });

  it("preserves New thread send success when reloading the created thread fails after the turn was accepted", async () => {
    const threadId = "00000000-0000-4000-8000-000000000111";
    const cleanupSpy = vi.fn(async () => undefined);
    let created = false;
    const transport = makeTransport(HOST_READY.hostId, (request) => {
      if (!created && request.method === "GET") return new Response(null, { status: 404 });
      const queue = answerQueue(request.path, threadId, JSON.parse(String(request.body ?? "{}")));
      if (queue !== undefined) return queue;
      if (request.method === "POST" && request.path === "/api/chat/commands") {
        const payload = JSON.parse(String(request.body ?? "{}")) as { readonly kind?: string };
        if (payload.kind === WIRE_THREAD_COMMAND.text.create) {
          created = true;
          return new Response(
            JSON.stringify({
              kind: "thread-created",
              thread: {
                id: threadId,
                title: "Shared note",
                createdAt: "2026-11-28T12:00:00.000Z",
                updatedAt: "2026-11-28T12:00:01.000Z",
                version: 1,
                lifecycle: "active",
                providerInstanceId: "10000000-0000-4000-8000-000000000001",
                modelId: "m1",
                researchEnabled: false,
                researchRouting: "automatic",
                personalityInstructions: "Be clear.",
              },
            }),
          );
        }
        return new Response(JSON.stringify({ kind: "turn-accepted" }));
      }
      // Subsequent thread reload fails with 503.
      return new Response("temporarily unavailable", { status: 503 });
    });

    const result = await sendSharedNewThread({
      hostId: HOST_READY.hostId,
      delivery: { ...newShareDelivery(0), threadId },
      remember: async () => undefined,
      stillWanted: () => true,
      hostLabel: HOST_READY.label,
      health: {
        hostId: HOST_READY.hostId,
        label: HOST_READY.label,
        origin: "https://a",
        kind: "ready",
      },
      transport,
      standing: { actsAsHostPerson: true },
      prompt: "Shared note",
      attachments: [],
      onCleanupStaged: cleanupSpy,
    });

    expect(result.status).toBe("sent");
    if (result.status === "sent") {
      expect(result.row.threadId).toBe(threadId);
      expect(result.row.title).toBe("Shared note");
    }
    expect(cleanupSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps the chosen computer while editing a New thread draft or sending if its availability flaps", () => {
    const hostsAfterDisconnect = [
      { hostId: "host-placement", enabled: false },
      { hostId: "host-backup", enabled: true },
    ];
    expect(
      reconcileSelectedShareHost({
        currentHostId: "host-placement",
        defaultHostId: "host-backup",
        hostOptions: hostsAfterDisconnect,
        step: "new-thread",
        busy: false,
      }),
    ).toBe("host-placement");
    expect(
      reconcileSelectedShareHost({
        currentHostId: "host-placement",
        defaultHostId: "host-backup",
        hostOptions: hostsAfterDisconnect,
        step: "pick",
        busy: true,
      }),
    ).toBe("host-placement");
    expect(
      reconcileSelectedShareHost({
        currentHostId: "host-placement",
        defaultHostId: "host-backup",
        hostOptions: hostsAfterDisconnect,
        step: "pick",
        busy: false,
      }),
    ).toBe("host-backup");
    expect(
      reconcileSelectedShareHost({
        currentHostId: undefined,
        defaultHostId: "host-backup",
        hostOptions: hostsAfterDisconnect,
        step: "pick",
        busy: false,
      }),
    ).toBe("host-backup");
  });

  it("keeps the host remote route policy free of any new share route", () => {
    const policy = readFileSync(
      join(repoRoot, "apps", "server", "src", "remoteRoutePolicy.ts"),
      "utf8",
    );
    expect(policy).toContain("/api/chat/attachments");
    expect(policy).toContain("/api/work/attachments");
    expect(policy).toContain("/api/code/attachments");
    expect(policy).not.toMatch(/\/api\/(?:mobile\/)?share\b/);
  });
});
