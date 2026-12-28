import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeCodeCheckoutIdentity,
  decodeCodeFileChangeNotice,
  decodeCodeProjectFilePath,
  decodeCodeRelativePath,
  decodeThreadWithCheckout,
  decodeWindowId,
  type CodeCheckoutIdentity,
  type CodeFileId,
  type ThreadWithCheckout,
  type WindowId,
  type ThreadId,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeCodeLanguageReadRequest } from "@octant/contracts/code-language";
import { decodeSandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import type {
  CodeLanguageDocumentResult,
  CodeLanguageReadResult,
} from "@octant/contracts/code-language";
import {
  contextKeyForProject,
  defaultWindowWorkspace,
  type LanguageServerHostPlatform,
  type PrincipalKind,
} from "@octant/domain";
import { CodeProjectAccess } from "../codeProjectAccess";
import {
  makeProcessConfinementLive,
  type ProcessConfinementPort,
  type ProcessConfinementPrepareInput,
} from "../process/seatbeltProfile";
import { configureSandboxRestrictionsAuthority } from "../process/sandboxRuntimePolicy";
import { deriveCodeFileId } from "./codeFileIdentity";
import { withProjectExtraFolders } from "./codeProjectFolderRoot";
import { CodeToolchainRegistry } from "./codeToolchainRegistry";
import {
  CodeLanguageService,
  type CodeLanguageAgentReadResult,
  type CodeLanguageServerComponent,
  type CodeLanguageServiceOptions,
} from "./codeLanguageService";
import type { LanguageServerEgress, LanguageServerEgressScope } from "./languageServerEgress";
import { LanguageServerProcessPort } from "./languageServerProcess";

const scopeId = "10000000-0000-4000-8000-000000000001" as WindowId;
const now = "2026-10-26T12:00:00.000Z";
const fakeServer = fileURLToPath(new URL("./fakeLanguageServer.ts", import.meta.url));
const repositoryId = `repo_${"a".repeat(64)}`;
const roots: string[] = [];
const services: CodeLanguageService[] = [];

afterEach(async () => {
  configureSandboxRestrictionsAuthority(undefined);
  await Promise.all(services.splice(0).map((service) => service.close()));
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function checkoutThread(overrides: Record<string, unknown> = {}): ThreadWithCheckout {
  return decodeThreadWithCheckout({
    id: "20000000-0000-4000-8000-000000000001",
    projectId: "40000000-0000-4000-8000-000000000001",
    bindingRevisionId: "70000000-0000-4000-8000-000000000001",
    repositoryId,
    checkoutId: "30000000-0000-4000-8000-000000000001",
    title: "Language services",
    lifecycle: "active",
    providerInstanceId: "60000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    executionPolicy: "plan",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/language",
      remoteName: "origin",
      proposedBaseRepository: "octant/octant",
      proposedBaseBranch: "main",
      outcomeKind: "local-implementation",
      confirmedAt: now,
    },
    version: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

function plainCheckout(availability: "available" | "unavailable" = "available") {
  return decodeCodeCheckoutIdentity({
    id: "30000000-0000-4000-8000-000000000001",
    repositoryId,
    kind: "plain-folder",
    availability,
    head: { kind: "none" },
    observedAt: now,
  });
}

function workspace() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-language-service-")));
  roots.push(root);
  const checkout = join(root, "checkout");
  const outside = join(root, "outside");
  mkdirSync(checkout);
  mkdirSync(outside);
  writeFileSync(
    join(checkout, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { strict: true, target: "es2022", module: "nodenext", noEmit: true },
      include: ["*.ts"],
    }),
  );
  writeFileSync(
    join(checkout, "a.ts"),
    'export function greet(name: string): string {\n  return "hi " + name;\n}\n',
  );
  writeFileSync(
    join(checkout, "b.ts"),
    'import { greet } from "./a.js";\nexport const count: number = greet("x");\nexport const most = Math.max(1, 2);\n',
  );
  writeFileSync(join(outside, "secret.ts"), "export const secret = 1;\n");
  symlinkSync(join(outside, "secret.ts"), join(checkout, "escape.ts"));
  return {
    root,
    checkout,
    outside,
    cacheRoot: join(root, "cache"),
    receipts: join(root, "receipts"),
  };
}

interface Harness {
  readonly service: CodeLanguageService;
  readonly launches: () => number;
  readonly state: {
    thread: ThreadWithCheckout;
    threads: ThreadWithCheckout[];
    checkout: CodeCheckoutIdentity;
    /** Each thread's folder, by thread id; a thread on the harness's checkout is at its root. */
    folders: Map<string, string>;
    reach: boolean;
    turnedOff: boolean;
    /** The Project's extra folders, by absolute path. */
    extraFolders: string[];
  };
  open(
    path: string,
    options?: { principal?: PrincipalKind; text?: string },
  ): Promise<CodeLanguageDocumentResult>;
  diagnostics(fileId: CodeFileId, threadId?: ThreadId): Promise<CodeLanguageReadResult>;
  definition(fileId: CodeFileId, line: number, character: number): Promise<CodeLanguageReadResult>;
  /** An agent's read of the saved file, by path. */
  agent(
    path: string,
    position?: { readonly line: number; readonly character: number },
  ): Promise<CodeLanguageAgentReadResult>;
}

function harness(input: {
  readonly checkout: string;
  readonly cacheRoot: string;
  readonly component: CodeLanguageServerComponent;
  readonly confinement: ProcessConfinementPort;
  readonly receipts?: string;
  readonly platform?: LanguageServerHostPlatform;
  readonly now?: () => number;
  readonly limits?: CodeLanguageServiceOptions["limits"];
  readonly watcher?: CodeLanguageServiceOptions["watcher"];
  readonly approvals?: CodeLanguageServiceOptions["approvals"];
  readonly egress?: LanguageServerEgress;
  readonly threadTainted?: CodeLanguageServiceOptions["threadTainted"];
  readonly threadStrict?: CodeLanguageServiceOptions["threadStrict"];
  readonly canAccessProject?: CodeLanguageServiceOptions["authority"]["canAccessProject"];
  readonly canAccessProjectLive?: CodeLanguageServiceOptions["authority"]["canAccessProjectLive"];
  readonly effectiveThread?: CodeLanguageServiceOptions["authority"]["effectiveThread"];
  readonly processes?: Pick<
    NonNullable<ConstructorParameters<typeof LanguageServerProcessPort>[0]>,
    "platform" | "stopWindowsTree" | "spawn"
  >;
  readonly usesProjectToolchain?: CodeLanguageServiceOptions["usesProjectToolchain"];
}): Harness {
  const state = {
    thread: checkoutThread(),
    threads: [] as ThreadWithCheckout[],
    checkout: plainCheckout(),
    folders: new Map<string, string>(),
    reach: true,
    turnedOff: false,
    extraFolders: [] as string[],
  };
  state.threads = [state.thread];
  let launches = 0;
  const processes = new LanguageServerProcessPort({
    confinement: input.confinement,
    ...(input.receipts === undefined ? {} : { receiptDirectory: input.receipts }),
    ...(input.egress === undefined ? {} : { egress: input.egress }),
    ...input.processes,
  });
  const service = new CodeLanguageService({
    authority: {
      readThread: (threadId) =>
        state.threads.find((thread) => String(thread.id) === String(threadId)),
      readThreads: () => state.threads,
      readCheckout: (checkoutId) =>
        String(checkoutId) === String(state.checkout.id) ? state.checkout : undefined,
      readThreadFolder: (thread) =>
        String(thread.checkoutId) === String(state.checkout.id)
          ? input.checkout
          : state.folders.get(String(thread.id)),
      canAccessProject: input.canAccessProject ?? (() => state.reach),
      ...(input.canAccessProjectLive === undefined
        ? {}
        : { canAccessProjectLive: input.canAccessProjectLive }),
      effectiveThread: input.effectiveThread ?? ((_scope, thread) => thread),
      resolveRoot: withProjectExtraFolders({
        resolve: (_scope, thread, checkout, relativePath) => ({
          fileId: deriveCodeFileId(String(thread.id), String(checkout.id), relativePath),
          rootPath: input.checkout,
          rootIdentity: { device: "1", inode: "1" },
        }),
        extraFolders: () => state.extraFolders,
        probePath: decodeCodeRelativePath("package.json"),
        fileId: (threadId, checkoutId, path) =>
          deriveCodeFileId(threadId, checkoutId, path as never),
        statIdentity: async () => ({ device: "2", inode: "2" }),
      }),
    },
    components: () => (state.turnedOff ? [] : [input.component]),
    turnedOffComponents: () => (state.turnedOff ? [input.component] : []),
    processes: {
      launch: (launch) => {
        launches += 1;
        return processes.launch(launch);
      },
    },
    platform: input.platform ?? (process.platform === "darwin" ? "macos" : "linux"),
    cacheRoot: input.cacheRoot,
    ...(input.now === undefined ? {} : { now: input.now }),
    ...(input.limits === undefined ? {} : { limits: input.limits }),
    ...(input.watcher === undefined ? {} : { watcher: input.watcher }),
    ...(input.approvals === undefined ? {} : { approvals: input.approvals }),
    ...(input.threadTainted === undefined ? {} : { threadTainted: input.threadTainted }),
    ...(input.threadStrict === undefined ? {} : { threadStrict: input.threadStrict }),
    ...(input.usesProjectToolchain === undefined
      ? {}
      : { usesProjectToolchain: input.usesProjectToolchain }),
  });
  services.push(service);
  const scope = () => ({ threadId: state.thread.id, checkoutId: state.checkout.id });
  return {
    service,
    launches: () => launches,
    state,
    open: (path, options = {}) =>
      service.syncDocument(
        { scopeId, principal: options.principal ?? "local-window" },
        {
          kind: "open",
          ...scope(),
          path: decodeCodeRelativePath(path),
          text: options.text ?? readFileSync(join(input.checkout, path), "utf8"),
        },
      ),
    diagnostics: (fileId, threadId) =>
      service.read(
        { scopeId, principal: "local-window" },
        {
          kind: "diagnostics",
          ...scope(),
          ...(threadId === undefined ? {} : { threadId }),
          fileId,
        },
      ),
    definition: (fileId, line, character) =>
      service.read(
        { scopeId, principal: "local-window" },
        { kind: "definition", ...scope(), fileId, position: { line, character } },
      ),
    agent: (path, position) =>
      service.readForAgent(
        scopeId,
        position === undefined
          ? { kind: "diagnostics", ...scope(), path: decodeCodeProjectFilePath(path) }
          : { kind: "definition", ...scope(), path: decodeCodeProjectFilePath(path), position },
      ),
  };
}

const passthrough: ProcessConfinementPort = {
  prepare: (input) => ({ command: input.executable, args: input.args }),
};

function fakeComponent(mode: string, log: string): CodeLanguageServerComponent {
  return {
    componentKey: `fake-${mode}`,
    approvalKey: `fake-${mode}`,
    languages: ["typescript"],
    launchClass: "static",
    executable: async () => process.execPath,
    args: [fakeServer, mode, log],
    installRoot: dirname(fakeServer),
    sourceLabel: "fake",
  };
}

function logged(log: string): ReadonlyArray<Record<string, unknown>> {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function eventually(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function syncedFileId(result: CodeLanguageDocumentResult): CodeFileId {
  if (result.status !== "synced")
    throw new Error(`document was not synced: ${JSON.stringify(result)}`);
  return result.fileId;
}

function bundledTypeScriptBinary(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const manifest = require.resolve(
      `@typescript/typescript-${process.platform}-${process.arch}/package.json`,
    );
    const binary = join(dirname(manifest), "lib", "tsc");
    return existsSync(binary) ? realpathSync(binary) : undefined;
  } catch {
    return undefined;
  }
}

const typeScriptBinary = bundledTypeScriptBinary();
const confinementRuntime =
  process.platform === "linux"
    ? existsSync("/usr/bin/bwrap")
    : process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");

describe("project-wide references through the existing companion", () => {
  it("returns references from the initialized supported server while preserving outside-root redaction", async () => {
    const paths = workspace();
    const log = join(paths.root, "references.jsonl");
    const test = harness({
      ...paths,
      receipts: paths.receipts,
      component: fakeComponent("references", log),
      confinement: passthrough,
    });
    const opened = await test.open("b.ts");
    const fileId = syncedFileId(opened);
    if (
      opened.status !== "synced" ||
      opened.documentVersion === undefined ||
      opened.documentRevision === undefined
    )
      throw new Error("Current host did not acknowledge document revision");
    const answer = await test.service.read(
      { scopeId, principal: "local-window" },
      decodeCodeLanguageReadRequest({
        kind: "references",
        threadId: test.state.thread.id,
        checkoutId: test.state.checkout.id,
        fileId,
        position: { line: 1, character: 30 },
        includeDeclaration: true,
        expectedVersion: opened.documentVersion,
        expectedRevision: opened.documentRevision,
      }),
    );
    expect(answer).toMatchObject({
      status: "references",
      truncated: false,
      targets: [
        {
          kind: "checkout-location",
          path: "a.ts",
          range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } },
        },
        {
          kind: "checkout-location",
          path: "b.ts",
          range: { start: { line: 1, character: 29 }, end: { line: 1, character: 34 } },
        },
        { kind: "outside-checkout", label: "elsewhere" },
      ],
    });
    expect(logged(log).some((entry) => entry.method === "textDocument/references")).toBe(true);
  });
});

describe("Code language service with the bundled TypeScript server", () => {
  it.runIf(typeScriptBinary !== undefined && confinementRuntime)(
    "returns a two-file fixture's type error and cross-file definition from the confined real binary",
    async () => {
      const paths = workspace();
      const binary = typeScriptBinary ?? "";
      const live = makeProcessConfinementLive();
      const prepared: Array<{
        readonly input: ProcessConfinementPrepareInput;
        readonly args: ReadonlyArray<string>;
      }> = [];
      const test = harness({
        ...paths,
        receipts: paths.receipts,
        component: {
          componentKey: "bundled-typescript",
          approvalKey: "bundled-typescript",
          languages: ["typescript", "typescriptreact", "javascript", "javascriptreact"],
          launchClass: "static",
          executable: async () => binary,
          args: ["--lsp", "--stdio"],
          installRoot: dirname(binary),
          sourceLabel: "typescript",
        },
        confinement: {
          prepare: (input) => {
            const launch = live.prepare(input);
            prepared.push({ input, args: launch.args });
            return launch;
          },
        },
      });

      const fileId = syncedFileId(await test.open("b.ts"));
      const diagnostics = await test.diagnostics(fileId);
      expect(diagnostics).toMatchObject({
        status: "diagnostics",
        truncated: false,
        diagnostics: [
          {
            path: "b.ts",
            severity: "error",
            range: { start: { line: 1, character: 13 }, end: { line: 1, character: 18 } },
            message: "Type 'string' is not assignable to type 'number'.",
          },
        ],
      });
      expect(await test.definition(fileId, 1, 30)).toEqual({
        status: "definition",
        threadId: test.state.thread.id,
        checkoutId: test.state.checkout.id,
        fileId,
        targets: [
          {
            kind: "checkout-location",
            path: "a.ts",
            range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } },
          },
        ],
      });
      const library = await test.definition(fileId, 2, 25);
      expect(library.status === "definition" ? library.targets[0] : undefined).toEqual({
        kind: "outside-checkout",
        label: "bundled-library",
      });

      // The thread is in Plan, and the launch was the static class's whole grant.
      expect(prepared).toHaveLength(1);
      const launch = prepared[0];
      expect(launch?.input).toMatchObject({
        boundRoot: paths.checkout,
        writeBoundRoot: false,
        networkEgress: "none",
        allowProcessExec: false,
        allowProcessFork: false,
        readRoots: [dirname(binary)],
      });
      if (process.platform === "linux") {
        const args = launch?.args ?? [];
        expect(args).toContain("--unshare-all");
        expect(args).not.toContain("--share-net");
        expect(args.join(" ")).toContain("--seccomp");
        expect(args.join(" ")).toContain(`--ro-bind ${paths.checkout} ${paths.checkout}`);
        expect(args.join(" ")).not.toContain(`--bind ${paths.checkout} `);
      }
      // A cache was the only place it could write, and the checkout is unchanged.
      expect(readdirSync(paths.checkout).sort()).toEqual([
        "a.ts",
        "b.ts",
        "escape.ts",
        "tsconfig.json",
      ]);
    },
  );

  it.runIf(typeScriptBinary !== undefined && confinementRuntime)(
    "answers an agent's reads of a saved file in a Plan thread from the confined real binary",
    async () => {
      const paths = workspace();
      const binary = typeScriptBinary ?? "";
      const prepared: ProcessConfinementPrepareInput[] = [];
      const live = makeProcessConfinementLive();
      const test = harness({
        ...paths,
        receipts: paths.receipts,
        component: {
          componentKey: "bundled-typescript",
          approvalKey: "bundled-typescript",
          languages: ["typescript", "typescriptreact", "javascript", "javascriptreact"],
          launchClass: "static",
          executable: async () => binary,
          args: ["--lsp", "--stdio"],
          installRoot: dirname(binary),
          sourceLabel: "typescript",
        },
        confinement: {
          prepare: (input) => {
            prepared.push(input);
            return live.prepare(input);
          },
        },
      });
      expect(test.state.thread.executionPolicy).toBe("plan");

      // No editor holds the file: the agent's read opens it from disk.
      expect(await test.agent("b.ts")).toMatchObject({
        status: "diagnostics",
        diagnostics: [
          {
            path: "b.ts",
            severity: "error",
            range: { start: { line: 1, character: 13 }, end: { line: 1, character: 18 } },
            message: "Type 'string' is not assignable to type 'number'.",
          },
        ],
      });
      expect(await test.agent("b.ts", { line: 1, character: 30 })).toMatchObject({
        status: "definition",
        targets: [
          {
            kind: "checkout-location",
            path: "a.ts",
            range: { start: { line: 0, character: 16 }, end: { line: 0, character: 21 } },
          },
        ],
      });

      // A saved fix is what the next read sees.
      writeFileSync(
        join(paths.checkout, "b.ts"),
        'import { greet } from "./a.js";\nexport const count: string = greet("x");\n',
      );
      expect(await test.agent("b.ts")).toMatchObject({ status: "diagnostics", diagnostics: [] });
      expect(prepared).toHaveLength(1);
      expect(prepared[0]).toMatchObject({
        writeBoundRoot: false,
        networkEgress: "none",
        allowProcessExec: false,
        allowProcessFork: false,
      });
    },
  );
});

