import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GithubCloneRequested,
  GithubCloneTransitioned,
  ReplayCursor,
  decodeWindowId,
  type GithubCloneCommand,
  type GithubCloneState,
} from "@octant/contracts";
import { EventActor } from "@octant/contracts/events";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BindingReceiptStore } from "../bindingReceiptStore";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import {
  GITHUB_CLONE_AGGREGATE_TYPE,
  GITHUB_CLONE_REQUESTED,
  GITHUB_CLONE_TRANSITIONED,
  GithubCloneProjection,
} from "../persistence/githubCloneProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { catchUpProjection, ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import type { ManagedCloneResult, ManagedGitResult } from "./managedCloneProcessPort";
import { ManagedRepositoryInventory } from "./managedRepositoryInventory";
import { ManagedCloneService, type ManagedCloneRepositoryObservation } from "./managedCloneService";

const NOW_ISO = "2026-08-11T10:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const OID = "1234567890abcdef1234567890abcdef12345678";
const NODE_ID = "R_kgDOAbc123";
const requestId = "11111111-2222-4333-8444-555555555555";
const windowId = decodeWindowId("99999999-8888-4777-8666-555555555555");
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});

const directories: string[] = [];
afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

interface GitScriptOptions {
  originUrl?: string;
  /** The origin a checkout at this path reports, for a batch of different repositories. */
  originUrlFor?: (path: string) => string | undefined;
  headBranch?: string;
  remoteRefs?: boolean;
  bare?: boolean;
  failCheckout?: boolean;
}

function scriptedGit(options: GitScriptOptions, record: string[][]) {
  const ok = (stdout: string): ManagedGitResult => ({ status: "completed", exitCode: 0, stdout });
  return (args: readonly string[]): ManagedGitResult => {
    record.push([...args]);
    const path = args[0] === "-C" ? (args[1] ?? "") : "";
    if (args.includes("checkout")) {
      return options.failCheckout === true
        ? { status: "completed", exitCode: 1, stdout: "" }
        : ok("");
    }
    if (args.includes("--is-bare-repository"))
      return ok(options.bare === true ? "true\n" : "false\n");
    if (args.includes("--git-common-dir")) return ok(`${join(path, ".git")}\n`);
    if (args.includes("--show-superproject-working-tree")) return ok("");
    if (args.includes("worktree")) return ok(`worktree ${path}\nHEAD ${OID}\n\n`);
    if (args.includes("remote")) {
      return ok(
        `${options.originUrlFor?.(path) ?? options.originUrl ?? "https://github.com/octant/octant.git"}\n`,
      );
    }
    if (args.includes("symbolic-ref")) {
      return ok(`refs/remotes/origin/${options.headBranch ?? "development"}\n`);
    }
    if (args.includes("for-each-ref")) {
      return options.remoteRefs === false
        ? ok("")
        : ok(`${OID} commit\trefs/remotes/origin/${options.headBranch ?? "development"}\n`);
    }
    if ((args[args.length - 1] ?? "").startsWith("refs/remotes/origin/")) return ok(`${OID}\n`);
    return ok("");
  };
}

interface HarnessOptions {
  git?: GitScriptOptions;
  clone?: (
    input: {
      owner: string;
      name: string;
      stagingPath: string;
      profile?: { host: string; login: string; active: boolean } | undefined;
    },
    onProgress: (message: string) => void,
    signal: AbortSignal,
  ) => Promise<ManagedCloneResult>;
  observe?: (identity: {
    owner: string;
    name: string;
    profile?: { host: string; login: string; active: boolean } | undefined;
  }) => Promise<ManagedCloneRepositoryObservation>;
  resolveProfile?: (
    ref: { host: string; login: string },
    signal: AbortSignal,
  ) => Promise<
    | { status: "ready"; target: { host: string; login: string; active: boolean } }
    | {
        status: "refused";
        reason:
          | "unauthorized"
          | "non-https-git-protocol"
          | "insecure-storage"
          | "external-token"
          | "unavailable";
      }
  >;
  snapshotState?: "ready" | "unauthorized";
  gitProtocol?: string;
  isEffective?: () => boolean;
  projects?: ConstructorParameters<typeof ManagedCloneService>[0]["projects"];
}

function createHarness(options: HarnessOptions = {}) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-managed-clone-")));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW_ISO);
  const projection = new GithubCloneProjection();
  const registry = new EventRegistry()
    .register(GITHUB_CLONE_REQUESTED, 1, GithubCloneRequested)
    .register(GITHUB_CLONE_TRANSITIONED, 1, GithubCloneTransitioned);
  const projections = new ProjectionRegistry()
    .register(new AggregateHeadsProjection())
    .register(projection);
  const journal = new Journal({ connection, registry, projections, clock: () => NOW_ISO });
  const inventoryPath = join(directory, "inventory");
  mkdirSync(inventoryPath, { recursive: true });
  const inventory = new ManagedRepositoryInventory({ inventoryPath });
  const receipts = new BindingReceiptStore();
  const gitCalls: string[][] = [];
  const cloneCalls: Array<{ owner: string; name: string; stagingPath: string }> = [];
  const git = scriptedGit(options.git ?? {}, gitCalls);
  const clone =
    options.clone ??
    (async (
      input: { owner: string; name: string; stagingPath: string },
      onProgress: (message: string) => void,
    ): Promise<ManagedCloneResult> => {
      onProgress("Receiving objects: 50%");
      return { kind: "completed" };
    });
  let uuidCounter = 0;
  const service = new ManagedCloneService({
    journal,
    projection,
    inventory,
    process: {
      clone: (input, onProgress, signal) => {
        cloneCalls.push(input);
        return clone(input, onProgress, signal);
      },
      runGit: async (args, _signal) => git(args),
      hooksDirectory: () => join(directory, "owned-hooks"),
    },
    observation: {
      observeRepository:
        options.observe ??
        (async () => ({
          kind: "observed",
          repository: {
            nodeId: NODE_ID,
            owner: "octant",
            name: "octant",
            visibility: "private",
            defaultBranch: "development",
          },
        })),
    },
    snapshot: async () =>
      ({
        state: options.snapshotState ?? "ready",
        account: {
          login: "octo",
          scopes: ["repo"],
          gitProtocol: options.gitProtocol ?? "https",
        },
      }) as never,
    ...(options.resolveProfile === undefined ? {} : { resolveProfile: options.resolveProfile }),
    ...(options.isEffective === undefined ? {} : { isEffective: options.isEffective }),
    ...(options.projects === undefined ? {} : { projects: options.projects }),
    projectRootPort: { validate: async (_type, candidate) => ({ canonicalRoot: candidate }) },
    bindingReceiptStore: receipts,
    actor,
    uuid: () => {
      uuidCounter += 1;
      return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
    },
    clock: () => NOW_ISO,
    now: () => NOW_MS,
  });
  const destinationPath = join(inventoryPath, "github.com", "octant", "octant");
  const stagingPath = join(inventoryPath, ".octant-incoming", requestId);
  const quarantinePath = join(inventoryPath, ".octant-quarantine", requestId);
  return {
    service,
    connection,
    journal,
    projection,
    directory,
    inventoryPath,
    destinationPath,
    stagingPath,
    quarantinePath,
    receipts,
    gitCalls,
    cloneCalls,
  };
}

