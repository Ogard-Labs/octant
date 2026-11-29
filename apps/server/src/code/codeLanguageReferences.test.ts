import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { MAX_LANGUAGE_SERVER_LOG_ENTRIES } from "./codeLanguageService";
import { codeLanguageReferencesFixture as fixture } from "./codeLanguageReferencesTestFixtures";
describe("current document references through real companion and controlled stdio", () => {
  it("serves project intelligence on the acknowledged draft and rejects changed document revisions", async () => {
    const f = fixture({ intelligenceCapabilities: true });
    const opened = await f.open();
    if (
      opened.status !== "synced" ||
      opened.documentVersion === undefined ||
      opened.documentRevision === undefined
    )
      throw Error("Missing acknowledgement");
    f.state.controls.result = [{ label: "projectValue", insertText: "projectValue" }];
    const request = {
      kind: "intelligence" as const,
      feature: "completion" as const,
      threadId: f.state.thread.id,
      checkoutId: f.state.thread.checkoutId,
      fileId: f.fileId,
      position: { line: 1, character: 13 },
      expectedVersion: opened.documentVersion,
      expectedRevision: opened.documentRevision,
    };
    expect(await f.service.read(f.caller, request)).toMatchObject({
      status: "intelligence",
      feature: "completion",
      items: [{ label: "projectValue" }],
    });
    await f.service.syncDocument(f.caller, {
      kind: "change",
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      fileId: f.fileId,
      text: "changed",
      expectedRevision: opened.documentRevision,
    });
    expect(await f.service.read(f.caller, request)).toEqual({ status: "stale" });
  });
  it("prepares a bounded cross-file rename in Plan and only offers command-free quick fixes", async () => {
    const f = fixture({ editCapabilities: true });
    await f.open();
    const range = { start: { line: 0, character: 13 }, end: { line: 0, character: 18 } };
    const changes = {
      [pathToFileURL(join(f.checkout, "a.ts")).href]: [{ range, newText: "renamed" }],
      [pathToFileURL(join(f.checkout, "b.ts")).href]: [
        {
          range: { start: { line: 0, character: 9 }, end: { line: 0, character: 14 } },
          newText: "renamed",
        },
      ],
    };
    f.state.controls.result = { changes };
    expect(await f.edits()).toMatchObject({
      status: "edit-previews",
      previews: [
        { files: [{ path: "a.ts", after: "export const renamed = 1;\n" }, { path: "b.ts" }] },
      ],
    });
    f.notify("textDocument/publishDiagnostics", {
      uri: pathToFileURL(join(f.checkout, "b.ts")).href,
      diagnostics: [{ range, message: "Missing import", code: 123 }],
    });
    f.state.controls.result = [
      { title: "Run command", command: { command: "unsafe" }, edit: { changes } },
      { title: "Fix import", edit: { changes } },
    ];
    expect(await f.edits("quick-fixes")).toMatchObject({
      status: "edit-previews",
      previews: [{ title: "Fix import" }],
    });
    expect(
      f.received.find((call) => call.method === "textDocument/codeAction")?.params,
    ).toMatchObject({
      context: { diagnostics: [expect.objectContaining({ code: 123 })], only: ["quickfix"] },
    });
    expect(f.received.some((call) => call.method === "workspace/executeCommand")).toBe(false);
    f.state.controls.result = {
      changes: { [pathToFileURL(join(f.checkout, "escape.ts")).href]: [{ range, newText: "bad" }] },
    };
    expect(await f.edits()).toEqual({ status: "edit-unavailable", reason: "unsafe-edit" });
  });
  it("refuses a closed rename target changed while the server calculates its edits", async () => {
    const f = fixture({ editCapabilities: true });
    await f.open();
    const uri = pathToFileURL(join(f.checkout, "a.ts")).href;
    f.state.controls.result = {
      changes: {
        [uri]: [
          {
            range: { start: { line: 0, character: 13 }, end: { line: 0, character: 18 } },
            newText: "renamed",
          },
        ],
      },
    };
    f.state.controls.beforeEdit = async () => {
      writeFileSync(join(f.checkout, "a.ts"), "unrelated replacement contents\n");
    };
    expect(await f.edits()).toMatchObject({ status: "edit-unavailable", reason: "invalid-edit" });
  });
  it("includes current pull diagnostics when requesting a quick fix", async () => {
    const f = fixture({ editCapabilities: true, pullsDiagnostics: true });
    await f.open();
    f.state.controls.diagnostics = [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } },
        message: "Missing import",
        code: 321,
      },
    ];
    f.state.controls.result = [];
    await f.edits("quick-fixes");
    expect(
      f.received.find((call) => call.method === "textDocument/codeAction")?.params,
    ).toMatchObject({ context: { diagnostics: [expect.objectContaining({ code: 321 })] } });
  });
  it("prepares rename independently of reference support and rejects an old document revision", async () => {
    const f = fixture({ editCapabilities: true, capability: false });
    const opened = await f.open();
    if (opened.status !== "synced" || opened.documentRevision === undefined)
      throw Error("Missing acknowledgement");
    const change = await f.service.syncDocument(f.caller, {
      kind: "change",
      threadId: f.state.thread.id,
      checkoutId: f.state.thread.checkoutId,
      fileId: f.fileId,
      expectedRevision: opened.documentRevision,
      text: "unsaved replacement",
    });
    expect(change).toMatchObject({ status: "synced" });
    expect(await f.edits()).toEqual({ status: "stale" });
    expect(f.received.some((call) => call.method === "textDocument/rename")).toBe(false);
  });
  it("refuses stale and unavailable rename requests without inferring support from references", async () => {
    const f = fixture();
    await f.open();
    expect(await f.edits()).toEqual({
      status: "unsupported",
      capability: "rename",
      support: "unsupported",
    });
    f.state.reach = false;
    expect(await f.edits()).toMatchObject({ status: "refused", reason: "no-reach" });
  });

  it("maps cross-file references and redacts a hostile symlink without executing a server command", async () => {
    const f = fixture();
    expect(await f.open()).toMatchObject({ status: "synced" });
    const answer = await f.references();
    expect(answer).toMatchObject({
      status: "references",
      documentVersion: 1,
      truncated: false,
      targets: [
        { kind: "checkout-location", path: "a.ts" },
        { kind: "checkout-location", path: "b.ts" },
        { kind: "outside-checkout", label: "elsewhere" },
      ],
    });
    expect(
      f.received.filter((message) => message.method === "textDocument/references"),
    ).toHaveLength(1);
    expect(f.launches).toEqual([f.checkout]);
  });
  it("keeps an extra-folder read inside its authorized root and existing absolute file-open identity", async () => {
    const f = fixture({ extraFolder: true });
    await f.open();
    const result = await f.references();
    expect(result).toMatchObject({
      status: "references",
      targets: [
        { kind: "checkout-location", path: join(f.checkout, "a.ts") },
        { kind: "checkout-location", path: join(f.checkout, "b.ts") },
        { kind: "outside-checkout", label: "elsewhere" },
      ],
    });
    expect(f.launches).toEqual([f.checkout]);
  });
  it.each([false, undefined, null, "yes"])(
    "does not infer reference support from a server with capability=%s",
    async (capability) => {
      const f = fixture({ capability });
      await f.open();
      const expected = capability === false || capability === undefined ? "unsupported" : "unknown";
      expect(await f.capabilities()).toMatchObject({
        status: "capabilities",
        references: expected,
      });
      expect(await f.references()).toEqual({
        status: "unsupported",
        capability: "references",
        support: expected,
      });
      expect(f.received.some((message) => message.method === "textDocument/references")).toBe(
        false,
      );
    },
  );
  it("uses exact matching dynamic registration and removes it when the server unregisters", async () => {
    const f = fixture({ capability: false });
    await f.open();
    f.notify("client/registerCapability", {
      registrations: [
        {
          id: "refs",
          method: "textDocument/references",
          registerOptions: { documentSelector: [{ language: "typescript", scheme: "file" }] },
        },
      ],
    });
    expect(await f.capabilities()).toMatchObject({ references: "supported" });
    expect(await f.references()).toMatchObject({ status: "references" });
    f.notify("client/unregisterCapability", {
      unregisterations: [{ id: "refs", method: "textDocument/references" }],
    });
    expect(await f.capabilities()).toMatchObject({ references: "unsupported" });
    expect(await f.references()).toEqual({
      status: "unsupported",
      capability: "references",
      support: "unsupported",
    });
  });
  it("keeps unsupported selector patterns unknown rather than enabling a project-wide action", async () => {
    const f = fixture({ capability: false });
    await f.open();
    f.notify("client/registerCapability", {
      registrations: [
        {
          id: "refs",
          method: "textDocument/references",
          registerOptions: { documentSelector: [{ language: "typescript", pattern: "**/*.ts" }] },
        },
      ],
    });
    expect(await f.capabilities()).toMatchObject({ references: "unknown" });
    expect(await f.references()).toMatchObject({ status: "unsupported", support: "unknown" });
  });
  it.each(["document", "reach", "checkout", "component", "registration", "deadline"] as const)(
    "refuses results after a held response changes %s",
    async (change) => {
      const f = fixture({ capability: change === "registration" ? false : true });
      await f.open();
      if (change === "registration")
        f.notify("client/registerCapability", {
          registrations: [{ id: "refs", method: "textDocument/references" }],
        });
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      f.state.controls.beforeReferences = () => held;
      const clock = change === "deadline" ? vi.spyOn(performance, "now") : undefined;
      const base = performance.now();
      if (clock) clock.mockReturnValue(base);
      const read = f.references();
      try {
        await vi.waitFor(() =>
          expect(f.received.some((message) => message.method === "textDocument/references")).toBe(
            true,
          ),
        );
        if (change === "document")
          await f.service.syncDocument(f.caller, {
            kind: "change",
            threadId: f.state.thread.id,
            checkoutId: f.state.checkout.id,
            fileId: f.fileId,
            text: "unsaved next version",
          });
        if (change === "reach") f.state.reach = false;
        if (change === "checkout")
          f.state.checkout = { ...f.state.checkout, availability: "unavailable" };
        if (change === "component") f.state.enabled = false;
        if (change === "registration")
          f.notify("client/unregisterCapability", {
            unregisterations: [{ id: "refs", method: "textDocument/references" }],
          });
        if (clock) clock.mockReturnValue(base + 1001);
        release();
        const answer = await read;
        if (change === "document") expect(answer).toEqual({ status: "stale" });
        if (change === "reach") expect(answer).toEqual({ status: "refused", reason: "no-reach" });
        if (change === "checkout")
          expect(answer).toEqual({ status: "refused", reason: "checkout-unavailable" });
        if (change === "component")
          expect(answer).toEqual({ status: "refused", reason: "turned-off" });
        if (change === "registration")
          expect(answer).toMatchObject({ status: "unsupported", support: "unsupported" });
        if (change === "deadline")
          expect(answer).toEqual({ status: "unavailable", reason: "timed-out" });
      } finally {
        release();
        clock?.mockRestore();
        await read;
      }
    },
  );

  it("rechecks the actual current root after mapping before publishing locations", async () => {
    const f = fixture();
    await f.open();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let waiting = false;
    f.state.controls.beforeRoot = async (count) => {
      if (count === 3) {
        waiting = true;
        await held;
      }
    };
    const read = f.references();
    try {
      await vi.waitFor(() => expect(waiting).toBe(true));
      const next = join(f.root, "rebound");
      mkdirSync(next);
      writeFileSync(join(next, "b.ts"), "another checkout body");
      f.state.controls.root = next;
      release();
      expect(await read).toEqual({ status: "stale" });
    } finally {
      release();
      await read;
    }
  });

  it.each(["component", "root", "same-path-root"] as const)(
    "never starts or retargets a server when a read sees %s replacement",
    async (change) => {
      const f = fixture();
      await f.open();
      if (change === "component") f.state.controls.componentKey = "replacement-component";
      else if (change === "root") {
        const next = join(f.root, "replacement-checkout");
        mkdirSync(next);
        writeFileSync(join(next, "b.ts"), "replacement body");
        f.state.controls.root = next;
      } else {
        renameSync(f.checkout, join(f.root, "previous-checkout"));
        mkdirSync(f.checkout);
        writeFileSync(join(f.checkout, "b.ts"), "replacement body");
      }
      expect(await f.capabilities()).toEqual({ status: "stale" });
      expect(await f.references()).toEqual({ status: "stale" });
      expect(f.launches).toEqual([f.checkout]);
      expect(f.received.some((message) => message.method === "textDocument/references")).toBe(
        false,
      );
    },
  );

  it.each(["component", "root"] as const)(
    "does not launch from the foreground query sync when a held root check sees %s drift",
    async (change) => {
      const f = fixture();
      const opened = await f.open();
      if (opened.status !== "synced" || opened.documentRevision === undefined)
        throw new Error("No acknowledged document");
      expect(await f.capabilities()).toMatchObject({ references: "supported" });
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let waiting = false;
      f.state.controls.beforeRoot = async () => {
        waiting = true;
        await held;
      };
      const guarded = {
        kind: "change" as const,
        threadId: f.state.thread.id,
        checkoutId: f.state.checkout.id,
        fileId: f.fileId,
        text: "query draft",
        expectedRevision: opened.documentRevision,
      };
      const syncing = f.service.syncDocument(f.caller, guarded);
      try {
        await vi.waitFor(() => expect(waiting).toBe(true));
        if (change === "component") f.state.controls.componentKey = "replacement-component";
        else {
          const next = join(f.root, "foreground-rebound");
          mkdirSync(next);
          writeFileSync(join(next, "b.ts"), "another body");
          f.state.controls.root = next;
        }
        release();
        expect(await syncing).toEqual({ status: "stale" });
        expect(f.launches).toEqual([f.checkout]);
        expect(f.received.some((message) => message.method === "textDocument/didChange")).toBe(
          false,
        );
      } finally {
        release();
        await syncing;
      }
    },
  );
  it("refuses foreground preparation with missing original host request proof", async () => {
    const f = fixture();
    const opened = await f.open();
    if (opened.status !== "synced" || opened.documentRevision === undefined)
      throw new Error("No acknowledged document");
    const { isCurrent: _, ...unproven } = f.caller;
    expect(
      await f.service.syncDocument(unproven, {
        kind: "change",
        threadId: f.state.thread.id,
        checkoutId: f.state.checkout.id,
        fileId: f.fileId,
        text: "must not forward",
        expectedRevision: opened.documentRevision,
      }),
    ).toEqual({ status: "refused", reason: "no-reach" });
    expect(f.received.some((message) => message.method === "textDocument/didChange")).toBe(false);
    expect(f.launches).toEqual([f.checkout]);
  });
  it("keeps ordinary change sync launch behavior while exact foreground sync consumes only the ready document", async () => {
    const f = fixture();
    const opened = await f.open();
    if (opened.status !== "synced" || opened.documentRevision === undefined)
      throw new Error("No acknowledged document");
    const input = {
      kind: "change" as const,
      threadId: f.state.thread.id,
      checkoutId: f.state.checkout.id,
      fileId: f.fileId,
      text: "query draft",
      expectedRevision: opened.documentRevision,
    };
    expect(await f.service.syncDocument(f.caller, input)).toMatchObject({
      status: "synced",
      documentVersion: 2,
    });
    expect(f.launches).toEqual([f.checkout]);
    expect(await f.service.syncDocument(f.caller, input)).toEqual({ status: "stale" });
    f.state.controls.componentKey = "replacement-component";
    const { expectedRevision: _, ...ordinary } = input;
    expect(await f.service.syncDocument(f.caller, ordinary)).toMatchObject({ status: "synced" });
    expect(f.launches).toEqual([f.checkout, f.checkout]);
  });

  it("refuses an acknowledged numeric version reused by a replacement open document", async () => {
    const f = fixture();
    const original = await f.open();
    if (original.status !== "synced") throw new Error("Current host did not acknowledge document");
    const oldRevision = original.documentRevision ?? "90000000-0000-4000-8000-000000000001";
    await f.service.syncDocument(f.caller, {
      kind: "close",
      threadId: f.state.thread.id,
      checkoutId: f.state.checkout.id,
      fileId: f.fileId,
    });
    await f.open();
    const request = {
      kind: "references" as const,
      threadId: f.state.thread.id,
      checkoutId: f.state.checkout.id,
      fileId: f.fileId,
      position: { line: 1, character: 13 },
      includeDeclaration: true,
      expectedVersion: 1,
      expectedRevision: oldRevision,
    };
    expect(await f.service.read(f.caller, request)).toEqual({ status: "stale" });
    expect(f.received.some((message) => message.method === "textDocument/references")).toBe(false);
  });

  it("refuses an old acknowledgement after the connection reopens the same numeric document version", async () => {
    const f = fixture();
    const opened = await f.open();
    if (opened.status !== "synced") throw new Error("Current host did not acknowledge document");
    const oldRevision = opened.documentRevision ?? "90000000-0000-4000-8000-000000000001";
    f.disconnect();
    await vi.waitFor(() => expect(f.launches).toHaveLength(2));
    const request = {
      kind: "references" as const,
      threadId: f.state.thread.id,
      checkoutId: f.state.checkout.id,
      fileId: f.fileId,
      position: { line: 1, character: 13 },
      includeDeclaration: true,
      expectedVersion: 1,
      expectedRevision: oldRevision,
    };
    expect(await f.service.read(f.caller, request)).toEqual({ status: "stale" });
    expect(f.received.some((message) => message.method === "textDocument/references")).toBe(false);
  });
  it("answers an agent's references read for the saved file of a Plan thread, with no editor open", async () => {
    const f = fixture();
    expect(f.state.thread.executionPolicy).toBe("plan");
    const read = () =>
      f.service.readForAgent(f.caller.scopeId, {
        kind: "references",
        threadId: f.state.thread.id,
        checkoutId: f.state.checkout.id,
        path: "b.ts" as never,
        position: { line: 1, character: 13 },
        includeDeclaration: true,
      });
    expect(await read()).toMatchObject({
      status: "references",
      truncated: false,
      targets: [
        { kind: "checkout-location", path: "a.ts" },
        { kind: "checkout-location", path: "b.ts" },
        { kind: "outside-checkout", label: "elsewhere" },
      ],
    });
    expect(
      f.received.find((message) => message.method === "textDocument/references")?.params,
    ).toMatchObject({
      position: { line: 1, character: 13 },
      context: { includeDeclaration: true },
    });
    // A server that does not report references is refused, never asked.
    const unsupported = fixture({ capability: false });
    expect(
      await unsupported.service.readForAgent(unsupported.caller.scopeId, {
        kind: "references",
        threadId: unsupported.state.thread.id,
        checkoutId: unsupported.state.checkout.id,
        path: "b.ts" as never,
        position: { line: 1, character: 13 },
        includeDeclaration: false,
      }),
    ).toEqual({ status: "unsupported", capability: "references", support: "unsupported" });
    expect(
      unsupported.received.some((message) => message.method === "textDocument/references"),
    ).toBe(false);
  });

  it("keeps a bounded redacted window/logMessage ring buffer and lifecycle counts for Diagnostics", async () => {
    const f = fixture();
    expect(f.service.diagnosticsCounts()).toBeUndefined();
    const opened = await f.open();
    expect(opened.status).toBe("synced");

    for (let index = 0; index < MAX_LANGUAGE_SERVER_LOG_ENTRIES + 15; index += 1) {
      f.notify("window/logMessage", {
        type: index === MAX_LANGUAGE_SERVER_LOG_ENTRIES + 14 ? 1 : 3,
        message: `msg-${index} in ${f.checkout}/a.ts with Bearer sk-secret-token-value-123456`,
      });
    }
    await vi.waitFor(() =>
      expect(f.service.diagnostics().logs).toHaveLength(MAX_LANGUAGE_SERVER_LOG_ENTRIES),
    );
    const afterLogs = f.service.diagnostics();
    expect(afterLogs.running).toBe(1);
    expect(afterLogs.starts).toBe(1);
    expect(afterLogs.crashes).toBe(0);
    expect(afterLogs.logs[0]?.message).toContain("msg-15");
    expect(afterLogs.logs.at(-1)?.level).toBe("error");
    expect(afterLogs.logs.at(-1)?.launchClass).toBe("static");
    expect(afterLogs.logs.at(-1)?.message).toContain("<checkout>/a.ts");
    expect(afterLogs.logs.at(-1)?.message).not.toContain(f.checkout);
    expect(afterLogs.logs.at(-1)?.message).not.toContain("sk-secret-token-value-123456");

    f.disconnect();
    await vi.waitFor(() => expect(f.service.diagnostics().crashes).toBe(1));

    f.state.reach = false;
    const refused = await f.service.read(f.caller, {
      kind: "capabilities",
      threadId: f.state.thread.id,
      checkoutId: f.state.checkout.id,
      fileId: f.fileId,
    });
    expect(refused).toEqual({ status: "refused", reason: "no-reach" });
    expect(f.service.diagnosticsCounts()).toEqual({
      starts: 2,
      crashes: 1,
      refusals: [{ reason: "no-reach", count: 1 }],
    });
  });

  it("redacts quoted multi-word secrets spanning past the 512-character log bound before storing them", async () => {
    const f = fixture();
    expect((await f.open()).status).toBe("synced");

    const padding = "p".repeat(490);
    f.notify("window/logMessage", {
      type: 1,
      message: `${padding} password="alpha beta gamma delta epsilon zeta" ${f.checkout}/secret.ts`,
    });
    await vi.waitFor(() => expect(f.service.diagnostics().logs).toHaveLength(1));
    const stored = f.service.diagnostics().logs[0]?.message ?? "";
    expect(stored.length).toBeLessThanOrEqual(512);
    for (const leaked of ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", f.checkout]) {
      expect(stored).not.toContain(leaked);
    }
  });

  it("removes a server's private cache directory when its checkout is removed or its component is uninstalled", async () => {
    const f = fixture();
    expect((await f.open()).status).toBe("synced");
    const indexPath = join(f.root, "cache", "cache-index.json");
    await vi.waitFor(() => expect(existsSync(indexPath)).toBe(true));
    const initialIndex = JSON.parse(readFileSync(indexPath, "utf8")) as Record<
      string,
      { checkoutId: string; componentKey: string }
    >;
    const [cacheKey] = Object.keys(initialIndex);
    expect(cacheKey).toBeDefined();
    const cacheDir = join(f.root, "cache", cacheKey ?? "");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, "index.db"), "cached");

    expect(await f.service.removeCheckoutCache(f.state.checkout.id)).toBe(1);
    expect(existsSync(cacheDir)).toBe(false);
    expect(f.service.diagnostics().running).toBe(0);

    // Reopen under a package-prefixed componentKey and prove component uninstall removes its cache too.
    f.state.controls.componentKey = "ext.ts:tsserver";
    expect((await f.open()).status).toBe("synced");
    await vi.waitFor(() => {
      const updated = JSON.parse(readFileSync(indexPath, "utf8")) as Record<
        string,
        { componentKey: string }
      >;
      expect(Object.values(updated).some((entry) => entry.componentKey === "ext.ts:tsserver")).toBe(
        true,
      );
    });
    const secondIndex = JSON.parse(readFileSync(indexPath, "utf8")) as Record<
      string,
      { componentKey: string }
    >;
    const secondKey = Object.entries(secondIndex).find(
      ([, entry]) => entry.componentKey === "ext.ts:tsserver",
    )?.[0];
    expect(secondKey).toBeDefined();
    const secondCacheDir = join(f.root, "cache", secondKey ?? "");
    mkdirSync(secondCacheDir, { recursive: true });
    writeFileSync(join(secondCacheDir, "index.db"), "cached");

    expect(await f.service.removeComponentCache("ext.ts")).toBe(1);
    expect(existsSync(secondCacheDir)).toBe(false);
    expect(f.service.diagnostics().running).toBe(0);
  });
});
