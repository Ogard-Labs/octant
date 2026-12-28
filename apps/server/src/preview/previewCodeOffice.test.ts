import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  decodeCodeCheckoutId,
  decodeCodeCheckoutIdentity,
  decodeThreadWithCheckout,
  decodeThreadId,
  decodePreviewCodeFileRequest,
  decodePreviewHostId,
  decodeWindowId,
  type PreviewCodeFileRequest,
  type WindowId,
} from "@octant/contracts";
import {
  decodePreviewSourceVersion,
  decodePreviewTarget,
  type PreviewTextRequest,
  type PreviewWorkbookCell,
} from "@octant/contracts/previews";
import { decodeWorkArtifactId } from "@octant/contracts/work-artifacts";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { liveCodeTestSourcePort } from "../checkout/codeDirectoryPort";
import { CodeContentStore } from "../checkout/codeContentStore";
import {
  CodeOperationService,
  type CodeOperationServiceOptions,
} from "../checkout/codeOperationService";
import {
  CheckoutThreadService,
  type CheckoutThreadPersistencePort,
} from "../checkout/checkoutThreadService";
import { createManagedWorktreeNodePorts } from "../checkout/managedWorktreeNodePorts";
import { ManagedWorktreeReclaimService } from "../checkout/managedWorktreeReclaim";
import type { ManagedWorktreeReceipt } from "../checkout/managedWorktreeReceiptStore";
import { createExistingWorktreeCodeFileRootAuthority } from "../wiring/checkoutThreads";
import {
  documentTask,
  now,
  windowId,
  workspaceFor,
} from "../documents/cloudDocumentScope.test-support";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import { WorkFilePreviewRefs } from "../folder/workFilePreviewRefs";
import type { WorkArtifactEntry } from "../folder/workArtifactProjection";
import {
  packageBytes,
  sharedWorkbookParts,
  slideTableParts,
  splitSlideTableParts,
  speakerNotesParts,
  textBoxParts,
  substitute,
  wordParts,
  workbookParts,
} from "../folder/workOfficeRevisionFixtures";
import { readWorkZip } from "../folder/workZipPort";
import { CodeFilePreviews } from "./codeFilePreviews";
import { createOfficeScope } from "./previewOfficeScope";
import { PreviewService, type PreviewAuthorityContext } from "./previewService";
import { buildXlsxFixture } from "./previewTestFixtures";

afterEach(() => vi.restoreAllMocks());

