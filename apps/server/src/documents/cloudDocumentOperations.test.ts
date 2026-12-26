import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createCloudDocumentOperations } from "./cloudDocumentOperations";
import type {
  CloudDocumentAdapter,
  CloudDocumentSnapshot,
  CloudDocumentAccess,
  CloudDocumentMutation,
  CloudDocumentEdit,
  CloudDocumentScope,
  CloudDocumentJournal,
} from "./cloudDocumentTypes";

const paragraph = { kind: "paragraph", anchor: "section:1", text: "Revised terms" } as const;
const shape = { kind: "shape", anchor: "slide:1/title", text: "Revised title" } as const;
const formula = { kind: "formula", anchor: "Budget!A1", text: "=SUM(B2:B9)" } as const;
const bytes = { kind: "bytes", bytes: Uint8Array.of(1, 2, 3) } as const;

function documentCase(
  edit: CloudDocumentEdit = paragraph,
  mode: "work" | "code" = "work",
  route: CloudDocumentAccess["source"]["route"] = "personal",
) {
  const scope: CloudDocumentScope = {
    mode,
    principalId: randomUUID(),
    projectId: randomUUID(),
    threadId: randomUUID(),
    bindingId: randomUUID(),
    actor: "person",
  };
  const opaqueRef = randomUUID();
  const source = {
    route,
    account: "account-a",
    ...(edit.kind === "bytes" ? { tenant: "tenant-a", drive: "drive-a" } : {}),
    item: "file-a",
    service: (
      { paragraph: "docs", shape: "slides", formula: "sheets", bytes: "onedrive" } as const
    )[edit.kind],
    kind: "document",
  } as const;
  const access: CloudDocumentAccess = {
    source,
    connectionId: randomUUID(),
    generation: 1,
    plan: false,
    permission: "read-write",
    condition: edit.kind === "bytes" ? "final-etag" : "required-revision",
    exclusiveCreate: false,
  };
  const authorize = vi.fn(
    (_scope: CloudDocumentScope, ref: string): CloudDocumentAccess | undefined =>
      ref === opaqueRef ? access : undefined,
  );
  const original =
    edit.kind === "bytes"
      ? { kind: "bytes" as const, bytes: Uint8Array.of(0) }
      : { ...edit, text: "Original" };
  let current: CloudDocumentSnapshot = {
    source,
    version: '"v1"',
    content: original,
    ...(edit.kind === "bytes" ? { copyFormat: "xlsx" } : {}),
  };
  const read = vi.fn<CloudDocumentAdapter["read"]>(async () => current);
  const write = vi.fn<CloudDocumentAdapter["write"]>(async (request: CloudDocumentMutation) => {
    if (request.kind !== "replace" || request.expectedVersion !== current.version)
      return { outcome: "conflict" } as const;
    current = { ...current, version: '"v2"', content: request.edit };
    return { outcome: "committed", source, version: current.version } as const;
  });
  let pending: string | undefined;
  const used = new Set<string>();
  const journal: CloudDocumentJournal = {
    claim: vi.fn((input) => {
      if (used.has(input.operationId) || pending !== undefined) return false;
      pending = input.operationId;
      used.add(input.operationId);
      return true;
    }),
    finish: vi.fn((_source, _id, outcome) => {
      if (outcome !== "unconfirmed") pending = undefined;
    }),
    pending: vi.fn(() => pending),
  };
  const evidence = vi.fn<NonNullable<CloudDocumentAdapter["evidence"]>>();
  const service = createCloudDocumentOperations({
    authorize,
    adapter: { read, write, evidence },
    journal,
  });
  async function prepare() {
    const opened = await service.open(scope, {
      opaqueRef,
      ...(edit.kind === "bytes" ? {} : { anchor: edit.anchor }),
    });
    if (opened.outcome !== "opened") throw new Error("Expected an authorized selection");
    return { opaqueRef, revision: opened.revision, operationId: randomUUID(), edit };
  }
  return {
    scope,
    opaqueRef,
    source,
    access,
    authorize,
    read,
    write,
    journal,
    service,
    prepare,
    evidence,
    current: () => current,
  };
}

