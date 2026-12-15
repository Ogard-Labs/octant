// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { ThemeProvider } from "../../design-system/theme";
import { ExtensionToolApprovalCard } from "./ExtensionToolApprovalCard";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("expo-local-authentication", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => true) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/GlassChip")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000020";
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

function hostWithOnePrompt(
  outsideContent?: unknown,
  answerCovers?: "call" | "server" | "server-on-thread",
  askedByApp?: true,
  appAsks?: "message" | "save-files",
) {
  const answers: Array<unknown> = [];
  let answered = false;
  const transport: MobileRemoteTransport = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    authenticatedFetch: async ({ body }) => {
      const parsed = JSON.parse(String(body)) as { kind: string };
      if (parsed.kind === "decide") {
        answers.push(parsed);
        answered = true;
        return Response.json({ accepted: true });
      }
      return Response.json(
        answered
          ? []
          : [
              {
                approvalId,
                threadId,
                projectId: "00000000-0000-4000-8000-000000000040",
                extensionId: "00000000-0000-4000-8000-000000000041",
                packageId: "00000000-0000-4000-8000-000000000042",
                componentId: "server",
                serverName: "notes",
                providerToolName: "plugin__notes__search",
                mcpToolName: "search",
                inputJson: '{"q":"plan"}',
                requestedAt: "2026-10-15T06:00:00.000Z",
                rememberable: answerCovers === "server",
                ...(answerCovers === undefined ? {} : { answerCovers }),
                ...(outsideContent === undefined ? {} : { outsideContent }),
                ...(askedByApp === undefined ? {} : { askedByApp }),
                ...(appAsks === undefined ? {} : { appAsks }),
              },
            ],
      );
    },
  };
  return { transport, answers };
}

function confirming(): BiometricAuthenticator {
  return {
    hasDeviceCredential: vi.fn(async () => true),
    authenticate: vi.fn(async () => "confirmed" as const),
  };
}

function choices(container: ParentNode): readonly string[] {
  return [
    ...container.querySelectorAll('[data-testid="mobile-approval-decisions"] [role="button"]'),
  ].map((node) => node.textContent?.replace(/\s+/g, " ").trim() ?? "");
}