const requestCommand: GithubCloneCommand = {
  kind: "request-clone",
  requestId,
  nodeId: NODE_ID,
  expectedOwner: "octant",
  expectedName: "octant",
} as GithubCloneCommand;

/**
 * A promise a fake resolves when it has actually been reached.
 *
 * The cancellation tests used to wait a fixed 25ms before cancelling, hoping
 * the confirm path had got as far as calling `clone` and registering its abort
 * listener. Confirming does real filesystem work first, so on a loaded machine
 * it has not, the cancel lands before anything is listening, and the pending
 * confirm never settles. Waiting for the event itself is the same test without
 * the guess.
 */
function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function confirmCommand(digest: string): GithubCloneCommand {
  return {
    kind: "confirm-clone",
    requestId,
    nodeId: NODE_ID,
    confirmation: "confirm-github-managed-clone",
    destinationDigest: digest,
  } as GithubCloneCommand;
}

const context = { windowId };
const signal = new AbortController().signal;
const decodeReplayCursor = Schema.decodeUnknownSync(ReplayCursor);

/** Seeds an interrupted lifecycle exactly as a pre-crash server journaled it. */
function appendTransition(
  harness: ReturnType<typeof createHarness>,
  fromState: GithubCloneState,
  toState: GithubCloneState,
  version: number,
): void {
  harness.journal.append({
    aggregate: { aggregateType: GITHUB_CLONE_AGGREGATE_TYPE, aggregateId: requestId },
    expectedVersion: version - 1,
    events: [
      {
        eventId: `00000000-0000-4000-8000-9${String(version).padStart(11, "0")}`,
        eventName: GITHUB_CLONE_TRANSITIONED,
        eventVersion: 1,
        correlationId: "00000000-0000-4000-8000-00000000cccc",
        actor,
        occurredAt: NOW_ISO,
        payload: { requestId, fromState, toState, version },
      },
    ],
  } as never);
}

async function requestOperation(harness: ReturnType<typeof createHarness>) {
  const response = await harness.service.execute(requestCommand, context, signal);
  if (response.kind !== "operation")
    throw new Error(`request refused: ${JSON.stringify(response)}`);
  return response.operation;
}

