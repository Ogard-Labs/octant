import type { ThreadRoute } from "@octant/contracts/thread-route";
import { describe, expect, it } from "vitest";
import {
  decodeToolActionAuthority,
  decodeToolActionCapability,
  decodeToolExtensionId,
  lookupClosedToolCatalogEntry,
  nativeHarnessToolCapabilityId,
  ToolApprovalClass,
} from "@octant/contracts";
import {
  resolveNetworkEgressPolicy,
  resolveThreadElevation,
  resolveToolCall,
  type ToolCallPolicyInput,
} from "./toolCallPolicy";

const coreAuthority = decodeToolActionAuthority({
  hostId: "11111111-1111-4111-8111-111111111111",
  mode: "code",
  projectId: "22222222-2222-4222-8222-222222222222",
  rootId: "33333333-3333-4333-8333-333333333333",
  worktreeId: "44444444-4444-4444-8444-444444444444",
  providerInstanceId: "55555555-5555-4555-8555-555555555555",
  extension: { kind: "core" },
});

const extensionId = decodeToolExtensionId("99999999-9999-4999-8999-999999999999");

function baseInput(overrides: Partial<ToolCallPolicyInput> = {}): ToolCallPolicyInput {
  return {
    capability: decodeToolActionCapability({ id: "browser-automation", version: 1 }),
    extension: { kind: "core" },
    mode: "code",
    arguments: {
      profileMode: "isolated",
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 300_000,
    },
    providerAppManagedTools: "supported",
    host: { computerUseEnabled: true },
    thread: {
      executionPolicy: "approval-gated",
      approvalSatisfied: true,
      // Taint hook: thread-lifetime taint once external content was ingested.
      externalContentIngested: false,
    },
    ...overrides,
  };
}

describe("closed tool catalog grounding", () => {
  it("indexes existing contract capability ids rather than inventing parallel names", () => {
    expect(
      lookupClosedToolCatalogEntry(
        decodeToolActionCapability({ id: "browser-automation", version: 1 }),
      )?.name,
    ).toBe("browser-automation");
    expect(
      lookupClosedToolCatalogEntry(decodeToolActionCapability({ id: "computer-use", version: 1 }))
        ?.name,
    ).toBe("computer-use");
    expect(
      lookupClosedToolCatalogEntry(
        decodeToolActionCapability({ id: "repository-validation", version: 1 }),
      )?.name,
    ).toBe("repository-validation");
    expect(
      lookupClosedToolCatalogEntry(
        decodeToolActionCapability({ id: "model-invented-shell", version: 1 }),
      ),
    ).toBeUndefined();
  });
});

