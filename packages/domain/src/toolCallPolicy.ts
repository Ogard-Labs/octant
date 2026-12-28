import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ClosedToolCatalogEntry,
  ExtensionCapability,
  ProviderCapabilitySupport,
  ProviderExecutionPolicy,
  ToolActionAuthority,
  ToolActionCapability,
  ToolApprovalClass,
  ToolNetworkEgressPolicy,
} from "@octant/contracts";
import {
  CODE_DEBUG_TOOL_NAME,
  CODE_LANGUAGE_TOOL_NAME,
  lookupClosedToolCatalogEntry,
  nativeHarnessToolCapabilityId,
  nativeHarnessToolNameForCapability,
} from "@octant/contracts";
import { decideProfileToolConstraint } from "./agentProfilePolicy";
import { resolveGuardrail } from "./guardrailPolicy";
import { authorizePrincipalAction, type PrincipalKind } from "./remoteAccessPolicy";
import { searchQueryRefusalUnderTaint } from "./untrustedContentPolicy";

export type ToolCallPolicyStep =
  | "tool-identity"
  | "profile-constraints"
  | "argument-schema"
  | "mode-policy"
  | "provider-capability"
  | "host-policy"
  | "remote-actor"
  | "thread-elevation";

/**
 * Structured decision receipt suitable for journal audit consumers.
 * Actor kinds stay on the existing EventActor set until the audit taxonomy
 * extends them.
 */
export type ToolCallDecisionReceipt = {
  readonly decision: "allow" | "prompt" | "deny";
  readonly step?: ToolCallPolicyStep;
  readonly reason: string;
  readonly capabilityId: ToolActionCapability["id"];
  readonly capabilityVersion: number;
  readonly mode: ToolActionAuthority["mode"];
  readonly approvalClass?: ToolApprovalClass;
  readonly egressPolicy: ToolNetworkEgressPolicy;
  readonly actorKind: "system" | "local-user";
  readonly recordedAt: string;
};

export type ToolCallPolicyDecision =
  | {
      readonly kind: "allow";
      readonly catalogEntry: ClosedToolCatalogEntry;
      readonly egressPolicy: ToolNetworkEgressPolicy;
      readonly receipt: ToolCallDecisionReceipt;
    }
  | {
      readonly kind: "prompt";
      readonly catalogEntry: ClosedToolCatalogEntry;
      readonly approvalClass: ToolApprovalClass;
      readonly egressPolicy: ToolNetworkEgressPolicy;
      readonly reason: string;
      readonly receipt: ToolCallDecisionReceipt;
    }
  | {
      readonly kind: "deny";
      readonly step: ToolCallPolicyStep;
      readonly reason: string;
      readonly egressPolicy: ToolNetworkEgressPolicy;
      readonly receipt: ToolCallDecisionReceipt;
    };

export type ToolCallPolicyInput = {
  readonly capability: ToolActionCapability;
  readonly extension: ToolActionAuthority["extension"];
  readonly mode: ToolActionAuthority["mode"];
  readonly arguments: unknown;
  readonly providerAppManagedTools: ProviderCapabilitySupport;
  readonly host: {
    readonly computerUseEnabled: boolean;
    readonly prohibitedCapabilityClasses?: ReadonlyArray<ExtensionCapability | "validation">;
  };
  readonly remoteActor?: {
    readonly principalKind: PrincipalKind;
    readonly action: string;
    readonly requestedPrincipalKind?: PrincipalKind;
  };
  readonly thread: {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly approvalSatisfied: boolean;
    /**
     * Untrusted-content provenance hook — thread-lifetime
     * `external-content-ingested` taint.
     * When true, irreversible approval classes require a fresh confirmation
     * even if standing full-access / session grants would otherwise allow.
     */
    readonly externalContentIngested: boolean;
    /**
     * Whether Strict is on for the thread now. Only Strict refuses a tainted
     * thread's search query that looks like it carries data; absent reads as
     * Strict, so a caller that cannot say keeps the refusal.
     */
    readonly strict?: boolean;
    /**
     * Snapshotted profile tool allowlist. Empty or absent means no constraint.
     * Reloading the live profile here would let an edit change a running thread.
     */
    readonly toolConstraints?: ReadonlyArray<string>;
    /** Snapshotted profile name used when a tool is refused by that allowlist. */
    readonly profileDisplayName?: string;
  };
  /** Manifest-declared capabilities for extension/MCP ceiling checks (AC2). */
  readonly declaredCapabilities?: ReadonlyArray<ExtensionCapability>;
  readonly clock?: () => string;
};