describe("cloud document commits", () => {
  it("refuses an unverified vendor connection without any fallback to a direct grant", async () => {
    const file = documentCase(paragraph, "work", "composio");
    expect(await file.service.open(file.scope, { opaqueRef: file.opaqueRef })).toEqual({
      outcome: "refused",
    });
    expect(file.read).not.toHaveBeenCalled();
    expect(file.write).not.toHaveBeenCalled();
  });
  for (const mode of ["work", "code"] as const) {
    for (const route of ["personal", "experiment"] as const) {
      it.each([paragraph, shape])(
        `reads back a single $kind edit with a verified ${route} fixture in ${mode}`,
        async (edit) => {
          const file = documentCase(edit, mode, route);
          const command = await file.prepare();
          const result = await file.service.save(file.scope, command);
          expect(result).toMatchObject({
            outcome: "saved",
            opaqueRef: command.opaqueRef,
            revision: expect.not.stringMatching(/v2/),
          });
          expect(file.write).toHaveBeenCalledTimes(1);
          expect(file.write.mock.calls[0]?.[0]).toMatchObject({
            kind: "replace",
            expectedVersion: '"v1"',
            edit,
          });
          expect(file.read).toHaveBeenCalledTimes(3);
        },
      );
    }
  }
  it.each([true, false])(
    "reports Sheets as copy-only only when the source permits a copy (%s)",
    async (canCopy) => {
      const file = documentCase(formula);
      file.read.mockResolvedValue({ ...file.current(), canSave: false, canCopy });
      const command = await file.prepare();
      const expected = canCopy ? "copy-only" : "refused";
      expect(await file.service.save(file.scope, command)).toEqual({ outcome: expected });
      expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: expected });
      expect(file.write).not.toHaveBeenCalled();
      if (canCopy)
        expect(file.service.draft(file.scope, command)).toMatchObject({
          outcome: "copy-only",
          edit: formula,
        });
    },
  );
  it("offers a copy for Sheets even if the adapter advertises a revision condition", async () => {
    const file = documentCase(formula);
    expect(await file.service.save(file.scope, await file.prepare())).toEqual({
      outcome: "copy-only",
    });
    expect(file.write).not.toHaveBeenCalled();
  });
  it("does not replay a write after a lost reply", async () => {
    const file = documentCase(bytes, "work", "microsoft");
    const command = await file.prepare();
    file.write.mockRejectedValueOnce(new Error("private provider diagnostics"));
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "unconfirmed" });
    await file.service.save(file.scope, command);
    expect(file.write).toHaveBeenCalledTimes(1);
  });
});

