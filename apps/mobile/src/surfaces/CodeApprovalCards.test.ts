// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { ThemeProvider } from "../../design-system/theme";
import { CodeApprovalCards } from "./CodeApprovalCards";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-haptics", () => ({
  impactAsync: vi.fn(async () => undefined),
  notificationAsync: vi.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = "00000000-0000-4000-8000-000000000010";
const threadId = "00000000-0000-4000-8000-000000000020";
const checkoutId = "00000000-0000-4000-8000-000000000025";
const approvalId = "00000000-0000-4000-8000-000000000030";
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

function pendingApproval(
  overrides: {
    readonly canRememberForProject?: true;
    readonly approves?: "tool-call" | "level-change";
    readonly browserOrigin?: string;
    readonly session?: "offered" | "only";
  } = {},
) {
  return {
    mode: "code",
    kind: "approval",
    projectId,
    threadId,
    threadTitle: "Fix parser",
    requestedAt: "2026-11-29T12:00:00.000Z",
    text: "Run `bun test` in the repository?",
    approves: overrides.approves ?? "tool-call",
    ...(overrides.canRememberForProject === true ? { canRememberForProject: true } : {}),
    ...(overrides.browserOrigin === undefined ? {} : { browserOrigin: overrides.browserOrigin }),
    ...(overrides.session === undefined
      ? {}
      : { answers: { reason: true, session: overrides.session } }),
    answer: {
      threadId,
      checkoutId,
      approvalId,
    },
  };
}

function makeHost(
  pending: ReadonlyArray<unknown>,
  operationResult: (command: Record<string, unknown>) => Record<string, unknown> = (command) => ({
    kind: "provider-turn-state",
    operationId: command.operationId,
    state: "running",
  }),
) {
  const sent: Array<Record<string, unknown>> = [];
  const reads: string[] = [];
  let settled = false;
  const transport: MobileRemoteTransport = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    authenticatedFetch: async ({ method, path, body }) => {
      if (method === "GET" && path.startsWith("/api/pending-requests")) {
        reads.push(path);
        return Response.json({
          requests: settled ? [] : pending,
          truncated: false,
        });
      }
      if (method === "POST" && path === "/api/code/commands") {
        const command = JSON.parse(String(body)) as Record<string, unknown>;
        sent.push(command);
        const result = operationResult(command);
        if (result.kind === "provider-turn-state" && result.failure === undefined) {
          settled = true;
        }
        return Response.json(result);
      }
      return Response.json(
        { category: "unavailable", message: "Unexpected path" },
        { status: 404 },
      );
    },
  };
  return { transport, sent, reads };
}

function makeAuthenticator(result: "confirmed" | "denied" = "confirmed"): BiometricAuthenticator {
  return {
    hasDeviceCredential: vi.fn(async () => true),
    authenticate: vi.fn(async () => result),
  };
}

async function mount(props: {
  readonly transport: MobileRemoteTransport;
  readonly actsAsHostPerson?: boolean;
  readonly watchingOnly?: boolean;
  readonly authenticator?: BiometricAuthenticator;
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(CodeApprovalCards, {
          threadId,
          refreshIntervalMs: 60_000,
          ...props,
        }),
      }),
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return container;
}

function buttonLabels(container: HTMLElement): ReadonlyArray<string> {
  return [
    ...container.querySelectorAll('[data-testid="mobile-approval-decisions"] [role="button"]'),
  ].map((node) => node.getAttribute("aria-label") ?? node.textContent ?? "");
}

