// @vitest-environment jsdom
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ProjectPageSheet, ProjectTerminalSheet } from "./ProjectToolSheets";
import { CanvasHtmlImportSheet } from "./CanvasHtmlImportSheet";
import { importReport } from "../canvas/canvasImportReport";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
const clipboard = vi.hoisted(() => ({
  read: (): Promise<string> => Promise.resolve("echo one\necho two"),
}));
vi.mock("expo-clipboard", () => ({ getStringAsync: () => clipboard.read() }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({ File: class {}, Paths: { cache: { uri: "cache:" } } }));
vi.mock("expo-image-picker", () => ({}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
// The virtualized list draws only what a measured window holds, and jsdom
// measures nothing; every row is drawn instead.
vi.mock("@legendapp/list/react-native", async () => {
  const { createElement: element, Fragment } = await import("react");
  return {
    LegendList: (props: {
      data: ReadonlyArray<unknown>;
      keyExtractor: (item: unknown, index: number) => string;
      renderItem: (info: { item: unknown; index: number }) => ReactElement;
    }) =>
      props.data.map((item, index) =>
        element(
          Fragment,
          { key: props.keyExtractor(item, index) },
          props.renderItem({ item, index }),
        ),
      ),
  };
});
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = "20000000-0000-4000-8000-000000000001";
const threadId = "40000000-0000-4000-8000-000000000001";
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

function host(answer: (path: string, body: Record<string, unknown>) => unknown) {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const transport: MobileRemoteTransport = {
    hostId: "00000000-0000-4000-8000-0000000000aa",
    authenticatedFetch: async ({ path, body }) => {
      const parsed = JSON.parse(String(body)) as Record<string, unknown>;
      calls.push({ path, body: parsed });
      return Response.json(answer(path, parsed));
    },
  };
  return { transport, calls };
}

async function render(element: ReactElement) {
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
  return root;
}

function byTestId(id: string): HTMLElement {
  const node = document.querySelector(`[data-testid="${id}"]`);
  if (!(node instanceof HTMLElement)) throw new Error(`No element ${id}.`);
  return node;
}

async function press(id: string) {
  await act(async () => {
    byTestId(id).click();
  });
}

async function type(id: string, value: string) {
  const field = byTestId(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the phone's Project terminal", () => {
  it("starts the device's shell, draws its screen, sends typing and keys, and leaves it running when the sheet closes", async () => {
    let terminalId = "";
    const { transport, calls } = host((_path, body) => {
      terminalId = String(body.terminalId);
      const terminal = { projectId, terminalId, state: "running", posture: "approval-gated" };
      if (body.kind === "read-output") {
        return {
          kind: "project-terminal",
          terminal,
          output:
            body.afterCharacters === 0
              ? { text: "\u001b[32mready\u001b[0m\r\n$ ", replace: false, characters: 18 }
              : { text: "", replace: false, characters: 18 },
        };
      }
      return { kind: "project-terminal", terminal };
    });
    const root = await render(
      createElement(ProjectTerminalSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        projectId,
        pollIntervalMs: 60_000,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });

    // It asks what is running first; with nothing to pick up it opens a shell.
    expect(calls.slice(0, 2)).toMatchObject([
      { path: "/api/code/project-terminals", body: { kind: "list-running", projectId } },
      {
        path: "/api/code/project-terminals",
        body: { kind: "start", projectId, columns: 60, rows: 30 },
      },
    ]);
    // The colour escape is drawn, not printed.
    expect(byTestId("mobile-terminal-rows").textContent).toContain("ready$");

    await type("mobile-terminal-input", "ls");
    await press("mobile-terminal-key-up");
    await press("mobile-project-terminal-interrupt");
    // The field has no edit menu; Paste in the row sends the clipboard as one paste.
    await press("mobile-terminal-key-paste");
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls.filter((call) => call.body.kind === "write").map((call) => call.body)).toEqual([
      { kind: "write", projectId, terminalId, data: "ls" },
      { kind: "write", projectId, terminalId, data: "\u001b[A" },
      { kind: "write", projectId, terminalId, data: "\u0003" },
      { kind: "write", projectId, terminalId, data: "echo one\recho two" },
    ]);
    // Only Stop terminal ends the shell, so the shell it opened has one too.
    expect(byTestId("mobile-project-terminal-stop").textContent).toBe("Stop terminal");

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ProjectTerminalSheet, {
            visible: false,
            onClose: () => undefined,
            transport,
            projectId,
            pollIntervalMs: 60_000,
          }),
        }),
      );
    });
    expect(calls.map((call) => call.body.kind)).not.toContain("stop");
  });

  it("drops a paste whose clipboard answered only after the shell was closed and another opened", async () => {
    const terminals: string[] = [];
    const { transport, calls } = host((_path, body) => {
      const terminalId = String(body.terminalId);
      if (body.kind === "start") terminals.push(terminalId);
      const terminal = { projectId, terminalId, state: "running", posture: "approval-gated" };
      return body.kind === "read-output"
        ? {
            kind: "project-terminal",
            terminal,
            output: { text: "$ ", replace: false, characters: 2 },
          }
        : { kind: "project-terminal", terminal };
    });
    const sheet = (visible: boolean) =>
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(ProjectTerminalSheet, {
          visible,
          onClose: () => undefined,
          transport,
          projectId,
          pollIntervalMs: 60_000,
        }),
      });
    const root = await render(
      createElement(ProjectTerminalSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        projectId,
        pollIntervalMs: 60_000,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    const slow = Promise.withResolvers<string>();
    clipboard.read = () => slow.promise;
    try {
      await press("mobile-terminal-key-paste");
      await act(async () => root.render(sheet(false)));
      await act(async () => root.render(sheet(true)));
      await act(async () => {
        await Promise.resolve();
      });
      expect(terminals).toHaveLength(2);
      await act(async () => {
        slow.resolve("rm -rf build");
        await slow.promise;
      });
      expect(calls.filter((call) => call.body.kind === "write")).toEqual([]);
    } finally {
      clipboard.read = () => Promise.resolve("echo one\necho two");
    }
  });

  it("lists the Project's running shells with where each was opened, picks one up without starting another, and leaves it running on close", async () => {
    const atComputer = "50000000-0000-4000-8000-000000000001";
    const { transport, calls } = host((_path, body) => {
      if (body.kind === "list-running") {
        return {
          kind: "project-shells-running",
          projectId,
          shells: [
            { terminalId: atComputer, openedFrom: { kind: "window" } },
            {
              terminalId: "50000000-0000-4000-8000-000000000002",
              openedFrom: { kind: "device", name: "Kitchen laptop" },
            },
            { terminalId: "50000000-0000-4000-8000-000000000003", openedFrom: { kind: "here" } },
          ],
        };
      }
      const terminal = {
        projectId,
        terminalId: String(body.terminalId),
        state: body.kind === "stop" ? "interrupted" : "running",
        posture: "approval-gated",
      };
      return body.kind === "read-output"
        ? {
            kind: "project-terminal",
            terminal,
            output:
              body.afterCharacters === 0
                ? // A program asked where the cursor was, back when it ran.
                  { text: "building\r\n\u001b[6n", replace: false, characters: 14 }
                : { text: "", replace: false, characters: 14 },
          }
        : { kind: "project-terminal", terminal };
    });
    const sheet = (visible: boolean) =>
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(ProjectTerminalSheet, {
          visible,
          onClose: () => undefined,
          transport,
          projectId,
          pollIntervalMs: 60_000,
        }),
      });
    const root = await render(sheet(true));
    await act(async () => {
      await Promise.resolve();
    });

    const rows = [
      ...document.querySelectorAll('[data-testid^="mobile-project-terminal-running-"]'),
    ];
    expect(rows.map((row) => row.textContent)).toEqual([
      "Terminal opened at the computer",
      "Terminal opened on Kitchen laptop",
      "Terminal opened on this phone",
    ]);
    expect(byTestId("mobile-project-terminal-new").textContent).toBe("New terminal");
    expect(calls.map((call) => call.body.kind)).toEqual(["list-running"]);

    await press(`mobile-project-terminal-running-${atComputer}`);
    await act(async () => {
      await Promise.resolve();
    });
    // The shell's recent output is drawn without answering the old question
    // in it, and typing goes to that shell.
    expect(byTestId("mobile-terminal-rows").textContent).toContain("building");
    await type("mobile-terminal-input", "q");
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls.map((call) => call.body.kind)).not.toContain("start");
    expect(calls.filter((call) => call.body.kind === "write").map((call) => call.body)).toEqual([
      { kind: "write", projectId, terminalId: atComputer, data: "q" },
    ]);

    await act(async () => root.render(sheet(false)));
    expect(calls.map((call) => call.body.kind)).not.toContain("stop");

    // Picked up again, the person can still stop it from the phone.
    await act(async () => root.render(sheet(true)));
    await act(async () => {
      await Promise.resolve();
    });
    await press(`mobile-project-terminal-running-${atComputer}`);
    await act(async () => {
      await Promise.resolve();
    });
    await press("mobile-project-terminal-stop");
    expect(calls.at(-1)?.body).toEqual({ kind: "stop", projectId, terminalId: atComputer });
  });

  it("says why the host refused the shell", async () => {
    const { transport } = host(() => ({
      kind: "project-terminal-refused",
      reason: "unavailable",
      message: "Turn on Developer tools for this Work Project to open its terminal.",
    }));
    await render(
      createElement(ProjectTerminalSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        projectId,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(byTestId("mobile-project-terminal-refused").textContent).toBe(
      "Turn on Developer tools for this Work Project to open its terminal.",
    );
  });

  it("keeps the target visible, pauses input while reconnecting and drops a delayed paste", async () => {
    const terminalId = "50000000-0000-4000-8000-000000654321";
    let online = true;
    const { transport, calls } = host((_path, body) => {
      if (body.kind === "list-running")
        return {
          kind: "project-shells-running",
          projectId,
          shells: [{ terminalId, openedFrom: { kind: "window" } }],
        };
      if (body.kind === "read-output" && !online) throw new Error("connection lost");
      return {
        kind: "project-terminal",
        terminal: { projectId, terminalId, state: "running", posture: "approval-gated" },
        ...(body.kind === "read-output"
          ? {
              output: { text: "\u001b[6nready", replace: true, characters: 9 },
            }
          : {}),
      };
    });
    const view = (pollIntervalMs: number) =>
      createElement(ProjectTerminalSheet, {
        visible: true,
        transport,
        projectId,
        projectName: "Workspace",
        pollIntervalMs,
        onClose: vi.fn(),
      });
    const root = await render(view(60_000));
    const again = (ms: number) =>
      act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            surfaceStyle: "flat",
            children: view(ms),
          }),
        ),
      );
    const pending = Promise.withResolvers<string>();
    const before = clipboard.read;
    try {
      await press(`mobile-project-terminal-running-${terminalId}`);
      expect(byTestId("mobile-project-terminal-target").textContent).toContain("654321");
      expect(byTestId("mobile-project-terminal-target").textContent).toContain("Workspace");
      clipboard.read = () => pending.promise;
      await press("mobile-terminal-key-paste");
      online = false;
      await again(60_001);
      expect(byTestId("mobile-project-terminal-target").textContent).toContain("654321");
      expect(byTestId("mobile-project-terminal-paused").textContent).toContain("Input paused");
      expect(document.querySelector('[data-testid="mobile-terminal-key-paste"]')).toBeNull();
      online = true;
      await again(60_002);
      await act(async () => pending.resolve("echo one\necho two"));
      expect(document.querySelector('[data-testid="mobile-project-terminal-paused"]')).toBeNull();
      expect(calls.some((item) => item.body.kind === "write")).toBe(false);
      await type("mobile-terminal-input", "q");
      expect(calls.at(-1)?.body).toMatchObject({ kind: "write", terminalId, data: "q" });
    } finally {
      clipboard.read = before;
    }
  });
});