async function fixture(
  name = "Draft.docx",
  bytes = packageBytes(wordParts()),
  options: {
    readonly maxRenderBytes?: number;
    readonly managed?: boolean;
    readonly primary?: boolean;
    readonly withoutLock?: boolean;
    readonly withoutRegistry?: boolean;
  } = {},
) {
  const { maxRenderBytes = 4_194_304, managed = false } = options;
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "code-office-")));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const root = managed ? join(folder, "checkout") : folder;
  const {
    code,
    owner,
    context,
    checkout: initial,
  } = documentTask("code", folder, managed ? "managed-worktree" : undefined);
  const checkout = options.primary
    ? decodeCodeCheckoutIdentity({
        ...initial,
        kind: "existing-worktree",
        head: { kind: "branch", name: "feature", oid: "a".repeat(40) },
      })
    : initial;
  const { owner: work, work: folderThread, context: workContext } = documentTask("work", root);
  const workWindow = decodeWindowId(randomUUID());
  const folderWorkspace = workspaceFor(workContext, workWindow, root);
  const artifacts = new Map<WorkArtifactEntry["artifactId"], WorkArtifactEntry>();
  const state = {
    thread: code,
    workspace: workspaceFor(context, windowId, folder),
    posture: code.executionPolicy,
    canOpen: true,
    canRead: true,
    helper: true,
    current: true,
    canEdit: true,
    identity: "original",
    branch: "feature",
    cleanup: false,
  };
  const hostId = decodePreviewHostId(randomUUID());
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  const choice = decodePreviewCodeFileRequest({
    projectId: owner.id,
    threadId: code.id,
    checkoutId: code.checkoutId,
    relativePath: name,
  });
  // Simulate the desktop helper response. The confined reads and guarded writes use real files.
  const inspect = vi.fn(async () => {
    const stat = statSync(path, { bigint: true });
    return {
      identity: { device: String(stat.dev), inode: String(stat.ino) },
      digest: createHash("sha256").update(readFileSync(path)).digest("hex"),
      byteLength: Number(stat.size),
      modifiedNanoseconds: String(stat.mtimeNs),
    };
  });
  const probes = { git: vi.fn<() => void | Promise<void>>(), directory: vi.fn<() => void>() };
  const load = async (receiptId: string): Promise<ManagedWorktreeReceipt | undefined> =>
    checkout.kind !== "managed-worktree" || receiptId !== checkout.ownershipReceiptId
      ? undefined
      : {
          version: 1,
          receiptId,
          repositoryId: code.repositoryId,
          checkoutId: checkout.id,
          threadId: code.id,
          canonicalRepositoryPath: folder,
          canonicalWorktreePath: root,
          branchIntent: "feature",
          refIntent: "refs/heads/main",
          expectedHead: "a".repeat(40),
          state: state.cleanup ? "cleanup-pending" : "ready",
          createdAt: now,
          updatedAt: now,
        };
  const reclaim = new ManagedWorktreeReclaimService({
    ...createManagedWorktreeNodePorts(),
    receipts: {
      load,
      transition: vi.fn(),
      beginReclaim: vi.fn(),
      markRemovalStarted: vi.fn(),
      abortReclaim: vi.fn(),
    },
    authority: { observeCleanupEligibility: vi.fn() },
  });
  const identity = (path: string) => {
    const stat = statSync(path, { bigint: true });
    return { device: String(stat.dev), inode: String(stat.ino) };
  };
  if (owner.type !== "code") throw new Error("Expected a Code project");
  const roots = createExistingWorktreeCodeFileRootAuthority({
    projects: {
      bootstrap: async () => ({
        active: [{ ...owner, bindingRevisionId: code.bindingRevisionId }],
        archived: [],
        availability: [],
        memory: [],
      }),
    },
    readProject: () => owner,
    managedReceipts: { load },
    ...(!options.withoutLock && { managedWorktreeReclaim: reclaim }),
    repository: {
      observe: async () => {
        const main = {
          status: "present" as const,
          canonicalPath: folder,
          reportedPath: folder,
          head: "a".repeat(40),
          detached: false,
          branch: "refs/heads/" + (managed ? "main" : state.branch),
        };
        const observed = {
          status: "available" as const,
          repositoryId: String(code.repositoryId) as `repo_${string}`,
          repositoryRoot: folder,
          commonDirectory: join(folder, ".git"),
          objectDirectory: join(folder, ".git/objects"),
          checkout: main,
          worktrees: !managed
            ? [main]
            : [
                main,
                {
                  ...main,
                  canonicalPath: root,
                  reportedPath: root,
                  branch: "refs/heads/" + state.branch,
                },
              ],
        };
        await probes.git();
        return observed;
      },
    },
    statIdentity: async (path) => {
      probes.directory();
      return identity(path);
    },
    currentIdentity: (path) => ({ canonicalPath: realpathSync(path), ...identity(path) }),
  });
  const persistence: Partial<CheckoutThreadPersistencePort> = {
    readThreadWithCheckout: () => state.thread,
    readCodeCheckout: () => checkout,
    readCodeFileReference: () => undefined,
  };
  const checkoutThreadService = new CheckoutThreadService({
    roots,
    access: { canAccessProject: () => state.canRead, canBrowseProject: () => true },
    persistence: persistence as CheckoutThreadPersistencePort,
    checkouts: { observe: vi.fn() },
    workingDirectories: { resolve: vi.fn() },
    files: { inspect, open: vi.fn(), save: vi.fn() },
    onWorkingDirectoryChanged: vi.fn(),
    content: new CodeContentStore(),
    uuid: randomUUID,
    clock: () => now,
  });
  const resolve = async (id: WindowId, request: PreviewCodeFileRequest) => {
    if (managed || options.primary) return checkoutThreadService.resolvePreviewFile(id, request);
    if (!state.canRead) return;
    return {
      port: liveCodeTestSourcePort,
      folder: root,
      relativePath: request.relativePath,
      current: () => state.current,
      identity: state.identity,
      ...(state.helper && { codeEdit: { checkout, current: () => state.canEdit, inspect } }),
    };
  };
  const switchBranch = vi.fn(async () => {
    state.branch = "other";
    return { status: "applied" as const, oid: "b".repeat(40), branch: state.branch };
  });
  const operationPorts: Partial<CodeOperationServiceOptions> = {
    authority: {
      readThread: () => state.thread,
      readCheckout: () => checkout,
      canAccessProject: () => true,
      approvalContextDigest: () => "a".repeat(64),
      resolveCheckoutRoot: () => ({
        checkoutRoot: root,
        shell: "/bin/sh",
        environment: {},
        credentialReferences: [],
      }),
    },
    approvals: { validate: async () => true },
    git: {
      observe: vi.fn(),
      stage: vi.fn(),
      unstage: vi.fn(),
      discard: vi.fn(),
      commit: vi.fn(),
      push: vi.fn(),
      switchBranch,
      pull: async () => ({ status: "applied" }),
    },
    turns: {
      start: vi.fn(),
      answerInput: vi.fn(),
      answerApproval: vi.fn(),
      cancel: vi.fn(),
      turnRunningIn: () => false,
    },
    events: {
      replay: () => ({ status: "ok", frames: [], nextCursor: 0 }),
      append: vi.fn(),
      historyForThread: vi.fn(),
      summaryForThread: vi.fn(),
    },
  };
  const operations = new CodeOperationService(operationPorts as CodeOperationServiceOptions);
  const switchCheckout = () =>
    operations.execute(
      windowId,
      {
        kind: "switch-git-branch",
        operationId: randomUUID(),
        threadId: code.id,
        checkoutId: checkout.id,
        gitOperationId: randomUUID(),
        branch: "other",
        expectedStateToken: "f".repeat(64),
        dirty: "refuse",
      },
      { initiator: "user" },
    );
  const pull = (checkoutRoot = root) =>
    operations.pullProjectFolder({
      checkoutId: randomUUID(),
      checkoutRoot,
      remote: "origin",
      expectedHeadOid: "a".repeat(40),
      expectedStateToken: "f".repeat(64),
      git: "host",
      timeoutMs: 1000,
    });
  const files = new CodeFilePreviews({
    hostId,
    uuid: randomUUID,
    resolve,
    ...(!options.withoutRegistry && {
      withOfficeSave: <T>(folder: string, save: () => Promise<T>) =>
        operations.withOfficeSave(folder, save),
    }),
  });
  const target = await files.mint(windowId, choice);
  if (!target) throw new Error("Expected a Code file");
  // A second local window can list the same physical file in a folder Project.
  const workFiles = new WorkFilePreviewRefs({ hostId, uuid: randomUUID });
  const service = new PreviewService({
    hostId,
    budget: { maxSniffBytes: 4096, maxByteSize: 8_388_608, maxRenderBytes },
    textBudget: { maxLinesPerChunk: 200, maxBytesPerChunk: 65536 },
    targetResolver: {
      async resolve(target, window, limit) {
        if (target.projectId === work.id) {
          const resolve = () => workFiles.resolveFile(work, target);
          const source = resolve();
          return source
            ? { ok: true, ...source, current: () => resolve() !== undefined }
            : { ok: false, code: "not-found" };
        }
        const source = await files.resolveFile(window, target, limit);
        return source ? { ok: true, ...source } : { ok: false, code: "not-found" };
      },
    },
    projectRootResolver: {
      resolve: async (id) => ({ ok: true, canonicalRoot: id === work.id ? root : folder }),
    },
    officeScope: createOfficeScope({
      persistence: {
        readProject: (id) => (id === work.id ? work : owner),
        readWindowWorkspace: (id) => {
          const workspace = id === workWindow ? folderWorkspace : state.workspace;
          return { workspace, aggregateVersion: workspace.version };
        },
        readShellSettings: () => undefined,
        readThreadWithCheckout: () => state.thread,
      },
      readThread: (id) => (id === folderThread.id ? folderThread : undefined),
      runningAccess: () => undefined,
      effectiveCode: () => (state.canOpen ? state.posture : undefined),
      artifacts: { snapshot: () => artifacts },
    }),
  });
  const authority = {
    localWindowId: windowId,
    activeThreadId: code.id,
    mode: "code",
    projectType: "code",
    activeProjectId: owner.id,
    activeHostId: hostId,
    posture: "approval-gated",
  } as const;
  const request = { authority, currentWindow: () => true, current: async () => true };
  const send = (change?: PreviewTextRequest["change"]) =>
    service.text({ ...request, request: { target, ...(change && { change }) } });
  async function open() {
    const result = await send();
    if (result.kind !== "ready") throw new Error(result.kind);
    return result;
  }
  return {
    root,
    switchBranch,
    switchCheckout,
    pull,
    checkout,
    reclaim,
    probes,
    state,
    code,
    work,
    workWindow,
    workFiles,
    artifacts,
    path,
    bytes,
    inspect,
    files,
    target,
    service,
    request,
    send,
    open,
  };
}