describe("MCP tool prompt on the phone", () => {
  it("keeps the prompt readable without Allow or Deny when watching", async () => {
    const { transport, answers } = hostWithOnePrompt();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            threadId,
            watchingOnly: true,
            refreshIntervalMs: 60_000,
          }),
        }),
      ),
    );
    expect(container.textContent).toContain("Allow search?");
    expect(container.textContent).toContain('{"q":"plan"}');
    expect(choices(container)).toEqual([]);
    expect(answers).toEqual([]);
  });

  it("offers Allow and Deny only, and approves the call once", async () => {
    const { transport, answers } = hostWithOnePrompt();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });

    expect(container.textContent).toContain("Allow search?");
    expect(container.textContent).toContain('{"q":"plan"}');
    expect(choices(container)).toEqual(["Deny", "Allow once"]);
    expect(
      container.querySelector('[data-testid="mobile-extension-tool-approval"]'),
    ).not.toBeNull();

    const approve = [...container.querySelectorAll('[role="button"]')].find(
      (node) => node.textContent?.trim() === "Allow once",
    );
    await act(async () => {
      (approve as HTMLElement | undefined)?.click();
    });

    expect(answers).toEqual([{ kind: "decide", approvalId, decision: "approved" }]);
    expect(container.querySelector('[data-testid="mobile-extension-tool-approval"]')).toBeNull();
  });

  it("an app's call card on the phone says the app asked and offers allow once and decline only", async () => {
    const { transport, answers } = hostWithOnePrompt(undefined, "call", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            actsAsHostPerson: true,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });

    expect(container.textContent).toContain("The app asks to run search");
    expect(container.textContent).toContain("asked for this call, not the model");
    expect(choices(container)).toEqual(["Decline", "Allow once"]);
    const allow = [...container.querySelectorAll('[role="button"]')].find(
      (node) => node.textContent?.trim() === "Allow once",
    );
    await act(async () => {
      (allow as HTMLElement | undefined)?.click();
    });
    expect(answers).toEqual([{ kind: "decide", approvalId, decision: "approved" }]);
  });

  it("names message and save-files connector app approvals accurately when askedByApp is set", async () => {
    for (const [appAsks, expectedHeading] of [
      ["message", "Send the app's message as yours?"],
      ["save-files", "Save the app's files?"],
    ] as const) {
      const { transport } = hostWithOnePrompt(undefined, "call", true, appAsks);
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            surfaceStyle: "flat",
            children: createElement(ExtensionToolApprovalCard, {
              transport,
              actsAsHostPerson: true,
              authenticator: confirming(),
              threadId,
              refreshIntervalMs: 60_000,
            }),
          }),
        );
      });
      expect(container.textContent).toContain(expectedHeading);
      expect(container.textContent).not.toContain("The app asks to run");
    }
  });

  it("offers the whole server or this tool alone where the host keeps the answer, and says what allowing covers", async () => {
    const { transport, answers } = hostWithOnePrompt(undefined, "server");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            actsAsHostPerson: true,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });

    expect(choices(container)).toEqual([
      "Deny",
      "Allow all tools of this server",
      "Allow only this tool",
    ]);
    expect(container.textContent).toContain("Octant asks about a server once");
    const narrow = [...container.querySelectorAll('[role="button"]')].find(
      (node) => node.textContent?.trim() === "Allow only this tool",
    );
    await act(async () => {
      (narrow as HTMLElement | undefined)?.click();
    });
    expect(answers).toEqual([{ kind: "decide", approvalId, decision: "approved", remember: true }]);
  });

  it("does not offer a restricted session the narrower one-tool answer the host would refuse", async () => {
    const { transport } = hostWithOnePrompt(undefined, "server");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            actsAsHostPerson: false,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });

    expect(choices(container)).toEqual(["Deny", "Allow all tools of this server"]);
  });

  it("offers a marked thread's network server for the rest of that thread", async () => {
    const { transport, answers } = hostWithOnePrompt(undefined, "server-on-thread");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });

    expect(choices(container)).toEqual(["Deny", "Allow this server in this thread"]);
    expect(container.textContent).toContain("for the rest of this thread");
    const allow = [...container.querySelectorAll('[role="button"]')].find(
      (node) => node.textContent?.trim() === "Allow this server in this thread",
    );
    await act(async () => {
      (allow as HTMLElement | undefined)?.click();
    });
    expect(answers).toEqual([{ kind: "decide", approvalId, decision: "approved" }]);
  });

  it("shows why a marked thread asks and what marked it before Allow", async () => {
    const { transport } = hostWithOnePrompt({
      sourceCount: 2,
      sources: [
        {
          sourceLabel: "web-fetch",
          ingestionCount: 2,
          firstIngestedAt: "2026-10-15T05:00:00.000Z",
          lastIngestedAt: "2026-10-15T05:30:00.000Z",
        },
      ],
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });

    const note = container.querySelector(
      '[data-testid="mobile-native-harness-approval-outside-content"]',
    );
    expect(note?.textContent).toContain("This thread took in outside content");
    expect(note?.textContent).toContain("Web pages · Read 2 times");
    expect(note?.textContent).toContain("and 1 more source");
    const approve = [...container.querySelectorAll('[role="button"]')].find(
      (node) => node.textContent?.trim() === "Allow once",
    );
    expect(
      note !== null &&
        approve !== undefined &&
        (note.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
  });

  it("shows no outside content note on a clean thread", async () => {
    const { transport } = hostWithOnePrompt();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ExtensionToolApprovalCard, {
            transport,
            authenticator: confirming(),
            threadId,
            refreshIntervalMs: 60_000,
          }),
        }),
      );
    });
    expect(container.textContent).not.toContain("outside content");
  });
});
