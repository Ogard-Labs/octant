import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  CloudDocumentBrowseResult,
  CloudDocumentOpenResult,
  CloudDocumentRoots,
  decodeCloudDocumentRequest,
} from "@octant/contracts/cloud-documents";
import { decodeHostAnswer } from "@octant/contracts";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import type { Journal } from "../persistence/journal";
import { createCloudDocumentService } from "./cloudDocumentService";
import { createCloudDocumentConnections } from "./cloudDocumentConnections";
import { content, item } from "./graphDocumentAdapter.test-support";
import type { CloudDocumentBroker, CloudDocumentGrant } from "./cloudDocumentBroker";
import { consumerTenant } from "./graphDocumentTransport";

async function fixture(test: (journal: Journal) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "document-window-"));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        yield* Effect.promise(() => test(journal));
      }).pipe(
        Effect.provide(
          makePersistenceLive({ dataDirectory: directory, clock: () => new Date().toISOString() }),
        ),
      ),
    ),
  );
}

const context = { mode: "work", projectId: randomUUID(), threadId: randomUUID() } as const;
const scope = {
  ...context,
  principalId: "person",
  actor: "person",
  bindingId: "work-root",
  plan: false,
} as const;
const connect = {
  route: "microsoft",
  service: "outlook",
  clientId: randomUUID(),
  tenant: "consumers",
  offline: true,
  permission: "read-only",
  picker: false,
} as const;
const attemptId = randomUUID();
const grant: CloudDocumentGrant = {
  ...connect,
  tenant: consumerTenant,
  connectionId: randomUUID(),
  account: "receiver",
  generation: 5,
  scopes: ["openid", "offline_access", "Mail.Read"],
};
function setup(journal: Journal) {
  let plan = false;
  const broker: CloudDocumentBroker = {
    start: vi.fn(async () => ({
      attemptId,
      authorizationUrl: "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize",
    })),
    status: vi.fn(async () => ({ status: "connected" as const, grant, candidates: [] })),
    cancel: vi.fn(async () => {}),
    disconnect: vi.fn(async () => true),
    list: vi.fn(async () => [grant]),
    access: vi.fn(async () => ({ ...grant, accessToken: "host-only" })),
  };
  const fetch = Object.assign(
    vi.fn(async (_input: Parameters<typeof globalThis.fetch>[0], _init?: RequestInit) =>
      Response.json({ value: [{ id: "inbox", displayName: "Inbox" }] }),
    ),
    { preconnect: () => undefined },
  );
  const host = createCloudDocumentService({
    journal,
    broker,
    resolve: () => ({ ...scope, plan }),
    fetch,
  });
  const request = (command: unknown, id = "first") =>
    host.request(
      id,
      decodeCloudDocumentRequest({ context, command }),
      new AbortController().signal,
    );
  return {
    request,
    broker,
    fetch,
    enterPlan: () => {
      plan = true;
    },
  };
}

it("requires a live, window-bound consent before a broker grant can appear and restores only that selection", () =>
  fixture(async (journal) => {
    const { request, broker } = setup(journal);
    expect(await request({ kind: "roots" })).toEqual({ roots: [], destinations: [] });
    await request({ kind: "connect", ...connect });
    expect(await request({ kind: "status", attemptId }, "second")).not.toMatchObject({
      status: "connected",
    });
    expect(broker.status).not.toHaveBeenCalled();
    expect(await request({ kind: "status", attemptId })).toEqual({ status: "connected" });
    const reopened = setup(journal);
    const roots = decodeHostAnswer(CloudDocumentRoots)(await reopened.request({ kind: "roots" }));
    expect(roots.roots[0]).toMatchObject({
      account: "receiver",
      access: "read-only",
      service: "mail",
    });
    expect(reopened.fetch).not.toHaveBeenCalled();
    const browse = { kind: "browse", opaqueRef: roots.roots[0]?.opaqueRef };
    expect(await reopened.request(browse, "second")).toEqual({ outcome: "refused" });
    const result = await reopened.request(browse);
    expect(result).toMatchObject({
      outcome: "listed",
      items: [{ kind: "folder", title: "Inbox" }],
    });
    expect(JSON.stringify([result, roots])).not.toContain("host-only");
    expect(
      await reopened.request({ kind: "disconnect", connectionId: grant.connectionId }),
    ).toEqual({ disconnected: true });
    reopened.fetch.mockClear();
    expect(await reopened.request(browse)).toEqual({ outcome: "refused" });
    expect(reopened.fetch).not.toHaveBeenCalled();
  }));

