// @vitest-environment jsdom
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { ThemeProvider } from "../../design-system/theme";
import { CommandCredentialCards, CredentialRequestCards } from "./CredentialRequestCards";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: (props: { readonly name: string }) => createElement("i", { "data-icon": props.name }),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/GlassChip")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "68000000-0000-4000-8000-000000000201";
const projectId = "68000000-0000-4000-8000-000000000202";
const requestId = "68000000-0000-4000-8000-000000000203";
const bindingId = "68000000-0000-4000-8000-000000000204";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.replaceChildren();
});

function confirming(): BiometricAuthenticator {
  return {
    hasDeviceCredential: vi.fn(async () => true),
    authenticate: vi.fn(async () => "confirmed" as const),
  };
}

async function render(element: ReactElement): Promise<HTMLElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: element,
      }),
    );
  });
  return container;
}

async function press(container: ParentNode, label: string): Promise<void> {
  const button = [...container.querySelectorAll('[role="button"]')].find(
    (node) => node.textContent?.trim() === label,
  );
  expect(button).toBeDefined();
  await act(async () => {
    if (button instanceof HTMLElement) button.click();
  });
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("One-use credential card on the phone", () => {
  it("confirms with biometrics, submits the token over the paired session, clears the field, and shows settled status without echoing the token", async () => {
    const submissions: Array<{ readonly path: string; readonly body: unknown }> = [];
    const card = {
      id: requestId,
      threadId,
      label: "Linear API key",
      reason: "Verify Linear access",
      consumer: "Linear",
      destination: "https://api.linear.app",
      actionLabel: "Check access",
      state: "pending" as const,
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "POST") {
          submissions.push({ path, body: JSON.parse(String(body)) });
          return Response.json({ status: "accepted" });
        }
        return Response.json({
          requests: [submissions.length > 0 ? { ...card, state: "used" } : card],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CredentialRequestCards, {
        transport,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    expect(container.textContent).toContain("Linear API key");
    expect(container.textContent).toContain("https://api.linear.app · One use");

    const input = container.querySelector("input");
    expect(input).toBeInstanceOf(HTMLInputElement);
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected credential input");
    expect(input.type).toBe("password");
    await typeInto(input, "phone-one-use-secret");

    await press(container, "Check access");

    expect(authenticator.authenticate).toHaveBeenCalledOnce();
    expect(submissions).toEqual([
      {
        path: "/api/credential-requests",
        body: { id: requestId, action: "allow", secret: "phone-one-use-secret" },
      },
    ]);
    expect(container.querySelector('[data-testid="mobile-credential-request-card"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="mobile-credential-request-result"]')?.textContent,
    ).toContain("Request completed · Token not saved");
    expect(container.textContent).not.toContain("phone-one-use-secret");
  });

  it("declines a pending one-use credential request without requiring biometric confirmation", async () => {
    const submissions: Array<{ readonly path: string; readonly body: unknown }> = [];
    const card = {
      id: requestId,
      threadId,
      label: "Linear API key",
      reason: "Verify Linear access",
      consumer: "Linear",
      destination: "https://api.linear.app",
      actionLabel: "Check access",
      state: "pending" as const,
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "POST") {
          submissions.push({ path, body: JSON.parse(String(body)) });
          return Response.json({ status: "accepted" });
        }
        return Response.json({
          requests: [submissions.length > 0 ? { ...card, state: "declined" } : card],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CredentialRequestCards, {
        transport,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    await press(container, "Decline");

    expect(authenticator.authenticate).not.toHaveBeenCalled();
    expect(submissions).toEqual([
      {
        path: "/api/credential-requests",
        body: { id: requestId, action: "decline" },
      },
    ]);
  });

  it("shows managed opaque bindings with computer label, confirms Allow once with biometrics, and submits allow-managed", async () => {
    const submissions: Array<{ readonly path: string; readonly body: unknown }> = [];
    const secondBindingId = "68000000-0000-4000-8000-000000000299";
    const card = {
      id: requestId,
      threadId,
      threadRoute: "chat" as const,
      hostLabel: "Office Mac",
      label: "Linear API key",
      reason: "Verify Linear access",
      consumer: "Linear",
      destination: "https://api.linear.app",
      actionLabel: "Check access",
      state: "pending" as const,
      managedBindings: [
        {
          bindingId,
          displayName: "Work Linear",
          bindingRevision: "rev-1",
          hostLabel: "Office Mac",
        },
        {
          bindingId: secondBindingId,
          displayName: "Personal Linear",
          bindingRevision: "rev-2",
          hostLabel: "Office Mac",
        },
      ],
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "POST") {
          submissions.push({ path, body: JSON.parse(String(body)) });
          return Response.json({ status: "accepted" });
        }
        return Response.json({
          requests: [submissions.length > 0 ? { ...card, state: "used" } : card],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CredentialRequestCards, {
        transport,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    expect(container.textContent).toContain("https://api.linear.app · on Office Mac · One use");
    expect(container.textContent).toContain("Work Linear");
    expect(container.textContent).toContain("Personal Linear");
    expect(container.textContent).not.toContain("op://");

    const secondOption = [...container.querySelectorAll('[role="radio"]')].find((node) =>
      node.textContent?.includes("Personal Linear"),
    );
    expect(secondOption).toBeDefined();
    await act(async () => {
      if (secondOption instanceof HTMLElement) secondOption.click();
    });

    await press(container, "Allow once");

    expect(authenticator.authenticate).toHaveBeenCalledOnce();
    expect(submissions).toEqual([
      {
        path: "/api/credential-requests",
        body: {
          id: requestId,
          action: "allow-managed",
          bindingId: secondBindingId,
          bindingRevision: "rev-2",
        },
      },
    ]);
    expect(container.querySelector('[data-testid="mobile-credential-request-card"]')).toBeNull();
  });

  it("loads and starts person-initiated 1Password actions on tap without polling actions in the background", async () => {
    const requests: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [];
    let started = false;
    const card = {
      id: requestId,
      threadId,
      threadRoute: "chat" as const,
      hostLabel: "Office Mac",
      label: "Linear API key",
      reason: "Verify Linear access",
      consumer: "Linear",
      destination: "https://api.linear.app",
      actionLabel: "Check access",
      state: "pending" as const,
      managedBindings: [
        {
          bindingId,
          displayName: "Work Linear",
          bindingRevision: "rev-1",
          hostLabel: "Office Mac",
        },
      ],
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        requests.push({
          method,
          path,
          ...(body === undefined ? {} : { body: JSON.parse(String(body)) }),
        });
        if (path === "/api/credential-requests/actions") {
          return Response.json({
            available: true,
            hostLabel: "Office Mac",
            operations: [
              {
                id: "linear-account-check",
                label: "Linear API key",
                reason: "Verify Linear access",
                consumer: "Linear",
                destination: "https://api.linear.app",
                actionLabel: "Check access",
                readOnly: true,
                managedBindings: card.managedBindings,
              },
            ],
          });
        }
        if (path === "/api/credential-requests/start") {
          started = true;
          return Response.json({ status: "started", card });
        }
        return Response.json({ requests: started ? [card] : [] });
      },
    };
    const container = await render(
      createElement(CredentialRequestCards, {
        transport,
        threadId,
        threadRoute: "chat",
        allowStartActions: true,
        authenticator: confirming(),
        refreshIntervalMs: 60_000,
      }),
    );

    expect(requests.some((entry) => entry.path === "/api/credential-requests/actions")).toBe(false);
    await press(container, "1Password");
    expect(requests.some((entry) => entry.path === "/api/credential-requests/actions")).toBe(true);

    const startRow = [...container.querySelectorAll('[role="button"]')].find((node) =>
      node.textContent?.includes("Linear API key"),
    );
    expect(startRow).toBeDefined();
    await act(async () => {
      if (startRow instanceof HTMLElement) startRow.click();
    });

    expect(requests).toContainEqual({
      method: "POST",
      path: "/api/credential-requests/start",
      body: {
        threadId,
        threadRoute: "chat",
        operationId: "linear-account-check",
      },
    });
    expect(
      container.querySelector('[data-testid="mobile-credential-request-card"]'),
    ).not.toBeNull();
  });

  it("requires fresh selection instead of silently switching accounts when a refreshed mobile card drops the selected binding", async () => {
    const secondBindingId = "00000000-0000-4000-8000-0000000000b2";
    const bindingA = {
      bindingId,
      displayName: "Account A",
      bindingRevision: "rev-1",
      hostLabel: "Office Mac",
    };
    const bindingB = {
      bindingId: secondBindingId,
      displayName: "Account B",
      bindingRevision: "rev-2",
      hostLabel: "Office Mac",
    };
    let currentBindings: ReadonlyArray<typeof bindingA> = [bindingA, bindingB];
    const submitted: Array<unknown> = [];
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, body }) => {
        if (method === "POST") {
          submitted.push(JSON.parse(String(body)));
          return Response.json({ status: "accepted" });
        }
        return Response.json({
          requests: [
            {
              id: requestId,
              threadId,
              hostLabel: "Office Mac",
              label: "Linear API key",
              reason: "Verify Linear access",
              consumer: "Linear",
              destination: "https://api.linear.app",
              actionLabel: "Check access",
              state: "pending",
              managedBindings: currentBindings,
            },
          ],
        });
      },
    };
    vi.useFakeTimers();
    try {
      const container = await render(
        createElement(CredentialRequestCards, {
          transport,
          threadId,
          authenticator: confirming(),
          refreshIntervalMs: 1_000,
        }),
      );

      // Select Account B.
      const radioB = [...container.querySelectorAll('[role="radio"]')].find((node) =>
        node.textContent?.includes("Account B"),
      );
      expect(radioB).toBeDefined();
      await act(async () => {
        if (radioB instanceof HTMLElement) radioB.click();
      });

      // Next poll drops Account B, leaving only Account A.
      currentBindings = [bindingA];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });

      const allowButton = [...container.querySelectorAll('[role="button"]')].find(
        (node) => node.textContent?.trim() === "Allow once",
      );
      expect(allowButton).toBeDefined();
      expect(allowButton?.getAttribute("aria-disabled")).toBe("true");
      expect(container.textContent).toContain(
        "The selected account changed or is no longer available",
      );
      expect(submitted).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Saved-command credential approval card on the phone", () => {
  const commandRequest = {
    requestId,
    binding: {
      kind: "command-credential-binding" as const,
      bindingId,
      revision: 1,
      definition: {
        label: "Deploy status",
        projectId,
        executable: "/usr/bin/client",
        args: ["status"],
        directory: "",
        accountId: "a".repeat(26),
        environment: [
          {
            name: "API_TOKEN",
            vaultId: "v".repeat(26),
            itemId: "i".repeat(26),
            fieldId: "credential",
          },
        ],
        timeoutMs: 1000,
      },
      executableDigest: "a".repeat(64),
      credentialExecutable: "/usr/local/bin/op",
      credentialExecutableDigest: "b".repeat(64),
      credentialVersion: "2.33.0",
    },
    threadId,
    expiresAt: "2026-12-12T00:00:00.000Z",
    executionPolicy: "approval-gated" as const,
    state: "pending" as const,
  };

  it("confirms with biometrics before approving a saved command run and displays its receipt", async () => {
    const commands: Array<{ readonly path: string; readonly body: unknown }> = [];
    const receipt = {
      kind: "command-credential-receipt" as const,
      requestId,
      status: "exited" as const,
      effect: "completed" as const,
      exitCode: 0,
      output: "",
      truncated: false,
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "POST") {
          commands.push({ path, body: JSON.parse(String(body)) });
          return Response.json(receipt);
        }
        return Response.json({
          kind: "command-credential-view",
          bindings: [],
          requests: commands.length > 0 ? [] : [commandRequest],
          receipts: commands.length > 0 ? [receipt] : [],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CommandCredentialCards, {
        transport,
        projectId,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    expect(container.textContent).toContain("Deploy status");
    expect(container.textContent).toContain('/usr/bin/client "status"');
    expect(container.textContent).toContain(
      `API_TOKEN=op://${"v".repeat(26)}/${"i".repeat(26)}/credential`,
    );
    expect(container.textContent).toContain("Ask first: this executable stays OS-confined");

    await press(container, "Approve one run");

    expect(authenticator.authenticate).toHaveBeenCalledOnce();
    expect(commands).toEqual([
      {
        path: "/api/secret-stores/command-bindings",
        body: { kind: "approve", requestId },
      },
    ]);
    expect(
      container.querySelector('[data-testid="mobile-command-credential-receipt"]')?.textContent,
    ).toContain("exited · Exit 0 · Effect: completed");
  });

  it("denies a pending saved command run without requiring biometric confirmation", async () => {
    const commands: Array<{ readonly path: string; readonly body: unknown }> = [];
    const receipt = {
      kind: "command-credential-receipt" as const,
      requestId,
      status: "denied" as const,
      effect: "none" as const,
      output: "",
      truncated: false,
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "POST") {
          commands.push({ path, body: JSON.parse(String(body)) });
          return Response.json(receipt);
        }
        return Response.json({
          kind: "command-credential-view",
          bindings: [],
          requests: commands.length > 0 ? [] : [commandRequest],
          receipts: commands.length > 0 ? [receipt] : [],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CommandCredentialCards, {
        transport,
        projectId,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    await press(container, "Deny");

    expect(authenticator.authenticate).not.toHaveBeenCalled();
    expect(commands).toEqual([
      {
        path: "/api/secret-stores/command-bindings",
        body: { kind: "deny", requestId },
      },
    ]);
  });

  it("allows cancelling a saved command while its approval request is still awaiting execution", async () => {
    const commands: Array<{ readonly path: string; readonly body: unknown }> = [];
    let settleApprove: ((response: Response) => void) | undefined;
    const cancelledReceipt = {
      kind: "command-credential-receipt" as const,
      requestId,
      status: "cancelled" as const,
      effect: "none" as const,
      output: "",
      truncated: false,
    };
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "POST") {
          const parsed = JSON.parse(String(body)) as { readonly kind: string };
          commands.push({ path, body: parsed });
          if (parsed.kind === "approve") {
            return await new Promise<Response>((resolve) => {
              settleApprove = resolve;
            });
          }
          return Response.json(cancelledReceipt);
        }
        const cancelled = commands.some(
          (entry) => (entry.body as { readonly kind?: string }).kind === "cancel",
        );
        return Response.json({
          kind: "command-credential-view",
          bindings: [],
          requests: cancelled ? [] : [commandRequest],
          receipts: cancelled ? [cancelledReceipt] : [],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CommandCredentialCards, {
        transport,
        projectId,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    await press(container, "Approve one run");
    expect(commands).toEqual([
      {
        path: "/api/secret-stores/command-bindings",
        body: { kind: "approve", requestId },
      },
    ]);

    // While approve is still awaiting command completion, Cancel command stays interactive.
    await press(container, "Cancel command");
    expect(commands).toEqual([
      {
        path: "/api/secret-stores/command-bindings",
        body: { kind: "approve", requestId },
      },
      {
        path: "/api/secret-stores/command-bindings",
        body: { kind: "cancel", requestId },
      },
    ]);

    await act(async () => {
      settleApprove?.(Response.json(cancelledReceipt));
    });
    expect(
      container.querySelector('[data-testid="mobile-command-credential-receipt"]')?.textContent,
    ).toContain("cancelled · Effect: none");
  });

  it("replaces an earlier cached receipt when polling delivers a newer run outcome after a lost reply", async () => {
    const secondRequestId = "68000000-0000-4000-8000-000000000205";
    const firstReceipt = {
      kind: "command-credential-receipt" as const,
      requestId,
      status: "exited" as const,
      effect: "completed" as const,
      exitCode: 0,
      output: "",
      truncated: false,
    };
    const secondReceipt = {
      kind: "command-credential-receipt" as const,
      requestId: secondRequestId,
      status: "failed" as const,
      effect: "possible" as const,
      exitCode: 1,
      output: "",
      truncated: false,
    };
    let phase: "first" | "second-pending" | "second-done" = "first";
    const transport: MobileRemoteTransport = {
      hostId: "68000000-0000-4000-8000-0000000002ff",
      authenticatedFetch: async ({ method, body }) => {
        if (method === "POST") {
          const parsed = JSON.parse(String(body)) as { readonly requestId: string };
          if (parsed.requestId === requestId) {
            phase = "second-pending";
            return Response.json(firstReceipt);
          }
          // Simulate a dropped network reply on the second run even though the host recorded failure.
          phase = "second-done";
          throw new Error("connection lost");
        }
        if (phase === "first") {
          return Response.json({
            kind: "command-credential-view",
            bindings: [],
            requests: [commandRequest],
            receipts: [],
          });
        }
        if (phase === "second-pending") {
          return Response.json({
            kind: "command-credential-view",
            bindings: [],
            requests: [{ ...commandRequest, requestId: secondRequestId }],
            receipts: [firstReceipt],
          });
        }
        return Response.json({
          kind: "command-credential-view",
          bindings: [],
          requests: [],
          receipts: [firstReceipt, secondReceipt],
        });
      },
    };
    const authenticator = confirming();
    const container = await render(
      createElement(CommandCredentialCards, {
        transport,
        projectId,
        threadId,
        authenticator,
        refreshIntervalMs: 60_000,
      }),
    );

    await press(container, "Approve one run");
    expect(
      container.querySelector('[data-testid="mobile-command-credential-receipt"]')?.textContent,
    ).toContain("exited · Exit 0 · Effect: completed");

    await press(container, "Approve one run");
    expect(
      container.querySelector('[data-testid="mobile-command-credential-receipt"]')?.textContent,
    ).toContain("failed · Exit 1 · Effect: possible");
  });

  it("supersedes a cached phone receipt when polling receives a newer receipt from another device", async () => {
    vi.useFakeTimers();
    try {
      const secondRequestId = "68000000-0000-4000-8000-000000000206";
      const firstReceipt = {
        kind: "command-credential-receipt" as const,
        requestId,
        status: "exited" as const,
        effect: "completed" as const,
        exitCode: 0,
        output: "",
        truncated: false,
      };
      const newerReceipt = {
        kind: "command-credential-receipt" as const,
        requestId: secondRequestId,
        status: "cancelled" as const,
        effect: "possible" as const,
        output: "",
        truncated: false,
      };
      let polls = 0;
      const transport: MobileRemoteTransport = {
        hostId: "68000000-0000-4000-8000-0000000002ff",
        authenticatedFetch: async ({ method }) => {
          if (method === "POST") {
            return Response.json(firstReceipt);
          }
          polls += 1;
          if (polls === 1) {
            return Response.json({
              kind: "command-credential-view",
              bindings: [],
              requests: [commandRequest],
              receipts: [],
            });
          }
          if (polls === 2) {
            // Stale reload right after approval still lacks the receipt, so cachedReceipt stays active.
            return Response.json({
              kind: "command-credential-view",
              bindings: [],
              requests: [],
              receipts: [],
            });
          }
          return Response.json({
            kind: "command-credential-view",
            bindings: [],
            requests: [],
            receipts: [firstReceipt, newerReceipt],
          });
        },
      };
      const authenticator = confirming();
      const container = await render(
        createElement(CommandCredentialCards, {
          transport,
          projectId,
          threadId,
          authenticator,
          refreshIntervalMs: 1_000,
        }),
      );

      await press(container, "Approve one run");
      expect(
        container.querySelector('[data-testid="mobile-command-credential-receipt"]')?.textContent,
      ).toContain("exited · Exit 0 · Effect: completed");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(
        container.querySelector('[data-testid="mobile-command-credential-receipt"]')?.textContent,
      ).toContain("cancelled · Effect: possible");
    } finally {
      vi.useRealTimers();
    }
  });
});
