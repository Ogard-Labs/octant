import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createShipClient } from "@octant/client-runtime/ship-client";
import {
  decodeAggregateVersion,
  decodeCodeCheckoutId,
  decodeCodeOperationId,
  decodeThreadId,
  decodeProjectId,
  decodeWindowId,
  GIT_HOST_CREDENTIAL_REFERENCE,
  type CodeCheckoutIdentity,
  type ThreadWithCheckout,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { GIT_BRANCH_SHIP_TARGET_EXTENSION_ID } from "@octant/plugin-host/first-party-plugins";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_OPERATION_EVENT_RECORDED } from "../checkout/codeOperationEventStore";
import { GitObservationPort } from "../checkout/gitObservationPort";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import { ShipApprovalStore } from "./shipApprovalStore";
import { hashArtifactDirectory, ShipArtifactObserver } from "./shipArtifactObserver";
import { createShipCheckoutObserver } from "./shipCheckoutObserver";
import { ShipCredentialHandles } from "./shipCredentialHandles";
import { ShipEventStore } from "./shipEventStore";
import { createShipGitPublisher } from "./shipGitPublisher";
import { createShipRouteHandler } from "./shipRoutes";
import { ShipService } from "./shipService";

const PROJECT_ID = decodeProjectId("00000000-0000-4000-8000-000000001001");
const THREAD_ID = decodeThreadId("00000000-0000-4000-8000-000000001002");
const CHECKOUT_ID = decodeCodeCheckoutId("00000000-0000-4000-8000-000000001003");
const WINDOW_ONE = decodeWindowId("00000000-0000-4000-8000-000000001004");
const WINDOW_TWO = decodeWindowId("00000000-0000-4000-8000-000000001005");
const CAP_ONE = "A".repeat(43);
const CAP_TWO = "B".repeat(43);

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Octant Tester",
      GIT_AUTHOR_EMAIL: "tester@octant.local",
      GIT_COMMITTER_NAME: "Octant Tester",
      GIT_COMMITTER_EMAIL: "tester@octant.local",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();
}

function makeUuidSequence(prefix = "00000000-0000-4000-8000-") {
  let count = 0;
  return () => `${prefix}${String(++count).padStart(12, "0")}`;
}

function setupRealGitFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-ship-e2e-")));
  tempDirs.push(root);

  const bareDir = join(root, "remote.git");
  const repoDir = join(root, "repo");
  const dbPath = join(root, "octant.sqlite3");
  mkdirSync(bareDir, { recursive: true });
  mkdirSync(repoDir, { recursive: true });

  runGit(bareDir, ["init", "--bare"]);
  runGit(repoDir, ["init", "-b", "main"]);
  runGit(repoDir, ["remote", "add", "origin", bareDir]);

  writeFileSync(join(repoDir, ".gitignore"), "dist/\n");
  writeFileSync(join(repoDir, "README.md"), "# Site\n");
  writeFileSync(
    join(repoDir, "package.json"),
    JSON.stringify(
      {
        name: "ship-e2e-fixture",
        private: true,
        scripts: {
          build:
            "bun -e \"require('node:fs').mkdirSync('dist',{recursive:true}); require('node:fs').writeFileSync('dist/index.html','<h1>v1</h1>');\"",
        },
      },
      null,
      2,
    ),
  );
  runGit(repoDir, ["add", "."]);
  runGit(repoDir, ["commit", "-m", "Initial commit"]);
  runGit(repoDir, ["push", "-u", "origin", "main"]);

  writeFileSync(join(repoDir, "README.md"), "# Site v2\n");
  runGit(repoDir, ["add", "README.md"]);
  runGit(repoDir, ["commit", "-m", "Prepare release"]);
  const headRevision = runGit(repoDir, ["rev-parse", "HEAD"]);

  let tick = Date.parse("2026-12-11T12:00:00.000Z");
  const clock = (): UtcTimestamp => {
    tick += 1_000;
    return new Date(tick).toISOString() as UtcTimestamp;
  };
  const nowMs = () => tick;

  const connection = openSqlite(dbPath);
  applyMigrations(connection, MIGRATIONS, () => clock());
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock,
  });

  const uuid = makeUuidSequence("00000000-0000-4000-9000-");
  const fakeConfinement = createFakeSandboxConfinement("octant-ship-seatbelt-fake-");
  tempDirs.push(fakeConfinement.root);
  const gitObservationPort = new GitObservationPort({
    confinement: fakeConfinement.confinement,
    temporaryDirectory: fakeConfinement.temporaryDirectory,
  });
  const processPort = new RepositoryTestProcessPort({
    confinement: fakeConfinement.confinement,
    temporaryDirectory: fakeConfinement.temporaryDirectory,
  });

  const threadRecord = {
    id: THREAD_ID,
    projectId: PROJECT_ID,
    checkoutId: CHECKOUT_ID,
    lifecycle: "active",
    executionPolicy: "approval-gated",
  } as unknown as ThreadWithCheckout;

  const checkoutRecord = {
    id: CHECKOUT_ID,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "main", oid: headRevision },
  } as unknown as CodeCheckoutIdentity;

  const windowAuthorityStore = {
    authenticateAuthority: (token: string): { readonly windowId: WindowId } => {
      if (token === CAP_ONE) return { windowId: WINDOW_ONE };
      if (token === CAP_TWO) return { windowId: WINDOW_TWO };
      throw new Error("unauthorized");
    },
  } as unknown as WindowAuthorityStore;

  const recordCleanReview = (revision: string, uncommittedPaths: ReadonlyArray<string> = []) => {
    const operationId = decodeCodeOperationId(uuid());
    const eventId = uuid();
    journal.append({
      aggregate: { aggregateType: "code-operation", aggregateId: String(operationId) },
      expectedVersion: 0,
      events: [
        {
          eventId,
          eventName: CODE_OPERATION_EVENT_RECORDED,
          eventVersion: 1,
          correlationId: eventId,
          actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: clock(),
          payload: {
            threadId: THREAD_ID,
            operationId,
            cursor: 1,
            occurredAt: clock(),
            event: {
              kind: "operation-result",
              result: {
                kind: "run-reviewed",
                reviewScope: { threadId: THREAD_ID, checkoutId: CHECKOUT_ID },
                operationId,
                gitOperationId: uuid(),
                outcome: {
                  branch: "main",
                  baseRef: "origin/main",
                  head: revision,
                  ahead: 1,
                  behind: 0,
                  changedPaths: ["README.md"],
                  diff: {
                    contentId: "00000000-0000-4000-8000-000000001099",
                    digest: "a".repeat(64),
                    byteLength: 10,
                    truncated: false,
                  },
                  uncommittedPaths,
                  mergeability: "clean",
                },
              },
            },
          },
        },
      ],
    });
  };

  const bootStack = () => {
    const store = new ShipEventStore({
      journal,
      uuid,
      clock,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });
    const approvals = new ShipApprovalStore({ uuid, now: nowMs });
    const credentialHandles = new ShipCredentialHandles({ uuid, now: nowMs });
    const artifactObserver = new ShipArtifactObserver({
      executeBuild: (input, signal) => processPort.execute(input, signal),
      observeHeadAndClean: async (checkoutRoot) => {
        const observed = await gitObservationPort.observe(checkoutRoot);
        if (observed.status !== "ready" || observed.head.kind !== "branch") return undefined;
        return { headRevision: observed.head.oid, clean: observed.statusEntries.length === 0 };
      },
      uuid,
      clock,
    });
    const checkoutObserver = createShipCheckoutObserver({
      readThreadWithCheckout: (id) => (String(id) === String(THREAD_ID) ? threadRecord : undefined),
      readCodeCheckout: (id) => (String(id) === String(CHECKOUT_ID) ? checkoutRecord : undefined),
      resolveCheckoutRoot: async () => repoDir,
      gitObservationPort,
      journal,
    });
    const publish = createShipGitPublisher({ credentialHandles });
    const service = new ShipService({
      listTargets: () => store.listTargets(),
      listReceipts: (targetId) => store.listReceipts(targetId),
      writeTarget: (target) => store.writeTarget(target),
      checkout: checkoutObserver,
      observedArtifact: ({ checkoutRoot, revision, artifactDirectory }) =>
        artifactObserver.verifyObserved({ checkoutRoot, revision, artifactDirectory }),
      observeBuild: async ({ target, checkout }) => {
        const outcome = await artifactObserver.observeBuild({
          checkoutRoot: checkout.checkoutRoot,
          expectedRevision: checkout.headRevision,
          artifactDirectory: target.destination.artifactDirectory,
          executionPolicy: checkout.executionPolicy,
          strict: false,
        });
        if (outcome.status === "failed") {
          return { kind: "ship-refused", reason: outcome.reason, message: outcome.message };
        }
        return {
          kind: "ship-build-observed",
          observation: {
            targetId: target.id,
            revision: outcome.revision,
            artifactDirectory: outcome.artifactDirectory,
            artifactDigest: outcome.artifactDigest,
            producedByRunId: outcome.runId,
            observedAt: outcome.observedAt,
          },
        };
      },
      issueApproval: (input) => approvals.issue(input),
      isTargetPluginEnabled: (extensionId) => extensionId === GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
      defaultExtensionId: GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
      credentialHandle: (reference) => credentialHandles.mint(reference),
      publish,
      approval: (approvalId, context) =>
        approvals.consume({
          approvalId,
          ...(context?.windowId === undefined ? {} : { windowId: context.windowId }),
          ...(context?.threadId === undefined ? {} : { threadId: context.threadId }),
        }),
      journal: store,
      uuid,
      clock,
    });
    const routes = createShipRouteHandler({
      service,
      windowAuthorityStore,
      authorizeThread: ({ threadId }) => threadId === String(THREAD_ID),
      authorizeProject: ({ projectId }) => projectId === String(PROJECT_ID),
      isLocalWindow: () => true,
      now: nowMs,
    });
    const makeClient = (capability: string) =>
      createShipClient({
        baseUrl: "http://127.0.0.1:14783",
        windowCapability: capability,
        fetch: Object.assign(
          async (input: string | URL | Request, init?: RequestInit) => {
            const request =
              input instanceof Request
                ? input
                : new Request(typeof input === "string" ? input : input.toString(), init);
            const response = await routes(request);
            if (response === undefined) throw new Error(`Unhandled path: ${request.url}`);
            return response;
          },
          { preconnect: () => undefined },
        ) as typeof globalThis.fetch,
      });
    return {
      store,
      service,
      approvals,
      artifactObserver,
      routes,
      clientOne: makeClient(CAP_ONE),
      clientTwo: makeClient(CAP_TWO),
    };
  };

  return {
    root,
    bareDir,
    repoDir,
    headRevision,
    connection,
    recordCleanReview,
    bootStack,
  };
}