it("cannot start a new consent in Plan, bind a cancelled reply or accept a switched service", () =>
  fixture(async (journal) => {
    const { request, broker, enterPlan } = setup(journal);
    await request({ kind: "connect", ...connect });
    await request({ kind: "cancel", attemptId });
    expect(await request({ kind: "status", attemptId })).not.toMatchObject({ status: "connected" });
    expect(broker.status).not.toHaveBeenCalled();
    await request({ kind: "connect", ...connect });
    vi.mocked(broker.status).mockResolvedValueOnce({
      status: "connected",
      grant: { ...grant, service: "onedrive" },
      candidates: [],
    });
    expect(await request({ kind: "status", attemptId })).not.toMatchObject({ status: "connected" });
    expect(await request({ kind: "list" })).toEqual([]);
    enterPlan();
    await request({ kind: "connect", ...connect });
    expect(broker.start).toHaveBeenCalledTimes(2);
  }));

it("retires a candidate with an uncertain activation receipt without replacing the prior account", () =>
  fixture(async (journal) => {
    const { request, broker } = setup(journal);
    await request({ kind: "connect", ...connect });
    await request({ kind: "status", attemptId });
    const cleanupId = randomUUID();
    await request({ kind: "connect", ...connect, replaces: grant.connectionId });
    vi.mocked(broker.status).mockResolvedValueOnce({ status: "refused", cleanupId });
    vi.mocked(broker.disconnect).mockResolvedValueOnce(false);
    expect(await request({ kind: "status", attemptId })).toEqual({ status: "refused" });
    expect(broker.disconnect).toHaveBeenCalledWith(cleanupId);
    const reopened = setup(journal);
    expect(await reopened.request({ kind: "list" })).toMatchObject([
      { connectionId: grant.connectionId },
    ]);
    expect(reopened.broker.disconnect).toHaveBeenCalledWith(cleanupId);
    expect(reopened.broker.disconnect).not.toHaveBeenCalledWith(grant.connectionId);
  }));

it("aborts in-flight provider verification on cancellation and never installs the late grant", () =>
  fixture(async (journal) => {
    const { request, fetch, broker } = setup(journal);
    const waiting = Promise.withResolvers<AbortSignal>();
    fetch.mockImplementationOnce(async (_input, init) => {
      if (!init?.signal) throw new Error("Missing verification deadline");
      waiting.resolve(init.signal);
      return new Promise<Response>((resolve) =>
        init.signal?.addEventListener(
          "abort",
          () => resolve(Response.json({ value: [{ id: "inbox" }] })),
          { once: true },
        ),
      );
    });
    await request({ kind: "connect", ...connect });
    const poll = request({ kind: "status", attemptId });
    const signal = await waiting.promise;
    await request({ kind: "cancel", attemptId });
    expect(signal.aborted).toBe(true);
    expect(await poll).toEqual({ status: "refused" });
    expect(await request({ kind: "list" })).toEqual([]);
    expect(broker.disconnect).toHaveBeenCalledWith(grant.connectionId);
  }));

it("limits replacements to the same service, and retries failed credential cleanup after restart", () =>
  fixture(async (journal) => {
    const { request, broker } = setup(journal);
    await request({ kind: "connect", ...connect });
    await request({ kind: "status", attemptId });
    expect(
      await request({
        kind: "connect",
        ...connect,
        service: "onedrive",
        replaces: grant.connectionId,
      }),
    ).toEqual({ outcome: "refused" });
    expect(broker.start).toHaveBeenCalledTimes(1);
    vi.mocked(broker.disconnect).mockResolvedValue(false);
    expect(await request({ kind: "disconnect", connectionId: grant.connectionId })).toEqual({
      disconnected: false,
    });
    const again = setup(journal);
    expect(await again.request({ kind: "list" })).toEqual([]);
    expect(await again.request({ kind: "list" })).toEqual([]);
    expect(again.broker.disconnect).toHaveBeenCalledTimes(1);
  }));

it("distinguishes a temporary broker failure from an expired connection", () =>
  fixture(async (journal) => {
    const { request, broker } = setup(journal);
    await request({ kind: "connect", ...connect });
    await request({ kind: "status", attemptId });
    vi.mocked(broker.list).mockResolvedValueOnce(undefined);
    expect(await request({ kind: "list" })).toEqual({ outcome: "refused" });
    expect(await request({ kind: "list" })).toHaveLength(1);
    vi.mocked(broker.list).mockResolvedValueOnce([]);
    expect(await request({ kind: "list" })).toEqual([]);
    expect(await request({ kind: "list" })).toEqual([]);
  }));