/**
 * Pure fail-closed tool-call resolution. Steps run in fixed order; an earlier
 * denial cannot be overridden by later permissive inputs.
 */
export function resolveToolCall(input: ToolCallPolicyInput): ToolCallPolicyDecision {
  const clock = input.clock ?? (() => new Date().toISOString());
  const egressPolicy = resolveNetworkEgressPolicy({
    mode: input.mode,
    executionPolicy: input.thread.executionPolicy,
  });

  const deny = (step: ToolCallPolicyStep, reason: string): ToolCallPolicyDecision => {
    const receipt = receiptOf({
      decision: "deny",
      step,
      reason,
      capability: input.capability,
      mode: input.mode,
      egressPolicy,
      clock,
    });
    return { kind: "deny", step, reason, egressPolicy, receipt };
  };

  // 1. Tool identity (closed catalog + core vs MCP ownership + declared ceiling)
  const catalogEntry = lookupClosedToolCatalogEntry(input.capability);
  if (catalogEntry === undefined) {
    return deny("tool-identity", "unknown-tool");
  }
  if (catalogEntry.owner === "core" && input.extension.kind !== "core") {
    return deny("tool-identity", "mcp-cannot-claim-core");
  }
  if (
    catalogEntry.owner === "extension-namespaced" &&
    input.extension.kind !== "trusted-extension"
  ) {
    return deny("tool-identity", "extension-tool-requires-trusted-extension");
  }
  if (input.extension.kind === "trusted-extension") {
    const requiredClass = requiredCapabilityClassForExtension(catalogEntry, input.arguments);
    const declared = input.declaredCapabilities ?? [];
    if (requiredClass !== undefined && !declared.includes(requiredClass)) {
      return deny("tool-identity", "undeclared-capability-class");
    }
  }

  // 2. Snapshotted profile tool allowlist. Empty means no constraint.
  const profileConstraint = decideProfileToolConstraint({
    toolId: profileToolIdForCapability(String(input.capability.id)),
    toolConstraints: input.thread.toolConstraints ?? [],
    profileDisplayName: input.thread.profileDisplayName ?? "the bound profile",
  });
  if (profileConstraint.status === "refused") {
    return deny("profile-constraints", profileConstraint.reason);
  }

  // 3. Argument schema
  try {
    catalogEntry.decodeArguments(input.arguments);
  } catch {
    return deny("argument-schema", "argument-schema-invalid");
  }

  // 4. Mode policy (§8.1 capability matrix)
  if (!catalogEntry.modes.includes(input.mode)) {
    return deny("mode-policy", "mode-capability-denied");
  }

  // 5. Provider capability
  if (catalogEntry.requiresAppManagedTools && input.providerAppManagedTools !== "supported") {
    return deny("provider-capability", "provider-capability-unsupported");
  }

  // 6. Host policy
  if (catalogEntry.requiredCapabilityClass === "computer-use" && !input.host.computerUseEnabled) {
    return deny("host-policy", "computer-use-disabled");
  }
  if (
    input.host.prohibitedCapabilityClasses?.includes(catalogEntry.requiredCapabilityClass) === true
  ) {
    return deny("host-policy", "host-capability-prohibited");
  }

  // 7. Remote actor
  if (input.remoteActor !== undefined) {
    const principal = authorizePrincipalAction({
      principalKind: input.remoteActor.principalKind,
      action: input.remoteActor.action,
      ...(input.remoteActor.requestedPrincipalKind === undefined
        ? {}
        : { requestedPrincipalKind: input.remoteActor.requestedPrincipalKind }),
    });
    if (principal.kind === "deny") {
      return deny("remote-actor", principal.reason);
    }
  }

  // 8. Thread elevation / approval / taint (untrusted-content taint hook)
  // At Full access in Work or Code outside content is recorded only: the
  // thread keeps its taint for the tool row, the card and the journal, but it
  // neither asks nor blocks, so it does not reach the gates below. Chat never
  // reaches Full access.
  const guardrail = resolveGuardrail({
    access: { executionPolicy: input.thread.executionPolicy },
    capabilities: { providerReview: true, providerSandbox: false },
    mode: input.mode,
  });
  const asksNobody =
    input.mode !== THREAD_ROUTE.text &&
    guardrail.status === "supported" &&
    guardrail.outsideContent === "recorded";
  const outsideContentGates = input.thread.externalContentIngested && !asksNobody;
  // A tainted thread's web search does not ask a person; it reaches only the
  // endpoint the person configured, so under Strict a query that looks like
  // it carries data is refused outright, below Full access. Outside Strict
  // Octant adds no restriction of its own: the query goes and the mark stays
  // (maintainer decision, 2026-11-21).
  if (
    outsideContentGates &&
    input.thread.strict !== false &&
    String(catalogEntry.capabilityId) === nativeHarnessToolCapabilityId("web-search")
  ) {
    const query = searchQueryOf(input.arguments);
    const refusal = query === undefined ? undefined : searchQueryRefusalUnderTaint(query);
    if (refusal !== undefined) {
      return deny("thread-elevation", `${refusal.reason}: ${refusal.detail}`);
    }
  }
  const elevation = resolveThreadElevation({
    entry: catalogEntry,
    executionPolicy: input.thread.executionPolicy,
    asksNobody,
    approvalSatisfied: input.thread.approvalSatisfied,
    externalContentIngested: outsideContentGates,
  });
  if (elevation.kind === "deny") {
    return deny("thread-elevation", elevation.reason);
  }
  if (elevation.kind === "prompt") {
    const receipt = receiptOf({
      decision: "prompt",
      step: "thread-elevation",
      reason: elevation.reason,
      capability: input.capability,
      mode: input.mode,
      approvalClass: catalogEntry.approvalClass,
      egressPolicy,
      clock,
    });
    return {
      kind: "prompt",
      catalogEntry,
      approvalClass: catalogEntry.approvalClass,
      egressPolicy,
      reason: elevation.reason,
      receipt,
    };
  }

  const receipt = receiptOf({
    decision: "allow",
    reason: "authorized",
    capability: input.capability,
    mode: input.mode,
    approvalClass: catalogEntry.approvalClass,
    egressPolicy,
    clock,
  });
  return { kind: "allow", catalogEntry, egressPolicy, receipt };
}