describe("the phone's Private page", () => {
  it("opens a typed address as a Private page and shows what the host sees of it", async () => {
    const { transport, calls } = host((_path, body) =>
      body.kind === "open"
        ? {
            kind: "project-browser",
            browser: {
              projectId,
              mode: "work",
              subjectId: "60000000-0000-4000-8000-000000000001",
              context: {
                contextId: "70000000-0000-4000-8000-000000000001",
                state: "active",
                profile: "private",
              },
              page: { url: "https://example.com/", title: "Example Domain" },
            },
          }
        : {
            kind: "project-browser",
            browser: { projectId, mode: "work", subjectId: "60000000-0000-4000-8000-000000000001" },
          },
    );
    await render(
      createElement(ProjectPageSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        projectId,
      }),
    );
    expect(calls[0]?.body).toEqual({ kind: "current", projectId });
    await type("mobile-project-page-address", "example.com");
    await press("mobile-project-page-open");
    expect(calls.at(-1)?.body).toEqual({
      kind: "open",
      projectId,
      url: "https://example.com",
      profile: "private",
    });
    expect(byTestId("mobile-project-page-view").textContent).toContain("Example Domain");
  });
});

describe("the phone's Private page across a close and reopen", () => {
  it("drops a reply to an Open sent before the sheet closed instead of showing it on the reopened sheet", async () => {
    const subjectId = "60000000-0000-4000-8000-000000000001";
    const pageView = (title: string, url: string) => ({
      kind: "project-browser",
      browser: {
        projectId,
        mode: "work",
        subjectId,
        context: {
          contextId: "70000000-0000-4000-8000-000000000001",
          state: "active",
          profile: "private",
        },
        page: { url, title },
      },
    });
    let releaseOld: (() => void) | undefined;
    const transport: MobileRemoteTransport = {
      hostId: "00000000-0000-4000-8000-0000000000aa",
      authenticatedFetch: async ({ body }) => {
        const command = JSON.parse(String(body)) as { kind: string; url?: string };
        if (command.kind === "open" && command.url === "https://old.example") {
          // Held until after the sheet has closed and reopened.
          await new Promise<void>((resolve) => {
            releaseOld = resolve;
          });
          return Response.json(pageView("Old page", "https://old.example/"));
        }
        if (command.kind === "open") {
          return Response.json(pageView("New page", "https://new.example/"));
        }
        return Response.json({
          kind: "project-browser",
          browser: { projectId, mode: "work", subjectId },
        });
      },
    };
    const sheet = (visible: boolean) =>
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(ProjectPageSheet, {
          visible,
          onClose: () => undefined,
          transport,
          projectId,
        }),
      });
    const root = await render(
      createElement(ProjectPageSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        projectId,
      }),
    );
    await type("mobile-project-page-address", "old.example");
    await press("mobile-project-page-open");
    await act(async () => root.render(sheet(false)));
    await act(async () => root.render(sheet(true)));
    await type("mobile-project-page-address", "new.example");
    await press("mobile-project-page-open");
    expect(byTestId("mobile-project-page-view").textContent).toContain("New page");

    await act(async () => {
      releaseOld?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    const shown = byTestId("mobile-project-page-view").textContent;
    expect(shown).toContain("New page");
    expect(shown).not.toContain("Old page");
  });
});