it("keeps the destination connected if the source retires during the first copy root lookup", () =>
  fixture(async (journal) => {
    const original = {
      ...grant,
      service: "onedrive" as const,
      scopes: ["openid", "offline_access", "Files.Read"],
    };
    const destination = {
      ...original,
      connectionId: randomUUID(),
      account: "writer",
      permission: "read-write" as const,
      scopes: ["openid", "offline_access", "Files.ReadWrite"],
    };
    const bindings = createCloudDocumentConnections(journal);
    for (const { connectionId, generation } of [original, destination])
      expect(bindings.replace(scope, { connectionId, generation })).toBe(true);
    const { request, broker, fetch } = setup(journal);
    vi.mocked(broker.list).mockResolvedValue([original, destination]);
    vi.mocked(broker.access).mockImplementation(async (id) => ({
      ...(id === original.connectionId ? original : destination),
      accessToken: "synthetic",
    }));
    const lookup = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    let copying = false;
    fetch.mockImplementation(async (req) => {
      const path = String(req).split("?")[0];
      if (path?.endsWith("/me/drive")) {
        if (copying) {
          started.resolve();
          return lookup.promise;
        }
        return Response.json({
          id: item.parentReference.driveId,
          driveType: "personal",
          webUrl: "https://onedrive.live.com/",
        });
      }
      if (path?.endsWith("/root")) return Response.json({ id: "folder", root: {}, folder: {} });
      if (path?.endsWith("/children")) return Response.json({ value: [item] });
      if (path?.endsWith("/content")) return content();
      return Response.json(item);
    });
    const roots = decodeHostAnswer(CloudDocumentRoots)(await request({ kind: "roots" }));
    const source = roots.roots.find(({ account }) => account === original.account);
    const listed = decodeHostAnswer(CloudDocumentBrowseResult)(
      await request({ kind: "browse", opaqueRef: source?.opaqueRef }),
    );
    if (listed.outcome !== "listed" || !listed.items[0]) throw new Error("Expected a source file.");
    const { opaqueRef } = listed.items[0];
    const opened = decodeHostAnswer(CloudDocumentOpenResult)(
      await request({ kind: "open", opaqueRef }),
    );
    if (opened.outcome !== "opened") throw new Error("Expected a workbook.");
    copying = true;
    const saving = request({
      kind: "save-copy",
      opaqueRef,
      operationId: randomUUID(),
      revision: opened.revision,
      destinationRef: roots.destinations[0]?.opaqueRef,
      format: "xlsx",
      name: item.name,
      edit: opened.content,
    });
    await started.promise;
    expect(await request({ kind: "disconnect", connectionId: original.connectionId })).toEqual({
      disconnected: true,
    });
    lookup.resolve(new Response(null, { status: 401 }));
    expect(await saving).toEqual({ outcome: "refused" });
    expect(broker.disconnect).toHaveBeenCalledOnce();
    expect(await request({ kind: "list" })).toMatchObject([
      { connectionId: destination.connectionId },
    ]);
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  }));

it("keeps the same OneDrive choice after the first browse resolves its drive and folder", () =>
  fixture(async (journal) => {
    const { request, broker, fetch } = setup(journal);
    const files = {
      ...grant,
      service: "onedrive" as const,
      scopes: ["openid", "offline_access", "Files.Read"],
    };
    vi.mocked(broker.status).mockResolvedValue({
      status: "connected",
      grant: files,
      candidates: [],
    });
    vi.mocked(broker.access).mockResolvedValue({ ...files, accessToken: "synthetic" });
    vi.mocked(broker.list).mockResolvedValue([files]);
    fetch.mockImplementation(async (req) => {
      const path = String(req).split("?")[0];
      if (path?.endsWith("/me/drive"))
        return Response.json({
          id: "id1",
          driveType: "personal",
          webUrl: "https://onedrive.live.com/",
        });
      if (path?.endsWith("/drives/id1/root"))
        return Response.json({ id: "folder", root: {}, folder: {} });
      return Response.json({ value: [] });
    });
    await request({ kind: "connect", ...connect, service: "onedrive" });
    expect(await request({ kind: "status", attemptId })).toEqual({ status: "connected" });
    const before = decodeHostAnswer(CloudDocumentRoots)(await request({ kind: "roots" }));
    expect(await request({ kind: "browse", opaqueRef: before.roots[0]?.opaqueRef })).toMatchObject({
      outcome: "listed",
    });
    expect(await request({ kind: "roots" })).toEqual(before);
  }));