describe("end-to-end delivery to a user-owned git-branch remote", () => {
  it("enforces cleanliness, review, watched build digest, single-use per-act approval, real git push, and restart replay", async () => {
    const fixture = setupRealGitFixture();
    try {
      const firstBoot = fixture.bootStack();
      const client = firstBoot.clientOne;

      // Registering against a nonexistent remote refuses honestly.
      expect(
        await client.execute({
          kind: "register-ship-target",
          threadId: THREAD_ID as never,
          displayName: "Missing remote",
          destination: {
            kind: "git-branch",
            remoteName: "upstream",
            branch: "published",
            artifactDirectory: "dist",
          },
        }),
      ).toMatchObject({ kind: "ship-refused", reason: "remote-unavailable" });

      // Registering a real git-branch destination starts disabled.
      const registered = await client.execute({
        kind: "register-ship-target",
        threadId: THREAD_ID as never,
        displayName: "Public site",
        destination: {
          kind: "git-branch",
          remoteName: "origin",
          branch: "published",
          artifactDirectory: "dist",
        },
      });
      expect(registered.kind).toBe("ship-targets");
      if (registered.kind !== "ship-targets" || registered.targets[0] === undefined) {
        throw new Error("Expected registered target.");
      }
      const target = registered.targets[0];
      expect(target.enabled).toBe(false);
      expect(target.extensionId).toBe(GIT_BRANCH_SHIP_TARGET_EXTENSION_ID);
      expect(target.version).toBe(1);

      // Binding credentials and enabling are separate durable steps.
      const bound = await client.execute({
        kind: "bind-ship-credential",
        targetId: target.id,
        expectedVersion: decodeAggregateVersion(1),
        credentialReference: GIT_HOST_CREDENTIAL_REFERENCE,
      });
      expect(bound).toMatchObject({
        kind: "ship-targets",
        targets: [
          { enabled: false, credentialReference: GIT_HOST_CREDENTIAL_REFERENCE, version: 2 },
        ],
      });

      const enabled = await client.execute({
        kind: "enable-ship-target",
        targetId: target.id,
        expectedVersion: decodeAggregateVersion(2),
        enabled: true,
      });
      expect(enabled).toMatchObject({
        kind: "ship-targets",
        targets: [{ enabled: true, version: 3 }],
      });

      // 1) Dirty checkout refuses (`checkout-dirty`).
      writeFileSync(join(fixture.repoDir, "README.md"), "# Uncommitted edit\n");
      expect(
        await client.execute({
          kind: "plan-ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
        }),
      ).toMatchObject({ kind: "ship-refused", reason: "checkout-dirty" });
      runGit(fixture.repoDir, ["checkout", "--", "README.md"]);

      // Unreviewed HEAD refuses (`revision-not-reviewed`), even if a dirty review existed.
      fixture.recordCleanReview(fixture.headRevision, ["README.md"]);
      expect(
        await client.execute({
          kind: "plan-ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
        }),
      ).toMatchObject({ kind: "ship-refused", reason: "revision-not-reviewed" });

      // Record an honest clean review of HEAD.
      fixture.recordCleanReview(fixture.headRevision, []);

      // 2) Unobserved build refuses (`artifact-unobserved`), even when dist/ already exists on disk.
      mkdirSync(join(fixture.repoDir, "dist"), { recursive: true });
      writeFileSync(join(fixture.repoDir, "dist", "index.html"), "<h1>unwatched</h1>");
      expect(
        await client.execute({
          kind: "plan-ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
        }),
      ).toMatchObject({ kind: "ship-refused", reason: "artifact-unobserved" });

      // Run a host-watched build via POST /api/ship/builds.
      const buildResult = await client.observeBuild?.({
        targetId: target.id,
        threadId: THREAD_ID as never,
      });
      expect(buildResult?.kind).toBe("ship-build-observed");
      if (buildResult === undefined || buildResult.kind !== "ship-build-observed") {
        throw new Error("Expected observed build.");
      }
      expect(buildResult.observation.revision).toBe(fixture.headRevision);
      expect(buildResult.observation.artifactDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

      // 3) Modifying a file in artifactDirectory after build refuses (`artifact-digest-mismatch`).
      writeFileSync(join(fixture.repoDir, "dist", "index.html"), "<h1>tampered</h1>");
      expect(
        await client.execute({
          kind: "plan-ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
        }),
      ).toMatchObject({ kind: "ship-refused", reason: "artifact-digest-mismatch" });

      // Re-run watched build to restore verified output.
      const rebuilt = await client.observeBuild?.({
        targetId: target.id,
        threadId: THREAD_ID as never,
      });
      expect(rebuilt?.kind).toBe("ship-build-observed");
      if (rebuilt === undefined || rebuilt.kind !== "ship-build-observed") {
        throw new Error("Expected rebuilt observation.");
      }

      // Plan succeeds and names exact target, revision, digest, and run id.
      const planned = await client.execute({
        kind: "plan-ship",
        targetId: target.id,
        threadId: THREAD_ID as never,
      });
      expect(planned).toMatchObject({
        kind: "ship-plan",
        plan: {
          targetId: target.id,
          revision: fixture.headRevision,
          artifactDigest: rebuilt.observation.artifactDigest,
          producedByRunId: rebuilt.observation.producedByRunId,
        },
      });

      // 4) Forged/missing approval refuses (`approval-required`).
      expect(
        await client.execute({
          kind: "ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
          approvalId: "forged-approval-id",
          revision: fixture.headRevision,
          artifactDigest: rebuilt.observation.artifactDigest,
        }),
      ).toMatchObject({
        kind: "ship-receipt",
        receipt: { outcome: "refused", reason: "approval-required" },
      });

      // Mismatched approval request refuses without minting.
      expect(
        await client.approve?.({
          targetId: target.id,
          threadId: THREAD_ID as never,
          revision: fixture.headRevision,
          artifactDigest: `sha256:${"f".repeat(64)}`,
        }),
      ).toMatchObject({ kind: "ship-refused", reason: "artifact-digest-mismatch" });

      // Cross-window approval attempt refuses and consumes the approval immediately.
      const crossWindowApproval = await client.approve?.({
        targetId: target.id,
        threadId: THREAD_ID as never,
        revision: fixture.headRevision,
        artifactDigest: rebuilt.observation.artifactDigest,
      });
      expect(crossWindowApproval?.kind).toBe("ship-approved");
      if (crossWindowApproval === undefined || crossWindowApproval.kind !== "ship-approved") {
        throw new Error("Expected approval grant.");
      }
      expect(
        await firstBoot.clientTwo.execute({
          kind: "ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
          approvalId: crossWindowApproval.approval.approvalId,
          revision: fixture.headRevision,
          artifactDigest: rebuilt.observation.artifactDigest,
        }),
      ).toMatchObject({
        kind: "ship-receipt",
        receipt: { outcome: "refused", reason: "approval-required" },
      });
      // Even window 1 cannot spend the consumed approval afterwards.
      expect(
        await client.execute({
          kind: "ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
          approvalId: crossWindowApproval.approval.approvalId,
          revision: fixture.headRevision,
          artifactDigest: rebuilt.observation.artifactDigest,
        }),
      ).toMatchObject({
        kind: "ship-receipt",
        receipt: { outcome: "refused", reason: "approval-required" },
      });

      // 5) Full end-to-end flow: approve exact plan -> ship -> verify real commit on bare remote!
      const approval = await client.approve?.({
        targetId: target.id,
        threadId: THREAD_ID as never,
        revision: fixture.headRevision,
        artifactDigest: rebuilt.observation.artifactDigest,
      });
      expect(approval?.kind).toBe("ship-approved");
      if (approval === undefined || approval.kind !== "ship-approved") {
        throw new Error("Expected approval grant.");
      }

      const shipped = await client.execute({
        kind: "ship",
        targetId: target.id,
        threadId: THREAD_ID as never,
        approvalId: approval.approval.approvalId,
        revision: fixture.headRevision,
        artifactDigest: rebuilt.observation.artifactDigest,
      });
      expect(shipped).toMatchObject({
        kind: "ship-receipt",
        receipt: {
          targetId: target.id,
          revision: fixture.headRevision,
          artifactDigest: rebuilt.observation.artifactDigest,
          outcome: "published",
          approvalId: approval.approval.approvalId,
        },
      });

      // Verify the exact commit SHA actually landed on origin/published in the bare remote!
      const remotePublishedOid = runGit(fixture.bareDir, ["rev-parse", "refs/heads/published"]);
      expect(remotePublishedOid).toBe(fixture.headRevision);

      // Reusing the same approval id immediately refuses (`approval-required`).
      expect(
        await client.execute({
          kind: "ship",
          targetId: target.id,
          threadId: THREAD_ID as never,
          approvalId: approval.approval.approvalId,
          revision: fixture.headRevision,
          artifactDigest: rebuilt.observation.artifactDigest,
        }),
      ).toMatchObject({
        kind: "ship-receipt",
        receipt: { outcome: "refused", reason: "approval-required" },
      });

      // Restart the host stack on the SAME SQLite journal and prove targets + receipts replay cleanly!
      const restarted = fixture.bootStack();
      const replayedTargets = await restarted.clientOne.targets();
      expect(replayedTargets).toHaveLength(1);
      expect(replayedTargets[0]).toMatchObject({
        id: target.id,
        displayName: "Public site",
        enabled: true,
        credentialReference: GIT_HOST_CREDENTIAL_REFERENCE,
        version: 3,
      });
      const replayedReceipts = (await restarted.clientOne.receipts?.(String(target.id))) ?? [];
      expect(
        replayedReceipts.some(
          (r) => r.outcome === "published" && r.revision === fixture.headRevision,
        ),
      ).toBe(true);
      expect(replayedReceipts.some((r) => r.outcome === "refused")).toBe(true);

      // Diverged remote history fails honestly without force-pushing.
      const otherClone = join(fixture.root, "other-clone");
      runGit(fixture.root, ["clone", fixture.bareDir, otherClone]);
      runGit(otherClone, ["checkout", "-B", "published", "origin/published"]);
      writeFileSync(join(otherClone, "README.md"), "# Diverged remote commit\n");
      runGit(otherClone, ["add", "README.md"]);
      runGit(otherClone, ["commit", "-m", "Diverged remote change"]);
      runGit(otherClone, ["push", "origin", "published"]);
      const divergedRemoteOid = runGit(fixture.bareDir, ["rev-parse", "refs/heads/published"]);

      writeFileSync(join(fixture.repoDir, "README.md"), "# Local competing commit\n");
      runGit(fixture.repoDir, ["add", "README.md"]);
      runGit(fixture.repoDir, ["commit", "-m", "Local competing change"]);
      const localCompetingOid = runGit(fixture.repoDir, ["rev-parse", "HEAD"]);
      fixture.recordCleanReview(localCompetingOid, []);

      const divergedBuild = await restarted.clientOne.observeBuild?.({
        targetId: target.id,
        threadId: THREAD_ID as never,
      });
      expect(divergedBuild?.kind).toBe("ship-build-observed");
      if (divergedBuild === undefined || divergedBuild.kind !== "ship-build-observed") {
        throw new Error("Expected diverged build.");
      }
      const divergedApproval = await restarted.clientOne.approve?.({
        targetId: target.id,
        threadId: THREAD_ID as never,
        revision: localCompetingOid,
        artifactDigest: divergedBuild.observation.artifactDigest,
      });
      expect(divergedApproval?.kind).toBe("ship-approved");
      if (divergedApproval === undefined || divergedApproval.kind !== "ship-approved") {
        throw new Error("Expected diverged approval.");
      }
      const divergedShip = await restarted.clientOne.execute({
        kind: "ship",
        targetId: target.id,
        threadId: THREAD_ID as never,
        approvalId: divergedApproval.approval.approvalId,
        revision: localCompetingOid,
        artifactDigest: divergedBuild.observation.artifactDigest,
      });
      expect(divergedShip).toMatchObject({
        kind: "ship-receipt",
        receipt: { outcome: "failed", reason: "publish-failed" },
      });
      // The remote branch kept its diverged commit untouched (never force-pushed).
      expect(runGit(fixture.bareDir, ["rev-parse", "refs/heads/published"])).toBe(
        divergedRemoteOid,
      );
    } finally {
      fixture.connection.close();
    }
  });

  it("refuses symlinks in build artifacts, redacts brokered secrets on push failure, and records repository test runs", async () => {
    const fixture = setupRealGitFixture();
    try {
      const distDir = join(fixture.repoDir, "dist");
      mkdirSync(distDir, { recursive: true });
      writeFileSync(join(distDir, "app.js"), "console.log('ok');\n");
      const cleanDigest = await hashArtifactDirectory(fixture.repoDir, "dist");
      expect(cleanDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

      // Nested .git directory is ignored rather than changing the digest.
      mkdirSync(join(distDir, ".git"), { recursive: true });
      writeFileSync(join(distDir, ".git", "HEAD"), "ref: refs/heads/main\n");
      expect(await hashArtifactDirectory(fixture.repoDir, "dist")).toBe(cleanDigest);

      // A symlink inside the artifact directory is refused (fail closed).
      const outsideFile = join(fixture.root, "secret.txt");
      writeFileSync(outsideFile, "outside");
      symlinkSync(outsideFile, join(distDir, "leak.txt"));
      expect(await hashArtifactDirectory(fixture.repoDir, "dist")).toBeUndefined();
      rmSync(join(distDir, "leak.txt"));

      // Repository test run hook records the artifact digest when clean at HEAD.
      const stack = fixture.bootStack();
      const recorded = await stack.artifactObserver.recordCompletedRun({
        checkoutRoot: fixture.repoDir,
        revision: fixture.headRevision,
        runId: "repo-test-run-1",
        artifactDirectories: ["dist"],
      });
      expect(recorded).toHaveLength(1);
      expect(recorded[0]?.observedDigest).toBe(cleanDigest);
      expect(recorded[0]?.producedByRunId).toBe("repo-test-run-1");

      // Brokered secret handles are redacted from push failure details and never leak.
      const secretId = "00000000-0000-4000-8000-000000009999";
      const secretValue = "octant_super_secret_token_9876543210";
      const handles = new ShipCredentialHandles({
        uuid: makeUuidSequence("00000000-0000-4000-8500-"),
        broker: {
          has: async (id) => id === secretId,
          resolve: async (id) => {
            if (id !== secretId) throw new Error("missing");
            return secretValue;
          },
        },
      });
      const minted = await handles.mint(`secret:${secretId}`);
      expect(minted).toBeDefined();
      const publisher = createShipGitPublisher({
        credentialHandles: handles,
        runGit: async (args) => {
          if (args.includes("get-url")) {
            return { exitCode: 0, stdout: "https://git.example.com/owner/repo.git\n", stderr: "" };
          }
          if (args.includes("rev-parse")) {
            return { exitCode: 0, stdout: `${fixture.headRevision}\n`, stderr: "" };
          }
          return {
            exitCode: 1,
            stdout: "",
            stderr: `fatal: authentication failed with token ${secretValue}`,
          };
        },
      });
      const failed = await publisher({
        checkoutRoot: fixture.repoDir,
        remoteName: "origin",
        branch: "published",
        revision: fixture.headRevision,
        credentialHandleId: minted?.handleId ?? "",
      });
      expect(failed.outcome).toBe("failed");
      if (failed.outcome === "failed") {
        expect(failed.detail).not.toContain(secretValue);
      }
    } finally {
      fixture.connection.close();
    }
  });

  it("never pushes reachable annotated tags when push.followTags=true, and confines publication with hooks disabled under Strict", async () => {
    const fixture = setupRealGitFixture();
    try {
      // Enable push.followTags and create an annotated tag on HEAD.
      runGit(fixture.repoDir, ["config", "push.followTags", "true"]);
      runGit(fixture.repoDir, ["tag", "-a", "v0.9.0-internal", "-m", "internal tag"]);

      const handles = new ShipCredentialHandles({
        uuid: makeUuidSequence("00000000-0000-4000-8600-"),
      });
      const minted = await handles.mint(GIT_HOST_CREDENTIAL_REFERENCE);
      expect(minted).toBeDefined();
      const publisher = createShipGitPublisher({ credentialHandles: handles });
      const delivered = await publisher({
        checkoutRoot: fixture.repoDir,
        remoteName: "origin",
        branch: "published",
        revision: fixture.headRevision,
        credentialHandleId: minted?.handleId ?? "",
      });
      expect(delivered).toEqual({ outcome: "published" });
      expect(runGit(fixture.bareDir, ["rev-parse", "refs/heads/published"])).toBe(
        fixture.headRevision,
      );
      expect(runGit(fixture.bareDir, ["tag", "--list"])).toBe("");

      // Under Strict, publication prepares a confined launch with hooks disabled and never runs unconfined runGit.
      const runGitSpy = vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }));
      const confinedCalls: Array<{
        readonly command: string;
        readonly args: readonly string[];
        readonly env: NodeJS.ProcessEnv;
      }> = [];
      const strictHandle = await handles.mint(GIT_HOST_CREDENTIAL_REFERENCE);
      const strictPublisher = createShipGitPublisher({
        credentialHandles: handles,
        runGit: runGitSpy,
        env: () => ({ ...process.env, AMBIENT_UNLISTED_TOKEN: "must-not-leak" }),
        confinement: {
          platform: "darwin",
          gitExecutable: "/usr/bin/git",
          confinement: {
            prepare: (input) => ({
              backend: "macos-seatbelt",
              command: "/usr/bin/sandbox-exec",
              args: ["-p", "(version 1)", input.executable, ...input.args],
              environment: { OCTANT_CONFINED: "1" },
            }),
          },
        },
        execFile: async (command, args, env) => {
          confinedCalls.push({ command, args, env });
          if (args.includes("get-url")) {
            return { exitCode: 0, stdout: "https://git.example.com/owner/repo.git\n", stderr: "" };
          }
          if (args.includes("rev-parse")) {
            return { exitCode: 0, stdout: `${fixture.headRevision}\n`, stderr: "" };
          }
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      const strictResult = await strictPublisher({
        checkoutRoot: fixture.repoDir,
        remoteName: "origin",
        branch: "published",
        revision: fixture.headRevision,
        credentialHandleId: strictHandle?.handleId ?? "",
        strict: true,
      });
      expect(strictResult).toEqual({ outcome: "published" });
      expect(runGitSpy).not.toHaveBeenCalled();
      expect(confinedCalls).toHaveLength(3);
      const pushCall = confinedCalls[2];
      expect(pushCall?.command).toBe("/usr/bin/sandbox-exec");
      expect(pushCall?.args).toContain("core.hooksPath=/dev/null");
      expect(pushCall?.args).toContain("push.followTags=false");
      expect(pushCall?.args).toContain("--no-follow-tags");
      expect(pushCall?.args).toContain("--no-verify");
      expect(pushCall?.env.OCTANT_CONFINED).toBe("1");
      expect(pushCall?.env.AMBIENT_UNLISTED_TOKEN).toBeUndefined();

      // When Strict confinement cannot prepare a launch, publication fails closed.
      const unavailableHandle = await handles.mint(GIT_HOST_CREDENTIAL_REFERENCE);
      const unavailablePublisher = createShipGitPublisher({
        credentialHandles: handles,
        runGit: runGitSpy,
        confinement: {
          platform: "darwin",
          gitExecutable: "/usr/bin/git",
          confinement: {
            prepare: () => {
              throw new Error("confinement unavailable");
            },
          },
        },
      });
      const refused = await unavailablePublisher({
        checkoutRoot: fixture.repoDir,
        remoteName: "origin",
        branch: "published",
        revision: fixture.headRevision,
        credentialHandleId: unavailableHandle?.handleId ?? "",
        strict: true,
      });
      expect(refused).toEqual({
        outcome: "failed",
        detail: "Strict confinement is unavailable for Git publication on this computer.",
      });
      expect(runGitSpy).not.toHaveBeenCalled();
    } finally {
      fixture.connection.close();
    }
  });
});