it.each(["primary", "managed"] as const)(
  "refuses an Octant branch switch after the final Git snapshot of a %s save",
  async (kind) => {
    const { open, send, probes, state, inspect, switchCheckout, switchBranch } = await fixture(
      "Draft.docx",
      undefined,
      { [kind]: true },
    );
    const { revision, text } = await open();
    inspect.mockClear();
    let confirmedDirectory = false;
    let switched: Awaited<ReturnType<typeof switchCheckout>> | undefined;
    probes.directory.mockImplementation(() => {
      if (inspect.mock.calls.length === 2) confirmedDirectory = true;
    });
    probes.git.mockImplementation(async () => {
      if (confirmedDirectory && !switched) switched = await switchCheckout();
    });
    const result = await send({ revision, text: text.replace("Draft", "Final") });
    expect(switched).toMatchObject({ kind: "operation-failed", failure: { category: "conflict" } });
    expect(switchBranch).not.toHaveBeenCalled();
    expect(state.branch).toBe("feature");
    expect(result.kind).toBe("saved");
    expect((await open()).text).toContain("Final");
    expect(await switchCheckout()).toMatchObject({
      kind: "git-mutation-state",
      state: "completed",
    });
  },
);

it.each(["primary", "managed"] as const)(
  "refuses a %s save while a previously admitted branch switch owns the checkout",
  async (kind) => {
    const { open, send, inspect, switchCheckout, switchBranch, bytes, path } = await fixture(
      "Draft.docx",
      undefined,
      { [kind]: true },
    );
    const { revision, text } = await open();
    inspect.mockClear();
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    switchBranch.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      return { status: "applied", oid: "b".repeat(40), branch: "other" };
    });
    const switching = switchCheckout();
    try {
      await Promise.race([started.promise, switching]);
      expect(switchBranch).toHaveBeenCalledTimes(1);
      expect(await send({ revision, text: text.replace("Draft", "Final") })).toEqual({
        kind: "unavailable",
      });
    } finally {
      release.resolve();
      await switching;
    }
    expect(inspect).not.toHaveBeenCalled();
    expect(readFileSync(path).equals(bytes)).toBe(true);
  },
);

it("excludes pulls by root through failed publication and staging cleanup, then releases it", async () => {
  const { open, send, pull, root, bytes, path } = await fixture("Draft.docx", undefined, {
    managed: true,
  });
  const { revision, text } = await open();
  const remove = liveWorkFilesystem.removeRevision;
  if (!remove) throw new Error("Expected guarded cleanup");
  // A parent shares files with the checkout. Only a sibling is independent here.
  const sibling = join(dirname(root), "checkout-other");
  mkdirSync(sibling);
  const results: string[] = [];
  vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementationOnce(async () => {
    results.push((await pull()).status, (await pull(sibling)).status);
    throw new Error("Cannot publish");
  });
  vi.spyOn(liveWorkFilesystem, "removeRevision").mockImplementationOnce(async (input) => {
    results.push((await pull()).status);
    return remove(input);
  });
  expect((await send({ revision, text: text.replace("Draft", "Final") })).kind).toBe("failed");
  expect(results).toEqual(["busy", "applied", "busy"]);
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect(readdirSync(root)).toEqual(["Draft.docx"]);
  expect(await pull()).toEqual({ status: "applied" });
});

