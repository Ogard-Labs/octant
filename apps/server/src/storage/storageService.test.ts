import { GlobalSequence } from "@octant/contracts";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, it, expect, onTestFinished, vi } from "vitest";
import {
  decodeStorageCommand,
  decodeStorageResult,
  type StorageCommand,
} from "@octant/contracts/storage";
import { Persistence, makePersistenceLive } from "../persistence/persistenceService";
import { pinLocalRoot } from "./local/localStorage";
import { StorageService } from "./storageService";
import { digest } from "./storageJournal";
import type { StorageToolPort } from "./storageTools";

async function fixture(run: (input: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-linked-")));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const dataDirectory = join(directory, "data");
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        yield* Effect.promise(async () => run(await setup(directory, journal)));
      }).pipe(
        Effect.provide(
          makePersistenceLive({ dataDirectory, clock: () => new Date().toISOString() }),
        ),
      ),
    ),
  );
}
async function setup(directory: string, journal: import("../persistence/journal").Journal) {
  const root = join(directory, "Jottacloud Sync");
  mkdirSync(root);
  const file = join(root, "annual-report.md");
  writeFileSync(file, "Revenue was stable.");
  const threadId = randomUUID(),
    windowId = randomUUID(),
    key = randomBytes(32);
  const token = "model-one";
  const values = new Map<string, unknown>();
  let locked = false,
    reads = 0;
  const vault = {
    key: async () => {
      if (locked) throw new Error("Locked");
      return key;
    },
    put: async (id: string, value: unknown) => {
      values.set(id, JSON.parse(JSON.stringify(value)));
    },
    read: async (id: string) => {
      reads++;
      if (locked) throw new Error("Locked");
      return values.get(id);
    },
    remove: async (id: string) => {
      values.delete(id);
    },
  };
  const flags = { current: true, attached: true, plan: false, strict: false, recipient: token };
  const create = () => {
    const service = new StorageService({ directory: join(directory, "private"), journal, vault });
    service.bind(async (owner, id) =>
      owner !== windowId || id !== threadId
        ? undefined
        : {
            threadId,
            binding: digest("approved folder"),
            recipient: digest(flags.recipient),
            strict: flags.strict,
            plan: flags.plan,
            attached: () => flags.attached,
            posture: digest("fixture-access"),
            current: () => flags.current,
          },
    );
    return service;
  };
  let service = create();
  const rootPin = await pinLocalRoot(root);
  const send = async (cmd: StorageCommand, windowSession = "first") =>
    decodeStorageResult(
      await service.request(
        {
          windowId,
          windowSession,
          signal: new AbortController().signal,
          current: () => true,
          resolveFolder: async () => root,
          pickedFolder: () => rootPin,
        },
        decodeStorageCommand(cmd),
      ),
    );
  expect(
    await send({
      kind: "add-picked-folder",
      label: "My reports",
      receiptId: randomUUID(),
      writable: true,
    }),
  ).toEqual({ outcome: "ok" });
  const profiles = await send({ kind: "profiles" });
  if (profiles.outcome !== "profiles" || !profiles.profiles[0]) throw new Error("No profile");
  const profileId = profiles.profiles[0].id;
  const items = await send({ kind: "list", profileId });
  if (items.outcome !== "list" || !items.items[0]) throw new Error("No report");
  const preview = await send({ kind: "preview", profileId, ref: items.items[0].ref });
  if (preview.outcome !== "preview" || !preview.choiceId) throw new Error("No preview");
  expect(preview.choiceExpiresAt).toBeGreaterThan(Date.now());
  const bind = {
    kind: "link",
    threadId,
    choiceId: preview.choiceId,
    attachmentId: randomUUID(),
  } as const;
  expect(await send(bind)).toEqual({ outcome: "ok" });
  expect(await send(bind)).toEqual({ outcome: "refused" });
  const state = async () => {
    const result = await send({ kind: "state", threadId });
    if (result.outcome !== "state" || !result.links[0]) throw new Error("No link");
    return result.links[0];
  };
  const { linkId } = await state();
  const ids = { threadId, linkId };
  const history = async () => {
    const result = await send({ kind: "history", ...ids });
    if (result.outcome !== "history") throw new Error("No history");
    return result.entries;
  };
  const tool = (command: Parameters<StorageToolPort["requestForTurn"]>[0]["command"]) =>
    service.requestForTurn({
      windowId,
      threadId,
      command,
      turnId: randomUUID(),
      recipient: token,
      plan: flags.plan,
      strict: flags.strict,
      canAutoSave: true,
      current: () => flags.current,
    });
  const propose = async (before: string, after: string) => {
    const revision = (await state()).revision;
    if (!revision) throw new Error("No revision");
    return tool({ kind: "propose", linkId, revision, before, after });
  };
  const approve = async (remember = false) => {
    const id = (await state()).proposal?.proposalId;
    if (!id) throw new Error("No proposal");
    const save = { kind: "save", ...ids, proposalId: id, remember } as const;
    expect(await send(save)).toEqual({ outcome: "saved-locally" });
    expect(await send(save)).toEqual({ outcome: "refused" });
  };
  return {
    send,
    vault,
    values,
    state,
    propose,
    approve,
    flags,
    ids,
    profileId,
    tool,
    history,
    file,
    root,
    journal,
    lock: () => {
      locked = true;
    },
    reads: () => reads,
    release: (owned: boolean, attachments: string[] = [bind.attachmentId]) =>
      service.releaseQueuedLinks(threadId, attachments, () => owned),
    reopen: () => {
      service = create();
    },
    loseAccessAfterWrite: () => {
      const profiles = service.profiles;
      const replace = profiles.replace.bind(profiles);
      profiles.replace = async (...args) => {
        const result = await replace(...args);
        flags.current = false;
        return result;
      };
    },
    purge: () => service.purge(threadId),
    pause: () => service.pauseChanged(threadId),
  };
}
describe.skipIf(process.platform === "win32")("a report linked to a personal thread", () => {
  it("keeps pins and recents usable beyond the review deadline only for their window session", () =>
    fixture(async ({ root, ids, profileId, send }) => {
      mkdirSync(join(root, "Reports"));
      const page = await send({ kind: "list", profileId });
      if (page.outcome !== "list") throw new Error("No page");
      const folderRef = page.items.find((item) => item.folder)!.ref;
      const ref = page.items.find((item) => !item.folder)!.ref;
      const recent = { kind: "preview", profileId, ref } as const;
      const folder = { kind: "list", profileId, folderRef } as const;
      const preview = await send(recent);
      if (preview.outcome !== "preview" || !preview.choiceId || !preview.choiceExpiresAt)
        throw new Error("No preview");
      const clock = vi.spyOn(Date, "now").mockReturnValue(preview.choiceExpiresAt + 1);
      try {
        expect(
          await send({ kind: "link", threadId: ids.threadId, choiceId: preview.choiceId }),
        ).toEqual({ outcome: "refused" });
        expect(await send(folder, "replacement")).toEqual({ outcome: "refused" });
        expect(await send(recent, "replacement")).toEqual({ outcome: "refused" });
        expect(await send(recent)).toMatchObject({
          outcome: "preview",
          text: "Revenue was stable.",
        });
        expect(await send(folder)).toMatchObject({ outcome: "list", items: [] });
        expect(await send({ kind: "list", profileId })).toEqual(page);
        const save = {
          kind: "save-copy",
          profileId,
          folderRef,
          name: "copy.md",
          base64: Buffer.from("copy").toString("base64"),
        } as const;
        expect(await send(save)).toEqual({ outcome: "saved-locally" });
        renameSync(join(root, "Reports"), join(root, "Earlier"));
        mkdirSync(join(root, "Reports"));
        expect(await send(save)).toEqual({ outcome: "refused" });
        expect(await send(folder)).toEqual({ outcome: "refused" });
      } finally {
        clock.mockRestore();
      }
    }));
  it("reuses only display metadata across polls and purges history with the host key locked", () =>
    fixture(async ({ state, ids, send, lock, reads, approve, propose, purge, file, journal }) => {
      await send({ kind: "history-policy", threadId: ids.threadId, enabled: true });
      await propose("stable", "up");
      await approve();
      await state();
      const count = reads();
      await state();
      expect(reads()).toBe(count);
      lock();
      expect((await send({ kind: "open", ...ids })).outcome).not.toBe("preview");
      await purge();
      expect(await send({ kind: "state", threadId: ids.threadId })).toMatchObject({
        links: [],
        historyEnabled: false,
      });
      expect(
        journal
          .replayAggregateType({
            aggregateType: "storage-history-entry",
            afterSequence: 0,
            limit: 10,
          })
          .at(-1)?.payload,
      ).toMatchObject({ phase: "removed" });
      expect(readFileSync(file, "utf8")).toBe("Revenue was up.");
    }));
  it("retries private binding removal after a purge retired the link and stopped", () =>
    fixture(async ({ purge, vault, values, reopen, file, ids, send }) => {
      const remove = vi.spyOn(vault, "remove").mockRejectedValueOnce(new Error("Busy"));
      await expect(purge()).rejects.toThrow("Busy");
      const binding = remove.mock.calls[0]![0];
      expect(values.has(binding)).toBe(true);
      reopen();
      expect(await send({ kind: "state", threadId: ids.threadId })).toMatchObject({ links: [] });
      await purge();
      expect(values.has(binding)).toBe(false);
      expect(values.size).toBe(1);
      expect(readFileSync(file, "utf8")).toBe("Revenue was stable.");
    }));
  it("purges superseded file bindings left by a failed cleanup after a successful save", () =>
    fixture(async ({ approve, propose, purge, vault, values, reopen, file }) => {
      await propose("stable", "up");
      const remove = vi.spyOn(vault, "remove").mockRejectedValueOnce(new Error("Busy"));
      await approve();
      const oldBinding = remove.mock.calls[0]![0];
      expect(values.has(oldBinding)).toBe(true);
      reopen();
      await purge();
      expect(values.has(oldBinding)).toBe(false);
      expect(values.size).toBe(1);
      expect(readFileSync(file, "utf8")).toBe("Revenue was up.");
    }));
  it("unlinks a cancelled queued attachment only if no turn owns it", () =>
    fixture(async ({ release, ids, state, send }) => {
      await release(true);
      expect((await state()).linkId).toBe(ids.linkId);
      await release(false);
      await release(false);
      expect(await send({ kind: "state", threadId: ids.threadId })).toMatchObject({ links: [] });
    }));
  it("isolates queue cleanup from unreadable links and retries only the affected attachment", () =>
    fixture(async ({ release, profileId, ids, send, state, values, reopen }) => {
      const first = (await state()).attachmentId!;
      const page = await send({ kind: "list", profileId });
      if (page.outcome !== "list") throw new Error("Missing files");
      const preview = await send({ kind: "preview", profileId, ref: page.items[0]!.ref });
      if (preview.outcome !== "preview" || !preview.choiceId) throw new Error("Missing choice");
      const second = randomUUID();
      const { threadId } = ids;
      expect(
        await send({ kind: "link", threadId, choiceId: preview.choiceId, attachmentId: second }),
      ).toEqual({ outcome: "ok" });
      const [ref, saved] = [...values].find(
        ([, value]) => (value as { attachmentId?: string }).attachmentId === first,
      )!;
      values.delete(ref);
      reopen();
      await release(false, [randomUUID()]);
      await release(true, [first]);
      await expect(release(false, [first, second])).rejects.toThrow();
      expect(await send({ kind: "state", threadId })).toMatchObject({
        links: [{ linkId: ids.linkId, status: "unavailable" }],
      });
      await release(false, [second]);
      values.set(ref, saved);
      await release(false, [first, second]);
      expect(await send({ kind: "state", threadId })).toMatchObject({ links: [] });
    }));
  it("rescues a proposal after an atomic replacement and adopts only the reviewed file", () =>
    fixture(async ({ file, ids, send, propose, state, tool, approve }) => {
      const replace = (value: string) => {
        writeFileSync(file + ".new", value);
        renameSync(file + ".new", file);
      };
      await propose("stable", "higher");
      const proposalId = (await state()).proposal!.proposalId;
      replace("A newer report.");
      expect(await send({ kind: "save", ...ids, proposalId, remember: true })).toEqual({
        outcome: "conflict",
      });
      const pending = (await state()).proposal!;
      renameSync(file, file + ".moved");
      expect(
        await send({ kind: "proposal-copy", ...ids, proposalId: pending.proposalId }),
      ).toMatchObject({ outcome: "preview", text: "Revenue was higher." });
      renameSync(file + ".moved", file);
      const first = await send({ kind: "open", ...ids });
      if (first.outcome !== "preview" || !first.revision) throw new Error("No preview");
      expect(first.text).toBe("A newer report.");
      expect(await tool({ kind: "read", linkId: ids.linkId })).toEqual({ outcome: "refused" });
      replace("Another version.");
      expect(await send({ kind: "refresh", ...ids, expectedRevision: first.revision })).toEqual({
        outcome: "refused",
      });
      const second = await send({ kind: "open", ...ids });
      if (second.outcome !== "preview" || !second.revision) throw new Error("No preview");
      expect(await send({ kind: "refresh", ...ids, expectedRevision: second.revision })).toEqual({
        outcome: "ok",
      });
      expect(await propose("Another", "Final")).toEqual({ outcome: "review" });
      await approve(true);
      expect(readFileSync(file, "utf8")).toBe("Final version.");
      replace("Another writer.");
      expect(await propose("Final", "Edited")).toEqual({ outcome: "refused" });
      expect((await state()).remembered).toBe(false);
      expect(readFileSync(file, "utf8")).toBe("Another writer.");
    }));
  it.each([false, true])(
    "requires review after an unconfirmed write and an outside edit (identical replacement = %s)",
    (identical) =>
      fixture(
        async ({
          ids,
          send,
          propose,
          state,
          flags,
          loseAccessAfterWrite,
          reopen,
          file,
          approve,
        }) => {
          await send({ kind: "history-policy", threadId: ids.threadId, enabled: true });
          await propose("stable", "higher");
          const proposalId = (await state()).proposal!.proposalId;
          loseAccessAfterWrite();
          expect(await send({ kind: "save", ...ids, proposalId, remember: false })).toEqual({
            outcome: "unconfirmed",
          });
          flags.current = true;
          reopen();
          expect(await send({ kind: "open", ...ids })).not.toHaveProperty("recoveryId");
          if (identical) {
            writeFileSync(file + ".new", readFileSync(file));
            renameSync(file + ".new", file);
          } else writeFileSync(file, "A later change.");
          expect(await send({ kind: "check", ...ids })).toEqual({ outcome: "unconfirmed" });
          const preview = await send({ kind: "open", ...ids });
          if (preview.outcome !== "preview" || !preview.revision || !preview.recoveryId)
            throw new Error("No review");
          const refresh = { kind: "refresh", ...ids, expectedRevision: preview.revision } as const;
          expect(await send(refresh)).toEqual({ outcome: "refused" });
          expect(await send({ ...refresh, recoveryId: preview.recoveryId })).toEqual({
            outcome: "ok",
          });
          expect((await state()).status).toBe("linked");
          expect(await propose(identical ? "higher" : "later", "reviewed")).toEqual({
            outcome: "review",
          });
          await approve();
          expect(readFileSync(file, "utf8")).toBe(
            identical ? "Revenue was reviewed." : "A reviewed change.",
          );
        },
      ),
  );
  it("edits the same original twice, restarts, restores, and reverses only that restore", () =>
    fixture(
      async ({
        send,
        state,
        propose,
        approve,
        ids,
        history,
        file,
        reopen,
        tool,
        journal,
        purge,
      }) => {
        const { threadId, linkId } = ids;
        expect(await send({ kind: "history-policy", threadId, enabled: true })).toEqual({
          outcome: "ok",
        });
        expect(await tool({ kind: "read", linkId })).toMatchObject({ text: "Revenue was stable." });
        expect(await propose("stable", "up")).toEqual({ outcome: "review" });
        expect(readFileSync(file, "utf8")).toBe("Revenue was stable.");
        await approve();
        expect(await propose("up", "down")).toEqual({ outcome: "review" });
        await approve();
        reopen();
        expect((await state()).status).toBe("saved-locally");
        expect(readFileSync(file, "utf8")).toBe("Revenue was down.");
        const entries = await history();
        expect(entries).toHaveLength(2);
        expect(entries.at(-1)?.first).toBe(true);
        async function restore(source: string | undefined, expected: string) {
          if (!source) throw new Error("Missing previous content");
          const diff = await send({ kind: "compare", ...ids, from: source, to: "current" });
          if (diff.outcome !== "compare" || !diff.restoreId) throw new Error("No confirmation");
          expect(diff.before).toBe(expected);
          expect(diff.after).toBe(readFileSync(file, "utf8"));
          const restore = { kind: "restore", ...ids, restoreId: diff.restoreId } as const;
          expect(await send(restore)).toEqual({ outcome: "saved-locally" });
          expect(await send(restore)).toEqual({ outcome: "refused" });
          expect(readFileSync(file, "utf8")).toBe(expected);
        }
        await restore(entries.at(-1)?.id, "Revenue was stable.");
        expect(await tool({ kind: "list" })).toEqual({ files: [] });
        expect(await tool({ kind: "read", linkId })).toEqual({ outcome: "refused" });
        await restore((await history())[0]?.id, "Revenue was down.");
        const events = JSON.stringify(
          journal.replay({ afterSequence: GlobalSequence.make(0), limit: 100 }),
        );
        for (const value of [
          "Revenue",
          "annual-report",
          "Jottacloud Sync",
          "My reports",
          "model-one",
        ])
          expect(events).not.toContain(value);
        await purge();
        reopen();
        expect(await send({ kind: "state", threadId })).toMatchObject({
          outcome: "state",
          historyEnabled: false,
          links: [],
        });
        expect(readFileSync(file, "utf8")).toBe("Revenue was down.");
      },
    ));
  it("remembers only the granted file and stops on conflict, Plan, model change and revoke", () =>
    fixture(async ({ send, state, propose, approve, ids, flags, history, file, tool }) => {
      expect(await propose("stable", "up")).toEqual({ outcome: "review" });
      await approve(true);
      expect(await propose("up", "down")).toEqual({ outcome: "saved" });
      expect(await history()).toHaveLength(0);
      flags.plan = true;
      expect(await propose("down", "changed")).toEqual({ outcome: "refused" });
      flags.plan = false;
      flags.recipient = "other";
      expect(await tool({ kind: "list" })).toEqual({ outcome: "refused" });
      flags.recipient = "model-one";
      expect(await send({ kind: "revoke", ...ids })).toEqual({ outcome: "ok" });
      expect(await propose("down", "changed")).toEqual({ outcome: "review" });
      const proposalId = (await state()).proposal?.proposalId;
      if (!proposalId) throw new Error("No review");
      writeFileSync(file, "Edited elsewhere.");
      expect(await send({ kind: "save", ...ids, proposalId, remember: true })).toEqual({
        outcome: "conflict",
      });
      expect((await state()).remembered).toBe(false);
      const pending = (await state()).proposal;
      if (!pending) throw new Error("Missing change");
      const copy = { kind: "proposal-copy", ...ids, proposalId: pending.proposalId } as const;
      expect(await send({ ...copy, proposalId })).toEqual({ outcome: "refused" });
      expect(await send(copy)).toMatchObject({
        outcome: "preview",
        canEdit: false,
        base64: Buffer.from("Revenue was changed.").toString("base64"),
      });
      expect(readFileSync(file, "utf8")).toBe("Edited elsewhere.");
      const latest = await send({ kind: "open", ...ids });
      if (latest.outcome !== "preview" || !latest.revision) throw new Error("No latest revision");
      expect(latest.text).toBe("Edited elsewhere.");
      writeFileSync(file, "Edited again.");
      expect(await send({ kind: "refresh", ...ids, expectedRevision: latest.revision })).toEqual({
        outcome: "refused",
      });
      expect(readFileSync(file, "utf8")).toBe("Edited again.");
    }));
  it("checks the published local identity after authority was lost before acknowledgement", () =>
    fixture(
      async ({ tool, state, send, propose, flags, ids, loseAccessAfterWrite, reopen, file }) => {
        expect(await propose("stable", "down")).toEqual({ outcome: "review" });
        const proposalId = (await state()).proposal?.proposalId;
        if (!proposalId) throw new Error("No change");
        loseAccessAfterWrite();
        expect(await send({ kind: "save", ...ids, proposalId, remember: false })).toEqual({
          outcome: "unconfirmed",
        });
        expect(readFileSync(file, "utf8")).toBe("Revenue was down.");
        reopen();
        flags.current = true;
        expect((await state()).status).toBe("unconfirmed");
        expect(await tool({ kind: "list" })).toEqual({ files: [] });
        expect(await send({ kind: "check", ...ids })).toEqual({ outcome: "saved-locally" });
        expect((await state()).needsReview).toBe(true);
        expect(readFileSync(file, "utf8")).toBe("Revenue was down.");
      },
    ));
  it("requires turn ownership even when a failed send lost its cleanup reply", () =>
    fixture(async ({ tool, propose, flags, ids }) => {
      flags.attached = false;
      expect(await tool({ kind: "list" })).toEqual({ files: [] });
      expect(await tool({ kind: "read", linkId: ids.linkId })).toEqual({ outcome: "refused" });
      expect(await propose("stable", "up")).toEqual({ outcome: "refused" });
      flags.attached = true;
      expect(await tool({ kind: "read", linkId: ids.linkId })).toMatchObject({
        text: "Revenue was stable.",
      });
    }));
  it("keeps edits paused across restart after access changes until the person reviews the file again", () =>
    fixture(async ({ state, propose, approve, ids, send, pause, reopen }) => {
      expect(await propose("stable", "down")).toEqual({ outcome: "review" });
      await approve(true);
      pause();
      reopen();
      expect(await state()).toMatchObject({ remembered: false, needsReview: true });
      expect(await propose("down", "up")).toEqual({ outcome: "refused" });
      const file = await send({ kind: "open", ...ids });
      if (file.outcome !== "preview" || !file.revision) throw new Error("No preview");
      expect(await send({ kind: "refresh", ...ids, expectedRevision: file.revision })).toEqual({
        outcome: "ok",
      });
      expect(await propose("down", "up")).toEqual({ outcome: "review" });
    }));
  it("keeps a reviewed outside change distinct from a verified save", () =>
    fixture(async ({ send, file, state, ids, propose, approve, tool }) => {
      expect(await propose("stable", "down")).toEqual({ outcome: "review" });
      await approve(true);
      writeFileSync(file, "Updated by a colleague.");
      const latest = await send({ kind: "open", ...ids });
      if (latest.outcome !== "preview" || !latest.revision) throw new Error("Missing preview");
      expect(await state()).toMatchObject({ remembered: false, status: "conflict" });
      expect(await send({ kind: "refresh", ...ids, expectedRevision: latest.revision })).toEqual({
        outcome: "ok",
      });
      expect(await state()).toMatchObject({ remembered: false, status: "linked" });
      expect(await tool({ kind: "read", linkId: ids.linkId })).toMatchObject({
        text: "Updated by a colleague.",
      });
    }));
  it("measures the escaped tool answer before offering, accepting or proposing an edit", () =>
    fixture(async ({ file, ids, send, propose }) => {
      const large = "ø".repeat(40000);
      expect(await propose("stable", large)).toEqual({ outcome: "refused" });
      writeFileSync(file, large);
      const preview = await send({ kind: "open", ...ids });
      if (preview.outcome !== "preview" || !preview.revision) throw new Error("Missing preview");
      expect(preview.canEdit).toBe(false);
      expect(await send({ kind: "refresh", ...ids, expectedRevision: preview.revision })).toEqual({
        outcome: "refused",
      });
    }));
  it("does not follow an outside edit between compare and restore, or revive cleared data", () =>
    fixture(async ({ send, propose, approve, ids, history, file, reopen }) => {
      await send({ kind: "history-policy", threadId: ids.threadId, enabled: true });
      await propose("stable", "up");
      await approve();
      const first = (await history())[0];
      if (!first) throw new Error("Missing entry");
      const compare = await send({ kind: "compare", ...ids, from: first.id, to: "current" });
      if (compare.outcome !== "compare" || !compare.restoreId) throw new Error("Missing preview");
      writeFileSync(file, "Someone else's changes");
      expect(await send({ kind: "restore", ...ids, restoreId: compare.restoreId })).toEqual({
        outcome: "conflict",
      });
      expect(readFileSync(file, "utf8")).toBe("Someone else's changes");
      await send({ kind: "clear-history", threadId: ids.threadId });
      reopen();
      expect(await history()).toHaveLength(0);
    }));
});