describe("Code language service authority", () => {
  function fake(mode = "normal", overrides: Partial<Parameters<typeof harness>[0]> = {}) {
    const paths = workspace();
    const log = join(paths.root, "server.log");
    return {
      paths,
      log,
      test: harness({
        ...paths,
        component: fakeComponent(mode, log),
        confinement: passthrough,
        ...overrides,
      }),
    };
  }

  it("refuses an archived or completed thread, a checkout mismatch, and an unavailable checkout without starting a server", async () => {
    const { test } = fake();
    test.state.thread = checkoutThread({ lifecycle: "archived" });
    test.state.threads = [test.state.thread];
    expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "thread-inactive" });
    test.state.thread = checkoutThread({ completedAt: now });
    test.state.threads = [test.state.thread];
    expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "thread-inactive" });

    test.state.thread = checkoutThread({ checkoutId: "30000000-0000-4000-8000-000000000009" });
    test.state.threads = [test.state.thread];
    expect(
      await test.service.syncDocument(
        { scopeId, principal: "local-window" },
        {
          kind: "open",
          threadId: test.state.thread.id,
          checkoutId: plainCheckout().id,
          path: decodeCodeRelativePath("b.ts"),
          text: "",
        },
      ),
    ).toEqual({ status: "refused", reason: "checkout-mismatch" });

    test.state.thread = checkoutThread();
    test.state.threads = [test.state.thread];
    test.state.checkout = plainCheckout("unavailable");
    expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "checkout-unavailable" });
    expect(test.launches()).toBe(0);
  });

  it("refuses a device without reach, and lets a device with reach start a static server", async () => {
    const { test } = fake();
    test.state.reach = false;
    expect(await test.open("b.ts", { principal: "remote-device" })).toEqual({
      status: "refused",
      reason: "no-reach",
    });
    expect(test.launches()).toBe(0);

    test.state.reach = true;
    expect((await test.open("b.ts", { principal: "remote-device" })).status).toBe("synced");
    expect(test.launches()).toBe(1);
  });

  it("refuses a path that escapes through a symlink, an unserved language, and another platform before any launch", async () => {
    const { test, paths } = fake();
    expect(await test.open("escape.ts")).toEqual({
      status: "refused",
      reason: "path-outside-checkout",
    });
    writeFileSync(join(paths.checkout, "tool.py"), "print(1)\n");
    expect(await test.open("tool.py")).toEqual({ status: "refused", reason: "no-language-server" });
    expect(test.launches()).toBe(0);

    const other = fake("normal", { platform: "windows" });
    expect(await other.test.open("b.ts")).toEqual({
      status: "refused",
      reason: "unsupported-platform",
    });
    expect(other.test.launches()).toBe(0);
  });

  it("starts a server unconfined on Windows for a thread outside Strict, stops its tree, and refuses a Strict thread", async () => {
    let strict = false;
    const stopped: number[] = [];
    const { test } = fake("normal", {
      platform: "windows",
      threadStrict: () => strict,
      confinement: {
        prepare: () => {
          throw new Error("A Windows language server is never prepared through confinement.");
        },
      },
      processes: {
        platform: "win32",
        stopWindowsTree: async (pid) => {
          stopped.push(pid);
          process.kill(pid, "SIGKILL");
          return "stopped";
        },
      },
    });
    const fileId = syncedFileId(await test.open("b.ts"));
    expect(test.launches()).toBe(1);
    expect((await test.diagnostics(fileId)).status).toBe("diagnostics");

    strict = true;
    expect(await test.diagnostics(fileId)).toEqual({
      status: "refused",
      reason: "unsupported-platform",
    });
    await test.service.close();
    expect(stopped.length).toBeGreaterThan(0);
  });

  it("answers turned-off once the person turns the server off, and stops the one running", async () => {
    const { test, paths } = fake();
    const fileId = syncedFileId(await test.open("b.ts"));
    expect(test.launches()).toBe(1);

    test.state.turnedOff = true;
    await test.service.sweep();
    expect(await test.diagnostics(fileId)).toEqual({
      status: "refused",
      reason: "file-outside-thread",
    });
    expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "turned-off" });
    // A language no component declares is still not a switch the person holds.
    writeFileSync(join(paths.checkout, "tool.py"), "print(1)\n");
    expect(await test.open("tool.py")).toEqual({ status: "refused", reason: "no-language-server" });
    expect(test.launches()).toBe(1);

    test.state.turnedOff = false;
    expect((await test.open("b.ts")).status).toBe("synced");
    expect(test.launches()).toBe(2);
  });

  it("refuses a missing Bubblewrap as unavailable confinement and starts nothing", async () => {
    const { test } = fake("normal", {
      confinement: makeProcessConfinementLive({
        platform: "linux",
        sandboxPath: "/nonexistent/octant/bwrap",
      }),
      platform: "linux",
    });
    expect(await test.open("b.ts")).toEqual({
      status: "refused",
      reason: "confinement-unavailable",
    });
  });

  it.each([
    { platform: "darwin", preset: "sourcekit-lsp", file: "main.swift", expected: "1" },
    { platform: "linux", preset: "sourcekit-lsp", file: "main.swift", expected: undefined },
    { platform: "darwin", preset: "gopls", file: "main.go", expected: undefined },
  ] as const)(
    "selects in-process SourceKit only for the macOS Swift preset ($platform, $preset)",
    async ({ platform, preset, file, expected }) => {
      const paths = workspace();
      writeFileSync(join(paths.checkout, file), "");
      const bin = join(paths.root, "bin");
      const lib = join(paths.root, "lib");
      const framework = join(lib, "sourcekitdInProc.framework", "sourcekitdInProc");
      mkdirSync(bin);
      mkdirSync(dirname(framework), { recursive: true });
      writeFileSync(join(bin, preset), "fixture", { mode: 0o755 });
      writeFileSync(framework, "in-process");
      writeFileSync(join(lib, "libsourcekitd.dylib"), "XPC");
      writeFileSync(join(lib, "libIndexStore.dylib"), "index");
      const registry = new CodeToolchainRegistry({
        settings: () => undefined,
        env: () => ({ PATH: bin, SOURCEKIT_TOOLCHAIN_PATH: paths.outside }),
        platform,
      });
      const [component] = registry.languageServerComponents();
      if (component === undefined) throw new Error("Missing language server preset");
      const environments: NodeJS.ProcessEnv[] = [];
      const test = harness({
        ...paths,
        component,
        platform: platform === "darwin" ? "macos" : "linux",
        confinement: passthrough,
        approvals: { holds: () => true, record: () => "recorded" },
        egress: {
          start: async () => ({
            status: "listening",
            endpoint: { kind: "loopback", port: 9 },
            token: "language-server-egress",
            close: async () => undefined,
          }),
        },
        processes: {
          platform,
          spawn: (_command, _args, options) => {
            environments.push(options.env);
            return spawn(process.execPath, [fakeServer], { ...options, detached: true });
          },
        },
      });
      expect(await test.open(file)).toMatchObject({ status: "refused", reason: "plan-read-only" });
      expect(environments).toEqual([]);
      test.state.thread = checkoutThread({ executionPolicy: "approval-gated" });
      test.state.threads = [test.state.thread];
      expect((await test.open(file)).status).toBe("synced");
      expect(environments).toHaveLength(1);
      const [env] = environments;
      expect(env?.SOURCEKIT_LSP_RUN_SOURCEKITD_IN_PROCESS).toBe(expected);
      const toolchain = env?.SOURCEKIT_TOOLCHAIN_PATH;
      if (expected === undefined) {
        expect(toolchain).toBeUndefined();
        return;
      }
      if (toolchain === undefined) throw new Error("Missing Swift toolchain");
      expect(dirname(toolchain)).toBe(env?.TMPDIR);
      expect(realpathSync(join(toolchain, "bin"))).toBe(bin);
      const libraries = join(toolchain, "lib");
      expect(realpathSync(join(libraries, "libsourcekitdInProc.dylib"))).toBe(framework);
      expect(realpathSync(join(libraries, "libIndexStore.dylib"))).toBe(
        join(lib, "libIndexStore.dylib"),
      );
      expect(existsSync(join(libraries, "libsourcekitd.dylib"))).toBe(false);

      // Restart with a toolchain shipping only the dylib, then with neither
      // library. Never reuse a prior server's writable links.
      const restart = async () => {
        test.state.turnedOff = true;
        await test.service.sweep();
        test.state.turnedOff = false;
        syncedFileId(await test.open(file));
        return environments.at(-1)?.SOURCEKIT_TOOLCHAIN_PATH;
      };
      rmSync(framework);
      const dylib = join(lib, "libsourcekitdInProc.dylib");
      writeFileSync(dylib, "in-process");
      const next = await restart();
      if (next === undefined) throw new Error("Missing Swift toolchain after restart");
      expect(existsSync(toolchain)).toBe(false);
      expect(realpathSync(join(next, "lib", "libsourcekitdInProc.dylib"))).toBe(dylib);
      rmSync(dylib);
      expect(await restart()).toBeUndefined();
      expect(existsSync(next)).toBe(false);
    },
  );

  it("suspends a repository-tooling server's Project rules while a tainted thread of any Project can write its folder", async () => {
    const scopes: LanguageServerEgressScope[] = [];
    const tainted = new Set<string>();
    const paths = workspace();
    const test = harness({
      ...paths,
      component: {
        ...fakeComponent("normal", join(paths.root, "server.log")),
        launchClass: "repo-tooling",
      },
      confinement: passthrough,
      approvals: { holds: () => true, record: () => "recorded" },
      threadTainted: (threadId) => tainted.has(String(threadId)),
      egress: {
        start: async (scope) => {
          scopes.push(scope);
          return {
            status: "listening",
            endpoint: { kind: "loopback", port: 9 },
            token: "language-server-egress",
            close: async () => undefined,
          };
        },
      },
    });
    test.state.thread = checkoutThread({ executionPolicy: "full-access" });
    // Two other Projects: one bound to the same folder, which gives its
    // thread a checkout id of its own, and one bound to a folder beside it.
    const sameFolder = checkoutThread({
      id: "20000000-0000-4000-8000-000000000003",
      projectId: "40000000-0000-4000-8000-000000000003",
      checkoutId: "30000000-0000-4000-8000-000000000003",
    });
    const beside = checkoutThread({
      id: "20000000-0000-4000-8000-000000000004",
      projectId: "40000000-0000-4000-8000-000000000004",
      checkoutId: "30000000-0000-4000-8000-000000000004",
    });
    test.state.threads = [test.state.thread, sameFolder, beside];
    test.state.folders.set(String(sameFolder.id), paths.checkout);
    test.state.folders.set(String(beside.id), paths.outside);
    expect((await test.open("a.ts")).status).toBe("synced");
    const [scope] = scopes;
    if (scope === undefined) throw new Error("the server started with no egress");

    expect(scope.checkoutTainted()).toBe(false);
    tainted.add(String(beside.id));
    expect(scope.checkoutTainted()).toBe(false);
    tainted.add(String(sameFolder.id));
    expect(scope.checkoutTainted()).toBe(true);

    // A Project bound to a folder that holds the checkout can write it too.
    test.state.folders.set(String(sameFolder.id), paths.root);
    expect(scope.checkoutTainted()).toBe(true);
    // So can one bound to a folder inside it, whatever that folder is named.
    test.state.folders.set(String(sameFolder.id), join(paths.checkout, "..cache"));
    expect(scope.checkoutTainted()).toBe(true);
    // A folder that cannot be told counts as the server's.
    test.state.folders.delete(String(sameFolder.id));
    expect(scope.checkoutTainted()).toBe(true);
    test.state.threads = [test.state.thread, beside];
    expect(scope.checkoutTainted()).toBe(false);
  });

  describe("with a server that can run from the Project's own toolchain", () => {
    function toolchain(overrides: { readonly approved?: () => boolean } = {}) {
      const paths = workspace();
      const log = join(paths.root, "server.log");
      const prepared: ProcessConfinementPrepareInput[] = [];
      const ownRoots: string[] = [];
      let egressStarts = 0;
      const setting = { on: false };
      const test = harness({
        ...paths,
        component: {
          ...fakeComponent("normal", log),
          projectToolchain: {
            executable: async (serverRoot) => {
              ownRoots.push(serverRoot);
              return process.execPath;
            },
          },
        },
        confinement: {
          prepare: (input) => {
            prepared.push(input);
            return { command: input.executable, args: input.args };
          },
        },
        approvals: { holds: overrides.approved ?? (() => true), record: () => "recorded" },
        egress: {
          start: async () => {
            egressStarts += 1;
            return {
              status: "listening",
              endpoint: { kind: "loopback", port: 9 },
              token: "language-server-egress",
              close: async () => undefined,
            };
          },
        },
        usesProjectToolchain: () => setting.on,
      });
      return { paths, test, prepared, ownRoots, setting, egressStarts: () => egressStarts };
    }

    it("keeps the bundled copy, read-only and offline, while the Project's setting is off", async () => {
      const { test, prepared, ownRoots, egressStarts } = toolchain({ approved: () => false });
      expect((await test.open("b.ts", { principal: "remote-device" })).status).toBe("synced");
      expect(await test.agent("a.ts")).toMatchObject({ status: "diagnostics" });
      expect(await test.agent("a.ts")).not.toHaveProperty("repositoryTooling");
      expect(test.launches()).toBe(1);
      expect(ownRoots).toEqual([]);
      expect(egressStarts()).toBe(0);
      expect(prepared[0]).toMatchObject({
        writeBoundRoot: false,
        networkEgress: "none",
        allowProcessExec: false,
        allowProcessFork: false,
      });
    });

    it("runs the Project's own copy as repository tooling: refused in Plan, to another device, and below Full access without approval", async () => {
      let approved = false;
      const { test, paths, prepared, ownRoots, setting, egressStarts } = toolchain({
        approved: () => approved,
      });
      setting.on = true;
      expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "plan-read-only" });

      test.state.thread = checkoutThread({ executionPolicy: "approval-gated" });
      test.state.threads = [test.state.thread];
      expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "approval-required" });
      approved = true;
      expect(await test.open("b.ts", { principal: "remote-device" })).toEqual({
        status: "refused",
        reason: "local-host-required",
      });
      expect(await test.agent("b.ts")).toEqual({
        status: "refused",
        reason: "local-host-required",
      });
      expect(test.launches()).toBe(0);
      expect(ownRoots).toEqual([]);

      expect((await test.open("b.ts")).status).toBe("synced");
      expect(test.launches()).toBe(1);
      expect(ownRoots).toEqual([paths.checkout]);
      expect(egressStarts()).toBe(1);
      // Confined exactly as any other repository tooling: the checkout
      // writable, programs allowed, and the network only through its proxy.
      expect(prepared[0]).toMatchObject({
        boundRoot: paths.checkout,
        writeBoundRoot: true,
        networkEgress: { kind: "proxied" },
        allowProcessExec: true,
        allowProcessFork: true,
        readRoots: [paths.checkout],
      });
    });

    it("starts the Project's own copy without approval at Full access", async () => {
      const { test, paths, ownRoots, setting, egressStarts } = toolchain({
        approved: () => false,
      });
      setting.on = true;
      test.state.thread = checkoutThread({ executionPolicy: "full-access" });
      test.state.threads = [test.state.thread];
      expect(await test.open("b.ts", { principal: "remote-device" })).toEqual({
        status: "refused",
        reason: "local-host-required",
      });
      expect(test.launches()).toBe(0);

      expect((await test.open("b.ts")).status).toBe("synced");
      expect(test.launches()).toBe(1);
      expect(ownRoots).toEqual([paths.checkout]);
      expect(egressStarts()).toBe(1);
    });

    it("stops the bundled copy's server when the setting turns on, and the Project's when it turns off", async () => {
      const { test, setting, prepared } = toolchain();
      test.state.thread = checkoutThread({ executionPolicy: "full-access" });
      test.state.threads = [test.state.thread];
      const bundled = syncedFileId(await test.open("b.ts"));
      setting.on = true;
      await test.service.sweep();
      expect(await test.diagnostics(bundled)).toEqual({
        status: "refused",
        reason: "file-outside-thread",
      });
      const own = syncedFileId(await test.open("b.ts"));
      expect(test.launches()).toBe(2);
      // A sweep leaves the Project's own server running while the setting holds.
      await test.service.sweep();
      expect((await test.diagnostics(own)).status).toBe("diagnostics");

      setting.on = false;
      await test.service.sweep();
      expect(await test.diagnostics(own)).toEqual({
        status: "refused",
        reason: "file-outside-thread",
      });
      expect((await test.open("b.ts")).status).toBe("synced");
      expect(test.launches()).toBe(3);
      expect(prepared[2]).toMatchObject({ writeBoundRoot: false, networkEgress: "none" });
    });

    it("starts nothing when the checkout holds no copy of the toolchain", async () => {
      const paths = workspace();
      const test = harness({
        ...paths,
        component: {
          ...fakeComponent("normal", join(paths.root, "server.log")),
          projectToolchain: { executable: async () => undefined },
        },
        confinement: passthrough,
        approvals: { holds: () => true, record: () => "recorded" },
        usesProjectToolchain: () => true,
      });
      test.state.thread = checkoutThread({ executionPolicy: "full-access" });
      test.state.threads = [test.state.thread];
      expect(await test.open("b.ts")).toEqual({ status: "unavailable", reason: "crashed" });
      expect(test.launches()).toBe(0);
    });
  });

  it("answers a read only for a document this thread opened", async () => {
    const { test } = fake();
    const unopened = deriveCodeFileId(
      String(test.state.thread.id),
      String(plainCheckout().id),
      "b.ts",
    );
    expect(await test.diagnostics(unopened)).toEqual({
      status: "refused",
      reason: "file-outside-thread",
    });
    const fileId = syncedFileId(await test.open("b.ts"));
    const sibling = checkoutThread({ id: "20000000-0000-4000-8000-000000000002" });
    test.state.threads = [test.state.thread, sibling];
    expect(await test.diagnostics(fileId, sibling.id)).toEqual({
      status: "refused",
      reason: "file-outside-thread",
    });
    expect((await test.diagnostics(fileId)).status).toBe("diagnostics");
  });
});