describe("authority and interrupted saves", () => {
  it.each(["work", "code"] as const)(
    "keeps the edit with its author and turn binding in %s",
    async (mode) => {
      const file = documentCase(paragraph, mode);
      const agent = { ...file.scope, actor: "agent" as const, turnId: randomUUID() };
      const command = await file.prepare();
      expect(await file.service.save(agent, command)).toEqual({ outcome: "refused" });
      for (const key of ["bindingId", "projectId", "threadId", "principalId"] as const)
        expect(await file.service.save({ ...file.scope, [key]: randomUUID() }, command)).toEqual({
          outcome: "refused",
        });
      const opened = await file.service.open(agent, { opaqueRef: command.opaqueRef });
      if (opened.outcome !== "opened") throw new Error("Agent should see the permitted selection.");
      const edit = { ...command, revision: opened.revision };
      expect(await file.service.save({ ...agent, turnId: randomUUID() }, edit)).toEqual({
        outcome: "refused",
      });
      expect(await file.service.save(agent, edit)).toMatchObject({ outcome: "saved" });
      expect(file.write).toHaveBeenCalledTimes(1);
      expect(file.journal.claim).toHaveBeenCalledWith(
        expect.objectContaining({ actor: "agent", operationId: edit.operationId }),
      );
    },
  );

  it("denies Plan, missing approval, the wrong selection and a changed binding before dispatch", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const deny = async () =>
      expect(await file.service.save(file.scope, command)).toEqual({ outcome: "refused" });
    file.authorize.mockReturnValueOnce(undefined);
    await deny();
    file.authorize.mockReturnValueOnce({ ...file.access, plan: true });
    await deny();
    for (const key of ["account", "drive", "tenant", "item"] as const) {
      file.authorize.mockReturnValueOnce({
        ...file.access,
        source: { ...file.source, [key]: "other" },
      });
      await deny();
    }
    expect(
      await file.service.save(file.scope, {
        ...command,
        edit: { ...paragraph, anchor: "paragraph:2" },
      }),
    ).toEqual({ outcome: "refused" });
    file.read.mockImplementationOnce(async () => {
      file.authorize.mockReturnValue(undefined);
      return file.current();
    });
    await deny();
    expect(file.write).not.toHaveBeenCalled();
    expect(file.journal.claim).not.toHaveBeenCalled();
  });

  it("honors provider capability loss on open and immediately before commit", async () => {
    const file = documentCase();
    const command = await file.prepare();
    file.read.mockResolvedValue({ ...file.current(), canSave: false, canCopy: false });
    const opened = await file.service.open(file.scope, command);
    expect(opened).toMatchObject({ outcome: "opened", canSave: false, canCopy: false });
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "refused" });
    expect(file.write).not.toHaveBeenCalled();
  });

  it("keeps a stale proposal without uploading and exposes a fresh authorized comparison", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const changed = { ...paragraph, text: "Collaborator content" };
    file.read.mockResolvedValue({ ...file.current(), version: "v3", content: changed });
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "conflict" });
    expect(file.write).not.toHaveBeenCalled();
    // A lost response to Save must not strand a known conflict behind Check result.
    expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: "conflict" });
    expect(file.evidence).not.toHaveBeenCalled();
    const reloaded = await file.service.open(file.scope, command);
    expect(reloaded).toMatchObject({
      content: changed,
      draft: { outcome: "conflict", revision: command.revision, edit: paragraph },
    });
    expect(file.service.draft({ ...file.scope, threadId: randomUUID() }, command)).toBeUndefined();
    file.authorize.mockReturnValue({
      ...file.access,
      source: { ...file.source, account: "other" },
    });
    expect(file.service.draft(file.scope, command)).toBeUndefined();
    expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: "refused" });
    file.authorize.mockReturnValue({ ...file.access, generation: 2 });
    expect(await file.service.open(file.scope, command)).toMatchObject({
      draft: { edit: paragraph },
    });
    expect(await file.service.save(file.scope, { ...command, operationId: randomUUID() })).toEqual({
      outcome: "refused",
    });
  });

  it("serializes the same source through commit and read-back, then detects a stale second change", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const second = {
      ...command,
      operationId: randomUUID(),
      edit: { ...paragraph, text: "Second" },
    };
    const [a, b] = await Promise.all([
      file.service.save(file.scope, command),
      file.service.save(file.scope, second),
    ]);
    expect(a.outcome).toBe("saved");
    expect(b.outcome).toBe("conflict");
    expect(file.write).toHaveBeenCalledTimes(1);
  });

  it("waits for the matching baseline check and returns its conflict without dispatch", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const baseline = Promise.withResolvers<CloudDocumentSnapshot>();
    file.read.mockReturnValueOnce(baseline.promise);
    const saving = file.service.save(file.scope, command);
    expect(file.read).toHaveBeenCalledTimes(2);
    const checking = file.service.reconcile(file.scope, command);
    expect(
      await file.service.reconcile({ ...file.scope, threadId: randomUUID() }, command),
    ).toEqual({ outcome: "refused" });
    expect(
      await file.service.reconcile(file.scope, { ...command, operationId: randomUUID() }),
    ).toEqual({ outcome: "refused" });
    baseline.resolve({ ...file.current(), version: "changed" });
    expect(await saving).toEqual({ outcome: "conflict" });
    expect(await checking).toEqual({ outcome: "conflict" });
    expect(file.write).not.toHaveBeenCalled();
    expect(file.journal.claim).not.toHaveBeenCalled();
    expect(file.evidence).not.toHaveBeenCalled();
  });

  it.each(["unchanged", "renewed", "revoked", "different"] as const)(
    "rechecks the grant before returning a superseded conflict to a waiting check (%s)",
    async (grant) => {
      const file = documentCase();
      const first = await file.prepare();
      const second = {
        ...first,
        operationId: randomUUID(),
        edit: { ...paragraph, text: "Second proposal" },
      };
      const baseline = Promise.withResolvers<CloudDocumentSnapshot>();
      const changed = { ...file.current(), version: "changed" };
      const alias = randomUUID();
      const renewed = { ...file.access, generation: 2 };
      let access: CloudDocumentAccess | undefined = grant === "different" ? renewed : file.access;
      file.authorize.mockImplementation((_, ref) => (ref === alias ? access : file.access));
      file.read.mockReturnValueOnce(baseline.promise).mockImplementationOnce(async () => {
        if (grant === "renewed") access = renewed;
        if (grant === "revoked") access = undefined;
        return changed;
      });
      const saveFirst = file.service.save(file.scope, first);
      const checkFirst = file.service.reconcile(file.scope, first);
      const saveSecond = file.service.save(file.scope, second);
      const queuedCheck = file.service.reconcile(file.scope, { ...first, opaqueRef: alias });
      expect(
        await file.service.reconcile({ ...file.scope, bindingId: randomUUID() }, first),
      ).toEqual({ outcome: "refused" });
      baseline.resolve(changed);
      expect(await saveFirst).toEqual({ outcome: "conflict" });
      expect(await checkFirst).toEqual({ outcome: "conflict" });
      expect(await saveSecond).toEqual({ outcome: "conflict" });
      expect(file.service.draft(file.scope, first)).toBeUndefined();
      expect(file.service.draft(file.scope, second)).toMatchObject({ edit: second.edit });
      expect(await queuedCheck).toEqual({
        outcome: grant === "unchanged" ? "conflict" : "refused",
      });
      expect(await file.service.reconcile(file.scope, first)).toEqual({ outcome: "refused" });
      expect(file.write).not.toHaveBeenCalled();
      expect(file.journal.claim).not.toHaveBeenCalled();
      expect(file.evidence).not.toHaveBeenCalled();
    },
  );

  it("keeps an earlier conflict for checks that start during the next save's baseline", async () => {
    const file = documentCase();
    const first = await file.prepare();
    const changed = { ...file.current(), version: "changed" };
    file.read.mockResolvedValueOnce(changed);
    expect(await file.service.save(file.scope, first)).toEqual({ outcome: "conflict" });
    expect(await file.service.reconcile(file.scope, first)).toEqual({ outcome: "conflict" });
    const baseline = Promise.withResolvers<CloudDocumentSnapshot>();
    file.read.mockReturnValueOnce(baseline.promise);
    const next = file.service.save(file.scope, { ...first, operationId: randomUUID() });
    const checking = file.service.reconcile(file.scope, first);
    const other = randomUUID();
    file.authorize.mockImplementation((_, ref) =>
      ref === other ? { ...file.access, generation: 2 } : file.access,
    );
    const changedGrant = file.service.reconcile(file.scope, { ...first, opaqueRef: other });
    baseline.resolve(changed);
    expect(await next).toEqual({ outcome: "conflict" });
    expect(await checking).toEqual({ outcome: "conflict" });
    expect(await changedGrant).toEqual({ outcome: "refused" });
    expect(await file.service.reconcile(file.scope, first)).toEqual({ outcome: "refused" });
    expect(file.service.draft(file.scope, first)).toBeUndefined();
    expect(file.write).not.toHaveBeenCalled();
    expect(file.evidence).not.toHaveBeenCalled();
  });

  it("uses the receipt that arrived while Check result waited for the save", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    file.write.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      file.read.mockResolvedValueOnce(undefined).mockResolvedValue({
        source: file.source,
        version: "after",
        content: paragraph,
      });
      return { outcome: "committed", source: file.source, version: "after" };
    });
    const saving = file.service.save(file.scope, command);
    await started.promise;
    const checking = file.service.reconcile(file.scope, command);
    release.resolve();
    expect(await saving).toEqual({ outcome: "unconfirmed" });
    expect(await checking).toMatchObject({ outcome: "saved", opaqueRef: file.opaqueRef });
    expect(file.evidence).not.toHaveBeenCalled();
    expect(file.write).toHaveBeenCalledTimes(1);
    expect(file.service.draft(file.scope, command)).toBeUndefined();
  });

  it.each(["conflict", "refused"] as const)(
    "recovers the %s outcome after a temporary journal failure",
    async (outcome) => {
      const file = documentCase();
      const command = await file.prepare();
      file.write.mockResolvedValueOnce({ outcome });
      vi.mocked(file.journal.finish).mockImplementationOnce(() => {
        throw new Error("Journal temporarily unavailable");
      });
      expect(await file.service.save(file.scope, command)).toEqual({ outcome: "unconfirmed" });
      file.authorize.mockReturnValueOnce(undefined);
      expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: "refused" });
      if (outcome === "refused") {
        file.authorize.mockReturnValue({ ...file.access, generation: 2 });
        expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: "refused" });
        file.authorize.mockReturnValue(file.access);
      }
      expect(file.journal.finish).toHaveBeenCalledTimes(1);
      expect(await file.service.reconcile(file.scope, command)).toEqual(
        outcome === "refused" ? { outcome: "write-refused", operation: "replace" } : { outcome },
      );
      expect(file.journal.finish).toHaveBeenLastCalledWith(
        expect.any(String),
        command.operationId,
        outcome,
        undefined,
      );
      expect(file.evidence).not.toHaveBeenCalled();
      expect(file.write).toHaveBeenCalledTimes(1);
      if (outcome === "conflict")
        expect(file.service.draft(file.scope, command)).toMatchObject({ outcome, edit: paragraph });
      else expect(file.service.draft(file.scope, command)).toBeUndefined();
    },
  );

  it("reopens the pending paragraph only for its owner and respects an explicit selection", async () => {
    const edit = { ...paragraph, anchor: "3" };
    const file = documentCase(edit, "code");
    const command = await file.prepare();
    file.write.mockResolvedValueOnce({ outcome: "unconfirmed" });
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "unconfirmed" });
    file.read.mockImplementation(async (_, anchor = "1") => ({
      ...file.current(),
      content: { ...paragraph, anchor, text: "Current " + anchor },
    }));
    const { opaqueRef, operationId } = command;
    const elsewhere = await file.service.open(
      { ...file.scope, bindingId: randomUUID() },
      { opaqueRef },
    );
    expect(elsewhere).toMatchObject({ content: { anchor: "1" }, canSave: false });
    expect(elsewhere).not.toHaveProperty("pendingOperationId");
    expect(elsewhere).not.toHaveProperty("draft");
    const selected = await file.service.open(file.scope, { opaqueRef, anchor: "2" });
    expect(selected).toMatchObject({ content: { anchor: "2" }, pendingOperationId: operationId });
    expect(selected).not.toHaveProperty("draft");
    file.read.mockClear().mockImplementationOnce(async () => {
      file.authorize.mockReturnValue({ ...file.access, generation: 2 });
      return undefined;
    });
    expect(await file.service.open(file.scope, { opaqueRef })).toEqual({ outcome: "refused" });
    expect(file.read).toHaveBeenCalledTimes(1);
    file.read
      .mockClear()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => {
        file.authorize.mockReturnValue(undefined);
        return { ...file.current(), content: { ...paragraph, anchor: "1" } };
      });
    expect(await file.service.open(file.scope, { opaqueRef })).toEqual({ outcome: "refused" });
    expect(file.read).toHaveBeenCalledTimes(2);
    file.authorize.mockReturnValue({ ...file.access, generation: 2 });
    expect(await file.service.open(file.scope, { opaqueRef })).toMatchObject({
      content: { anchor: "3", text: "Current 3" },
      draft: { edit, operationId, outcome: "unconfirmed" },
      pendingOperationId: operationId,
      canCopy: false,
      canSave: false,
    });
    expect(file.write).toHaveBeenCalledTimes(1);
  });

  it("hides a disconnected draft and requires fresh evidence instead of trusting a late reply", async () => {
    const file = documentCase();
    const command = await file.prepare();
    file.write.mockImplementationOnce(async () => {
      file.authorize.mockReturnValue(undefined);
      return { outcome: "committed", source: file.source, version: "v2" };
    });
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "unconfirmed" });
    expect(file.service.draft(file.scope, command)).toBeUndefined();
    expect(file.read).toHaveBeenCalledTimes(2);
    file.authorize.mockReturnValue({ ...file.access, generation: 2 });
    file.read.mockResolvedValue({ ...file.current(), version: "v2", content: paragraph });
    expect(await file.service.open(file.scope, command)).toMatchObject({
      canSave: false,
      draft: { outcome: "unconfirmed", edit: paragraph },
    });
    expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: "unconfirmed" });
    file.evidence.mockResolvedValueOnce({
      outcome: "committed",
      source: file.source,
      version: "v2",
    });
    expect(await file.service.reconcile(file.scope, command)).toMatchObject({ outcome: "saved" });
    expect(file.write).toHaveBeenCalledTimes(1);
    expect(file.service.draft(file.scope, command)).toBeUndefined();
  });

  it("requires evidence after losing the receipt even when the fresh content happens to match", async () => {
    const file = documentCase();
    const command = await file.prepare();
    file.write.mockRejectedValueOnce(new Error("request interrupted"));
    await file.service.save(file.scope, command);
    file.read.mockResolvedValue({ ...file.current(), version: "v2", content: paragraph });
    expect(await file.service.reconcile(file.scope, command)).toEqual({ outcome: "unconfirmed" });
    expect(await file.service.save(file.scope, { ...command, operationId: randomUUID() })).toEqual({
      outcome: "refused",
    });
    file.evidence.mockResolvedValueOnce({
      outcome: "committed",
      source: file.source,
      version: "v2",
    });
    expect(await file.service.reconcile(file.scope, command)).toMatchObject({ outcome: "saved" });
    expect(file.write).toHaveBeenCalledTimes(1);
  });
});

