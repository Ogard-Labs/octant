import {
  activeSandboxPolicy,
  recordSandboxDenial,
  recordSandboxNetworkDenial,
} from "./process/sandboxRuntimePolicy";
import { lookupClosedToolCatalogEntry } from "@octant/contracts";
import type {
  ExtensionCapability,
  ProviderCapabilitySupport,
  ProviderExecutionPolicy,
  ToolActionAuthority,
  ToolActionRequest,
  ToolNetworkEgressPolicy,
} from "@octant/contracts";
import {
  authorizeToolAction,
  clampTurnAccessPosture,
  resolveNetworkEgressPolicy,
  resolveToolCall,
  type ToolCallDecisionReceipt,
  type ToolCallPolicyDecision,
  type ToolCallPolicyStep,
} from "@octant/domain";

export type ToolCallLiveFacts = {
  readonly providerAppManagedTools: ProviderCapabilitySupport;
  readonly host: {
    readonly computerUseEnabled: boolean;
    readonly prohibitedCapabilityClasses?: ReadonlyArray<ExtensionCapability | "validation">;
  };
  readonly remoteActor?: {
    readonly principalKind: "local-window" | "remote-device";
    readonly action: string;
    readonly requestedPrincipalKind?: "local-window" | "remote-device";
  };
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly approvalSatisfied: boolean;
  /**
   * Thread-lifetime taint rebuilt from `thread.external-content-ingested@1`.
   */
  readonly externalContentIngested: boolean;
  /** Whether Strict is on for the thread now; absent reads as Strict. */
  readonly strict?: boolean;
  /**
   * Snapshotted profile tool allowlist from the live checkout thread. Empty or
   * absent means no constraint.
   */
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
  readonly declaredCapabilities?: ReadonlyArray<ExtensionCapability>;
};

export type ToolCallAuthorityAuthorizeInput = {
  readonly threadId: string;
  readonly request: ToolActionRequest;
  readonly arguments: unknown;
  /**
   * The access posture the calling turn holds right now, when it may differ
   * from the thread's stored one (a single turn narrowed to Plan). It can only
   * narrow: the decision uses the narrower of the two, so a turn never gains
   * what the thread does not hold and a narrowing is honoured the moment it
   * happens, including for a call composed before it.
   */
  readonly turnExecutionPolicy?: ProviderExecutionPolicy;
};

export type ToolCallAuthorityDecision =
  | {
      readonly kind: "allow";
      readonly granted: ToolActionAuthority;
      readonly egressPolicy: ToolNetworkEgressPolicy;
      readonly receipt: ToolCallDecisionReceipt;
      readonly policy: Extract<ToolCallPolicyDecision, { kind: "allow" }>;
    }
  | {
      readonly kind: "prompt";
      readonly granted: ToolActionAuthority;
      readonly egressPolicy: ToolNetworkEgressPolicy;
      readonly reason: string;
      readonly receipt: ToolCallDecisionReceipt;
      readonly policy: Extract<ToolCallPolicyDecision, { kind: "prompt" }>;
    }
  | {
      readonly kind: "deny";
      readonly step?: ToolCallPolicyStep | "granted-authority" | "authority-match";
      readonly reason: string;
      readonly egressPolicy: ToolNetworkEgressPolicy;
      readonly receipt: ToolCallDecisionReceipt;
    };

export type ToolCallAuthorityServiceOptions = {
  readonly resolveGrantedAuthority: (
    threadId: string,
    mode: ToolActionAuthority["mode"],
  ) => ToolActionAuthority | undefined;
  readonly resolveLiveFacts: (input: {
    readonly threadId: string;
    readonly mode: ToolActionAuthority["mode"];
    readonly request: ToolActionRequest;
  }) => ToolCallLiveFacts;
  readonly onReceipt?: (receipt: ToolCallDecisionReceipt) => void;
  readonly clock?: () => string;
};

function narrowedToTurn(
  live: ToolCallLiveFacts,
  turn: ProviderExecutionPolicy | undefined,
): ToolCallLiveFacts {
  const executionPolicy = clampTurnAccessPosture({
    ...(turn === undefined ? {} : { requested: turn }),
    thread: live.executionPolicy,
  });
  if (executionPolicy === live.executionPolicy) return live;
  // Full-access is the only posture that answers an approval by itself, so a
  // narrower posture cannot keep an approval the wider one satisfied.
  return {
    ...live,
    executionPolicy,
    approvalSatisfied: live.approvalSatisfied && executionPolicy === "full-access",
  };
}

/**
 * Single server choke point for tool calls: compute granted `ToolActionAuthority`
 * from live thread state, run domain `resolveToolCall`, and emit a decision
 * receipt before any tool port may execute.
 */
export class ToolCallAuthorityService {
  readonly #resolveGrantedAuthority: ToolCallAuthorityServiceOptions["resolveGrantedAuthority"];
  readonly #resolveLiveFacts: ToolCallAuthorityServiceOptions["resolveLiveFacts"];
  readonly #onReceipt: ((receipt: ToolCallDecisionReceipt) => void) | undefined;
  readonly #clock: () => string;

  constructor(options: ToolCallAuthorityServiceOptions) {
    this.#resolveGrantedAuthority = options.resolveGrantedAuthority;
    this.#resolveLiveFacts = options.resolveLiveFacts;
    this.#onReceipt = options.onReceipt;
    this.#clock = options.clock ?? (() => new Date().toISOString());
  }