describe("managed clone request", () => {
  it("creates one awaiting-confirmation operation with the derived destination", async () => {
    const harness = createHarness();
    const operation = await requestOperation(harness);
    expect(operation.state).toBe("awaiting-confirmation");
    expect(operation.mode).toBe("clone");
    expect(operation.destination.destinationPath).toBe(harness.destinationPath);
    expect(operation.destination.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(operation.repository).toEqual({
      nodeId: NODE_ID,
      owner: "octant",
      name: "octant",
      visibility: "private",
      defaultBranch: "development",
    });
    // No filesystem side effect before confirmation.
    expect(existsSync(harness.stagingPath)).toBe(false);
    expect(existsSync(harness.destinationPath)).toBe(false);
  });

  it("is idempotent for a duplicate request id and refuses identity swaps", async () => {
    const harness = createHarness();
    const first = await requestOperation(harness);
    const second = await harness.service.execute(requestCommand, context, signal);
    expect(second).toEqual({ kind: "operation", operation: first });
    const swapped = await harness.service.execute(
      { ...requestCommand, nodeId: "R_other" } as GithubCloneCommand,
      context,
      signal,
    );
    expect(swapped).toEqual({ kind: "refused", reason: "conflict" });
  });

  it("refuses without journaling when unauthorized, non-https, stale, or renamed", async () => {
    const unauthorized = createHarness({ snapshotState: "unauthorized" });
    expect(await unauthorized.service.execute(requestCommand, context, signal)).toEqual({
      kind: "refused",
      reason: "unauthorized",
    });
    const ssh = createHarness({ gitProtocol: "ssh" });
    expect(await ssh.service.execute(requestCommand, context, signal)).toEqual({
      kind: "refused",
      reason: "non-https-git-protocol",
    });
    const stale = createHarness({ observe: async () => ({ kind: "unavailable" }) });
    expect(await stale.service.execute(requestCommand, context, signal)).toEqual({
      kind: "refused",
      reason: "stale-read",
    });
    const missing = createHarness({ observe: async () => ({ kind: "not-found" }) });
    expect(await missing.service.execute(requestCommand, context, signal)).toEqual({
      kind: "refused",
      reason: "not-found",
    });
    const renamed = createHarness({
      observe: async () => ({
        kind: "observed",
        repository: {
          nodeId: "R_substituted",
          owner: "octant",
          name: "octant",
          visibility: "private",
          defaultBranch: "development",
        },
      }),
    });
    const renamedResponse = await renamed.service.execute(requestCommand, context, signal);
    expect(renamedResponse).toEqual({ kind: "refused", reason: "conflict" });
    expect(renamed.projection.list()).toEqual([]);
  });

  it("refuses a destination collision without adopting or overwriting", async () => {
    const harness = createHarness();
    mkdirSync(join(harness.inventoryPath, "github.com", "octant"), { recursive: true });
    writeFileSync(harness.destinationPath, "not a directory");
    const response = await harness.service.execute(requestCommand, context, signal);
    expect(response).toEqual({
      kind: "refused",
      reason: "collision",
      remediation: "path-confinement",
    });
    expect(harness.projection.list()).toEqual([]);
  });

  it("classifies a verified matching checkout as an explicit attach flow", async () => {
    const harness = createHarness();
    mkdirSync(join(harness.destinationPath, ".git"), { recursive: true });
    const operation = await requestOperation(harness);
    expect(operation.mode).toBe("attach-existing");
    expect(operation.state).toBe("awaiting-confirmation");
  });

  it("refuses a wrong-origin checkout instead of offering attachment", async () => {
    const harness = createHarness({
      git: { originUrl: "https://github.com/intruder/octant.git" },
    });
    mkdirSync(join(harness.destinationPath, ".git"), { recursive: true });
    const response = await harness.service.execute(requestCommand, context, signal);
    expect(response).toEqual({
      kind: "refused",
      reason: "collision",
      remediation: "wrong-origin",
    });
  });

  it("refuses a concurrent request for the same repository or destination", async () => {
    const harness = createHarness();
    await requestOperation(harness);
    const concurrent = await harness.service.execute(
      {
        ...requestCommand,
        requestId: "22222222-2222-4222-8222-222222222222",
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(concurrent).toEqual({ kind: "refused", reason: "conflict" });
  });
});

describe("managed clone with a chosen destination", () => {
  const chosenRequestId = "22222222-2222-4222-8222-222222222222";

  function chosenCommand(receiptId: string, folderName = "my-project"): GithubCloneCommand {
    return {
      kind: "request-clone",
      requestId: chosenRequestId,
      nodeId: NODE_ID,
      expectedOwner: "octant",
      expectedName: "octant",
      destination: { parentReceiptId: receiptId, folderName },
    } as GithubCloneCommand;
  }

  function chosenConfirmCommand(digest: string): GithubCloneCommand {
    return {
      kind: "confirm-clone",
      requestId: chosenRequestId,
      nodeId: NODE_ID,
      confirmation: "confirm-github-managed-clone",
      destinationDigest: digest,
    } as GithubCloneCommand;
  }

  function chosenHarness() {
    const harness = createHarness();
    const parentPath = join(harness.directory, "projects");
    mkdirSync(parentPath, { recursive: true });
    const receipt = harness.receipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: parentPath },
      now: NOW_MS,
    });
    return { harness, parentPath, receiptId: receipt.receiptId };
  }

  it("consumes the host receipt once and derives parent and folder name as the destination", async () => {
    const { harness, parentPath, receiptId } = chosenHarness();
    const response = await harness.service.execute(chosenCommand(receiptId), context, signal);
    if (response.kind !== "operation") {
      throw new Error(`request refused: ${JSON.stringify(response)}`);
    }
    expect(response.operation.state).toBe("awaiting-confirmation");
    expect(response.operation.mode).toBe("clone");
    expect(response.operation.destination.inventoryPath).toBe(parentPath);
    expect(response.operation.destination.destinationPath).toBe(join(parentPath, "my-project"));

    const replayed = await harness.service.execute(
      {
        ...chosenCommand(receiptId),
        requestId: "33333333-3333-4333-8333-333333333333",
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(replayed).toEqual({
      kind: "refused",
      reason: "invalid",
      remediation: "The destination folder selection is no longer valid. Choose the folder again.",
    });
  });

  it("stages, clones, promotes, and binds the checkout in the chosen folder", async () => {
    const { harness, parentPath, receiptId } = chosenHarness();
    const requested = await harness.service.execute(chosenCommand(receiptId), context, signal);
    if (requested.kind !== "operation") throw new Error("expected operation");
    const confirmed = await harness.service.execute(
      chosenConfirmCommand(requested.operation.destination.digest),
      context,
      signal,
    );
    if (confirmed.kind !== "operation") throw new Error("expected operation");
    expect(confirmed.operation.state).toBe("completed");
    expect(harness.cloneCalls[0]?.stagingPath).toBe(
      join(parentPath, ".octant-incoming", chosenRequestId),
    );
    expect(existsSync(join(parentPath, "my-project"))).toBe(true);
    expect(existsSync(join(parentPath, ".octant-incoming", chosenRequestId))).toBe(false);
    expect(confirmed.binding?.projectType).toBe("code");
  });

  it("refuses a receipt that belongs to another window", async () => {
    const { harness, receiptId } = chosenHarness();
    const response = await harness.service.execute(
      chosenCommand(receiptId),
      {
        windowId: decodeWindowId("99999999-8888-4777-8666-000000000000"),
      },
      signal,
    );
    expect(response).toMatchObject({ kind: "refused", reason: "invalid" });
    expect(harness.projection.list()).toEqual([]);
  });

  it("refuses an expired receipt", async () => {
    const harness = createHarness();
    const parentPath = join(harness.directory, "projects");
    mkdirSync(parentPath, { recursive: true });
    const receipt = harness.receipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: parentPath },
      now: NOW_MS - 120_000,
    });
    expect(
      await harness.service.execute(chosenCommand(receipt.receiptId), context, signal),
    ).toEqual({
      kind: "refused",
      reason: "invalid",
      remediation: "The destination folder selection expired. Choose the folder again.",
    });
  });

  it("refuses an occupied destination instead of adopting or overwriting it", async () => {
    const { harness, parentPath, receiptId } = chosenHarness();
    mkdirSync(join(parentPath, "my-project"));
    expect(await harness.service.execute(chosenCommand(receiptId), context, signal)).toMatchObject({
      kind: "refused",
      reason: "collision",
    });
    expect(harness.projection.list()).toEqual([]);
  });

  it("refuses a case-folded sibling and a traversal folder name", async () => {
    const folded = chosenHarness();
    mkdirSync(join(folded.parentPath, "My-Project"));
    expect(
      await folded.harness.service.execute(chosenCommand(folded.receiptId), context, signal),
    ).toEqual({
      kind: "refused",
      reason: "collision",
      remediation: "case-fold-collision",
    });

    const traversal = chosenHarness();
    expect(
      await traversal.harness.service.execute(
        chosenCommand(traversal.receiptId, "../escape"),
        context,
        signal,
      ),
    ).toEqual({
      kind: "refused",
      reason: "invalid",
      remediation: "destination-path-refused",
    });
  });

  it("refuses a parent that vanished instead of recreating it", async () => {
    const { harness, parentPath, receiptId } = chosenHarness();
    rmSync(parentPath, { recursive: true, force: true });
    expect(await harness.service.execute(chosenCommand(receiptId), context, signal)).toEqual({
      kind: "refused",
      reason: "unavailable",
      remediation: "The destination folder is not available on the host.",
    });
    expect(existsSync(parentPath)).toBe(false);
  });

  it("quarantines chosen-destination staging beneath the chosen root on failure", async () => {
    const harness = createHarness({
      clone: async () => ({ kind: "failed", classification: "unauthorized" }),
    });
    const parentPath = join(harness.directory, "projects");
    mkdirSync(parentPath, { recursive: true });
    const receipt = harness.receipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: parentPath },
      now: NOW_MS,
    });
    const requested = await harness.service.execute(
      chosenCommand(receipt.receiptId),
      context,
      signal,
    );
    if (requested.kind !== "operation") throw new Error("expected operation");
    const response = await harness.service.execute(
      chosenConfirmCommand(requested.operation.destination.digest),
      context,
      signal,
    );
    expect(response.kind).toBe("operation");
    if (response.kind !== "operation") return;
    expect(response.operation.state).toBe("failed");
    const chosenQuarantine = join(parentPath, ".octant-quarantine", chosenRequestId);
    const defaultQuarantine = join(harness.inventoryPath, ".octant-quarantine", chosenRequestId);
    expect(existsSync(chosenQuarantine)).toBe(true);
    expect(existsSync(defaultQuarantine)).toBe(false);
  });
});