/**
 * The egress a tool call runs under, as the thread's guardrail level decides
 * it (see `resolveGuardrail`). This is the policy choke-point export the
 * Seatbelt builder materializes.
 */
export function resolveNetworkEgressPolicy(input: {
  readonly mode: ToolActionAuthority["mode"];
  readonly executionPolicy: ProviderExecutionPolicy;
}): ToolNetworkEgressPolicy {
  const guardrail = resolveGuardrail({
    access: { executionPolicy: input.executionPolicy },
    // Egress does not depend on what the provider can do for itself.
    capabilities: { providerReview: true, providerSandbox: false },
    mode: input.mode,
  });
  return guardrail.status === "supported" ? guardrail.egress : guardrail.fallback.egress;
}

/**
 * Profile allowlists name the app-managed tools a checkout thread may call
 * (`octant_browser`), not the closed-catalog capability ids those tools
 * authorize through (`browser-automation`). Matching the catalog id denied
 * an allowlisted browser call after the managed-tool gate had already
 * admitted it.
 */
function profileToolIdForCapability(capabilityId: string): string {
  if (capabilityId === "browser-automation") return "octant_browser";
  if (capabilityId === "computer-use") return "octant_computer";
  if (capabilityId === "code-language") return CODE_LANGUAGE_TOOL_NAME;
  if (capabilityId === "code-debug" || capabilityId === "code-debug-evaluate") {
    return CODE_DEBUG_TOOL_NAME;
  }
  return nativeHarnessToolNameForCapability(capabilityId) ?? capabilityId;
}

function searchQueryOf(args: unknown): string | undefined {
  return typeof args === "object" &&
    args !== null &&
    "query" in args &&
    typeof (args as { readonly query?: unknown }).query === "string"
    ? (args as { readonly query: string }).query
    : undefined;
}

function requiredCapabilityClassForExtension(
  entry: ClosedToolCatalogEntry,
  args: unknown,
): ExtensionCapability | undefined {
  if (entry.capabilityId === "mcp-tool") {
    if (
      args !== null &&
      typeof args === "object" &&
      "requiredCapabilityClass" in args &&
      typeof (args as { requiredCapabilityClass?: unknown }).requiredCapabilityClass === "string"
    ) {
      return (args as { requiredCapabilityClass: ExtensionCapability }).requiredCapabilityClass;
    }
    return "mcp";
  }
  if (entry.requiredCapabilityClass === "validation") return undefined;
  return entry.requiredCapabilityClass;
}

