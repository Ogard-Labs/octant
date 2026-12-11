import {
  decodeShipApprovalGrant,
  decodeShipApprovalRequest,
  decodeShipApprovalResult,
  decodeShipBuildRequest,
  decodeShipBuildResult,
  decodeShipCommand,
  decodeShipPlan,
  decodeShipReceipt,
  decodeShipResult,
  decodeShipTarget,
  SHIP_EVENT_NAMES,
  type ShipApprovalRequest,
  type ShipApprovalResult,
  type ShipBuildRequest,
  type ShipBuildResult,
  type ShipCommand,
  type ShipReceipt,
  type ShipRefusalReason,
  type ShipResult,
  type ShipTarget,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { decideShip, shipRefusalText, type ShipApproval } from "@octant/domain";
import { GIT_BRANCH_SHIP_TARGET_EXTENSION_ID } from "@octant/plugin-host/first-party-plugins";
import type { IssuedShipApproval } from "./shipApprovalStore";

/**
 * Putting a build somewhere the person owns.
 *
 * The service holds no policy and no secret. It gathers what the host can
 * observe — the checkout, the reviewed revision, the build this host watched
 * being made, whether a credential is bound — asks the domain whether this
 * exact publication may happen, and either does it or records why it did not.
 *
 * Bytes go from this machine to the user's target. There is nothing in
 * between, by construction: the only thing this service can do is ask the
 * host's own Git port to push to a remote the checkout already has.
 */

export interface ShipCheckoutFacts {
  readonly checkoutRoot: string;
  readonly clean: boolean;
  readonly headRevision: string;
  /** The revision a review actually covered, when one did. */
  readonly reviewedRevision: string | undefined;
  readonly executionPolicy: "plan" | "approval-gated" | "auto-accept-edits" | "full-access";
  readonly projectId?: string;
  readonly remotes?: ReadonlyArray<string>;
}

export interface ShipArtifact {
  /** The digest measured on disk right now. */
  readonly digest: string;
  /**
   * The digest measured when the host-watched build finished.
   * Absent when equal to `digest`.
   */
  readonly observedDigest?: string | undefined;
  readonly producedByRunId: string;
}

export interface ShipExecutionContext {
  readonly windowId?: WindowId;
}

export interface ShipDependencies {
  readonly listTargets: () => ReadonlyArray<ShipTarget>;
  readonly listReceipts?: (targetId?: string) => ReadonlyArray<ShipReceipt>;
  readonly writeTarget: (target: ShipTarget) => void;
  readonly checkout: (
    threadId: string,
    windowId?: WindowId,
  ) => ShipCheckoutFacts | undefined | Promise<ShipCheckoutFacts | undefined>;
  /**
   * The build this host watched being produced for that directory, measured by
   * the host rather than asserted by a caller.
   */
  readonly observedArtifact: (input: {
    readonly threadId: string;
    readonly checkoutRoot: string;
    readonly revision: string;
    readonly artifactDirectory: string;
  }) => Promise<ShipArtifact | undefined>;
  /** Runs a host-watched build for the checkout and hashes its artifact directory. */
  readonly observeBuild?: (input: {
    readonly target: ShipTarget;
    readonly threadId: string;
    readonly checkout: ShipCheckoutFacts;
  }) => Promise<ShipBuildResult>;
  /**
   * Issues a short-lived, single-use, window-bound approval for one exact
   * `ShipPlan` confirmed by a person in a local window.
   */
  readonly issueApproval?: (input: {
    readonly windowId: WindowId;
    readonly threadId: string;
    readonly targetId: string;
    readonly revision: string;
    readonly artifactDigest: string;
  }) => IssuedShipApproval;
  /** Whether the plugin that owns `extensionId` is installed, trusted, and enabled. */
  readonly isTargetPluginEnabled?: (extensionId: string) => boolean;
  /** Default extension id for newly registered `git-branch` targets. */
  readonly defaultExtensionId?: string;
  /**
   * Resolve a bounded, purpose-scoped handle for a credential reference.
   *
   * The handle is what reaches the push; nothing here ever holds the value, and
   * a target with no reference resolves to nothing rather than to a default.
   */
  readonly credentialHandle: (
    reference: string,
  ) => Promise<{ readonly handleId: string } | undefined>;
  /**
   * Put the reviewed revision on the named remote branch. Never a relay.
   *
   * Bytes go from this machine to the user's own remote. There is nothing in
   * between and no Octant-hosted alternative to fall back to.
   */
  readonly publish: (input: {
    readonly checkoutRoot: string;
    readonly remoteName: string;
    readonly branch: string;
    readonly revision: string;
    readonly credentialHandleId: string;
    readonly strict?: boolean;
  }) => Promise<
    { readonly outcome: "published" } | { readonly outcome: "failed"; readonly detail: string }
  >;
  /** Resolves whether Strict confinement is active for the shipping thread. */
  readonly resolveStrict?: (threadId: string) => boolean;
  /**
   * An approval a person gave for exactly this act, if they did.
   * Real hosts consume the approval atomically on lookup.
   */
  readonly approval: (
    approvalId: string,
    context?: { readonly windowId?: WindowId; readonly threadId?: string },
  ) =>
    | {
        readonly targetId: string;
        readonly revision: string;
        readonly artifactDigest: string;
      }
    | undefined;
  readonly journal: {
    readonly append: (input: {
      readonly aggregateId: string;
      readonly eventName: string;
      readonly payload: unknown;
    }) => void;
  };
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
}

export class ShipService {
  readonly #dependencies: ShipDependencies;

  constructor(dependencies: ShipDependencies) {
    this.#dependencies = dependencies;
  }

  targets(): ReadonlyArray<ShipTarget> {
    return this.#dependencies.listTargets();
  }

  receipts(targetId?: string): ReadonlyArray<ShipReceipt> {
    return this.#dependencies.listReceipts?.(targetId) ?? [];
  }

  async execute(input: unknown, context?: ShipExecutionContext): Promise<ShipResult> {
    let command: ShipCommand;
    try {
      command = decodeShipCommand(input);
    } catch {
      return this.#refused("target-not-found", "That is not a ship command this host serves.");
    }

    if (command.kind === "register-ship-target") {
      return this.#register(command, context);
    }

    const target = this.#dependencies
      .listTargets()
      .find((candidate) => String(candidate.id) === String(command.targetId));
    if (target === undefined) {
      return this.#refused("target-not-found", "That target is not installed on this host.");
    }

    switch (command.kind) {
      case "enable-ship-target":
      case "bind-ship-credential": {
        if (target.version !== command.expectedVersion) {
          return this.#refused("target-not-found", "The target changed since you read it.");
        }
        if (
          command.kind === "enable-ship-target" &&
          command.enabled &&
          !this.#pluginEnabled(target.extensionId)
        ) {
          return this.#refused(
            "target-not-enabled",
            "The delivery plugin for that target is disabled on this host.",
          );
        }
        const next = decodeShipTarget({
          ...target,
          ...(command.kind === "enable-ship-target"
            ? { enabled: command.enabled }
            : { credentialReference: command.credentialReference }),
          version: target.version + 1,
          updatedAt: this.#dependencies.clock(),
        });
        this.#dependencies.writeTarget(next);
        this.#dependencies.journal.append({
          aggregateId: String(next.id),
          eventName: SHIP_EVENT_NAMES.targetChanged,
          payload: { target: next },
        });
        return decodeShipResult({ kind: "ship-targets", targets: [next] });
      }
      case "plan-ship":
        return this.#plan(target, command.threadId, context);
      case "ship":
        return this.#ship(target, command, context);
    }
  }

  async observeBuild(input: unknown, context?: ShipExecutionContext): Promise<ShipBuildResult> {
    let request: ShipBuildRequest;
    try {
      request = decodeShipBuildRequest(input);
    } catch {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "target-not-found",
        message: "That is not a valid build observation request.",
      });
    }

    const target = this.#dependencies
      .listTargets()
      .find((candidate) => String(candidate.id) === String(request.targetId));
    if (target === undefined) {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "target-not-found",
        message: "That target is not installed on this host.",
      });
    }
    if (!target.enabled || !this.#pluginEnabled(target.extensionId)) {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "target-not-enabled",
        message: shipRefusalText("target-not-enabled"),
      });
    }

    const checkout = await this.#dependencies.checkout(request.threadId, context?.windowId);
    if (checkout === undefined) {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "target-not-found",
        message: "That thread has no checkout to build from.",
      });
    }
    if (!this.#matchesProject(target, checkout)) {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "target-not-found",
        message: "That target belongs to a different Project.",
      });
    }
    if (checkout.executionPolicy === "plan") {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "plan-mode",
        message: shipRefusalText("plan-mode"),
      });
    }
    if (!checkout.clean) {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "checkout-dirty",
        message: shipRefusalText("checkout-dirty"),
      });
    }
    if (this.#dependencies.observeBuild === undefined) {
      return decodeShipBuildResult({
        kind: "ship-refused",
        reason: "artifact-unobserved",
        message: "This host cannot run a watched build for that destination.",
      });
    }

    return decodeShipBuildResult(
      await this.#dependencies.observeBuild({
        target,
        threadId: request.threadId,
        checkout,
      }),
    );
  }

  /**
   * Issues a short-lived, single-use, window-bound per-act approval only after
   * verifying that the live `ShipPlan` matches the exact target, revision, and
   * observed build digest the person is confirming.
   */
  async approve(
    input: unknown,
    context: { readonly windowId: WindowId },
  ): Promise<ShipApprovalResult> {
    let request: ShipApprovalRequest;
    try {
      request = decodeShipApprovalRequest(input);
    } catch {
      return decodeShipApprovalResult({
        kind: "ship-refused",
        reason: "approval-required",
        message: "That is not a valid delivery approval request.",
      });
    }
    if (this.#dependencies.issueApproval === undefined) {
      return decodeShipApprovalResult({
        kind: "ship-refused",
        reason: "approval-required",
        message: "This host cannot issue per-act delivery approvals.",
      });
    }

    const planned = await this.execute(
      { kind: "plan-ship", targetId: request.targetId, threadId: request.threadId },
      { windowId: context.windowId },
    );
    if (planned.kind === "ship-refused") {
      return decodeShipApprovalResult(planned);
    }
    if (planned.kind !== "ship-plan") {
      return decodeShipApprovalResult({
        kind: "ship-refused",
        reason: "approval-required",
        message: shipRefusalText("approval-required"),
      });
    }
    if (planned.plan.revision !== request.revision) {
      return decodeShipApprovalResult({
        kind: "ship-refused",
        reason: "approval-not-per-act",
        message: "The checkout revision changed since you reviewed the delivery plan.",
      });
    }
    if (planned.plan.artifactDigest !== request.artifactDigest) {
      return decodeShipApprovalResult({
        kind: "ship-refused",
        reason: "artifact-digest-mismatch",
        message: shipRefusalText("artifact-digest-mismatch"),
      });
    }

    const approval = decodeShipApprovalGrant(
      this.#dependencies.issueApproval({
        windowId: context.windowId,
        threadId: request.threadId,
        targetId: String(request.targetId),
        revision: planned.plan.revision,
        artifactDigest: planned.plan.artifactDigest,
      }),
    );
    return decodeShipApprovalResult({ kind: "ship-approved", approval });
  }

  async #register(
    command: Extract<ShipCommand, { readonly kind: "register-ship-target" }>,
    context?: ShipExecutionContext,
  ): Promise<ShipResult> {
    const extensionId =
      command.extensionId ??
      this.#dependencies.defaultExtensionId ??
      GIT_BRANCH_SHIP_TARGET_EXTENSION_ID;
    if (!this.#pluginEnabled(extensionId)) {
      return this.#refused(
        "target-not-enabled",
        "The delivery plugin for that target is disabled on this host.",
      );
    }

    const checkout = await this.#dependencies.checkout(command.threadId, context?.windowId);
    if (checkout === undefined) {
      return this.#refused(
        "target-not-found",
        "That thread has no branch checkout to configure a target for.",
      );
    }
    if (
      checkout.remotes !== undefined &&
      !checkout.remotes.includes(command.destination.remoteName)
    ) {
      return this.#refused(
        "remote-unavailable",
        `Git remote "${command.destination.remoteName}" is not configured on this checkout.`,
      );
    }

    // Installation/registration and enablement stay separate decisions: a newly
    // registered target always starts disabled until explicitly enabled.
    const created = decodeShipTarget({
      id: this.#dependencies.uuid(),
      extensionId,
      ...(checkout.projectId === undefined ? {} : { projectId: checkout.projectId }),
      displayName: command.displayName,
      destination: command.destination,
      enabled: false,
      ...(command.credentialReference === undefined
        ? {}
        : { credentialReference: command.credentialReference }),
      version: 1,
      updatedAt: this.#dependencies.clock(),
    });
    this.#dependencies.writeTarget(created);
    this.#dependencies.journal.append({
      aggregateId: String(created.id),
      eventName: SHIP_EVENT_NAMES.targetChanged,
      payload: { target: created },
    });
    return decodeShipResult({ kind: "ship-targets", targets: [created] });
  }

  /**
   * Say what is about to be published before asking about it.
   *
   * A person approving a publication needs the target, the revision, and the
   * build named in front of them; approving "a deploy" is approving nothing in
   * particular.
   */
  async #plan(
    target: ShipTarget,
    threadId: string,
    context?: ShipExecutionContext,
  ): Promise<ShipResult> {
    const checkout = await this.#dependencies.checkout(threadId, context?.windowId);
    if (checkout === undefined) {
      return this.#refused("target-not-found", "That thread has no checkout to publish from.");
    }
    if (!this.#matchesProject(target, checkout)) {
      return this.#refused("target-not-found", "That target belongs to a different Project.");
    }
    const artifact = await this.#dependencies.observedArtifact({
      threadId,
      checkoutRoot: checkout.checkoutRoot,
      revision: checkout.headRevision,
      artifactDirectory: target.destination.artifactDirectory,
    });
    const decision = decideShip(
      this.#facts(target, checkout, artifact, undefined, { kind: "none" }),
    );
    // Everything except the missing approval is a reason there is nothing to
    // approve. Only "approval-required" means the plan is worth showing.
    if (decision.decision === "refuse" && decision.reason !== "approval-required") {
      return this.#refused(decision.reason, shipRefusalText(decision.reason));
    }
    if (
      checkout.remotes !== undefined &&
      !checkout.remotes.includes(target.destination.remoteName)
    ) {
      return this.#refused(
        "remote-unavailable",
        `Git remote "${target.destination.remoteName}" is not configured on this checkout.`,
      );
    }
    if (artifact === undefined) {
      return this.#refused("artifact-unobserved", shipRefusalText("artifact-unobserved"));
    }
    return decodeShipResult({
      kind: "ship-plan",
      plan: decodeShipPlan({
        targetId: target.id,
        targetName: target.displayName,
        destination: target.destination,
        revision: checkout.headRevision,
        artifactDigest: artifact.digest,
        producedByRunId: artifact.producedByRunId,
      }),
    });
  }

  async #ship(
    target: ShipTarget,
    command: Extract<ShipCommand, { readonly kind: "ship" }>,
    context?: ShipExecutionContext,
  ): Promise<ShipResult> {
    const checkout = await this.#dependencies.checkout(command.threadId, context?.windowId);
    if (checkout === undefined) {
      return this.#refused("target-not-found", "That thread has no checkout to publish from.");
    }
    if (!this.#matchesProject(target, checkout)) {
      return this.#refused("target-not-found", "That target belongs to a different Project.");
    }
    const artifact = await this.#dependencies.observedArtifact({
      threadId: command.threadId,
      checkoutRoot: checkout.checkoutRoot,
      revision: checkout.headRevision,
      artifactDirectory: target.destination.artifactDirectory,
    });
    const granted = this.#dependencies.approval(command.approvalId, {
      ...(context?.windowId === undefined ? {} : { windowId: context.windowId }),
      threadId: command.threadId,
    });
    const approval: ShipApproval =
      granted === undefined
        ? { kind: "none" }
        : {
            kind: "per-act",
            targetId: granted.targetId,
            revision: granted.revision,
            artifactDigest: granted.artifactDigest,
          };

    const decision = decideShip(
      this.#facts(target, checkout, artifact, command.artifactDigest, approval),
    );
    if (decision.decision === "refuse") {
      return this.#receipt(target, checkout.headRevision, artifact?.digest, {
        outcome: "refused",
        reason: decision.reason,
        detail: shipRefusalText(decision.reason),
      });
    }
    if (command.revision !== checkout.headRevision) {
      return this.#receipt(target, checkout.headRevision, artifact?.digest, {
        outcome: "refused",
        reason: "approval-not-per-act",
        detail: shipRefusalText("approval-not-per-act"),
      });
    }
    if (
      checkout.remotes !== undefined &&
      !checkout.remotes.includes(target.destination.remoteName)
    ) {
      return this.#receipt(target, checkout.headRevision, artifact?.digest, {
        outcome: "refused",
        reason: "remote-unavailable",
        detail: `Git remote "${target.destination.remoteName}" is not configured on this checkout.`,
      });
    }

    // Resolved at the moment of use and never held: the reference is what the
    // target stores, and only the host ever sees anything more than that.
    const handle =
      target.credentialReference === undefined
        ? undefined
        : await this.#dependencies.credentialHandle(target.credentialReference);
    if (handle === undefined) {
      return this.#receipt(target, checkout.headRevision, artifact?.digest, {
        outcome: "refused",
        reason: "credential-unbound",
        detail: shipRefusalText("credential-unbound"),
      });
    }

    const strict = this.#dependencies.resolveStrict?.(command.threadId) === true;
    const published = await this.#dependencies
      .publish({
        checkoutRoot: checkout.checkoutRoot,
        remoteName: target.destination.remoteName,
        branch: target.destination.branch,
        revision: checkout.headRevision,
        credentialHandleId: handle.handleId,
        strict,
      })
      .catch(() => ({ outcome: "failed" as const, detail: "The publication could not be made." }));

    return published.outcome === "published"
      ? this.#receipt(target, checkout.headRevision, artifact?.digest, {
          outcome: "published",
          approvalId: command.approvalId,
        })
      : this.#receipt(target, checkout.headRevision, artifact?.digest, {
          outcome: "failed",
          reason: "publish-failed",
          detail: published.detail,
        });
  }

  #pluginEnabled(extensionId: string): boolean {
    return this.#dependencies.isTargetPluginEnabled?.(extensionId) ?? true;
  }

  #matchesProject(target: ShipTarget, checkout: ShipCheckoutFacts): boolean {
    return (
      target.projectId === undefined ||
      checkout.projectId === undefined ||
      String(target.projectId) === String(checkout.projectId)
    );
  }

  #facts(
    target: ShipTarget,
    checkout: ShipCheckoutFacts,
    artifact: ShipArtifact | undefined,
    claimedDigest: string | undefined,
    approval: ShipApproval,
  ) {
    const observedDigest =
      artifact === undefined ? undefined : (artifact.observedDigest ?? artifact.digest);
    // If the live directory digest on disk diverged from what the host measured
    // when the build finished, report that mismatch directly; otherwise compare
    // what the caller asked to ship (when shipping) against the observed digest.
    const effectiveDigest =
      artifact === undefined
        ? (claimedDigest ?? "")
        : artifact.digest !== observedDigest
          ? artifact.digest
          : (claimedDigest ?? artifact.digest);
    return {
      targetId: String(target.id),
      targetEnabled: target.enabled && this.#pluginEnabled(target.extensionId),
      credentialBound: target.credentialReference !== undefined,
      executionPolicy: checkout.executionPolicy,
      checkoutClean: checkout.clean,
      headRevision: checkout.headRevision,
      reviewedRevision: checkout.reviewedRevision,
      artifact: {
        digest: effectiveDigest,
        observedDigest,
        producedByRunId: artifact?.producedByRunId,
      },
      approval,
    };
  }

  /**
   * Every outcome is journaled, including the refusals.
   *
   * What was published, to where, at which revision, and on whose decision has
   * to be answerable afterwards rather than reconstructed from a transcript —
   * and a refusal is just as much a part of that record.
   */
  #receipt(
    target: ShipTarget,
    revision: string,
    artifactDigest: string | undefined,
    outcome:
      | { readonly outcome: "published"; readonly approvalId: string }
      | {
          readonly outcome: "refused" | "failed";
          readonly reason: ShipRefusalReason;
          readonly detail: string;
        },
  ): ShipResult {
    const receipt = decodeShipReceipt({
      receiptId: this.#dependencies.uuid(),
      targetId: target.id,
      destination: target.destination,
      revision,
      // A refused ship still names the bytes it was about, and a zero digest
      // where none was observed says exactly that rather than inventing one.
      artifactDigest: artifactDigest ?? `sha256:${"0".repeat(64)}`,
      ...(outcome.outcome === "published"
        ? { outcome: "published" as const, approvalId: outcome.approvalId }
        : { outcome: outcome.outcome, reason: outcome.reason, detail: outcome.detail }),
      observedAt: this.#dependencies.clock(),
    });
    this.#dependencies.journal.append({
      aggregateId: String(target.id),
      eventName: SHIP_EVENT_NAMES.shipped,
      payload: { receipt },
    });
    return decodeShipResult({ kind: "ship-receipt", receipt });
  }

  #refused(reason: ShipRefusalReason, message: string): ShipResult {
    return decodeShipResult({ kind: "ship-refused", reason, message });
  }
}