describe("managed clone confirmation and pipeline", () => {
  it("binds confirmation to the exact node identity and destination digest", async () => {
    const harness = createHarness();
    const operation = await requestOperation(harness);
    expect(
      await harness.service.execute(
        {
          ...confirmCommand(operation.destination.digest),
          nodeId: "R_other",
        } as GithubCloneCommand,
        context,
        signal,
      ),
    ).toEqual({ kind: "refused", reason: "invalid" });
    expect(await harness.service.execute(confirmCommand("f".repeat(64)), context, signal)).toEqual({
      kind: "refused",
      reason: "invalid",
    });
    expect(
      await harness.service.execute(
        {
          kind: "confirm-clone",
          requestId: "22222222-2222-4222-8222-222222222222",
          nodeId: NODE_ID,
          confirmation: "confirm-github-managed-clone",
          destinationDigest: operation.destination.digest,
        } as GithubCloneCommand,
        context,
        signal,
      ),
    ).toEqual({ kind: "refused", reason: "not-found" });
  });

  it("clones, verifies, promotes atomically, and issues one ordinary binding receipt", async () => {
    const harness = createHarness();
    const operation = await requestOperation(harness);
    const response = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(response.kind).toBe("operation");
    if (response.kind !== "operation") return;
    expect(response.operation.state).toBe("completed");
    expect(response.operation.bindingIssued).toBe(true);
    expect(response.operation.repository.defaultBranch).toBe("development");
    expect(response.operation.repository.empty).toBe(false);
    expect(response.binding?.projectType).toBe("code");
    expect(response.binding?.receiptId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The receipt is an ordinary one-time checkout Project binding receipt.
    const binding = harness.receipts.consume({
      receiptId: response.binding!.receiptId,
      authenticatedWindowId: windowId,
      projectType: "code",
      now: NOW_MS,
    });
    expect(binding.canonicalRoot).toBe(harness.destinationPath);
    // Promotion is atomic: staging is gone and the destination exists.
    expect(existsSync(harness.destinationPath)).toBe(true);
    expect(existsSync(harness.stagingPath)).toBe(false);
    // Clone ran token-free against the reserved staging path.
    expect(harness.cloneCalls).toEqual([
      { owner: "octant", name: "octant", stagingPath: harness.stagingPath },
    ]);
    // The hardened checkout pinned the verified object id with owned hooks.
    const checkout = harness.gitCalls.find((args) => args.includes("checkout"));
    expect(checkout).toBeDefined();
    expect(checkout?.join(" ")).toContain(OID);
    expect(checkout?.join(" ")).toContain("core.hooksPath=");
    // The journal recorded the full strict lifecycle.
    const states = harness.projection.getByRequestId(requestId);
    expect(states?.state).toBe("completed");
    expect(states?.version).toBe(6);
  });

  it("keeps journaled payloads and responses free of credential material", async () => {
    const harness = createHarness({
      clone: async (_input, onProgress) => {
        onProgress("Receiving objects: 10% token=[redacted]");
        return { kind: "completed" };
      },
    });
    const operation = await requestOperation(harness);
    const response = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    const journalDump = JSON.stringify(
      harness.journal.replay(decodeReplayCursor({ afterSequence: 0, limit: 100 })),
    );
    expect(journalDump).not.toMatch(/ghp_[A-Za-z0-9_]{12,}|Authorization|x-access-token/i);
    // Binding receipts are never journaled; only the issuance fact is.
    expect(journalDump).not.toContain(
      response.kind === "operation" ? response.binding!.receiptId : "unexpected",
    );
    expect(journalDump).toContain('"bindingIssued":true');
  });

  it("quarantines staging and fails when the clone process fails", async () => {
    const harness = createHarness({
      clone: async () => ({ kind: "failed", classification: "unauthorized" }),
    });
    const operation = await requestOperation(harness);
    const response = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(response.kind).toBe("operation");
    if (response.kind !== "operation") return;
    expect(response.operation.state).toBe("failed");
    expect(response.operation.failure).toEqual({
      code: "clone-failed",
      remediation: "unauthorized",
    });
    expect(existsSync(harness.stagingPath)).toBe(false);
    expect(existsSync(harness.quarantinePath)).toBe(true);
    expect(existsSync(harness.destinationPath)).toBe(false);
    expect(response.binding).toBeUndefined();
  });

  it("fails closed on wrong origin, node substitution, and default-branch mismatch", async () => {
    const wrongOrigin = createHarness({
      git: { originUrl: "https://github.com/intruder/octant.git" },
    });
    const first = await requestOperation(wrongOrigin);
    const firstResponse = await wrongOrigin.service.execute(
      confirmCommand(first.destination.digest),
      context,
      signal,
    );
    expect(firstResponse.kind === "operation" && firstResponse.operation.failure?.code).toBe(
      "wrong-origin",
    );
    expect(existsSync(wrongOrigin.destinationPath)).toBe(false);
    expect(existsSync(wrongOrigin.quarantinePath)).toBe(true);

    const branchMismatch = createHarness({ git: { headBranch: "trunk" } });
    const second = await requestOperation(branchMismatch);
    const secondResponse = await branchMismatch.service.execute(
      confirmCommand(second.destination.digest),
      context,
      signal,
    );
    expect(secondResponse.kind === "operation" && secondResponse.operation.failure?.code).toBe(
      "default-branch-mismatch",
    );

    const bare = createHarness({ git: { bare: true } });
    const third = await requestOperation(bare);
    const thirdResponse = await bare.service.execute(
      confirmCommand(third.destination.digest),
      context,
      signal,
    );
    expect(thirdResponse.kind === "operation" && thirdResponse.operation.failure?.code).toBe(
      "bare-repository",
    );
  });

  it("verifies an explicitly empty repository without any checkout", async () => {
    const harness = createHarness({ git: { remoteRefs: false } });
    const operation = await requestOperation(harness);
    const response = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(response.kind).toBe("operation");
    if (response.kind !== "operation") return;
    expect(response.operation.state).toBe("completed");
    expect(response.operation.repository.empty).toBe(true);
    expect(harness.gitCalls.some((args) => args.includes("checkout"))).toBe(false);
    expect(existsSync(harness.destinationPath)).toBe(true);
  });

  it("quarantines on checkout failure instead of falling through to attachment", async () => {
    const harness = createHarness({ git: { failCheckout: true } });
    const operation = await requestOperation(harness);
    const response = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(response.kind === "operation" && response.operation.failure?.code).toBe(
      "checkout-failed",
    );
    expect(existsSync(harness.destinationPath)).toBe(false);
    expect(existsSync(harness.quarantinePath)).toBe(true);
  });

  it("cancellation terminates the owned process and quarantines deterministically", async () => {
    let sawAbort = false;
    const cloneStarted = deferred();
    const harness = createHarness({
      clone: (_input, _onProgress, cloneSignal) =>
        new Promise((resolve) => {
          cloneSignal.addEventListener(
            "abort",
            () => {
              sawAbort = true;
              resolve({ kind: "cancelled" });
            },
            { once: true },
          );
          cloneStarted.resolve();
        }),
    });
    const operation = await requestOperation(harness);
    const pendingConfirm = harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    await cloneStarted.promise;
    const cancelResponse = await harness.service.execute(
      { kind: "cancel-clone", requestId } as GithubCloneCommand,
      context,
      signal,
    );
    const confirmResponse = await pendingConfirm;
    expect(sawAbort).toBe(true);
    expect(cancelResponse.kind === "operation" && cancelResponse.operation.state).toBe("cancelled");
    expect(confirmResponse.kind === "operation" && confirmResponse.operation.state).toBe(
      "cancelled",
    );
    expect(existsSync(harness.stagingPath)).toBe(false);
    expect(existsSync(harness.destinationPath)).toBe(false);
    // Cancelling a terminal operation is idempotent.
    const again = await harness.service.execute(
      { kind: "cancel-clone", requestId } as GithubCloneCommand,
      context,
      signal,
    );
    expect(again.kind === "operation" && again.operation.state).toBe("cancelled");
  });

  it("a second confirmation cannot re-run a confirmed operation", async () => {
    const harness = createHarness();
    const operation = await requestOperation(harness);
    await harness.service.execute(confirmCommand(operation.destination.digest), context, signal);
    const replay = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(replay).toEqual({ kind: "refused", reason: "conflict" });
    expect(harness.cloneCalls).toHaveLength(1);
  });
});

describe("managed clone attach-existing", () => {
  it("attaches a verified existing checkout only through the explicit attach command", async () => {
    const harness = createHarness();
    mkdirSync(join(harness.destinationPath, ".git"), { recursive: true });
    const operation = await requestOperation(harness);
    expect(operation.mode).toBe("attach-existing");
    // The ordinary clone confirmation cannot adopt an existing checkout.
    expect(
      await harness.service.execute(confirmCommand(operation.destination.digest), context, signal),
    ).toEqual({ kind: "refused", reason: "conflict", remediation: "attach-existing-required" });
    const response = await harness.service.execute(
      {
        kind: "attach-existing",
        requestId,
        nodeId: NODE_ID,
        confirmation: "confirm-github-attach-existing",
        destinationDigest: operation.destination.digest,
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(response.kind).toBe("operation");
    if (response.kind !== "operation") return;
    expect(response.operation.state).toBe("completed");
    expect(response.operation.bindingIssued).toBe(true);
    expect(response.binding?.receiptId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(harness.cloneCalls).toHaveLength(0);
  });

  it("fails attachment when the repository node identity no longer matches", async () => {
    let observedNodeId = NODE_ID;
    const harness = createHarness({
      observe: async () => ({
        kind: "observed",
        repository: {
          nodeId: observedNodeId,
          owner: "octant",
          name: "octant",
          visibility: "private",
          defaultBranch: "development",
        },
      }),
    });
    mkdirSync(join(harness.destinationPath, ".git"), { recursive: true });
    const operation = await requestOperation(harness);
    observedNodeId = "R_substituted";
    const response = await harness.service.execute(
      {
        kind: "attach-existing",
        requestId,
        nodeId: NODE_ID,
        confirmation: "confirm-github-attach-existing",
        destinationDigest: operation.destination.digest,
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(response.kind === "operation" && response.operation.failure?.code).toBe(
      "node-identity-mismatch",
    );
    expect(response.kind === "operation" && response.operation.bindingIssued).toBeUndefined();
  });
});

describe("managed clone restart recovery", () => {
  it("reconciles every interrupted state deterministically and non-destructively", async () => {
    const harness = createHarness({
      clone: () => new Promise(() => {}),
    });
    // awaiting-confirmation survives restart untouched.
    const awaiting = await requestOperation(harness);
    await harness.service.recover();
    expect(harness.projection.getByRequestId(requestId)?.state).toBe("awaiting-confirmation");
    expect(awaiting.version).toBe(1);

    // A cloning operation with leftover staging is quarantined and failed.
    mkdirSync(harness.stagingPath, { recursive: true });
    appendTransition(harness, "awaiting-confirmation", "reserved", 2);
    appendTransition(harness, "reserved", "cloning", 3);
    await harness.service.recover();
    const recovered = harness.projection.getByRequestId(requestId);
    expect(recovered?.state).toBe("failed");
    expect(recovered?.failure).toEqual({ code: "restart-interrupted" });
    expect(existsSync(harness.stagingPath)).toBe(false);
    expect(existsSync(harness.quarantinePath)).toBe(true);
  });

  it("still finds an interrupted clone after a host restart resumes from stored checkpoints", async () => {
    const harness = createHarness({ clone: () => new Promise(() => {}) });
    await requestOperation(harness);
    appendTransition(harness, "awaiting-confirmation", "reserved", 2);
    appendTransition(harness, "reserved", "cloning", 3);

    // A new process: a fresh projection caught up the way host startup does
    // it. Recovery walks this list to fail clones the restart interrupted.
    const restarted = new GithubCloneProjection();
    catchUpProjection({
      connection: harness.connection,
      journal: harness.journal,
      projection: restarted,
      clock: () => NOW_ISO,
    });

    expect(restarted.getByRequestId(requestId)?.state).toBe("cloning");
  });

  it("marks a possibly promoted operation as recovery-required and allows cancel", async () => {
    const harness = createHarness();
    await requestOperation(harness);
    mkdirSync(harness.destinationPath, { recursive: true });
    appendTransition(harness, "awaiting-confirmation", "reserved", 2);
    appendTransition(harness, "reserved", "cloning", 3);
    appendTransition(harness, "cloning", "verifying", 4);
    await harness.service.recover();
    expect(harness.projection.getByRequestId(requestId)?.state).toBe("recovery-required");
    // recovery-required never silently resumes; only explicit cancel applies.
    const cancelled = await harness.service.execute(
      { kind: "cancel-clone", requestId } as GithubCloneCommand,
      context,
      signal,
    );
    expect(cancelled.kind === "operation" && cancelled.operation.state).toBe("cancelled");
    // Recovery never deleted the possibly promoted destination.
    expect(existsSync(harness.destinationPath)).toBe(true);
  });
});

describe("managed clone list", () => {
  it("lists operations with bounded redacted progress", async () => {
    const cloneStarted = deferred();
    const harness = createHarness({
      clone: (_input, onProgress, cloneSignal) =>
        new Promise((resolve) => {
          onProgress("Receiving objects: 42%");
          cloneSignal.addEventListener("abort", () => resolve({ kind: "cancelled" }), {
            once: true,
          });
          cloneStarted.resolve();
        }),
    });
    const operation = await requestOperation(harness);
    const pendingConfirm = harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    await cloneStarted.promise;
    const listed = harness.service.list();
    expect(listed.operations).toHaveLength(1);
    expect(listed.operations[0]?.operation.state).toBe("cloning");
    expect(listed.operations[0]?.progress).toEqual({
      phase: "cloning",
      message: "Receiving objects: 42%",
    });
    await harness.service.execute(
      { kind: "cancel-clone", requestId } as GithubCloneCommand,
      context,
      signal,
    );
    await pendingConfirm;
    expect(harness.service.list().operations[0]?.progress).toBeUndefined();
  });
});

describe("batch cloning, profiles, and disk-only completion", () => {
  const reqA = "11111111-2222-4333-8444-555555555501";
  const reqB = "11111111-2222-4333-8444-555555555502";
  const reqC = "11111111-2222-4333-8444-555555555503";
  const reqD = "11111111-2222-4333-8444-555555555504";

  it("reuses one parent folder receipt across multiple repositories in a single batch and rejects intra-batch collisions", async () => {
    const harness = createHarness({
      observe: async ({ owner, name }) => ({
        kind: "observed",
        repository: {
          nodeId: `R_${owner}_${name}`,
          owner,
          name,
          visibility: "private",
          defaultBranch: "main",
        },
      }),
    });
    const parentOne = join(harness.directory, "work-repos");
    const parentTwo = join(harness.directory, "personal-repos");
    mkdirSync(parentOne, { recursive: true });
    mkdirSync(parentTwo, { recursive: true });
    const receiptOne = harness.receipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: parentOne },
      now: NOW_MS,
    });
    const receiptTwo = harness.receipts.issue({
      windowId,
      projectType: "code",
      canonicalBinding: { canonicalRoot: parentTwo },
      now: NOW_MS,
    });

    const response = await harness.service.execute(
      {
        kind: "request-clone-batch",
        items: [
          {
            requestId: reqA,
            nodeId: "R_acme_alpha",
            expectedOwner: "acme",
            expectedName: "alpha",
            destination: { parentReceiptId: receiptOne.receiptId, folderName: "alpha" },
          },
          {
            requestId: reqB,
            nodeId: "R_acme_beta",
            expectedOwner: "acme",
            expectedName: "beta",
            destination: { parentReceiptId: receiptOne.receiptId, folderName: "beta" },
          },
          {
            requestId: reqC,
            nodeId: "R_other_alpha",
            expectedOwner: "other",
            expectedName: "alpha",
            destination: { parentReceiptId: receiptOne.receiptId, folderName: "ALPHA" },
          },
          {
            requestId: reqD,
            nodeId: "R_other_gamma",
            expectedOwner: "other",
            expectedName: "gamma",
            destination: { parentReceiptId: receiptTwo.receiptId, folderName: "gamma" },
          },
        ],
      } as GithubCloneCommand,
      context,
      signal,
    );

    expect(response.kind).toBe("batch");
    if (response.kind !== "batch") return;
    expect(response.results).toHaveLength(4);
    expect(response.results[0]?.outcome).toMatchObject({
      kind: "operation",
      operation: { destination: { destinationPath: join(parentOne, "alpha") } },
    });
    expect(response.results[1]?.outcome).toMatchObject({
      kind: "operation",
      operation: { destination: { destinationPath: join(parentOne, "beta") } },
    });
    expect(response.results[2]?.outcome).toEqual({
      kind: "refused",
      reason: "collision",
      remediation: "duplicate-destination-in-batch",
    });
    expect(response.results[3]?.outcome).toMatchObject({
      kind: "operation",
      operation: { destination: { destinationPath: join(parentTwo, "gamma") } },
    });

    // Neither receipt can be replayed in a later separate request.
    const replay = await harness.service.execute(
      {
        kind: "request-clone",
        requestId: "11111111-2222-4333-8444-555555555599",
        nodeId: "R_acme_delta",
        expectedOwner: "acme",
        expectedName: "delta",
        destination: { parentReceiptId: receiptOne.receiptId, folderName: "delta" },
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(replay).toMatchObject({ kind: "refused", reason: "invalid" });
  });

  it("clones an enterprise profile repository and completes disk-only without issuing a checkout Project receipt", async () => {
    const harness = createHarness({
      git: {
        originUrl: "https://ghe.acme.internal/acme/platform.git",
        headBranch: "main",
      },
      resolveProfile: async (ref) => ({
        status: "ready",
        target: { host: ref.host, login: ref.login, active: false },
      }),
      observe: async ({ owner, name, profile }) => ({
        kind: "observed",
        repository: {
          nodeId: "R_ghe_platform",
          owner,
          name,
          visibility: "private",
          defaultBranch: "main",
          ...(profile === undefined ? {} : { host: profile.host, accountLogin: profile.login }),
        },
      }),
    });

    const requested = await harness.service.execute(
      {
        kind: "request-clone",
        requestId: reqA,
        nodeId: "R_ghe_platform",
        expectedOwner: "acme",
        expectedName: "platform",
        profile: { host: "ghe.acme.internal", login: "corp_dev" },
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(requested.kind).toBe("operation");
    if (requested.kind !== "operation") return;
    expect(requested.operation.destination.destinationPath).toBe(
      join(harness.inventoryPath, "ghe.acme.internal", "acme", "platform"),
    );
    expect(requested.operation.repository).toMatchObject({
      host: "ghe.acme.internal",
      accountLogin: "corp_dev",
    });

    const confirmed = await harness.service.execute(
      {
        kind: "confirm-clone",
        requestId: reqA,
        nodeId: "R_ghe_platform",
        confirmation: "confirm-github-managed-clone",
        destinationDigest: requested.operation.destination.digest,
        issueBinding: false,
      } as GithubCloneCommand,
      context,
      signal,
    );
    expect(confirmed.kind).toBe("operation");
    if (confirmed.kind !== "operation") return;
    expect(confirmed.operation.state).toBe("completed");
    expect(confirmed.operation.bindingIssued).toBe(false);
    expect(confirmed.binding).toBeUndefined();
    expect(existsSync(requested.operation.destination.destinationPath)).toBe(true);
  });

  it("refuses new clone commands while GitHub is switched off, keeps recorded operations readable, and resumes when switched back on", async () => {
    let effective = true;
    const harness = createHarness({ isEffective: () => effective });
    const operation = await requestOperation(harness);
    expect(harness.service.list().operations).toHaveLength(1);

    effective = false;
    const refused = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(refused).toEqual({
      kind: "refused",
      reason: "unavailable",
    });
    expect(harness.service.list().operations).toHaveLength(1);

    effective = true;
    const confirmed = await harness.service.execute(
      confirmCommand(operation.destination.digest),
      context,
      signal,
    );
    expect(confirmed.kind).toBe("operation");
    if (confirmed.kind !== "operation") return;
    expect(confirmed.operation.state).toBe("completed");
  });
});

describe("a confirmed batch the host runs", () => {
  const names = ["alpha", "beta", "gamma", "delta"] as const;
  const requestIds = names.map(
    (_, index) => `11111111-2222-4333-8444-5555555556${String(index).padStart(2, "0")}`,
  );

  /** Four repositories under `acme`, each with its own node identity and origin. */
  function createBatchHarness(options: HarnessOptions = {}) {
    const created: Array<{ name: string; receiptId: string; windowId: string }> = [];
    let projectCounter = 0;
    const harness = createHarness({
      observe: async ({ owner, name }) => ({
        kind: "observed",
        repository: {
          nodeId: `R_${owner}_${name}`,
          owner,
          name,
          visibility: "private",
          defaultBranch: "development",
        },
      }),
      git: {
        originUrlFor: (path) => {
          const index = names.findIndex(
            (name, at) => path.includes(requestIds[at] ?? "") || path.endsWith(`/acme/${name}`),
          );
          return index === -1 ? undefined : `https://github.com/acme/${names[index]}.git`;
        },
      },
      projects: {
        createCheckoutProject: async (input) => {
          created.push({
            name: input.name,
            receiptId: input.receiptId,
            windowId: String(input.windowId),
          });
          projectCounter += 1;
          return {
            status: "created",
            projectId:
              `aaaaaaaa-0000-4000-8000-${String(projectCounter).padStart(12, "0")}` as never,
          };
        },
      },
      ...options,
    });
    return { harness, created };
  }

  async function requestBatch(harness: ReturnType<typeof createHarness>) {
    const response = await harness.service.execute(
      {
        kind: "request-clone-batch",
        items: names.map((name, index) => ({
          requestId: requestIds[index],
          nodeId: `R_acme_${name}`,
          expectedOwner: "acme",
          expectedName: name,
        })),
      } as GithubCloneCommand,
      context,
      signal,
    );
    if (response.kind !== "batch") throw new Error(`batch refused: ${JSON.stringify(response)}`);
    return response.results.map((result) => {
      if (result.outcome.kind !== "operation") throw new Error("item refused");
      return result.outcome.operation;
    });
  }

  function confirmBatch(
    operations: ReadonlyArray<{
      requestId: string;
      repository: { nodeId: string };
      destination: { digest: string };
      mode: "clone" | "attach-existing";
    }>,
    extra: { addAsCodeProjects?: boolean } = {},
  ): GithubCloneCommand {
    return {
      kind: "confirm-clone-batch",
      confirmation: "confirm-github-managed-clone-batch",
      items: operations.map((operation) => ({
        requestId: operation.requestId,
        nodeId: operation.repository.nodeId,
        destinationDigest: operation.destination.digest,
        mode: operation.mode,
      })),
      ...extra,
    } as GithubCloneCommand;
  }

  it("returns at once, clones three at a time, and makes every checkout a checkout Project itself", async () => {
    const gates = new Map<string, () => void>();
    let running = 0;
    let mostAtOnce = 0;
    const { harness, created } = createBatchHarness({
      clone: async (input) => {
        running += 1;
        mostAtOnce = Math.max(mostAtOnce, running);
        await new Promise<void>((release) => gates.set(input.name, release));
        running -= 1;
        return { kind: "completed" };
      },
    });
    const operations = await requestBatch(harness);

    const response = await harness.service.execute(confirmBatch(operations), context, signal);
    expect(response.kind).toBe("batch");
    if (response.kind !== "batch") return;
    expect(response.results.map((result) => result.outcome.kind)).toEqual([
      "operation",
      "operation",
      "operation",
      "operation",
    ]);
    for (const result of response.results) {
      expect(result.outcome).toMatchObject({ kind: "operation", operation: { state: "queued" } });
    }

    await vi.waitFor(() => expect(gates.size).toBe(3));
    expect(harness.projection.getByRequestId(requestIds[3] ?? "")?.state).toBe("queued");
    gates.get("alpha")?.();
    await vi.waitFor(() => expect(gates.size).toBe(4));
    for (const name of ["beta", "gamma", "delta"]) gates.get(name)?.();

    await vi.waitFor(() =>
      expect(requestIds.map((id) => harness.projection.getByRequestId(id)?.state)).toEqual([
        "completed",
        "completed",
        "completed",
        "completed",
      ]),
    );
    expect(mostAtOnce).toBe(3);
    expect(created.map((project) => project.name).sort()).toEqual([...names].sort());
    expect(created.every((project) => project.windowId === String(windowId))).toBe(true);
    for (const id of requestIds) {
      const operation = harness.projection.getByRequestId(id);
      expect(operation?.bindingIssued).toBe(true);
      expect(operation?.projectId).toMatch(/^aaaaaaaa-/);
    }
    // Each receipt the host handed its own Project create is bound to the
    // window that confirmed the batch (this fake create does not spend it).
    for (const project of created) {
      expect(() =>
        harness.receipts.consume({
          receiptId: project.receiptId,
          authenticatedWindowId: windowId,
          projectType: "code",
          now: NOW_MS,
        }),
      ).not.toThrow();
    }
  });

  it("still starts the repositories it queued when a later journal write fails", async () => {
    const { harness } = createBatchHarness();
    const operations = await requestBatch(harness);
    const original = harness.journal.append.bind(harness.journal);
    vi.spyOn(harness.journal, "append")
      .mockImplementationOnce(original)
      .mockImplementationOnce(() => {
        throw new Error("disk full");
      });

    await harness.service.execute(confirmBatch(operations), context, signal).catch(() => undefined);

    await vi.waitFor(() =>
      expect(harness.projection.getByRequestId(requestIds[0] ?? "")?.state).toBe("completed"),
    );
    expect(harness.cloneCalls.map((call) => call.name)).toContain("alpha");
    // The failed write left the second repository unconfirmed, not queued.
    expect(harness.projection.getByRequestId(requestIds[1] ?? "")?.state).toBe(
      "awaiting-confirmation",
    );
  });

  it("cancels a queued repository without ever starting its clone", async () => {
    const gates = new Map<string, () => void>();
    const { harness } = createBatchHarness({
      clone: async (input) => {
        await new Promise<void>((release) => gates.set(input.name, release));
        return { kind: "completed" };
      },
    });
    const operations = await requestBatch(harness);
    await harness.service.execute(confirmBatch(operations), context, signal);
    await vi.waitFor(() => expect(gates.size).toBe(3));

    const cancelled = await harness.service.execute(
      { kind: "cancel-clone", requestId: requestIds[3] } as GithubCloneCommand,
      context,
      signal,
    );
    expect(cancelled).toMatchObject({ kind: "operation", operation: { state: "cancelled" } });
    for (const release of gates.values()) release();
    await vi.waitFor(() =>
      expect(harness.projection.getByRequestId(requestIds[2] ?? "")?.state).toBe("completed"),
    );
    expect(harness.cloneCalls.map((call) => call.name)).not.toContain("delta");
    expect(harness.projection.getByRequestId(requestIds[3] ?? "")?.state).toBe("cancelled");
  });

  it("holds each item to the plan the person saw and still queues the rest", async () => {
    const { harness } = createBatchHarness();
    const operations = await requestBatch(harness);
    const [first, second, third] = operations;
    if (first === undefined || second === undefined || third === undefined) return;
    const response = await harness.service.execute(
      confirmBatch(
        [
          first,
          { ...second, destination: { digest: "0".repeat(64) } },
          { ...third, mode: "attach-existing" },
          first,
        ],
        { addAsCodeProjects: false },
      ),
      context,
      signal,
    );
    expect(response.kind).toBe("batch");
    if (response.kind !== "batch") return;
    expect(response.results.map((result) => result.outcome)).toEqual([
      expect.objectContaining({ kind: "operation" }),
      { kind: "refused", reason: "invalid" },
      { kind: "refused", reason: "conflict", remediation: "managed-clone-required" },
      { kind: "refused", reason: "invalid", remediation: "duplicate-request-in-batch" },
    ]);
    await vi.waitFor(() =>
      expect(harness.projection.getByRequestId(first.requestId)?.state).toBe("completed"),
    );
    // Disk-only: the clone is verified and promoted, and no receipt is issued.
    expect(harness.projection.getByRequestId(first.requestId)?.bindingIssued).toBe(false);
    expect(harness.projection.getByRequestId(second.requestId)?.state).toBe(
      "awaiting-confirmation",
    );
  });

  it("refuses a batch that asks for Projects when the host cannot make them", async () => {
    const harness = createHarness({
      observe: async ({ owner, name }) => ({
        kind: "observed",
        repository: { nodeId: `R_${owner}_${name}`, owner, name, visibility: "private" },
      }),
    });
    const operations = await requestBatch(harness);
    const response = await harness.service.execute(confirmBatch(operations), context, signal);
    expect(response).toEqual({ kind: "refused", reason: "unavailable" });
    expect(harness.projection.getByRequestId(requestIds[0] ?? "")?.state).toBe(
      "awaiting-confirmation",
    );
  });

  it("fails what is still queued after a restart instead of starting it unattended", async () => {
    const harness = createHarness();
    await requestOperation(harness);
    appendTransition(harness, "awaiting-confirmation", "queued", 2);
    await harness.service.recover();
    const operation = harness.projection.getByRequestId(requestId);
    expect(operation?.state).toBe("failed");
    expect(operation?.failure?.code).toBe("restart-interrupted");
  });
});