describe("Code language service reads for an agent", () => {
  function fake(
    component?: Partial<CodeLanguageServerComponent>,
    options: Pick<Parameters<typeof harness>[0], "approvals" | "egress"> = {},
  ) {
    const paths = workspace();
    const log = join(paths.root, "server.log");
    const test = harness({
      ...paths,
      ...options,
      component: { ...fakeComponent("normal", log), ...component },
      confinement: passthrough,
    });
    return { paths, log, test };
  }
  const changes = (log: string) =>
    logged(log)
      .filter((entry) => entry.method === "textDocument/didChange")
      .map(
        (entry) =>
          (entry.params as { contentChanges: ReadonlyArray<{ text: string }> }).contentChanges[0]
            ?.text,
      );

  it("refuses before any launch as the editor's reads are refused, and by path", async () => {
    const { test } = fake();
    test.state.reach = false;
    expect(await test.agent("b.ts")).toEqual({ status: "refused", reason: "no-reach" });
    test.state.reach = true;
    test.state.thread = checkoutThread({ lifecycle: "archived" });
    test.state.threads = [test.state.thread];
    expect(await test.agent("b.ts")).toEqual({ status: "refused", reason: "thread-inactive" });
    test.state.thread = checkoutThread();
    test.state.threads = [test.state.thread];
    expect(await test.agent("escape.ts")).toEqual({
      status: "refused",
      reason: "path-outside-checkout",
    });
    expect(await test.agent("missing.ts")).toEqual({
      status: "refused",
      reason: "path-outside-checkout",
    });
    expect(test.launches()).toBe(0);
  });

  it("refuses host-owned agent reads that require object-level sandbox mediation", async () => {
    for (const policy of [
      {
        filesystem: {
          readOnlyRoots: [],
          readWriteRoots: [],
          protectedPaths: [{ path: "/protected/source.ts", mode: "deny" as const }],
        },
        credentials: "existing-policy" as const,
      },
      {
        filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
        credentials: "isolated" as const,
      },
    ]) {
      const { test, paths } = fake();
      const selection = decodeSandboxPolicySelection({
        policy: {
          schemaVersion: 1,
          revision: 1,
          ...policy,
          network: "existing-policy",
          hostServices: "blocked",
        },
        context: {
          root: paths.checkout,
          hostId: "host",
          projectId: test.state.thread.projectId,
          threadId: test.state.thread.id,
          checkoutId: test.state.thread.checkoutId,
          sessionId: `sandbox-${policy.credentials}`,
          provider: "codex",
        },
      });
      configureSandboxRestrictionsAuthority({
        validateSelection: () => true,
        active: () => selection,
        beginTurn: () => ({ status: "refused", message: "unused" }),
        storageDirectory: () => undefined,
        deny: () => undefined,
        registerCleanup: () => () => undefined,
      });
      expect(await test.agent("b.ts")).toEqual({
        status: "refused",
        reason: "sandbox-read-denied",
      });
      expect(test.launches()).toBe(0);
      configureSandboxRestrictionsAuthority(undefined);
    }
  });

  it("reads a file in an extra folder by absolute path, in a server of its own, and refuses a folder beside it", async () => {
    const { paths, test, log } = fake();
    const extra = join(paths.root, "extra");
    const beside = join(paths.root, "beside");
    mkdirSync(extra);
    mkdirSync(beside);
    writeFileSync(join(extra, "c.ts"), "export const c = 1;\n");
    writeFileSync(join(beside, "d.ts"), "export const d = 1;\n");
    test.state.extraFolders = [extra];

    const read = await test.agent(join(extra, "c.ts"));
    expect(read).toMatchObject({ status: "diagnostics" });
    const opened = logged(log).filter((entry) => entry.method === "textDocument/didOpen");
    expect(opened).toHaveLength(1);

    expect(await test.agent(join(beside, "d.ts"))).toEqual({
      status: "refused",
      reason: "checkout-unavailable",
    });
    expect(await test.agent(join(extra, "..", "beside", "d.ts"))).toMatchObject({
      status: "refused",
    });
  });

  it("sends a change to a document in an extra folder to that folder's server and to no other", async () => {
    const { paths, test, log } = fake();
    const extra = join(paths.root, "extra");
    mkdirSync(extra);
    writeFileSync(join(extra, "c.ts"), "export const c = 1;\n");
    test.state.extraFolders = [extra];
    const scope = { threadId: test.state.thread.id, checkoutId: plainCheckout().id };
    const caller = { scopeId, principal: "local-window" } as const;

    const mainFile = syncedFileId(await test.open("a.ts"));
    const extraOpened = await test.service.syncDocument(caller, {
      kind: "open",
      ...scope,
      path: decodeCodeProjectFilePath(join(extra, "c.ts")),
      text: "export const c = 1;\n",
    });
    const extraFile = syncedFileId(extraOpened);
    expect(test.launches()).toBe(2);

    await test.service.syncDocument(caller, {
      kind: "change",
      ...scope,
      fileId: extraFile,
      text: "export const c = 2;\n",
    });
    await eventually(() => logged(log).some((entry) => entry.method === "textDocument/didChange"));

    const received = logged(log).filter((entry) => entry.event === "received");
    const serverOf = (root: string) =>
      received.find(
        (entry) =>
          entry.method === "initialize" &&
          (entry.params as { rootUri: string }).rootUri === pathToFileURL(root).href,
      )?.pid;
    const extraServer = serverOf(extra);
    const mainServer = serverOf(paths.checkout);
    expect(extraServer).toBeDefined();
    expect(mainServer).toBeDefined();
    expect(extraServer).not.toBe(mainServer);

    const changed = received.filter((entry) => entry.method === "textDocument/didChange");
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({
      pid: extraServer,
      params: { textDocument: { uri: pathToFileURL(join(extra, "c.ts")).href } },
    });

    // A change to the checkout's own document goes to the checkout's server.
    await test.service.syncDocument(caller, {
      kind: "change",
      ...scope,
      fileId: mainFile,
      text: "export const a = 2;\n",
    });
    await eventually(
      () => logged(log).filter((entry) => entry.method === "textDocument/didChange").length === 2,
    );
    const second = logged(log).filter((entry) => entry.method === "textDocument/didChange")[1];
    expect(second).toMatchObject({ pid: mainServer });
  });

  it("names a definition found from an extra folder by that folder's absolute path", async () => {
    const { paths, test } = fake();
    const extra = join(paths.root, "extra");
    mkdirSync(extra);
    writeFileSync(join(extra, "c.ts"), "export const c = 1;\n");
    writeFileSync(join(extra, "a.ts"), "export const a = 1;\n");
    test.state.extraFolders = [extra];

    const read = await test.agent(join(extra, "c.ts"), { line: 0, character: 16 });

    expect(read).toMatchObject({
      status: "definition",
      targets: expect.arrayContaining([
        expect.objectContaining({ kind: "checkout-location", path: join(extra, "a.ts") }),
      ]),
    });
  });

  it("below Full access never starts a server that runs repository tooling, and reads through one only while the person's approved server runs", async () => {
    let approved = true;
    const { test, log, paths } = fake(
      { launchClass: "repo-tooling" },
      {
        approvals: { holds: () => approved, record: () => "recorded" },
        egress: {
          start: async () => ({
            status: "listening",
            endpoint: { kind: "loopback", port: 9 },
            token: "language-server-egress",
            close: async () => undefined,
          }),
        },
      },
    );
    test.state.thread = checkoutThread({ executionPolicy: "approval-gated" });
    test.state.threads = [test.state.thread];
    const refused = { status: "refused", reason: "local-host-required" };
    expect(await test.agent("b.ts")).toEqual(refused);
    expect(test.launches()).toBe(0);
    const offered = (posture: ThreadWithCheckout["executionPolicy"]) =>
      test.service.servesAgentsIn([paths.checkout], {
        projectId: test.state.thread.projectId,
        posture,
      });
    // Below Full access, nothing an agent could read through runs yet, so the tool is not offered.
    expect(offered("approval-gated")).toBe(false);
    expect(offered("auto-accept-edits")).toBe(false);

    // The person at the machine opens a file, so the approved server runs.
    // The agent now reads through it, marked as the repository tooling's
    // answer, and its read starts nothing.
    const fileId = syncedFileId(await test.open("a.ts"));
    expect(test.launches()).toBe(1);
    expect(await test.agent("b.ts")).toMatchObject({
      status: "diagnostics",
      repositoryTooling: true,
    });
    expect(await test.agent("a.ts", { line: 0, character: 16 })).toMatchObject({
      status: "definition",
      repositoryTooling: true,
    });
    expect((await test.definition(fileId, 0, 16)).status).toBe("definition");
    expect(test.launches()).toBe(1);
    const opened = () =>
      logged(log).filter((entry) => entry.method === "textDocument/didOpen").length;
    expect(opened()).toBe(2);
    expect(offered("approval-gated")).toBe(true);
    expect(offered("plan")).toBe(false);

    // Plan refuses the class even while the server runs for another thread.
    test.state.thread = checkoutThread({ executionPolicy: "plan" });
    test.state.threads = [test.state.thread];
    expect(await test.agent("b.ts")).toEqual({ status: "refused", reason: "plan-read-only" });

    // An approval that no longer covers the server ends the agent's reads
    // before the server itself is stopped, and once it stops the agent does
    // not bring it back.
    test.state.thread = checkoutThread({ executionPolicy: "approval-gated" });
    test.state.threads = [test.state.thread];
    approved = false;
    expect(await test.agent("b.ts")).toEqual({ status: "refused", reason: "approval-required" });
    await test.service.sweep();
    approved = true;
    expect(await test.agent("b.ts")).toEqual(refused);
    expect(test.launches()).toBe(1);
    expect(opened()).toBe(2);
  });

  it("at Full access starts a repository-tooling server without approval for the agent, respects the effective turn posture, and stops it once Full access ends", async () => {
    let effectivePosture: ThreadWithCheckout["executionPolicy"] = "full-access";
    const paths = workspace();
    const log = join(paths.root, "server.log");
    const test = harness({
      ...paths,
      component: { ...fakeComponent("normal", log), launchClass: "repo-tooling" },
      confinement: passthrough,
      approvals: { holds: () => false, record: () => "recorded" },
      effectiveThread: (_scope, thread) =>
        decodeThreadWithCheckout({ ...thread, executionPolicy: effectivePosture }),
      egress: {
        start: async () => ({
          status: "listening",
          endpoint: { kind: "loopback", port: 9 },
          token: "language-server-egress",
          close: async () => undefined,
        }),
      },
    });
    // Stored below Full access, effective posture is Full access (e.g. a window session grant).
    test.state.thread = checkoutThread({ executionPolicy: "approval-gated" });
    test.state.threads = [test.state.thread];

    expect(
      test.service.servesAgentsIn([paths.checkout], {
        projectId: test.state.thread.projectId,
        posture: "full-access",
        threadId: test.state.thread.id,
      }),
    ).toBe(true);
    expect(await test.agent("b.ts")).toMatchObject({
      status: "diagnostics",
      repositoryTooling: true,
    });
    expect(test.launches()).toBe(1);
    // An unapproved server running for a Full-access thread stays alive on sweep,
    // and is not offered to a turn below Full access while no approval is on record.
    await test.service.sweep();
    expect(
      test.service.servesAgentsIn([paths.checkout], {
        projectId: test.state.thread.projectId,
        posture: "approval-gated",
        threadId: test.state.thread.id,
      }),
    ).toBe(false);
    expect(await test.agent("a.ts", { line: 0, character: 16 })).toMatchObject({
      status: "definition",
      repositoryTooling: true,
    });
    expect(test.launches()).toBe(1);

    // A thread stored at Full access whose active turn is narrowed below Full
    // access cannot use or keep alive an unapproved server.
    test.state.thread = checkoutThread({ executionPolicy: "full-access" });
    test.state.threads = [test.state.thread];
    effectivePosture = "approval-gated";
    expect(await test.agent("b.ts")).toEqual({ status: "refused", reason: "approval-required" });
    await test.service.sweep();
    expect(await test.open("b.ts")).toEqual({ status: "refused", reason: "approval-required" });
    effectivePosture = "plan";
    expect(await test.agent("b.ts")).toEqual({ status: "refused", reason: "plan-read-only" });
    expect(test.launches()).toBe(1);
  });

  it("keeps a live Full-access window's unapproved server across another window's request sweep, and retires it once that window closes", async () => {
    const windowA = scopeId;
    const windowB = decodeWindowId("10000000-0000-4000-8000-000000000002");
    const paths = workspace();
    const log = join(paths.root, "server.log");
    const thread = checkoutThread({ executionPolicy: "full-access" });
    const liveWindows = new Set<string>([String(windowA), String(windowB)]);
    const workspaceFor = (id: WindowId) => ({
      ...defaultWindowWorkspace(id),
      contextByMode: {
        ...defaultWindowWorkspace(id).contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, thread.projectId, paths.checkout),
      },
    });
    const access = new CodeProjectAccess({
      readWorkspace: (id) =>
        String(id) === String(windowA) || String(id) === String(windowB)
          ? workspaceFor(id)
          : undefined,
      hasActiveCheckoutProject: (projectId) => String(projectId) === String(thread.projectId),
      isWindowLive: (id) => liveWindows.has(String(id)),
    });
    const test = harness({
      ...paths,
      component: { ...fakeComponent("normal", log), launchClass: "repo-tooling" },
      confinement: passthrough,
      approvals: { holds: () => false, record: () => "recorded" },
      canAccessProject: (id, projectId) => access.canAccessProject(id, projectId),
      canAccessProjectLive: (id, projectId) =>
        access.standingAuthority(projectId, () => access.canAccessProject(id, projectId)),
      egress: {
        start: async () => ({
          status: "listening",
          endpoint: { kind: "loopback", port: 9 },
          token: "language-server-egress",
          close: async () => undefined,
        }),
      },
    });
    test.state.thread = thread;
    test.state.threads = [thread];

    const windowAContext = {
      principal: { kind: "local-window" as const, windowId: windowA, capabilityGeneration: 1 },
      scopeId: windowA,
    };
    const windowBContext = {
      principal: { kind: "local-window" as const, windowId: windowB, capabilityGeneration: 1 },
      scopeId: windowB,
    };

    const fileId = await access.run(windowAContext, async () =>
      syncedFileId(await test.open("b.ts")),
    );
    expect(test.launches()).toBe(1);

    // Window B committing a Code event triggers sweep inside Window B's
    // AsyncLocalStorage request context; Window A's live Full-access server
    // must remain running and keep its scope.
    await access.run(windowBContext, async () => {
      expect(access.canAccessProject(windowA, thread.projectId)).toBe(false);
      await test.service.sweep();
    });
    await access.run(windowAContext, async () => {
      expect((await test.diagnostics(fileId)).status).toBe("diagnostics");
    });
    expect(test.launches()).toBe(1);

    // Once Window A closes, its persisted workspace remains behind, so plain
    // canAccessProject outside a request context would still answer true;
    // sweep must check liveness and retire the unapproved server.
    liveWindows.delete(String(windowA));
    expect(access.canAccessProject(windowA, thread.projectId)).toBe(true);
    await test.service.sweep();
    liveWindows.add(String(windowA));
    await access.run(windowAContext, async () => {
      expect(await test.diagnostics(fileId)).toEqual({
        status: "refused",
        reason: "file-outside-thread",
      });
    });
  });

  it("does not restart a crashed repository-tooling server for an agent's read, even at Full access", async () => {
    const { test } = fake(
      { launchClass: "repo-tooling", args: [fakeServer, "crash-on-read", "/dev/null"] },
      {
        approvals: { holds: () => true, record: () => "recorded" },
        egress: {
          start: async () => ({
            status: "listening",
            endpoint: { kind: "loopback", port: 9 },
            token: "language-server-egress",
            close: async () => undefined,
          }),
        },
      },
    );
    test.state.thread = checkoutThread({ executionPolicy: "approval-gated" });
    test.state.threads = [test.state.thread];
    const fileId = syncedFileId(await test.open("a.ts"));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await test.diagnostics(fileId)).toEqual({ status: "unavailable", reason: "crashed" });
    }
    await eventually(() => test.launches() === 3);
    expect(await test.diagnostics(fileId)).toEqual({ status: "unavailable", reason: "crashed" });
    expect(await test.agent("b.ts")).toEqual({
      status: "refused",
      reason: "local-host-required",
    });
    test.state.thread = checkoutThread({ executionPolicy: "full-access" });
    test.state.threads = [test.state.thread];
    expect(await test.agent("b.ts")).toEqual({ status: "unavailable", reason: "crashed" });
    expect(test.launches()).toBe(3);
  });

  it("reads the saved file and never replaces the text an editor holds", async () => {
    const { test, log, paths } = fake();
    const saved = readFileSync(join(paths.checkout, "b.ts"), "utf8");
    const fileId = syncedFileId(await test.open("b.ts", { text: `${saved}// draft\n` }));
    expect(await test.agent("b.ts")).toEqual({ status: "unsaved-edits" });
    expect(changes(log)).toEqual([]);

    // Once the editor holds the saved text, the agent reads beside it.
    expect(
      (
        await test.service.syncDocument(
          { scopeId, principal: "local-window" },
          {
            kind: "change",
            threadId: test.state.thread.id,
            checkoutId: plainCheckout().id,
            fileId,
            text: saved,
          },
        )
      ).status,
    ).toBe("synced");
    expect((await test.agent("b.ts")).status).toBe("diagnostics");

    // With the editor gone, a file saved since is sent as saved.
    await test.service.syncDocument(
      { scopeId, principal: "local-window" },
      { kind: "close", threadId: test.state.thread.id, checkoutId: plainCheckout().id, fileId },
    );
    expect((await test.agent("b.ts")).status).toBe("diagnostics");
    writeFileSync(join(paths.checkout, "b.ts"), "export const fixed = 1;\n");
    expect((await test.agent("b.ts")).status).toBe("diagnostics");
    expect(changes(log).at(-1)).toBe("export const fixed = 1;\n");
    expect(test.launches()).toBe(1);
  });

  it("closes a draft the person discards even when an agent read the file first", async () => {
    const { test, log, paths } = fake();
    const saved = readFileSync(join(paths.checkout, "b.ts"), "utf8");
    expect((await test.agent("b.ts")).status).toBe("diagnostics");
    const fileId = syncedFileId(await test.open("b.ts", { text: saved }));
    const scope = { threadId: test.state.thread.id, checkoutId: plainCheckout().id, fileId };
    await test.service.syncDocument(
      { scopeId, principal: "local-window" },
      { kind: "change", ...scope, text: `${saved}export const draftOnly = 1;\n` },
    );
    await test.service.syncDocument(
      { scopeId, principal: "local-window" },
      { kind: "close", ...scope },
    );
    // The server must not go on reading the discarded draft for the agent's
    // later reads of other files.
    await eventually(() => logged(log).some((entry) => entry.method === "textDocument/didClose"));
    expect((await test.agent("b.ts")).status).toBe("diagnostics");
  });

  it("answers too-large for a file past the server's frame", async () => {
    const { test, paths } = fake();
    writeFileSync(join(paths.checkout, "huge.ts"), "x".repeat(5 * 1024 * 1024));
    expect(await test.agent("huge.ts")).toEqual({ status: "too-large" });
    expect(test.launches()).toBe(0);
  });
});