describe("OneDrive final condition and read-back", () => {
  it("commits a snapshot of staged bytes exactly once using the observed strong ETag", async () => {
    const proposed = { kind: "bytes" as const, bytes: Uint8Array.of(8, 9) };
    const file = documentCase(proposed, "code", "microsoft");
    const command = await file.prepare();
    const saving = file.service.save(file.scope, command);
    proposed.bytes.fill(0);
    expect(await saving).toMatchObject({ outcome: "saved" });
    expect(file.write.mock.calls[0]?.[0]).toMatchObject({
      kind: "replace",
      expectedVersion: '"v1"',
      edit: { kind: "bytes", bytes: Uint8Array.of(8, 9) },
    });
    expect(file.journal.finish).toHaveBeenCalledWith(
      expect.any(String),
      command.operationId,
      "saved",
      expect.any(String),
    );
    expect(JSON.stringify(vi.mocked(file.journal.claim).mock.calls)).not.toContain("account-a");
  });

  it.each(["*", 'W/"v1"', '"v1", "v2"'])(
    "does not offer a conditional replacement for %s",
    async (version) => {
      const file = documentCase(bytes, "work", "microsoft");
      file.read.mockResolvedValue({ ...file.current(), version });
      expect(await file.service.save(file.scope, await file.prepare())).toEqual({
        outcome: "copy-only",
      });
      expect(file.write).not.toHaveBeenCalled();
    },
  );

  it("declines a session-start condition and keeps both changes on a final precondition failure", async () => {
    const file = documentCase(bytes, "work", "microsoft");
    file.authorize.mockReturnValue({ ...file.access, condition: "session-start" });
    expect(await file.service.save(file.scope, await file.prepare())).toEqual({
      outcome: "copy-only",
    });
    expect(file.write).not.toHaveBeenCalled();
    file.authorize.mockReturnValue(file.access);
    file.write.mockResolvedValueOnce({ outcome: "conflict" });
    const command = await file.prepare();
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "conflict" });
    expect(file.service.draft(file.scope, command)).toMatchObject({
      edit: bytes,
      outcome: "conflict",
    });
    expect(file.write).toHaveBeenCalledTimes(1);
  });

  it.each(["version", "content", "drive", "receipt"] as const)(
    "treats a mismatched %s as unconfirmed",
    async (mismatch) => {
      const file = documentCase(bytes, "work", "microsoft");
      const command = await file.prepare();
      file.read.mockResolvedValueOnce(file.current());
      const observed = { ...file.current(), version: '"v2"', content: bytes };
      switch (mismatch) {
        case "version":
          file.read.mockResolvedValueOnce({ ...observed, version: "v3" });
          break;
        case "content":
          file.read.mockResolvedValueOnce({
            ...observed,
            content: { kind: "bytes", bytes: Uint8Array.of(0) },
          });
          break;
        case "drive":
          file.read.mockResolvedValueOnce({
            ...observed,
            source: { ...file.source, drive: "home" },
          });
          break;
        case "receipt":
          file.write.mockResolvedValueOnce({
            outcome: "committed",
            source: { ...file.source, item: "wrong" },
            version: '"v2"',
          });
          break;
      }
      expect(await file.service.save(file.scope, command)).toEqual({ outcome: "unconfirmed" });
      expect(file.service.draft(file.scope, command)).toMatchObject({
        edit: bytes,
        outcome: "unconfirmed",
      });
    },
  );
});