  authorize(input: ToolCallAuthorityAuthorizeInput): ToolCallAuthorityDecision {
    const mode = input.request.authority.mode;
    const live = narrowedToTurn(
      this.#resolveLiveFacts({
        threadId: input.threadId,
        mode,
        request: input.request,
      }),
      input.turnExecutionPolicy,
    );

    const granted = this.#resolveGrantedAuthority(input.threadId, mode);
    if (granted === undefined) {
      return this.#deny({
        step: "granted-authority",
        reason: "granted-authority-missing",
        capability: input.request.capability,
        mode,
        executionPolicy: live.executionPolicy,
      });
    }

    const sandbox = activeSandboxPolicy(input.threadId);
    if (sandbox !== undefined) {
      const entry = lookupClosedToolCatalogEntry(input.request.capability);
      const unsupportedClass =
        entry !== undefined &&
        ["mcp", "computer-use", "external-application", "hooks", "apple-development"].includes(
          entry.requiredCapabilityClass,
        );
      const networkDenied =
        sandbox.policy.network === "deny" &&
        (sandbox.policy.approvedDestinations?.length ?? 0) === 0 &&
        (sandbox.policy.localServices?.length ?? 0) === 0 &&
        entry?.requiredCapabilityClass === "network";
      if (
        networkDenied &&
        entry?.name === "web-fetch" &&
        typeof input.arguments === "object" &&
        input.arguments !== null &&
        "url" in input.arguments &&
        typeof input.arguments.url === "string"
      ) {
        try {
          const url = new URL(input.arguments.url);
          recordSandboxNetworkDenial(
            input.threadId,
            url.hostname,
            url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port),
          );
        } catch {
          /* Malformed URLs never become exceptions. */
        }
        return this.#deny({
          step: "host-policy",
          reason: "network.deny",
          capability: input.request.capability,
          mode,
          executionPolicy: live.executionPolicy,
        });
      }
      if (input.request.authority.extension.kind !== "core" || unsupportedClass || networkDenied) {
        const ruleId = networkDenied ? "network.deny" : "executionRoute.unsupported";
        recordSandboxDenial({
          threadId: input.threadId,
          projectId: sandbox.context.projectId,
          code: networkDenied ? "sandbox-network-denied" : "sandbox-host-service-denied",
          ruleId,
          operation: networkDenied ? "network" : "host-service",
          resource: String(input.request.capability.id),
          message: networkDenied
            ? "Network access is blocked by this sandbox."
            : "This host tool cannot carry the selected sandbox policy and was not started.",
          remedy:
            "Use a confined shell or a supported provider-native tool, or review the sandbox restrictions.",
          grantable: false,
        });
        return this.#deny({
          step: "host-policy",
          reason: ruleId,
          capability: input.request.capability,
          mode,
          executionPolicy: live.executionPolicy,
        });
      }
    }

    const matched = authorizeToolAction(input.request, granted);
    if (matched.kind !== "allowed") {
      return this.#deny({
        step: "authority-match",
        reason: "authority-mismatch",
        capability: input.request.capability,
        mode,
        executionPolicy: live.executionPolicy,
      });
    }

    const policy = resolveToolCall({
      capability: input.request.capability,
      extension: input.request.authority.extension,
      mode,
      arguments: input.arguments,
      providerAppManagedTools: live.providerAppManagedTools,
      host: live.host,
      ...(live.remoteActor === undefined ? {} : { remoteActor: live.remoteActor }),
      thread: {
        executionPolicy: live.executionPolicy,
        approvalSatisfied:
          live.approvalSatisfied &&
          input.request.approval.kind !== "pending" &&
          input.request.approval.kind !== "denied",
        externalContentIngested: live.externalContentIngested,
        ...(live.strict === undefined ? {} : { strict: live.strict }),
        ...(live.toolConstraints === undefined ? {} : { toolConstraints: live.toolConstraints }),
        ...(live.profileDisplayName === undefined
          ? {}
          : { profileDisplayName: live.profileDisplayName }),
      },
      ...(live.declaredCapabilities === undefined
        ? {}
        : { declaredCapabilities: live.declaredCapabilities }),
      clock: this.#clock,
    });

    if (policy.kind === "deny") {
      this.#emit(policy.receipt);
      return {
        kind: "deny",
        step: policy.step,
        reason: policy.reason,
        egressPolicy: policy.egressPolicy,
        receipt: policy.receipt,
      };
    }

    if (policy.kind === "prompt") {
      this.#emit(policy.receipt);
      return {
        kind: "prompt",
        granted,
        egressPolicy: policy.egressPolicy,
        reason: policy.reason,
        receipt: policy.receipt,
        policy,
      };
    }

    this.#emit(policy.receipt);
    return {
      kind: "allow",
      granted,
      egressPolicy: policy.egressPolicy,
      receipt: policy.receipt,
      policy,
    };
  }

  #deny(input: {
    readonly step: ToolCallPolicyStep | "granted-authority" | "authority-match";
    readonly reason: string;
    readonly capability: ToolActionRequest["capability"];
    readonly mode: ToolActionAuthority["mode"];
    readonly executionPolicy: ProviderExecutionPolicy;
  }): ToolCallAuthorityDecision {
    const egressPolicy = resolveNetworkEgressPolicy({
      mode: input.mode,
      executionPolicy: input.executionPolicy,
    });
    const receipt: ToolCallDecisionReceipt = {
      decision: "deny",
      reason: input.reason,
      capabilityId: input.capability.id,
      capabilityVersion: input.capability.version,
      mode: input.mode,
      egressPolicy,
      actorKind: "system",
      recordedAt: this.#clock(),
    };
    this.#emit(receipt);
    return {
      kind: "deny",
      step: input.step,
      reason: input.reason,
      egressPolicy,
      receipt,
    };
  }

  #emit(receipt: ToolCallDecisionReceipt): void {
    this.#onReceipt?.(receipt);
  }
}