/**
 * Plan is read-only: it refuses every class that writes, runs a command, leaves
 * the project, or publishes. Network access is not among them, so a Plan
 * thread's `web-fetch` and `web-search` are allowed (a tainted thread still
 * confirms the fetch afresh). A tool set offers only the tools this lets
 * through, so the model is never invited to call one it will be refused.
 */
export function planRefusesApprovalClass(approvalClass: ToolApprovalClass): boolean {
  return (
    approvalClass === "external-application" ||
    approvalClass === "shell-commands" ||
    approvalClass === "project-file-writes" ||
    approvalClass === "destructive-irreversible" ||
    approvalClass === "credential-secret-access" ||
    approvalClass === "privilege-expansion" ||
    approvalClass === "access-outside-project" ||
    approvalClass === "publish-to-target"
  );
}

/**
 * Step 8 on its own: whether a call the earlier steps admitted runs, asks, or
 * is refused by the thread's posture, approvals and taint.
 */
export function resolveThreadElevation(input: {
  readonly entry: Pick<ClosedToolCatalogEntry, "approvalClass" | "irreversibleUnderTaint">;
  readonly executionPolicy: ProviderExecutionPolicy;
  /** Code at Full access: see `resolveGuardrail`. */
  readonly asksNobody: boolean;
  readonly approvalSatisfied: boolean;
  readonly externalContentIngested: boolean;
}):
  | { readonly kind: "allow" }
  | { readonly kind: "prompt"; readonly reason: string }
  | { readonly kind: "deny"; readonly reason: string } {
  if (input.executionPolicy === "plan" && planRefusesApprovalClass(input.entry.approvalClass)) {
    return { kind: "deny", reason: "plan-mode-denied" };
  }

  // Full access asks nobody, for any class: irreversible actions and
  // publication included. The agent pushes, merges or publishes because the
  // person asked in the thread, and the journal records the call; it is not a
  // prompt. Plan's read-only refusal above still holds as an overlay.
  if (input.asksNobody) {
    return { kind: "allow" };
  }

  // Taint hook: thread-lifetime taint forces fresh confirmation for irreversible classes.
  if (input.externalContentIngested && input.entry.irreversibleUnderTaint) {
    return { kind: "prompt", reason: "taint-requires-fresh-confirmation" };
  }

  if (
    input.executionPolicy === "auto-accept-edits" &&
    !input.approvalSatisfied &&
    input.entry.approvalClass === "project-file-writes"
  ) {
    // The one class this posture decides without asking. Every other class
    // below is decided exactly as it would be under approval-gated.
    return { kind: "allow" };
  }

  // Publication is approved one act at a time, against the exact target and
  // bytes about to leave the machine. A satisfied standing approval is exactly
  // what must not carry it, so this sits above the postures rather than inside
  // them: no prompting posture turns it into an allow. Full access, which
  // asks nobody, returned above.
  if (input.entry.approvalClass === "publish-to-target") {
    return { kind: "prompt", reason: "approval-required" };
  }

  if (
    (input.executionPolicy === "approval-gated" || input.executionPolicy === "auto-accept-edits") &&
    !input.approvalSatisfied
  ) {
    if (
      input.entry.approvalClass === "network-access" ||
      input.entry.approvalClass === "project-file-reads" ||
      input.entry.approvalClass === "thread-local" ||
      input.entry.approvalClass === "child-agent-creation"
    ) {
      // Browser network under approval-gated Code may proceed when the surface
      // already treated the action as not-required; still prompt for external
      // apps. A read inside the root or a write that never leaves the journal
      // has no effect an approval could gate, so asking would only teach the
      // user to click through.
      return { kind: "allow" };
    }
    return { kind: "prompt", reason: "approval-required" };
  }

  return { kind: "allow" };
}

function receiptOf(input: {
  readonly decision: "allow" | "prompt" | "deny";
  readonly step?: ToolCallPolicyStep;
  readonly reason: string;
  readonly capability: ToolActionCapability;
  readonly mode: ToolActionAuthority["mode"];
  readonly approvalClass?: ToolApprovalClass;
  readonly egressPolicy: ToolNetworkEgressPolicy;
  readonly clock: () => string;
}): ToolCallDecisionReceipt {
  return {
    decision: input.decision,
    ...(input.step === undefined ? {} : { step: input.step }),
    reason: input.reason,
    capabilityId: input.capability.id,
    capabilityVersion: input.capability.version,
    mode: input.mode,
    ...(input.approvalClass === undefined ? {} : { approvalClass: input.approvalClass }),
    egressPolicy: input.egressPolicy,
    actorKind: "system",
    recordedAt: input.clock(),
  };
}