it("does not open an editor without the checkout overwrite registry", async () => {
  const { send, inspect } = await fixture("Draft.docx", undefined, {
    primary: true,
    withoutRegistry: true,
  });
  expect(await send()).toEqual({ kind: "unavailable" });
  expect(inspect).not.toHaveBeenCalled();
});

it.each(["git", "directory"] as const)(
  "refuses lost ownership during the final production %s probe",
  async (probe) => {
    const { state, probes, inspect, open, send, bytes, path, root } = await fixture(
      "Draft.docx",
      undefined,
      { managed: true },
    );
    const { revision, text } = await open();
    inspect.mockClear();
    probes[probe].mockImplementation(() => {
      if (inspect.mock.calls.length < 2) return;
      if (probe === "git") state.cleanup = true;
      else state.branch = "other";
    });
    const publish = vi.spyOn(liveWorkFilesystem, "publishFile");
    const result = await send({ revision, text: text.replace("Draft", "Final") });
    expect(await send()).toEqual({ kind: "unavailable" });
    expect(result).toEqual({ kind: "unauthorized" });
    expect(publish).not.toHaveBeenCalled();
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(root)).toEqual(["Draft.docx"]);
  },
);

it("queues cleanup on the managed receipt until publication finishes without re-entering the lock", async () => {
  const { state, checkout, reclaim, probes, inspect, open, send } = await fixture(
    "Draft.docx",
    undefined,
    { managed: true },
  );
  if (checkout.kind !== "managed-worktree") throw new Error("Expected a managed checkout");
  const { revision, text } = await open();
  inspect.mockClear();
  const order: string[] = [];
  let cleanup: Promise<void> | undefined;
  probes.git.mockImplementation(() => {
    if (inspect.mock.calls.length < 2 || cleanup) return;
    cleanup = reclaim.exclusive(checkout.ownershipReceiptId, async () => {
      order.push("cleanup");
      state.cleanup = true;
    });
  });
  const publish = liveWorkFilesystem.publishFile;
  if (!publish) throw new Error("Expected guarded publication");
  vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementation(async (input) => {
    await publish(input);
    order.push("published");
  });
  const hold = vi.spyOn(reclaim, "exclusiveWithin");
  const result = await send({ revision, text: text.replace("Draft", "Final") });
  await cleanup;
  expect(order).toEqual(["published", "cleanup"]);
  expect(result.kind).toBe("saved");
  expect(hold).toHaveBeenCalledExactlyOnceWith(
    checkout.ownershipReceiptId,
    expect.any(Number),
    expect.any(Function),
  );
  expect(await send()).toEqual({ kind: "unavailable" });
});