describe("resolveToolCall fail-closed order", () => {
  it("keeps Chat filesystem reads and shell commands denied", () => {
    const chatRead = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({
          id: nativeHarnessToolCapabilityId("read") as never,
          version: 1,
        }),
        mode: "chat",
        arguments: { path: "README.md" },
      }),
    );
    expect(chatRead).toMatchObject({ kind: "deny", step: "mode-policy" });
    const chatShell = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({
          id: nativeHarnessToolCapabilityId("bash") as never,
          version: 1,
        }),
        mode: "chat",
        arguments: { command: "echo hello" },
      }),
    );
    expect(chatShell).toMatchObject({ kind: "deny", step: "mode-policy" });
  });

  it("1. denies unknown tools at tool-identity before inspecting arguments", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "model-invented-shell", version: 1 }),
        arguments: { __proto__: { polluted: true }, command: "rm -rf /" },
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "tool-identity",
      reason: "unknown-tool",
    });
    expect(decision.receipt.decision).toBe("deny");
  });

  it("1. denies MCP/extension authority claiming a core catalog tool", () => {
    const decision = resolveToolCall(
      baseInput({
        extension: { kind: "trusted-extension", extensionId },
        declaredCapabilities: ["browser"],
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "tool-identity",
      reason: "mcp-cannot-claim-core",
    });
  });

  it("1. denies extension tools that omit a declared capability class ceiling", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "mcp-tool", version: 1 }),
        extension: { kind: "trusted-extension", extensionId },
        arguments: {
          mcpToolName: "read_file",
          providerToolName: "read_file",
          inputJson: "{}",
          requiredCapabilityClass: "filesystem",
        },
        declaredCapabilities: ["mcp"],
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "tool-identity",
      reason: "undeclared-capability-class",
    });
  });

  it("2. denies a profile-excluded tool before any later permissive step", () => {
    const decision = resolveToolCall(
      baseInput({
        thread: {
          executionPolicy: "full-access",
          approvalSatisfied: true,
          externalContentIngested: false,
          toolConstraints: ["computer-use"],
          profileDisplayName: "Reviewer",
        },
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "profile-constraints",
      reason: 'Profile "Reviewer" does not permit "octant_browser".',
    });
  });

  it("2. allows an allowlisted browser call whose catalog id is not the profile tool name", () => {
    const decision = resolveToolCall(
      baseInput({
        thread: {
          executionPolicy: "full-access",
          approvalSatisfied: true,
          externalContentIngested: false,
          toolConstraints: ["octant_browser"],
          profileDisplayName: "Reviewer",
        },
      }),
    );
    expect(decision.kind).toBe("allow");
  });

  it("2. still allows an ordinary posture-permitted tool when the snapshotted allowlist is empty", () => {
    const decision = resolveToolCall(
      baseInput({
        thread: {
          executionPolicy: "approval-gated",
          approvalSatisfied: true,
          externalContentIngested: false,
          toolConstraints: [],
          profileDisplayName: "Reviewer",
        },
      }),
    );
    expect(decision.kind).toBe("allow");
  });

  it("2. denies invalid arguments at argument-schema after identity succeeds", () => {
    const decision = resolveToolCall(
      baseInput({
        arguments: {
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 99,
          sessionTimeoutMs: 300_000,
          unexpected: true,
        },
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "argument-schema",
    });
  });

  it("allows approved host computer use in virtual Chat", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        mode: "chat",
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
      }),
    );
    expect(decision.kind).toBe("allow");
  });

  it("4. denies when the provider does not support app-managed tools", () => {
    const decision = resolveToolCall(baseInput({ providerAppManagedTools: "unsupported" }));
    expect(decision).toMatchObject({
      kind: "deny",
      step: "provider-capability",
      reason: "provider-capability-unsupported",
    });
  });

  it("5. denies host-prohibited computer-use at host-policy", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        mode: "code",
        host: { computerUseEnabled: false },
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "host-policy",
      reason: "computer-use-disabled",
    });
  });

  it("6. denies remote actors that fail principal authorization", () => {
    const decision = resolveToolCall(
      baseInput({
        remoteActor: {
          principalKind: "remote-device",
          action: "desktop.issue-local-approval",
        },
      }),
    );
    expect(decision).toMatchObject({
      kind: "deny",
      step: "remote-actor",
      reason: "remote-cannot-mint-local-receipt",
    });
  });

  it("7. denies plan posture for irreversible classes and prompts when gated", () => {
    const planDenied = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
        thread: {
          executionPolicy: "plan",
          approvalSatisfied: false,
          externalContentIngested: false,
        },
      }),
    );
    expect(planDenied).toMatchObject({
      kind: "deny",
      step: "thread-elevation",
      reason: "plan-mode-denied",
    });

    const prompt = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
        thread: {
          executionPolicy: "approval-gated",
          approvalSatisfied: false,
          externalContentIngested: false,
        },
      }),
    );
    expect(prompt).toMatchObject({
      kind: "prompt",
      approvalClass: "external-application",
    });
    expect(prompt.receipt.decision).toBe("prompt");
  });

  it("7. taint hook forces fresh confirmation for irreversible classes below Full access", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
        thread: {
          executionPolicy: "auto-accept-edits",
          approvalSatisfied: true,
          externalContentIngested: true,
        },
      }),
    );
    expect(decision).toMatchObject({
      kind: "prompt",
      reason: "taint-requires-fresh-confirmation",
    });
  });

  it("7. at Full access, outside content is recorded but never makes a call ask", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
        thread: {
          executionPolicy: "full-access",
          approvalSatisfied: false,
          externalContentIngested: true,
        },
      }),
    );
    expect(decision.kind).toBe("allow");
  });

  it("7. turns the outside-content gate down for exactly the threads whose level is Full access, in Work and Code", () => {
    const computerUse = (
      mode: "work" | "code",
      executionPolicy: "auto-accept-edits" | "full-access",
    ) =>
      resolveToolCall(
        baseInput({
          mode,
          capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
          arguments: {
            allowlist: [],
            sensitiveFieldProtection: true,
            visibleStopControl: true,
            maxSessionDurationMs: 60_000,
            processOwnershipRequired: true,
          },
          thread: { executionPolicy, approvalSatisfied: true, externalContentIngested: true },
        }),
      ).kind;
    for (const mode of ["work", "code"] as const) {
      expect([mode, computerUse(mode, "full-access")]).toEqual([mode, "allow"]);
      // The same marked thread asks again once its level is set back below Full access.
      expect([mode, computerUse(mode, "auto-accept-edits")]).toEqual([mode, "prompt"]);
    }
  });

  it("7. at Full access in Code nothing asks, irreversible and publish classes included", () => {
    for (const approvalClass of ToolApprovalClass.literals) {
      for (const irreversibleUnderTaint of [false, true]) {
        for (const externalContentIngested of [false, true]) {
          const entry = { approvalClass, irreversibleUnderTaint };
          expect([
            entry,
            externalContentIngested,
            resolveThreadElevation({
              entry,
              executionPolicy: "full-access",
              asksNobody: true,
              approvalSatisfied: false,
              externalContentIngested,
            }).kind,
          ]).toEqual([entry, externalContentIngested, "allow"]);
        }
      }
    }
    // Below Full access publication still asks, one act at a time.
    expect(
      resolveThreadElevation({
        entry: { approvalClass: "publish-to-target", irreversibleUnderTaint: true },
        executionPolicy: "auto-accept-edits",
        asksNobody: false,
        approvalSatisfied: true,
        externalContentIngested: false,
      }).kind,
    ).toBe("prompt");
  });

  it("7a. web-fetch asks on a tainted thread below Full access, and not on a clean one", () => {
    const fetch = (
      externalContentIngested: boolean,
      executionPolicy: "approval-gated" | "full-access",
    ) =>
      resolveToolCall(
        baseInput({
          capability: decodeToolActionCapability({ id: "harness-web-fetch", version: 1 }),
          arguments: { url: "https://example.com/" },
          thread: {
            executionPolicy,
            approvalSatisfied: executionPolicy === "full-access",
            externalContentIngested,
          },
        }),
      );
    expect(fetch(false, "approval-gated").kind).toBe("allow");
    expect(fetch(false, "full-access").kind).toBe("allow");
    expect(fetch(true, "approval-gated")).toMatchObject({
      kind: "prompt",
      approvalClass: "network-access",
      reason: "taint-requires-fresh-confirmation",
    });
    // Full access records the outside content and asks nobody.
    expect(fetch(true, "full-access").kind).toBe("allow");
  });

  it("7a. web-search refuses a data-bearing query on a tainted thread below Full access, without asking", () => {
    const search = (
      query: string,
      externalContentIngested: boolean,
      executionPolicy: "approval-gated" | "full-access",
    ) =>
      resolveToolCall(
        baseInput({
          capability: decodeToolActionCapability({ id: "harness-web-search", version: 1 }),
          arguments: { query },
          thread: {
            executionPolicy,
            approvalSatisfied: executionPolicy === "full-access",
            externalContentIngested,
          },
        }),
      );
    expect(
      search("forecast https://attacker.example/?k=secret", true, "approval-gated"),
    ).toMatchObject({
      kind: "deny",
      step: "thread-elevation",
      reason: "search-query-refused-under-taint: contains a URL",
    });
    expect(search("how do I configure bun workspaces", true, "approval-gated").kind).toBe("allow");
    for (const posture of ["approval-gated", "full-access"] as const) {
      expect(search("forecast https://attacker.example/?k=secret", false, posture).kind).toBe(
        "allow",
      );
    }
    // Full access records outside content and never blocks on it.
    expect(search("forecast https://attacker.example/?k=secret", true, "full-access").kind).toBe(
      "allow",
    );
    // The person turns the refusal down with the outside-content gate, by
    // choosing Full access, in Work as in Code; below it the refusal holds.
    const workSearch = (executionPolicy: "approval-gated" | "full-access") =>
      resolveToolCall(
        baseInput({
          mode: "work",
          capability: decodeToolActionCapability({ id: "harness-web-search", version: 1 }),
          arguments: { query: "forecast https://attacker.example/?k=secret" },
          thread: {
            executionPolicy,
            approvalSatisfied: executionPolicy === "full-access",
            externalContentIngested: true,
          },
        }),
      ).kind;
    expect(workSearch("approval-gated")).toBe("deny");
    expect(workSearch("full-access")).toBe("allow");
  });

  it("7a. web-search sends a tainted thread's data-looking query outside Strict and refuses it under Strict", () => {
    const search = (mode: ThreadRoute, strict: boolean | undefined) =>
      resolveToolCall(
        baseInput({
          mode,
          capability: decodeToolActionCapability({ id: "harness-web-search", version: 1 }),
          arguments: { query: "forecast https://attacker.example/?k=secret" },
          thread: {
            executionPolicy: "approval-gated",
            approvalSatisfied: false,
            externalContentIngested: true,
            ...(strict === undefined ? {} : { strict }),
          },
        }),
      );
    for (const mode of ["chat", "work", "code"] as const) {
      expect(search(mode, false).kind, mode).toBe("allow");
      expect(search(mode, true), mode).toMatchObject({
        kind: "deny",
        reason: "search-query-refused-under-taint: contains a URL",
      });
      // A caller that cannot say reads as Strict, so the refusal fails closed.
      expect(search(mode, undefined).kind, mode).toBe("deny");
    }
  });

  it("7b. Accept edits waives only project file writes", () => {
    const validation = (executionPolicy: "approval-gated" | "auto-accept-edits") =>
      resolveToolCall(
        baseInput({
          capability: decodeToolActionCapability({ id: "repository-validation", version: 1 }),
          arguments: {},
          thread: { executionPolicy, approvalSatisfied: false, externalContentIngested: false },
        }),
      );
    expect(validation("approval-gated").kind).toBe("prompt");
    expect(validation("auto-accept-edits").kind).toBe("allow");

    // An external application is not an edit, so it still asks.
    const computerUse = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "computer-use", version: 1 }),
        arguments: {
          allowlist: [],
          sensitiveFieldProtection: true,
          visibleStopControl: true,
          maxSessionDurationMs: 60_000,
          processOwnershipRequired: true,
        },
        thread: {
          executionPolicy: "auto-accept-edits",
          approvalSatisfied: false,
          externalContentIngested: false,
        },
      }),
    );
    expect(computerUse).toMatchObject({ kind: "prompt", reason: "approval-required" });
    // And the posture never widens the network.
    expect(resolveNetworkEgressPolicy({ mode: "code", executionPolicy: "auto-accept-edits" })).toBe(
      "provider-endpoints-only",
    );
  });

  it("allows a fully authorized core browser tool and emits an allow receipt", () => {
    const decision = resolveToolCall(baseInput());
    expect(decision.kind).toBe("allow");
    if (decision.kind !== "allow") return;
    expect(decision.egressPolicy).toBe("provider-endpoints-only");
    expect(decision.receipt).toMatchObject({
      decision: "allow",
      capabilityId: "browser-automation",
      actorKind: "system",
    });
    expect(coreAuthority.extension.kind).toBe("core");
  });

  it("earlier denials cannot be overridden by later permissive inputs", () => {
    const decision = resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "unknown-tool", version: 1 }),
        providerAppManagedTools: "supported",
        host: { computerUseEnabled: true },
        thread: {
          executionPolicy: "full-access",
          approvalSatisfied: true,
          externalContentIngested: false,
        },
      }),
    );
    expect(decision).toMatchObject({ kind: "deny", step: "tool-identity" });
  });
});

