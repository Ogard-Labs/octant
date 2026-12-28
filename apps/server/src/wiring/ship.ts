import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import {
  decodeThreadId,
  decodeProjectId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import {
  GIT_BRANCH_SHIP_TARGET_COMPONENT_ID,
  GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
} from "@octant/plugin-host/first-party-plugins";
import { Effect } from "effect";
import { RepositoryTestProcessPort } from "../checkout/repositoryTestProcessPort";
import { isFirstPartyIntegrationEffective } from "../github/githubIntegrationEffective";
import { makeThreadSecretCredentialBrokerClient } from "../providers/credentialBrokerClient";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { ShipApprovalStore } from "../ship/shipApprovalStore";
import { ShipArtifactObserver } from "../ship/shipArtifactObserver";
import { createShipCheckoutObserver, SHIP_CHECKOUT_PROBE_PATH } from "../ship/shipCheckoutObserver";
import { ShipCredentialHandles } from "../ship/shipCredentialHandles";
import { ShipEventStore } from "../ship/shipEventStore";
import { createShipGitPublisher } from "../ship/shipGitPublisher";
import { createShipRouteHandler } from "../ship/shipRoutes";
import { ShipService } from "../ship/shipService";
import type { AuthorityWiring } from "./authority";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { FoundationsWiring } from "./foundations";
import type { ProvidersWiring } from "./providers";
import type { ServerStart } from "./serverShape";
import type { WorkspaceWiring } from "./workspace";

export type ShipDependenciesWiring = Pick<ServerStart, "options" | "persistence"> &
  Pick<AuthorityWiring, "isPairedDeviceScope" | "onWindowRevoked" | "windowAuthorityStore"> &
  Pick<FoundationsWiring, "readWindowReach" | "resolveThreadStrict"> &
  Pick<WorkspaceWiring, "gitObservationPort"> &
  Pick<ProvidersWiring, "extensionApiService"> &
  Pick<CheckoutThreadWiring, "roots"> &
  Pick<CheckoutRuntimeWiring, "codeOperationRuntime" | "repositoryTestProcessPort">;

/**
 * Wires end-to-end user-owned `git-branch` delivery: durable journaled targets
 * and receipts, live checkout cleanliness and review verification, host-watched
 * build artifact digest measurement, short-lived single-use window-bound
 * approvals, bounded credential handles, and direct non-shell `git push`.
 */
export function wireShip(deps: ShipDependenciesWiring) {
  const {
    readWindowReach,
    codeOperationRuntime,
    extensionApiService,
    gitObservationPort,
    isPairedDeviceScope,
    onWindowRevoked,
    options,
    persistence,
    repositoryTestProcessPort,
    resolveThreadStrict,
    roots,
    windowAuthorityStore,
  } = deps;

  return Effect.gen(function* () {
    const nowTimestamp = (): UtcTimestamp => new Date().toISOString() as UtcTimestamp;

    const shipStore = new ShipEventStore({
      journal: persistence.journal,
      uuid: randomUUID,
      clock: nowTimestamp,
      actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    });

    const shipApprovals = new ShipApprovalStore({
      uuid: randomUUID,
      now: Date.now,
    });
    onWindowRevoked((windowId) => shipApprovals.revokeWindow(windowId));

    const secretBroker =
      options.credentialBrokerUrl === undefined || options.credentialBrokerToken === undefined
        ? undefined
        : makeThreadSecretCredentialBrokerClient({
            url: options.credentialBrokerUrl,
            token: options.credentialBrokerToken,
          });
    const credentialHandles = new ShipCredentialHandles({
      uuid: randomUUID,
      now: Date.now,
      ...(secretBroker === undefined ? {} : { broker: secretBroker }),
    });

    const buildProcessPort = repositoryTestProcessPort ?? new RepositoryTestProcessPort();
    const artifactObserver = new ShipArtifactObserver({
      executeBuild: (input, signal) => buildProcessPort.execute(input, signal),
      observeHeadAndClean: async (checkoutRoot) => {
        const observed = await gitObservationPort.observe(checkoutRoot);
        if (observed.status !== "ready" || observed.head.kind !== "branch") return undefined;
        return {
          headRevision: observed.head.oid,
          clean: observed.statusEntries.length === 0,
        };
      },
      uuid: randomUUID,
      clock: nowTimestamp,
    });

    const stopWatchingTestRuns = codeOperationRuntime?.onRepositoryTestPassed?.(async (run) => {
      const directories = shipStore
        .listTargets()
        .map((target) => target.destination.artifactDirectory);
      if (directories.length === 0) return;
      await artifactObserver.recordCompletedRun({
        checkoutRoot: run.checkoutRoot,
        revision: run.revision,
        runId: run.runId,
        artifactDirectories: directories,
      });
    });
    if (stopWatchingTestRuns !== undefined) {
      yield* Effect.addFinalizer(() => Effect.sync(stopWatchingTestRuns));
    }

    const checkoutObserver = createShipCheckoutObserver({
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readCodeCheckout: (checkoutId) => persistence.readCodeCheckout(checkoutId),
      resolveCheckoutRoot: async ({ windowId, thread, checkout }) => {
        if (windowId === undefined) return undefined;
        const resolved = await roots.resolve(windowId, thread, checkout, SHIP_CHECKOUT_PROBE_PATH);
        return resolved?.rootPath;
      },
      gitObservationPort,
      journal: persistence.journal,
    });

    const publish = createShipGitPublisher({ credentialHandles });

    const isTargetPluginEnabled = (extensionId: string): boolean => {
      const snapshot = extensionApiService.snapshot();
      const pkg = snapshot.packages.find(
        (candidate) => String(candidate.extensionId) === extensionId,
      );
      if (pkg !== undefined) {
        return (
          pkg.activation.installed &&
          pkg.activation.trusted &&
          pkg.activation.pluginDesired &&
          pkg.components.some(
            (entry) =>
              entry.component.kind === "ship-target" && entry.effectiveState.kind === "effective",
          )
        );
      }
      if (extensionId === GIT_BRANCH_SHIP_TARGET_EXTENSION_ID) {
        return isFirstPartyIntegrationEffective(snapshot, GIT_BRANCH_SHIP_TARGET_COMPONENT_ID, {
          missingRow: "effective",
        });
      }
      return false;
    };

    const shipService = new ShipService({
      listTargets: () => shipStore.listTargets(),
      listReceipts: (targetId) => shipStore.listReceipts(targetId),
      writeTarget: (target) => shipStore.writeTarget(target),
      checkout: checkoutObserver,
      observedArtifact: ({ checkoutRoot, revision, artifactDirectory }) =>
        artifactObserver.verifyObserved({ checkoutRoot, revision, artifactDirectory }),
      observeBuild: async ({ target, threadId, checkout }) => {
        const outcome = await artifactObserver.observeBuild({
          checkoutRoot: checkout.checkoutRoot,
          expectedRevision: checkout.headRevision,
          artifactDirectory: target.destination.artifactDirectory,
          executionPolicy: checkout.executionPolicy,
          strict: resolveThreadStrict(threadId),
        });
        if (outcome.status === "failed") {
          return {
            kind: "ship-refused",
            reason: outcome.reason,
            message: outcome.message,
          };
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
      issueApproval: (input) => shipApprovals.issue(input),
      isTargetPluginEnabled,
      defaultExtensionId: GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
      credentialHandle: (reference) => credentialHandles.mint(reference),
      resolveStrict: resolveThreadStrict,
      publish,
      approval: (approvalId, context) =>
        shipApprovals.consume({
          approvalId,
          ...(context?.windowId === undefined ? {} : { windowId: context.windowId }),
          ...(context?.threadId === undefined ? {} : { threadId: context.threadId }),
        }),
      journal: shipStore,
      uuid: randomUUID,
      clock: nowTimestamp,
    });

    const authorizeProject = ({
      projectId,
      windowId,
    }: {
      readonly projectId: string;
      readonly windowId: WindowId;
    }): boolean => {
      const workspace = readWindowReach(windowId);
      if (workspace === undefined) return false;
      try {
        return windowAdmitsProject(workspace, THREAD_ROUTE.checkout, decodeProjectId(projectId));
      } catch {
        return false;
      }
    };

    const authorizeThread = ({
      threadId,
      windowId,
    }: {
      readonly threadId: string;
      readonly windowId: WindowId;
    }): boolean => {
      let thread;
      try {
        thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
      } catch {
        return false;
      }
      if (thread === undefined || thread.lifecycle !== "active") return false;
      return authorizeProject({ projectId: String(thread.projectId), windowId });
    };

    const shipRoutes = createShipRouteHandler({
      service: shipService,
      windowAuthorityStore,
      authorizeThread,
      authorizeProject,
      isLocalWindow: (windowId) => !isPairedDeviceScope(windowId),
    });

    return {
      shipRoutes,
      shipService,
    };
  });
}

export type ShipWiring = Effect.Success<ReturnType<typeof wireShip>>;
