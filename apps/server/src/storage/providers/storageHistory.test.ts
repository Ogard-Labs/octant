import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { it, expect, onTestFinished } from "vitest";
import {
  decodeStorageCommand,
  decodeStorageResult,
  type StorageCommand,
} from "@octant/contracts/storage";
import { Persistence, makePersistenceLive } from "../../persistence/persistenceService";
import type { Journal } from "../../persistence/journal";
import { StorageService } from "../storageService";
import { digest } from "../storageJournal";
import { createStorageOnline } from "./index";
import { dav } from "./webdav.test-support";
import { nativeReport } from "./drive.test-support";
import { GlobalSequence } from "@octant/contracts/events";

async function check(
  directory: string,
  journal: Journal,
  native: boolean,
  relink = false,
  rejection?: number,
) {
  const server = native ? nativeReport() : dav();
  const threadId = randomUUID(),
    windowId = randomUUID(),
    key = randomBytes(32);
  const recipient = "fixture-model";
  const values = new Map<string, unknown>();
  const vault = {
    key: async () => key,
    put: async (id: string, value: unknown) => {
      values.set(id, JSON.parse(JSON.stringify(value)));
    },
    read: async (id: string) => values.get(id),
    remove: async (id: string) => {
      values.delete(id);
    },
  };
  const open = () => {
    const online = createStorageOnline({
      vault,
      transport: server.transport,
      ...("broker" in server ? server.broker : {}),
    });
    const service = new StorageService({
      directory: join(directory, "private"),
      journal,
      vault,
      online,
    });
    service.bind(async (owner, id) =>
      owner === windowId && id === threadId
        ? {
            threadId,
            binding: digest("personal thread"),
            recipient: digest(recipient),
            strict: false,
            plan: false,
            attached: () => true,
            posture: digest("fixture-access"),
            current: () => true,
          }
        : undefined,
    );
    return service;
  };
  let service = open();
  const send = async (command: StorageCommand) =>
    decodeStorageResult(
      await service.request(
        {
          windowId,
          signal: new AbortController().signal,
          current: () => true,
          resolveFolder: async () => {
            throw new Error("No folder access");
          },
        },
        decodeStorageCommand(command),
      ),
    );
  const connected = await send({ kind: "connect", setup: server.setup, remember: !native });
  if (connected.outcome === "authorizing") {
    expect(native).toBe(true);
    expect(JSON.stringify(connected)).not.toContain("fixture-provider-bearer");
    expect(await send({ kind: "finish", attemptId: connected.attemptId })).toEqual({
      outcome: "ok",
    });
  } else expect(connected).toEqual({ outcome: "ok" });
  const profiles = await send({ kind: "profiles" });
  if (profiles.outcome !== "profiles" || !profiles.profiles[0]) throw new Error("Missing profile");
  const profileId = profiles.profiles[0].id;
  const listed = await send({ kind: "list", profileId });
  if (listed.outcome !== "list" || !listed.items[0]) throw new Error("Missing report");
  let ref = listed.items[0].ref;
  if (native) {
    const regions = await send({ kind: "list", profileId, folderRef: ref });
    if (regions.outcome !== "list" || !regions.items[0]) throw new Error("Missing selection");
    expect(regions.items).toHaveLength(2);
    expect(regions.items[0].name).toBe("_2026-03_ Q1_Q2 Report_ · Paragraph 1.txt");
    ref = regions.items[0].ref;
  }
  const preview = await send({ kind: "preview", profileId, ref });
  if (preview.outcome !== "preview" || !preview.choiceId) throw new Error("Missing selection");
  expect(preview.text).toBe("report");
  expect(
    await send({ kind: "link", threadId, choiceId: preview.choiceId, attachmentId: randomUUID() }),
  ).toEqual({ outcome: "ok" });
  const state = async () => {
    const current = await send({ kind: "state", threadId });
    if (current.outcome !== "state" || !current.links[0]) throw new Error("Missing linked file");
    return current.links[0];
  };
  const link = await state();
  expect(link.canRemember).toBe(false);
  let { linkId } = link;
  const ids = { threadId, linkId };
  expect(await send({ kind: "history-policy", threadId, enabled: true })).toEqual({
    outcome: "ok",
  });

  // The turn has the reviewed snapshot only. No host account access is borrowed.
  let submittedProposal: string | undefined;
  const edit = async (before: string, after: string) => {
    const count = server.transport.mock.calls.length;
    const revision = (await state()).revision;
    if (!revision) throw new Error("Missing revision");
    expect(
      await service.requestForTurn({
        windowId,
        threadId,
        turnId: randomUUID(),
        recipient,
        plan: false,
        strict: false,
        canAutoSave: true,
        current: () => true,
        command: { kind: "propose", linkId, revision, before, after },
      }),
    ).toEqual({ outcome: "review" });
    expect(server.transport).toHaveBeenCalledTimes(count);
    const proposal = (await state()).proposal;
    if (!proposal) throw new Error("Missing review");
    submittedProposal = proposal.proposalId;
    return send({
      kind: "save",
      threadId,
      linkId,
      proposalId: proposal.proposalId,
      remember: false,
    });
  };
  if (rejection) {
    const transport = server.transport.getMockImplementation();
    if (!transport) throw new Error("No fixture transport");
    server.transport.mockImplementation(async (url, init) =>
      (rejection === 401 ? (init.method ?? "GET") === "GET" : init.method === "PUT")
        ? new Response(null, { status: rejection })
        : transport(url, init),
    );
    expect(await edit("report", "reviewed")).toEqual({
      outcome: rejection === 401 ? "expired" : "refused",
    });
    const current = await state();
    expect(current).toMatchObject({
      status: "linked",
      remembered: false,
      proposal: { before: "report", after: "reviewed" },
    });
    const calls = server.transport.mock.calls.length;
    expect(current.proposal!.proposalId).not.toBe(submittedProposal);
    expect(
      await send({ kind: "save", ...ids, proposalId: submittedProposal!, remember: false }),
    ).toEqual({ outcome: "refused" });
    expect(
      await send({ kind: "proposal-copy", ...ids, proposalId: current.proposal!.proposalId }),
    ).toMatchObject({
      outcome: "preview",
      text: "reviewed",
    });
    expect(server.transport).toHaveBeenCalledTimes(calls);
    expect(server.writes()).toBe(0);
    expect(await send({ kind: "history", ...ids })).toEqual({ outcome: "history", entries: [] });
    service.profiles.online.close();
    return;
  }
  if ("loseReply" in server && relink) {
    const transport = server.transport.getMockImplementation();
    if (!transport) throw new Error("No fixture transport");
    let reads = 0;
    server.transport.mockImplementation(async (url, init) => {
      if ((init.method ?? "GET") === "GET" && ++reads === 2)
        throw new Error("Read timed out before dispatch");
      return transport(url, init);
    });
    expect(await edit("report", "reviewed")).toEqual({ outcome: "unavailable" });
    expect(server.writes()).toBe(0);
    expect((await state()).status).toBe("linked");
    const previous = (await state()).proposal;
    if (!previous) throw new Error("Lost proposal");
    server.transport.mockImplementation(async (url, init) =>
      init.method === "PUT" ? new Response(null, { status: 507 }) : transport(url, init),
    );
    const retry = {
      kind: "save",
      ...ids,
      proposalId: previous.proposalId,
      remember: false,
    } as const;
    expect(await send(retry)).toEqual({ outcome: "unavailable" });
    expect(await send(retry)).toEqual({ outcome: "refused" });
    const next = await state();
    expect(next).toMatchObject({
      status: "linked",
      needsReview: false,
      proposal: { after: "reviewed" },
    });
    expect(next.proposal?.proposalId).not.toBe(previous.proposalId);
    server.transport.mockImplementation(transport);
    expect(await send({ ...retry, proposalId: next.proposal!.proposalId })).toEqual({
      outcome: "saved-to-provider",
    });
  } else {
    expect(await edit("report", "reviewed")).toEqual({ outcome: "saved-to-provider" });
  }
  expect(server.contents()).toBe("reviewed");
  if ("loseReply" in server) {
    server.loseReply();
    expect(await edit("reviewed", "final")).toEqual({ outcome: "unconfirmed" });
    expect(server.contents()).toBe("final");
    expect(server.writes()).toBe(2);

    if (relink) expect(await send({ kind: "unlink", ...ids })).toEqual({ outcome: "ok" });
    const count = server.transport.mock.calls.length;
    service.profiles.online.close();
    service = open();
    if (relink) {
      const page = await send({ kind: "list", profileId });
      if (page.outcome !== "list" || !page.items[0]) throw new Error("No files");
      const selected = await send({ kind: "preview", profileId, ref: page.items[0].ref });
      if (selected.outcome !== "preview" || !selected.choiceId) throw new Error("No choice");
      expect(
        await send({
          kind: "link",
          threadId,
          choiceId: selected.choiceId,
          attachmentId: randomUUID(),
        }),
      ).toEqual({ outcome: "ok" });
      const replacement = await state();
      expect(replacement.status).toBe("unconfirmed");
      expect(replacement.linkId).not.toBe(linkId);
      linkId = replacement.linkId;
      expect(await send({ kind: "check", threadId, linkId })).toEqual({
        outcome: "saved-to-provider",
      });
      expect(server.writes()).toBe(2);
      const entries = await send({ kind: "history", threadId, linkId });
      expect(entries).toEqual({ outcome: "history", entries: [] });
      expect(
        await send({ kind: "refresh", threadId, linkId, expectedRevision: replacement.revision! }),
      ).toEqual({ outcome: "ok" });
      expect(await edit("final", "published")).toEqual({ outcome: "saved-to-provider" });
      expect(server.contents()).toBe("published");
      expect(server.writes()).toBe(3);
      const fresh = await send({ kind: "history", threadId, linkId });
      if (fresh.outcome !== "history") throw new Error("Missing history");
      expect(fresh.entries).toHaveLength(1);
      service.profiles.online.close();
      return;
    }
    expect((await state()).status).toBe("unconfirmed");
    expect(server.transport).toHaveBeenCalledTimes(count);
    expect(await send({ kind: "check", ...ids })).toEqual({ outcome: "saved-to-provider" });
    expect(server.writes()).toBe(2);
  }
  const history = await send({ kind: "history", ...ids });
  if (history.outcome !== "history") throw new Error("Missing history");
  expect(history.entries).toHaveLength(native ? 1 : 2);
  const original = history.entries.find((entry) => entry.first);
  if (!original) throw new Error("Missing original version");
  expect(original.size).toBe(Buffer.byteLength("report"));
  const comparison = await send({ kind: "compare", ...ids, from: original.id, to: "current" });
  if (comparison.outcome !== "compare" || !comparison.restoreId)
    throw new Error("Missing restore preview");
  expect(comparison).toMatchObject({ before: "report", after: native ? "reviewed" : "final" });
  const restore = { kind: "restore", ...ids, restoreId: comparison.restoreId } as const;
  expect(await send(restore)).toEqual({ outcome: "saved-to-provider" });
  expect(await send(restore)).toEqual({ outcome: "refused" });
  const unchanged = await send({ kind: "compare", ...ids, from: original.id, to: "current" });
  expect(unchanged).toEqual({ outcome: "compare", before: "report", after: "report" });
  expect(server.contents()).toBe("report");
  expect(server.writes()).toBe(native ? 2 : 3);
  const events = JSON.stringify(
    journal.replay({ afterSequence: GlobalSequence.make(0), limit: 100 }),
  );
  for (const word of [
    "reviewed",
    "report.md",
    "host.invalid",
    "example",
    recipient,
    "fixture-provider-bearer",
    "fixture-broker-only",
  ])
    expect(events).not.toContain(word);
  const beforePurge = server.transport.mock.calls.length;
  if (native) {
    service.profiles.online.close();
    service = open();
  }
  await service.purge(threadId);
  expect(server.transport).toHaveBeenCalledTimes(beforePurge);
  expect(server.contents()).toBe("report");
  service.profiles.online.close();
}

it.each([
  {
    native: false,
    rejection: 401,
    title: "keeps a proposal available as a copy after sign-in expires",
  },
  {
    native: false,
    rejection: 403,
    title: "keeps a proposal available as a copy after a definite write refusal",
  },
  {
    native: false,
    relink: true,
    title:
      "releases failed preflight reads and reconciles a lost reply after unlink and reselection",
  },
  {
    native: false,
    title:
      "reconciles a lost WebDAV save across restart and restores one earlier revision without duplicate writes",
  },
  {
    native: true,
    title:
      "restores just a selected native paragraph through a guarded revision without copying its siblings",
  },
])("$title", async ({ native, relink, rejection }) => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-cloud-history-")));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const dataDirectory = join(directory, "data");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        yield* Effect.promise(() => check(directory, journal, native, relink, rejection));
      }).pipe(
        Effect.provide(
          makePersistenceLive({ dataDirectory, clock: () => new Date().toISOString() }),
        ),
      ),
    ),
  );
});