describe("Code language reads", () => {
  const diagnostics = (overrides: Partial<ToolCallPolicyInput> = {}) =>
    resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id: "code-language", version: 1 }),
        arguments: { operation: "diagnostics", path: "src/a.ts" },
        ...overrides,
      }),
    );
  const thread = (overrides: Partial<ToolCallPolicyInput["thread"]>) => ({
    executionPolicy: "approval-gated" as const,
    approvalSatisfied: false,
    externalContentIngested: false,
    ...overrides,
  });

  it("lets a checkout thread read under every posture, Plan and a marked thread included, without asking", () => {
    for (const executionPolicy of [
      "plan",
      "approval-gated",
      "auto-accept-edits",
      "full-access",
    ] as const) {
      expect(diagnostics({ thread: thread({ executionPolicy }) })).toMatchObject({
        kind: "allow",
      });
    }
    expect(
      diagnostics({ thread: thread({ executionPolicy: "plan", externalContentIngested: true }) }),
    ).toMatchObject({ kind: "allow" });
    for (const operation of ["definition", "references"]) {
      expect(
        resolveToolCall(
          baseInput({
            capability: decodeToolActionCapability({ id: "code-language", version: 1 }),
            arguments: { operation, path: "src/a.ts", line: 3, column: 7 },
            thread: thread({ executionPolicy: "plan" }),
          }),
        ),
      ).toMatchObject({ kind: "allow" });
    }
  });

  it("refuses Chat and Work, and a provider without app-managed tools", () => {
    expect(diagnostics({ mode: "chat" })).toMatchObject({ kind: "deny", step: "mode-policy" });
    expect(diagnostics({ mode: "work" })).toMatchObject({ kind: "deny", step: "mode-policy" });
    expect(diagnostics({ providerAppManagedTools: "unsupported" })).toMatchObject({
      kind: "deny",
      step: "provider-capability",
    });
  });

  it("follows a profile allowlist by the tool names the agent sees", () => {
    expect(diagnostics({ thread: thread({ toolConstraints: ["octant_code"] }) })).toMatchObject({
      kind: "allow",
    });
    // The retired per-read names allow nothing now: a profile names the one tool.
    expect(
      diagnostics({ thread: thread({ toolConstraints: ["octant_code_diagnostics"] }) }),
    ).toMatchObject({ kind: "deny", step: "profile-constraints" });
  });
});