async function press(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll('[role="button"]')].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === label,
  );
  expect(button, `expected button ${label}`).toBeTruthy();
  await act(async () => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("CodeApprovalCards", () => {
  it("offers Allow once, Always allow, and Deny for a Full host-person phone and sends rememberForProject on Always allow", async () => {
    const auth = makeAuthenticator("confirmed");
    const host = makeHost([pendingApproval({ canRememberForProject: true })]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: true,
      authenticator: auth,
    });

    expect(container.textContent).toContain("Run `bun test` in the repository?");
    expect(buttonLabels(container)).toEqual(["Deny", "Always allow", "Allow once"]);

    await press(container, "Always allow");
    expect(auth.authenticate).toHaveBeenCalledTimes(1);
    expect(host.sent).toEqual([
      expect.objectContaining({
        kind: "answer-provider-approval",
        threadId,
        checkoutId,
        approvalId,
        decision: "approved",
        rememberForProject: true,
      }),
    ]);
    expect(container.querySelector('[data-testid="mobile-code-approval-card"]')).toBeNull();
  });

  it("offers Allow for this session on the phone where the ask says so, and keeps the answer", async () => {
    const auth = makeAuthenticator("confirmed");
    const host = makeHost([pendingApproval({ session: "offered" })]);
    // A device paired below Full may keep an answer for the session too.
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: false,
      authenticator: auth,
    });

    expect(host.reads[0]).toContain("reads=approval-answers");
    expect(buttonLabels(container)).toEqual(["Deny…", "Allow for this session", "Allow once"]);
    await press(container, "Allow for this session");
    expect(auth.authenticate).toHaveBeenCalledTimes(1);
    expect(host.sent).toEqual([
      expect.objectContaining({
        kind: "answer-provider-approval",
        approvalId,
        decision: "approved",
        keepForSession: true,
      }),
    ]);
  });

  it("shows no Allow on the phone where the agent offers only a session answer", async () => {
    const host = makeHost([pendingApproval({ session: "only" })]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: false,
      authenticator: makeAuthenticator("confirmed"),
    });

    expect(buttonLabels(container)).toEqual(["Deny…", "Allow for this session"]);
    await press(container, "Allow for this session");
    expect(host.sent).toEqual([expect.objectContaining({ keepForSession: true })]);
  });

  it("holds a phone's allow to one call where the ask offers no session answer", async () => {
    const host = makeHost([pendingApproval()]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: false,
      authenticator: makeAuthenticator("confirmed"),
    });

    await press(container, "Allow once");
    expect(host.sent[0]).not.toHaveProperty("keepForSession");
  });

  it("offers only Allow once and Deny (never Always allow) for below-Full, unproved, or agent-grant devices", async () => {
    const auth = makeAuthenticator("confirmed");
    const host = makeHost([pendingApproval({ canRememberForProject: true })]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: false,
      authenticator: auth,
    });

    expect(buttonLabels(container)).toEqual(["Deny", "Allow once"]);
    expect(container.textContent).not.toContain("Always allow");

    await press(container, "Allow once");
    expect(host.sent).toEqual([
      expect.objectContaining({
        kind: "answer-provider-approval",
        approvalId,
        decision: "approved",
      }),
    ]);
    expect(host.sent[0]).not.toHaveProperty("rememberForProject");
  });

  it("sends Deny without biometric confirmation and never offers Always allow on a level change", async () => {
    const auth = makeAuthenticator("confirmed");
    const host = makeHost([
      pendingApproval({ canRememberForProject: true, approves: "level-change" }),
    ]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: true,
      authenticator: auth,
    });

    expect(buttonLabels(container)).toEqual(["Deny", "Allow once"]);

    await press(container, "Deny");
    expect(auth.authenticate).not.toHaveBeenCalled();
    expect(host.sent).toEqual([
      expect.objectContaining({
        kind: "answer-provider-approval",
        approvalId,
        decision: "denied",
      }),
    ]);
  });

  it("shows waiting Code approvals without decision buttons while watching read-only", async () => {
    const host = makeHost([pendingApproval({ canRememberForProject: true })]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: false,
      watchingOnly: true,
    });

    expect(container.textContent).toContain("Run `bun test` in the repository?");
    expect(buttonLabels(container)).toEqual([]);
  });

  it("displays host refusals on the card without hiding the pending approval", async () => {
    const auth = makeAuthenticator("confirmed");
    const host = makeHost([pendingApproval()], (command) => ({
      kind: "operation-failed",
      operationId: command.operationId,
      failure: { category: "unauthorized", message: "This device can no longer answer approvals." },
    }));
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: false,
      authenticator: auth,
    });

    await press(container, "Deny");
    expect(container.textContent).toContain("This device can no longer answer approvals.");
    expect(container.querySelector('[data-testid="mobile-code-approval-card"]')).not.toBeNull();
  });

  it("denies from one button whose field takes an optional reason", async () => {
    const auth = makeAuthenticator("confirmed");
    const host = makeHost([pendingApproval({ session: "offered" })]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: true,
      authenticator: auth,
    });
    const byId = (id: string) =>
      container.querySelector(`[data-testid="mobile-approval-deny-reason-${id}"]`);
    const write = async (words: string) => {
      const input = byId("input") as HTMLTextAreaElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
        setter?.call(input, words);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    expect(byId("toggle")).toBeNull();

    // The first press answers nothing, and the answers that approve step aside.
    await press(container, "Deny…");
    expect(host.sent).toEqual([]);
    expect(buttonLabels(container)).toEqual([]);

    // Cancel keeps nothing.
    await write("Not now");
    await press(container, "Cancel reason");
    expect(buttonLabels(container)).toEqual(["Deny…", "Allow for this session", "Allow once"]);
    await press(container, "Deny…");
    expect((byId("input") as HTMLTextAreaElement).value).toBe("");

    await write("Run only the parser tests instead");
    await press(container, "Deny");
    expect(auth.authenticate).not.toHaveBeenCalled();
    expect(host.sent).toEqual([
      expect.objectContaining({
        kind: "answer-provider-approval",
        approvalId,
        decision: "denied",
        reason: "Run only the parser tests instead",
      }),
    ]);
  });

  it("denies plainly when the reason is left empty", async () => {
    const host = makeHost([pendingApproval({ session: "offered" })]);
    const container = await mount({
      transport: host.transport,
      actsAsHostPerson: true,
      authenticator: makeAuthenticator("confirmed"),
    });
    await press(container, "Deny…");
    await press(container, "Deny");
    expect(host.sent).toEqual([
      expect.objectContaining({ kind: "answer-provider-approval", decision: "denied" }),
    ]);
    expect(host.sent[0]).not.toHaveProperty("reason");
  });
});