describe("bounded document proposals", () => {
  it("releases refused reads, denied dispatches and journal failures before admitting the next save", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const next = () => ({ ...command, operationId: randomUUID() });
    for (let attempt = 0; attempt < 70; attempt++) {
      const rejected = next();
      if (attempt % 3 === 0) file.read.mockResolvedValueOnce(undefined);
      else if (attempt % 3 === 1)
        vi.mocked(file.journal.claim).mockImplementationOnce(() => {
          throw new Error("journal unavailable");
        });
      else file.write.mockResolvedValueOnce({ outcome: "refused" });
      expect(await file.service.save(file.scope, rejected)).toEqual({ outcome: "refused" });
      expect(file.service.draft(file.scope, rejected)).toBeUndefined();
    }
    expect(await file.service.save(file.scope, next())).toMatchObject({ outcome: "saved" });
  });

  it("retains only the latest conflicting edit to a selection and clears it after a corrected save", async () => {
    const file = documentCase();
    const command = await file.prepare();
    const edit = (i: number) => ({
      ...command,
      operationId: randomUUID(),
      edit: { ...paragraph, text: "Proposal " + i },
    });
    for (let i = 0; i < 70; i++) {
      const proposed = edit(i);
      file.read.mockResolvedValueOnce({ ...file.current(), version: "stale" });
      expect(await file.service.save(file.scope, proposed)).toEqual({ outcome: "conflict" });
    }
    expect(await file.service.open(file.scope, command)).toMatchObject({
      draft: { edit: { text: "Proposal 69" } },
    });
    expect(await file.service.save(file.scope, edit(70))).toMatchObject({ outcome: "saved" });
    expect(await file.service.open(file.scope, command)).not.toHaveProperty("draft");
  });

  it("keeps a prior proposal when a corrected save fails before dispatch", async () => {
    const file = documentCase();
    const command = await file.prepare();
    file.write.mockResolvedValueOnce({ outcome: "conflict" });
    expect(await file.service.save(file.scope, command)).toEqual({ outcome: "conflict" });
    file.read.mockResolvedValueOnce(undefined);
    await file.service.save(file.scope, {
      ...command,
      operationId: randomUUID(),
      edit: { ...paragraph, text: "Unverified" },
    });
    expect(await file.service.open(file.scope, command)).toMatchObject({
      draft: { edit: paragraph, outcome: "conflict" },
    });
  });

  it("does not keep a stale copy-only edit after a corrected proposal", async () => {
    const file = documentCase(formula);
    const command = await file.prepare();
    for (let i = 0; i < 70; i++) {
      const result = await file.service.save(file.scope, {
        ...command,
        operationId: randomUUID(),
        edit: { ...formula, text: "=" + i },
      });
      expect(result.outcome).toBe("copy-only");
    }
    expect(await file.service.open(file.scope, command)).toMatchObject({
      draft: { edit: { text: "=69" } },
    });
  });

  it("gives the person's window the text beside the selection, and an agent only its selection", async () => {
    const file = documentCase(formula);
    const { opaqueRef } = await file.prepare();
    const passages = [{ anchor: "1", text: "Beside the selection" }];
    file.read.mockResolvedValue({ ...file.current(), passages });
    expect(await file.service.open(file.scope, { opaqueRef })).toMatchObject({ passages });
    const agent = { ...file.scope, actor: "agent" as const, turnId: randomUUID() };
    const opened = await file.service.open(agent, { opaqueRef });
    expect(opened.outcome).toBe("opened");
    expect(opened).not.toHaveProperty("passages");
  });

  it("admits a correction at capacity without evicting another selection or author", async () => {
    const file = documentCase(formula);
    const first = await file.prepare();
    const { opaqueRef } = first;
    expect(await file.service.save(file.scope, first)).toEqual({ outcome: "copy-only" });
    const agent = { ...file.scope, actor: "agent" as const, turnId: randomUUID() };
    const selected = await file.service.open(agent, { opaqueRef });
    if (selected.outcome !== "opened") throw new Error("Expected an agent selection.");
    const other = { ...first, operationId: randomUUID(), revision: selected.revision };
    expect(await file.service.save(agent, other)).toEqual({ outcome: "copy-only" });
    for (let row = 2; row <= 64; row++) {
      const edit = { ...formula, anchor: "Budget!A" + row };
      file.read.mockResolvedValueOnce({ ...file.current(), content: edit });
      const opened = await file.service.open(file.scope, { opaqueRef, anchor: edit.anchor });
      if (opened.outcome !== "opened") throw new Error("Expected a distinct selection.");
      const result = await file.service.save(file.scope, {
        opaqueRef,
        revision: opened.revision,
        operationId: randomUUID(),
        edit,
      });
      expect(result.outcome).toBe(row === 64 ? "refused" : "copy-only");
    }
    const correction = { ...first, operationId: randomUUID(), edit: { ...formula, text: "=42" } };
    expect(await file.service.save(file.scope, correction)).toEqual({ outcome: "copy-only" });
    expect(file.service.draft(file.scope, first)).toBeUndefined();
    expect(file.service.draft(agent, other)).toMatchObject({ edit: formula });
    expect(file.service.draft(file.scope, correction)).toMatchObject({ edit: correction.edit });
  });
});