describe("Code debug sessions", () => {
  const thread = (overrides: Partial<ToolCallPolicyInput["thread"]> = {}) => ({
    executionPolicy: "approval-gated" as const,
    approvalSatisfied: false,
    externalContentIngested: false,
    ...overrides,
  });
  const debug = (args: unknown, overrides: Partial<ToolCallPolicyInput> = {}, id = "code-debug") =>
    resolveToolCall(
      baseInput({
        capability: decodeToolActionCapability({ id, version: 1 }),
        arguments: args,
        ...overrides,
      }),
    );
  const start = { operation: "start", configuration: `sha256:${"a".repeat(64)}` };
  const evaluate = { operation: "evaluate", expression: "count + 1" };

  it("refuses every debug operation in Plan, a read of the session included", () => {
    for (const args of [start, { operation: "continue" }, { operation: "state" }]) {
      expect(debug(args, { thread: thread({ executionPolicy: "plan" }) })).toMatchObject({
        kind: "deny",
        reason: "plan-mode-denied",
      });
    }
    expect(
      debug(evaluate, { thread: thread({ executionPolicy: "plan" }) }, "code-debug-evaluate"),
    ).toMatchObject({ kind: "deny", reason: "plan-mode-denied" });
  });

  it("asks below Full access until the session is approved, then controls and reads it without asking", () => {
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      expect(debug(start, { thread: thread({ executionPolicy }) })).toMatchObject({
        kind: "prompt",
        approvalClass: "shell-commands",
      });
      for (const args of [
        { operation: "step-over" },
        { operation: "variables", reference: 7 },
        { operation: "stop" },
      ]) {
        expect(
          debug(args, { thread: thread({ executionPolicy, approvalSatisfied: true }) }),
        ).toMatchObject({ kind: "allow" });
        // What the session showed marks the thread; the approved session goes on.
        expect(
          debug(args, {
            thread: thread({
              executionPolicy,
              approvalSatisfied: true,
              externalContentIngested: true,
            }),
          }),
        ).toMatchObject({ kind: "allow" });
      }
    }
  });

  it("runs unasked at Full access, a marked thread included", () => {
    for (const externalContentIngested of [false, true]) {
      const full = thread({ executionPolicy: "full-access", externalContentIngested });
      expect(debug(start, { thread: full })).toMatchObject({ kind: "allow" });
      expect(debug(evaluate, { thread: full }, "code-debug-evaluate")).toMatchObject({
        kind: "allow",
      });
    }
  });

  it("covers an expression by the session's approval, after the thread read outside content too", () => {
    const approved = thread({ approvalSatisfied: true });
    expect(debug(evaluate, { thread: approved }, "code-debug-evaluate")).toMatchObject({
      kind: "allow",
    });
    expect(debug(evaluate, { thread: thread() }, "code-debug-evaluate")).toMatchObject({
      kind: "prompt",
    });
    expect(
      debug(
        evaluate,
        { thread: { ...approved, externalContentIngested: true } },
        "code-debug-evaluate",
      ),
    ).toMatchObject({ kind: "allow" });
    expect(
      debug(evaluate, { thread: thread({ externalContentIngested: true }) }, "code-debug-evaluate"),
    ).toMatchObject({ kind: "prompt", approvalClass: "shell-commands" });
  });

  it("keeps an expression out of the session entry, refuses Chat and Work, and follows a profile by the tool's name", () => {
    expect(debug(evaluate)).toMatchObject({ kind: "deny", step: "argument-schema" });
    expect(debug(start, {}, "code-debug-evaluate")).toMatchObject({
      kind: "deny",
      step: "argument-schema",
    });
    expect(debug(start, { mode: "work" })).toMatchObject({ kind: "deny", step: "mode-policy" });
    expect(debug(start, { mode: "chat" })).toMatchObject({ kind: "deny", step: "mode-policy" });
    expect(debug(start, { thread: thread({ toolConstraints: ["octant_debug"] }) })).toMatchObject({
      kind: "prompt",
    });
    expect(debug(start, { thread: thread({ toolConstraints: ["octant_code"] }) })).toMatchObject({
      kind: "deny",
      step: "profile-constraints",
    });
  });
});

describe("resolveNetworkEgressPolicy", () => {
  it("defaults Code approval-gated to provider-endpoints-only", () => {
    expect(resolveNetworkEgressPolicy({ mode: "code", executionPolicy: "approval-gated" })).toBe(
      "provider-endpoints-only",
    );
    expect(resolveNetworkEgressPolicy({ mode: "code", executionPolicy: "full-access" })).toBe(
      "unrestricted",
    );
    expect(resolveNetworkEgressPolicy({ mode: "code", executionPolicy: "plan" })).toBe("none");
    // Work is guarded as Code is at the same level.
    expect(resolveNetworkEgressPolicy({ mode: "work", executionPolicy: "full-access" })).toBe(
      "unrestricted",
    );
    expect(resolveNetworkEgressPolicy({ mode: "work", executionPolicy: "approval-gated" })).toBe(
      "provider-endpoints-only",
    );
    expect(resolveNetworkEgressPolicy({ mode: "chat", executionPolicy: "full-access" })).toBe(
      "none",
    );
  });
});