describe("Code language service against a hostile server", () => {
  function fake(mode: string, limits?: CodeLanguageServiceOptions["limits"], clock?: () => number) {
    const paths = workspace();
    const log = join(paths.root, "server.log");
    const test = harness({
      ...paths,
      component: fakeComponent(mode, log),
      confinement: passthrough,
      receipts: paths.receipts,
      ...(limits === undefined ? {} : { limits }),
      ...(clock === undefined ? {} : { now: clock }),
    });
    return { paths, log, test };
  }

  it("refuses a server's edits, commands, and documents, and hides host paths in what it says", async () => {
    const { test, log, paths } = fake("normal");
    const fileId = syncedFileId(await test.open("b.ts"));
    const diagnostics = await test.diagnostics(fileId);
    expect(diagnostics.status === "diagnostics" ? diagnostics.diagnostics[0]?.message : "").toBe(
      "Cannot read file '<outside checkout>' from src/a.ts",
    );
    const refusals = () =>
      logged(log).filter((entry) => entry.event === "answer" && entry.id !== 1000);
    await eventually(() => refusals().length === 3);
    expect(
      refusals().map((entry) => [
        entry.result,
        (entry.error as { code?: number } | undefined)?.code,
      ]),
    ).toEqual([
      [undefined, -32601],
      [undefined, -32601],
      [undefined, -32601],
    ]);
    expect(readFileSync(join(paths.checkout, "a.ts"), "utf8")).toContain("export function greet");

    expect(await test.definition(fileId, 0, 0)).toMatchObject({
      status: "definition",
      targets: [
        { kind: "checkout-location", path: "a.ts" },
        { kind: "outside-checkout", label: "elsewhere" },
        { kind: "outside-checkout", label: "elsewhere" },
      ],
    });
  });

  it.each([false, true])(
    "tells a server about changed files in its own root, including an extra folder: %s",
    async (extraFolder) => {
      const paths = workspace();
      const log = join(paths.root, "server.log");
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const test = harness({
        ...paths,
        component: fakeComponent("normal", log),
        confinement: passthrough,
        watcher: {
          watch: async function* (request) {
            // The first notice waits until the server has registered.
            await released;
            yield decodeCodeFileChangeNotice({
              kind: "code-file-change",
              threadId: request.threadId,
              checkoutId: request.checkoutId,
              paths: ["a.ts"],
              truncated: false,
              observedAt: now,
            });
          },
        },
      });
      const folder = extraFolder ? join(paths.root, "extra") : paths.checkout;
      if (extraFolder) {
        mkdirSync(folder);
        writeFileSync(join(folder, "b.ts"), "export const b = 1;\n");
        test.state.extraFolders = [folder];
      }
      if (extraFolder) expect((await test.agent(join(folder, "b.ts"))).status).toBe("diagnostics");
      else syncedFileId(await test.open("b.ts"));
      await eventually(() =>
        logged(log).some((entry) => entry.event === "answer" && entry.id === 1000),
      );
      release();
      await eventually(() =>
        logged(log).some((entry) => entry.method === "workspace/didChangeWatchedFiles"),
      );
      expect(
        logged(log).find((entry) => entry.method === "workspace/didChangeWatchedFiles")?.params,
      ).toEqual({ changes: [{ uri: pathToFileURL(join(folder, "a.ts")).href, type: 2 }] });
    },
  );

  it("answers too-large for a document whose escaped text would not fit a frame, and does not send it", async () => {
    const { test, log } = fake("normal");
    // 2.5 MB of text, past 4 MiB once each quote is escaped for the frame.
    expect((await test.open("b.ts", { text: '"'.repeat(2_500_000) })).status).toBe("too-large");
    expect(logged(log).some((entry) => entry.method === "textDocument/didOpen")).toBe(false);
  });

  it("stops a server that sends a frame past the cap", async () => {
    const { test, paths } = fake("oversize", { maxCrashRestarts: 0 });
    const fileId = syncedFileId(await test.open("b.ts"));
    expect(await test.diagnostics(fileId)).toEqual({ status: "unavailable", reason: "crashed" });
    await eventually(() => readdirSync(paths.receipts).length === 0);
    expect(await test.diagnostics(fileId)).toEqual({ status: "unavailable", reason: "crashed" });
    expect(test.launches()).toBe(1);
  });

  it("times a read out at its deadline and cancels it at the server", async () => {
    // The deadline also bounds `initialize`; a shorter one let a loaded runner
    // count a slow start as a crash before the read was ever sent.
    const { test, log } = fake("silent", { requestDeadlineMs: 2_000 });
    const fileId = syncedFileId(await test.open("b.ts"));
    expect(await test.definition(fileId, 0, 0)).toEqual({
      status: "unavailable",
      reason: "timed-out",
    });
    await eventually(() => logged(log).some((entry) => entry.method === "$/cancelRequest"));
  });

  it("restarts within the crash budget, then reports crashed until the editor opens the file again", async () => {
    const { test } = fake("crash-on-read");
    const fileId = syncedFileId(await test.open("b.ts"));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await test.diagnostics(fileId)).toEqual({ status: "unavailable", reason: "crashed" });
    }
    await eventually(() => test.launches() === 3);
    expect(await test.diagnostics(fileId)).toEqual({ status: "unavailable", reason: "crashed" });
    expect(test.launches()).toBe(3);
    // An agent's read is not the person's retry: it never restarts a server
    // past its budget, however often it asks.
    expect(await test.agent("b.ts")).toEqual({ status: "unavailable", reason: "crashed" });
    expect(test.launches()).toBe(3);

    expect((await test.open("b.ts")).status).toBe("synced");
    expect(test.launches()).toBe(4);
  });

  it("stops a server once its documents and the server itself sit idle, and when its last thread is archived", async () => {
    let clock = 1_000_000;
    const { test, log } = fake("normal", { idleMs: 1_000 }, () => clock);
    const fileId = syncedFileId(await test.open("b.ts"));
    clock += 999;
    await test.service.sweep();
    expect((await test.diagnostics(fileId)).status).toBe("diagnostics");
    clock += 1_000;
    await test.service.sweep();
    await eventually(() => logged(log).some((entry) => entry.method === "exit"));
    expect(await test.diagnostics(fileId)).toEqual({
      status: "refused",
      reason: "file-outside-thread",
    });

    syncedFileId(await test.open("b.ts"));
    expect(test.launches()).toBe(2);
    test.state.thread = checkoutThread({ lifecycle: "archived" });
    test.state.threads = [test.state.thread];
    await test.service.sweep();
    await eventually(() => logged(log).filter((entry) => entry.method === "exit").length === 2);
  });

  it("gives a restarted server a fresh temporary directory, never the target of a link it left there", async () => {
    const paths = workspace();
    const prepared: ProcessConfinementPrepareInput[] = [];
    const processes = new LanguageServerProcessPort({
      confinement: {
        prepare: (input) => {
          prepared.push(input);
          return passthrough.prepare(input);
        },
      },
    });
    const cacheDirectory = join(paths.cacheRoot, "server");
    const launch = () =>
      processes.launch({
        ownerId: "server",
        launchClass: "static",
        executable: process.execPath,
        args: ["-e", ""],
        installRoot: dirname(process.execPath),
        checkoutRoot: paths.checkout,
        cacheDirectory,
        cacheRoot: paths.cacheRoot,
      });
    const first = await launch();
    if (first.status === "launched") await first.process.kill();
    // What a compromised server can do inside the cache it may write.
    rmSync(join(cacheDirectory, "tmp"), { recursive: true, force: true });
    symlinkSync(paths.outside, join(cacheDirectory, "tmp"));

    const second = await launch();
    if (second.status === "launched") await second.process.kill();
    expect(second.status).toBe("launched");
    const temporaryDirectory = prepared.at(-1)?.temporaryDirectory ?? "";
    expect(lstatSync(temporaryDirectory).isSymbolicLink()).toBe(false);
    expect(realpathSync(temporaryDirectory)).toBe(join(cacheDirectory, "tmp"));
    expect(readdirSync(paths.outside)).toEqual(["secret.ts"]);
  });

  it("reaps a server a previous run of the host left behind", async () => {
    // The first host is still alive in this test; with no restarts it stands
    // in for a host that is gone and cannot start the server again.
    const { test, paths } = fake("normal", { maxCrashRestarts: 0 });
    syncedFileId(await test.open("b.ts"));
    const [receiptName] = readdirSync(paths.receipts);
    const receipt = JSON.parse(readFileSync(join(paths.receipts, receiptName ?? ""), "utf8")) as {
      readonly pid: number;
    };
    expect(() => process.kill(receipt.pid, 0)).not.toThrow();

    await new LanguageServerProcessPort({ receiptDirectory: paths.receipts }).reconcile();
    await eventually(() => readdirSync(paths.receipts).length === 0);
    // In this test the server is the runner's own child, so it lingers until
    // the runner collects its exit; after a real restart nobody waits on it.
    await eventually(() => {
      try {
        process.kill(receipt.pid, 0);
        return false;
      } catch {
        return true;
      }
    });
  });

  it("refuses launches after close, awaits an in-flight start on close, and disposes sandbox cleanup on retire", async () => {
    const paths = workspace();
    const log = join(paths.root, "close.log");
    const selection = decodeSandboxPolicySelection({
      policy: {
        schemaVersion: 1,
        revision: 1,
        filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
        credentials: "existing-policy",
        network: "existing-policy",
        hostServices: "blocked",
      },
      context: {
        root: paths.checkout,
        hostId: "host",
        projectId: checkoutThread().projectId,
        threadId: checkoutThread().id,
        checkoutId: checkoutThread().checkoutId,
        sessionId: "language-close-cleanup",
        provider: "codex",
      },
    });
    let cleanupDisposed = 0;
    configureSandboxRestrictionsAuthority({
      validateSelection: () => true,
      active: () => selection,
      beginTurn: () => ({ status: "refused", message: "unused" }),
      storageDirectory: () => undefined,
      deny: () => undefined,
      registerCleanup: () => () => {
        cleanupDisposed += 1;
      },
    });
    let releaseStart: (() => void) | undefined;
    let startedResolve: (() => void) | undefined;
    const launchEntered = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });
    const base = fakeComponent("normal", log);
    const delayedComponent: CodeLanguageServerComponent = {
      ...base,
      executable: async (serverRoot) => {
        startedResolve?.();
        await new Promise<void>((resolve) => {
          releaseStart = resolve;
        });
        return base.executable(serverRoot);
      },
    };
    const test = harness({
      ...paths,
      receipts: paths.receipts,
      component: delayedComponent,
      confinement: passthrough,
    });
    const opening = test.open("b.ts");
    await launchEntered;
    let closeFinished = false;
    const closing = test.service.close().then(() => {
      closeFinished = true;
    });
    await Promise.resolve();
    expect(closeFinished).toBe(false);
    releaseStart?.();
    await closing;
    expect(closeFinished).toBe(true);
    expect(await opening).toEqual({ status: "unavailable", reason: "crashed" });
    expect(await test.open("a.ts")).toEqual({ status: "unavailable", reason: "crashed" });
    expect(cleanupDisposed).toBe(1);
    expect(existsSync(paths.receipts) ? readdirSync(paths.receipts) : []).toEqual([]);
  });

  it("closes language-server egress once across natural exit and explicit kill", async () => {
    const paths = workspace();
    let egressCloseCalls = 0;
    const processes = new LanguageServerProcessPort({
      confinement: passthrough,
      egress: {
        start: async () => ({
          status: "listening",
          endpoint: { kind: "loopback", port: 9 },
          token: "egress-token",
          close: async () => {
            egressCloseCalls += 1;
          },
        }),
      },
    });
    const outcome = await processes.launch({
      ownerId: "egress-once",
      launchClass: "repo-tooling",
      executable: process.execPath,
      args: ["-e", "process.exit(0)"],
      installRoot: dirname(process.execPath),
      checkoutRoot: paths.checkout,
      cacheDirectory: join(paths.cacheRoot, "egress-once"),
      cacheRoot: paths.cacheRoot,
      egress: {
        projectId: checkoutThread().projectId,
        threadId: checkoutThread().id,
        checkoutTainted: () => false,
      },
    });
    expect(outcome.status).toBe("launched");
    if (outcome.status !== "launched") return;
    await outcome.process.exited;
    await outcome.process.kill();
    await outcome.process.kill();
    expect(egressCloseCalls).toBe(1);
  });
});