it("waits for cleanup without holding the checkout, then rechecks ownership", async () => {
  const { state, checkout, reclaim, inspect, open, send, bytes, path, pull } = await fixture(
    "Draft.docx",
    undefined,
    { managed: true },
  );
  if (checkout.kind !== "managed-worktree") throw new Error("Expected a managed checkout");
  const { revision, text } = await open();
  inspect.mockClear();
  const hold = vi.spyOn(reclaim, "exclusiveWithin");
  const release = Promise.withResolvers<void>();
  const cleanup = reclaim.exclusive(checkout.ownershipReceiptId, async () => {
    await release.promise;
    state.cleanup = true;
  });
  const pending = send({ revision, text: text.replace("Draft", "Final") });
  try {
    await vi.waitFor(() => expect(hold).toHaveBeenCalledTimes(1));
    expect(await pull()).toEqual({ status: "applied" });
    expect(inspect).not.toHaveBeenCalled();
  } finally {
    release.resolve();
    await cleanup;
  }
  expect(await pending).toEqual({ kind: "unauthorized" });
  expect(inspect).not.toHaveBeenCalled();
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("leaves a managed file untouched when the receipt lock is busy or missing", async () => {
  const { reclaim, inspect, open, send, bytes, path } = await fixture("Draft.docx", undefined, {
    managed: true,
  });
  const { revision, text } = await open();
  inspect.mockClear();
  vi.spyOn(reclaim, "exclusiveWithin").mockResolvedValueOnce({ status: "busy" });
  expect(await send({ revision, text: text.replace("Draft", "Final") })).toEqual({
    kind: "unavailable",
  });
  expect(inspect).not.toHaveBeenCalled();
  expect(readFileSync(path).equals(bytes)).toBe(true);

  const missing = await fixture("Draft.docx", undefined, { managed: true, withoutLock: true });
  expect(await missing.send()).toEqual({ kind: "unavailable" });
  expect(missing.inspect).not.toHaveBeenCalled();
});

it.each(["Reports/draft.docx", "reports/Draft.docx"])(
  "protects a recorded Work artifact also chosen through the Code alias %s",
  async (relativePath) => {
    const { root, path, bytes, work, artifacts, target, send, open } =
      await fixture("Reports/Draft.docx");
    const artifactId = decodeWorkArtifactId(randomUUID());
    const recordedEntry: WorkArtifactEntry = {
      artifactId,
      projectId: work.id,
      hostId: target.hostId,
      displayName: "Draft.docx",
      relativePath,
      format: "docx",
      artifactRef: "recorded",
      sequence: 1,
      lastMutation: "created",
      deleted: false,
      currentSourceVersion: decodePreviewSourceVersion({
        contentSha256: createHash("sha256").update(bytes).digest("hex"),
        byteSize: bytes.length,
        observedAt: now,
      }),
    };
    // A separate file with the same name and bytes remains independent.
    writeFileSync(join(root, "Draft.docx"), bytes);
    artifacts.set(artifactId, { ...recordedEntry, relativePath: "Draft.docx" });
    const { revision, text } = await open();
    const recorded = join(root, relativePath);
    if (!existsSync(recorded)) {
      // Exercise the same physical identity on case-sensitive test volumes.
      mkdirSync(dirname(recorded), { recursive: true });
      linkSync(path, recorded);
    }
    artifacts.set(artifactId, recordedEntry);
    expect(await send({ revision, text: text.replace("Draft", "Final") })).toEqual({
      kind: "unauthorized",
    });
    expect(readFileSync(recorded).equals(bytes)).toBe(true);
  },
);

it.each([
  ["branch switch", "inspect"],
  ["cleanup-pending receipt", "inspect"],
  ["branch switch", "staging"],
  ["cleanup-pending receipt", "staging"],
  ["branch switch", "final inspection"],
  ["cleanup-pending receipt", "final inspection"],
] as const)(
  "refuses a %s during %s even while the journal and directory stay unchanged",
  async (reason, when) => {
    const { state, open, send, root, path, bytes, inspect } = await fixture(
      "Draft.docx",
      undefined,
      { managed: true },
    );
    const { revision, text } = await open();
    const revoke = () => {
      if (reason === "branch switch") state.branch = "another";
      else state.cleanup = true;
    };
    if (when !== "staging") {
      const before = await inspect();
      if (when === "final inspection") inspect.mockResolvedValueOnce(before);
      inspect.mockImplementationOnce(async () => {
        revoke();
        return before;
      });
    } else {
      const stat = liveWorkFilesystem.stat;
      vi.spyOn(liveWorkFilesystem, "stat").mockImplementation(async (name) => {
        const file = await stat(name);
        if (name.endsWith(".tmp")) revoke();
        return file;
      });
    }
    const saved = await send({ revision, text: text.replace("Draft", "Final") });
    expect(await send()).toEqual({ kind: "unavailable" });
    expect(saved).toEqual({ kind: "unauthorized" });
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(root)).toEqual(["Draft.docx"]);
  },
);

it.each([
  ["Draft.docx", wordParts, "Annual Draft", "Annual Final", ["word/document.xml"]],
  [
    "Costs.xlsx",
    workbookParts,
    ",19,",
    ",25,",
    ["xl/worksheets/sheet1.xml", "xl/worksheets/totals.xml", "xl/workbook.xml"],
  ],
  [
    "Table.pptx",
    slideTableParts,
    "|2.2.2/257.7 Revenue",
    "|2.2.2/257.7 Final",
    ["ppt/slides/slide2.xml"],
  ],
  [
    "Split cell.pptx",
    splitSlideTableParts,
    "|2.2.2/257.7 Revenue",
    "|2.2.2/257.7 R&D 🔹",
    ["ppt/slides/slide2.xml"],
  ],
  ["Boxes.pptx", textBoxParts, "@2.3/257.7 Revenue", "@2.3/257.7 Final", ["ppt/slides/slide2.xml"]],
  ["Deck.pptx", speakerNotesParts, "# Last", "# Final", ["ppt/slides/slide1.xml"]],
  [
    "Notes.pptx",
    speakerNotesParts,
    "> Discuss",
    "> Introduce",
    ["ppt/notesSlides/notesSlide1.xml"],
  ],
] as const)(
  "saves and reopens %s in the same Code checkout",
  async (name, parts, from, to, changed) => {
    const original = parts();
    const { open, send, path, request, target, service } = await fixture(
      name,
      packageBytes(original),
    );
    const source = await open();
    const change = { revision: source.revision, text: source.text.replace(from, to) };
    const result = await send(change);
    const reopened = await open();
    expect(result).toEqual({ ...reopened, kind: "saved" });
    expect(reopened.text).toContain(to);
    const preview = await service.open({ authority: request.authority, target });
    expect(preview).toMatchObject({
      manifest: { sourceVersion: { contentSha256: reopened.fileKey } },
    });
    const saved = readWorkZip(readFileSync(path));
    expect([...saved.keys()]).toEqual([...original.keys()]);
    for (const [part, data] of original) {
      const current = saved.get(part);
      if (!current) throw new Error(part);
      expect(Buffer.compare(current, data) !== 0, part).toBe(changed.some((key) => key === part));
    }
    expect(await send(change)).toEqual({ kind: "conflict" });
  },
);

it("saves a later worksheet only in the active managed checkout at its reviewed revision", async () => {
  const { service, request, target, state, path, bytes, open } = await fixture(
    "Costs.xlsx",
    packageBytes(workbookParts()),
    { managed: true },
  );
  const workbookCell = { worksheet: 2, worksheetName: "Totals", sheetId: 2, row: 3, column: 2 };
  const send = (change?: PreviewTextRequest["change"]) =>
    service.text({ ...request, request: { target, workbookCell, ...(change && { change }) } });
  const source = await send();
  if (source.kind !== "ready") throw new Error(source.kind);
  expect(source.text).toBe("42\nYear,Sales\n2025,19");
  const change = { revision: source.revision, text: source.text.replace(",19", ",28") };
  state.branch = "switched";
  expect(await send(change)).toEqual({ kind: "unavailable" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
  state.branch = "feature";
  const result = await send(change);
  expect(result).toMatchObject({ kind: "saved", text: "\nYear,Sales\n2025,28" });
  expect(result).toEqual({ ...(await send()), kind: "saved" });
  expect((await open()).text).toBe("Label,19,TRUE,45000,");
  const saved = readFileSync(path);
  expect(await send(change)).toEqual({ kind: "conflict" });
  expect(readFileSync(path)).toEqual(saved);
});

async function workbookEditors(parts: Map<string, Uint8Array>) {
  const name = "Costs.xlsx";
  const { path, service, request, target, work, workWindow, workFiles, files } = await fixture(
    name,
    packageBytes(parts),
    { managed: true },
  );
  if (work.type !== "work") throw new Error("Expected a Work project");
  const workTarget = decodePreviewTarget({
    ...workFiles.mint(work.id, name, work),
    projectId: work.id,
    hostId: workFiles.hostId,
    kind: "file",
    displayName: name,
  });
  function editor(authority: PreviewAuthorityContext, target: PreviewTextRequest["target"]) {
    const send = (workbookCell: PreviewWorkbookCell, change?: PreviewTextRequest["change"]) =>
      service.text({
        ...request,
        authority,
        request: { target, workbookCell, ...(change && { change }) },
      });
    async function open(cell: PreviewWorkbookCell) {
      const result = await send(cell);
      if (result.kind !== "ready") throw new Error(result.kind);
      return result;
    }
    async function preview(fileKey: string) {
      const result = await service.open({ authority, target });
      if (result.kind !== "limited-fidelity" && result.kind !== "ready")
        throw new Error(result.kind);
      const { sourceVersion } = result.manifest;
      expect(sourceVersion.contentSha256).toBe(fileKey);
      const reply = await service.readChunks({
        authority,
        target,
        sourceVersion,
        afterSequence: 0,
      });
      if (reply.kind !== "chunks") throw new Error(reply.kind);
      return reply.chunks.map((chunk) => chunk.payload);
    }
    return { send, open, preview };
  }
  const Work = editor(
    {
      localWindowId: workWindow,
      mode: "work",
      projectType: "work",
      activeProjectId: work.id,
      activeHostId: workFiles.hostId,
      posture: "approval-gated",
    },
    workTarget,
  );
  return { path, files, Work, Code: editor(request.authority, target) };
}

for (const mode of ["Work", "Code"] as const) {
  it.each([
    {
      format: 4,
      input: "1234.5050",
      cached: "2500.000",
      display: ["1,234.51", "2,500.00"],
      invalid: '"1,234.51"',
      // The edit changes the stored digits even though the display stays the same.
      replacement: "1234.5060",
      after: "1,234.51",
    },
    {
      format: 10,
      input: "0.1250",
      cached: "0.30",
      display: ["12.50%", "30.00%"],
      invalid: "25%",
      replacement: "0.25",
      after: "25.00%",
    },
  ])(
    `${mode} shows $display, edits the stored decimal and clears stale results on save`,
    async ({ format, input, cached, display, invalid, replacement, after }) => {
      const parts = workbookParts();
      const first = "xl/worksheets/sheet1.xml";
      substitute(parts, "xl/styles.xml", 'numFmtId="14"', `numFmtId="${format}"`);
      substitute(parts, first, "<v>45000</v>", `<v>${input}</v>`);
      substitute(
        parts,
        first,
        '<c r="E1"><f>B1*2</f><v>38</v>',
        `<c r="E1" s="1"><f>D1*2</f><v>${cached}</v>`,
      );
      const cell = { worksheet: 1, sheetId: 1, worksheetName: "Sheet1", row: 1, column: 4 };
      const editors = await workbookEditors(parts);
      const { open, send, preview } = editors[mode];
      const before = readFileSync(editors.path);
      const { revision, text, fileKey } = await open(cell);
      expect(text).toBe(`Label,19,TRUE,${input},${cached}`);
      expect((await preview(fileKey))[0]).toMatchObject({
        rows: [["Label", 19, true, ...display]],
        numericColumns: [[1, [4, 5]]],
        cellDetails: [{ column: 5, formula: "D1*2", result: "cached" }],
      });
      const edit = (value: string) => send(cell, { revision, text: text.replace(input, value) });
      expect(await edit(invalid)).toEqual({ kind: "unsupported" });
      expect(readFileSync(editors.path)).toEqual(before);
      const result = await edit(replacement);
      const reopened = await open(cell);
      expect(result).toEqual({ ...reopened, kind: "saved" });
      expect(reopened.text).toBe(`Label,19,TRUE,${replacement},`);
      expect((await preview(reopened.fileKey))[0]).toMatchObject({
        rows: [["Label", 19, true, after, ""]],
        numericColumns: [[1, [4]]],
        cellDetails: [{ column: 5, formula: "D1*2", result: "missing" }],
      });
      expect(readWorkZip(readFileSync(editors.path)).get("xl/styles.xml")).toEqual(
        readWorkZip(before).get("xl/styles.xml"),
      );
    },
  );
}

it.each(["Work", "Code"] as const)(
  "preserves both Excel tabs across successive %s saves and refuses stale edits from the other window",
  async (mode) => {
    const parts = sharedWorkbookParts();
    const first = "xl/worksheets/sheet1.xml";
    const totals = "xl/worksheets/totals.xml";
    const strings = "xl/sharedStrings.xml";
    substitute(parts, "xl/workbook.xml", 'sheetId="2"', 'sheetId="42"');
    substitute(parts, first, "<f>B1*2</f><v>38</v>", "<f>LEN(Totals!B2)</f><v>5</v>");
    const a1 = { worksheet: 1, sheetId: 1, worksheetName: "Sheet1", row: 1, column: 1 };
    const b2 = { worksheet: 2, sheetId: 42, worksheetName: "Totals", row: 2, column: 2 };
    const editors = await workbookEditors(parts);
    const { open, send, preview } = editors[mode];
    const other = mode === "Work" ? editors.Code : editors.Work;
    function checkPackage() {
      const bytes = readFileSync(editors.path);
      const saved = readWorkZip(bytes);
      expect([...saved.keys()]).toEqual([...parts.keys()]);
      for (const [name, data] of parts) expect(saved.get(name), name).toEqual(Buffer.from(data));
      return bytes;
    }

    const original = await open(a1);
    const pending = await other.open(b2);
    expect(pending.fileKey).toBe(original.fileKey);
    expect(pending.text).toBe("5\nYear,Sales\n2025,19");
    expect(original.text).toBe("Sales,19,TRUE,45000,5,Sales");
    expect(await preview(original.fileKey)).toMatchObject([
      { sheetId: 1, worksheetName: "Sheet1", cellDetails: [{ result: "cached" }] },
      { sheetId: 42, worksheetName: "Totals", cellDetails: [{ result: "cached" }] },
    ]);
    const result = await send(a1, {
      revision: original.revision,
      text: "Plan,19,TRUE,45000,5,Sales",
    });
    const reopened = await open(a1);
    expect(result).toEqual({ ...reopened, kind: "saved" });
    expect(reopened.text).toBe("Plan,19,TRUE,45000,,Sales");
    substitute(parts, first, 's="0" t="s"><v>1', 's="0" t="s"><v>2');
    substitute(parts, strings, 'uniqueCount="2"', 'uniqueCount="3"');
    substitute(parts, strings, "</sst>", '<si><t xml:space="preserve">Plan</t></si></sst>');
    substitute(parts, first, "<v>5</v>", "");
    substitute(parts, totals, "<v>5</v>", "");
    substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
    const installed = checkPackage();
    expect(
      await other.send(b2, {
        revision: pending.revision,
        text: pending.text.replace("Sales", "Lost"),
      }),
    ).toEqual({ kind: "conflict" });
    expect(readFileSync(editors.path)).toEqual(installed);

    const latest = await open(b2);
    expect(latest).toMatchObject({ fileKey: reopened.fileKey, text: "\nYear,Sales\n2025,19" });
    const text = '\nYear,"Net, sales"\n2025,19';
    // The first save cleared the result. A fresh revision still cannot put it back.
    expect(await send(b2, { revision: latest.revision, text: "5" + text })).toEqual({
      kind: "unsupported",
    });
    expect(readFileSync(editors.path)).toEqual(installed);
    expect(await open(b2)).toEqual(latest);
    const saved = await send(b2, { revision: latest.revision, text });
    const final = await open(b2);
    expect(saved).toEqual({ ...final, kind: "saved" });
    expect(final.text).toBe(text);
    substitute(parts, totals, 'r="B2" t="s"><v>1', 'r="B2" t="s"><v>3');
    substitute(parts, strings, 'uniqueCount="3"', 'uniqueCount="4"');
    substitute(parts, strings, "</sst>", '<si><t xml:space="preserve">Net, sales</t></si></sst>');
    const updated = checkPackage();
    expect(await preview(final.fileKey)).toMatchObject([
      {
        sheetId: 1,
        rows: [["Plan", 19, true, "2023-03-15", "", "Sales"]],
        cellDetails: [{ row: 1, column: 5, formula: "LEN(Totals!B2)", result: "missing" }],
      },
      {
        sheetId: 42,
        rows: [[""], ["Year", "Net, sales"], [2025, 19]],
        cellDetails: [{ row: 1, column: 1, formula: "LEN(Sheet1!A1)", result: "missing" }],
      },
    ]);
    // Even an unchanged CSV on the first tab belongs to the new package revision.
    const current = await open(a1);
    expect(current.text).toBe(reopened.text);
    expect(current.revision).not.toBe(reopened.revision);
    expect(
      await send(a1, { revision: reopened.revision, text: reopened.text.replace("Plan", "Lost") }),
    ).toEqual({ kind: "conflict" });
    expect(readFileSync(editors.path)).toEqual(updated);
    expect(await open(a1)).toEqual(current);
  },
);

it("rejects a Code save when Work edits another tab after the confined checkout read", async () => {
  const { path, files, Work, Code } = await workbookEditors(workbookParts());
  const b1 = { worksheet: 1, sheetId: 1, worksheetName: "Sheet1", row: 1, column: 2 };
  const b3 = { worksheet: 2, sheetId: 2, worksheetName: "Totals", row: 3, column: 2 };
  const first = await Work.open(b1);
  const second = await Code.open(b3);
  const read = files.resolveFile.bind(files);
  let installed: Buffer | undefined;
  vi.spyOn(files, "resolveFile").mockImplementationOnce(async (...args) => {
    const source = await read(...args);
    expect(source?.confinedRead).toEqual(readFileSync(path));
    const result = await Work.send(b1, {
      revision: first.revision,
      text: first.text.replace(",19", ",25"),
    });
    expect(result).toMatchObject({ kind: "saved", text: "Label,25,TRUE,45000," });
    installed = readFileSync(path);
    return source;
  });
  const change = { revision: second.revision, text: second.text.replace(",19", ",28") };
  expect(await Code.send(b3, change)).toEqual({ kind: "conflict" });
  expect(readFileSync(path)).toEqual(installed);
  expect((await Code.open(b3)).text).toBe("\nYear,Sales\n2025,19");
});

it("protects the other visible Excel row in a partial Code preview", async () => {
  const { path, open, send, bytes } = await fixture(
    "Sheet.xlsx",
    buildXlsxFixture([["One"], ["Two"], ["Three"]]),
    { maxRenderBytes: 8 },
  );
  const source = await open();
  expect(
    await send({ revision: source.revision, text: source.text.replace("One", "Öne") }),
  ).toEqual({ kind: "unsupported" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect(await open()).toEqual(source);
});

it("refuses changes in the Code pane, thread, checkout, turn and local window", async () => {
  const { root, state, code, open, send, service, request, target, bytes, path } = await fixture();
  const change = { revision: (await open()).revision, text: "Annual Final\nDraft\nReview" };
  for (const patch of [
    { executionPolicy: "plan" as const },
    { completedAt: now },
    { markedDoneAt: now },
    { id: decodeThreadId(randomUUID()) },
    { checkoutId: decodeCodeCheckoutId(randomUUID()) },
  ]) {
    state.thread = decodeThreadWithCheckout({ ...code, ...patch });
    expect(await send(change)).toEqual({ kind: "unauthorized" });
  }
  state.thread = code;
  state.posture = "plan";
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  state.posture = code.executionPolicy;
  state.canOpen = false;
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  state.canOpen = true;
  const { localWindowId, ...remote } = request.authority;
  expect(localWindowId).toBe(windowId);
  for (const authority of [
    remote,
    { ...request.authority, activeThreadId: decodeThreadId(randomUUID()) },
  ]) {
    expect(await service.text({ ...request, authority, request: { target, change } })).toEqual({
      kind: "unauthorized",
    });
  }
  state.workspace = workspaceFor(
    {
      mode: "code",
      projectId: code.projectId,
      threadId: decodeThreadId(randomUUID()),
      checkoutId: code.checkoutId,
    },
    windowId,
    root,
  );
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("does not offer the Work text editor for Code or accept a read without a live checkout", async () => {
  const { send, state, inspect } = await fixture("notes.pdf", Buffer.from("plain text"));
  expect(await send()).toEqual({ kind: "unauthorized" });
  expect(inspect).not.toHaveBeenCalled();
  state.current = false;
  expect(await send()).toEqual({ kind: "unavailable" });
});

it("keeps the Code preview read-only when the desktop helper becomes unavailable", async () => {
  const { state, open, send, request, service, target, bytes, path } = await fixture();
  const { revision, text } = await open();
  state.helper = false;
  expect(await service.open({ authority: request.authority, target })).toHaveProperty("manifest");
  expect(await send()).toEqual({ kind: "unavailable" });
  expect(await send({ revision, text: text.replace("Draft", "Final") })).toEqual({
    kind: "unavailable",
  });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("rechecks Code read authority when a queued save reaches the file", async () => {
  const { state, open, send, inspect, files, bytes, path } = await fixture();
  const { revision, text } = await open();
  const original = await inspect();
  const inspecting = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  inspect.mockImplementationOnce(async () => {
    inspecting.resolve();
    await resume.promise;
    return original;
  });
  const first = send();
  await inspecting.promise;
  const read = files.resolveFile.bind(files);
  const admitted = Promise.withResolvers<void>();
  vi.spyOn(files, "resolveFile").mockImplementationOnce(async (...args) => {
    const source = await read(...args);
    admitted.resolve();
    return source;
  });
  const second = send({ revision, text: text.replace("Draft", "Final") });
  await admitted.promise;
  state.canRead = false;
  resume.resolve();
  await first;
  expect(await second).toEqual({ kind: "unavailable" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("refuses a stale checkout read, helper identity mismatch and byte-identical file replacement", async () => {
  const { state, open, send, inspect, bytes, path } = await fixture();
  const change = { revision: (await open()).revision, text: "Annual Final\nDraft\nReview" };
  state.identity = "other checkout";
  expect(await send(change)).toEqual({ kind: "unavailable" });
  state.identity = "original";
  const exact = await inspect();
  inspect.mockResolvedValueOnce({ ...exact, identity: { ...exact.identity, inode: "0" } });
  expect(await send(change)).toEqual({ kind: "conflict" });
  inspect.mockResolvedValueOnce({ ...exact, digest: "0".repeat(64) });
  expect(await send(change)).toEqual({ kind: "conflict" });
  renameSync(path, path + ".other");
  writeFileSync(path, bytes);
  expect(await send(change)).toEqual({ kind: "conflict" });
  renameSync(path, path + ".copy");
  symlinkSync(path + ".other", path);
  expect(await send(change)).toEqual({ kind: "unavailable" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it.each(["current", "canOpen", "canEdit"] as const)(
  "rechecks %s at publication and removes only staging",
  async (key) => {
    const { root, state, open, send, bytes, path } = await fixture();
    const change = { revision: (await open()).revision, text: "Annual Final\nDraft\nReview" };
    const publish = liveWorkFilesystem.publishFile;
    if (!publish) throw new Error("Missing guarded publication");
    vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementation(async (input) => {
      state[key] = false;
      return publish(input);
    });
    expect(await send(change)).toEqual({ kind: "unauthorized" });
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(root)).toEqual(["Draft.docx"]);
  },
);

it("admits just one concurrent Code save of the same revision", async () => {
  const { open, send } = await fixture();
  const { revision, text } = await open();
  const results = await Promise.all(
    ["Final", "Letter", "Memo"].map((value) =>
      send({ revision, text: text.replace("Draft", value) }),
    ),
  );
  expect(results.map((result) => result.kind).sort()).toEqual(["conflict", "conflict", "saved"]);
  expect(results).toContainEqual({ ...(await open()), kind: "saved" });
});