describe("importing HTML into a Canvas from a Chat thread on the phone", () => {
  it("names the destination but does not open a picker or offer an import without access", async () => {
    const { transport, calls } = host(() => ({}));
    const picker = vi.fn();
    await render(
      createElement(CanvasHtmlImportSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        threadId,
        projectId: undefined,
        canImport: false,
        threadTitle: "Launch",
        pickFile: picker,
      }),
    );
    expect(document.body.textContent).toContain("Destination · Launch");
    expect(document.body.textContent).toContain("Full access");
    expect(document.querySelector('[data-testid="mobile-canvas-import-submit"]')).toBeNull();
    expect(picker).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("imports pasted markup and says what was taken out", async () => {
    const authority = {
      filesystem: false,
      shell: false,
      git: false,
      network: false,
      tools: true,
      subagents: false,
      executionPolicy: "plan",
      permissionPersistence: "current-session",
    };
    const scope = {
      hostId: "local",
      mode: "chat",
      workspace: { kind: "chat-virtual", projectId: null },
    };
    const shared = {
      schemaVersion: 1,
      canvasId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      versionId: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
      originThreadId: threadId,
      scope,
      title: "Launch page",
      createdAt: "2026-11-18T10:00:00.000Z",
    };
    const { transport, calls } = host(() => ({
      kind: "imported",
      receipt: {
        ...shared,
        kind: "canvas-create-receipt",
        receiptId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
        requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
        intent: "blank",
        effectiveAuthority: authority,
        outcome: "ready",
      },
      card: {
        ...shared,
        kind: "canvas-reference-card",
        cardId: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
        status: "ready",
        authority,
        actorId: "11111111-1111-4111-8111-111111111111",
        providerInstanceId: "22222222-2222-4222-8222-222222222222",
        modelId: "octant-test-model",
        actionCount: 0,
      },
      frame: "static",
      dropped: [{ kind: "stylesheet", count: 1, examples: ["cdn.example"] }],
    }));
    await render(
      createElement(CanvasHtmlImportSheet, {
        visible: true,
        threadTitle: "Launch",
        canImport: true,
        onClose: () => undefined,
        transport,
        threadId,
        projectId: undefined,
      }),
    );
    await press("mobile-canvas-import-source-paste");
    await type("mobile-canvas-import-paste", "<p>Hi</p>");
    await type("mobile-canvas-import-title", "Launch page");
    await press("mobile-canvas-import-submit");
    expect(calls[0]).toMatchObject({
      path: "/api/canvas/import-html",
      body: {
        kind: "canvas-html-import",
        mode: "chat",
        workspace: { kind: "chat-virtual", projectId: null },
        originThreadId: threadId,
        source: "paste",
        html: "<p>Hi</p>",
        title: "Launch page",
      },
    });
    const result = byTestId("mobile-canvas-import-result").textContent;
    expect(result).toContain("“Launch page” is ready");
    expect(result).toContain("It is drawn as a static page and runs no script.");
    expect(result).toContain("1 stylesheet (cdn.example)");
    expect(result).toContain("No public link created");
    expect(importReport(transport, shared.canvasId)).toEqual({
      versionId: shared.versionId,
      removed: [{ kind: "stylesheet", count: 1, examples: [] }],
    });
    expect(importReport({ ...transport }, shared.canvasId)).toBeUndefined();
  });

  it("shows the host's denial and keeps the draft", async () => {
    const { transport } = host(() => ({
      kind: "denied",
      denialCode: "unauthorized",
      message: "Artifact create is not authorized in this workspace.",
    }));
    await render(
      createElement(CanvasHtmlImportSheet, {
        visible: true,
        threadTitle: "Launch",
        canImport: true,
        onClose: () => undefined,
        transport,
        threadId,
        projectId: undefined,
        pickFile: async () => ({
          status: "picked" as const,
          html: "<p>Hi</p>",
          fileName: "page.html",
        }),
      }),
    );
    await press("mobile-canvas-import-choose");
    await press("mobile-canvas-import-submit");
    expect(byTestId("mobile-canvas-import-problem").textContent).toBe(
      "Artifact create is not authorized in this workspace.",
    );
    expect(document.body.textContent).toContain("page.html");
  });
});
