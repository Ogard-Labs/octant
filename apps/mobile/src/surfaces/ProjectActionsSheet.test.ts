// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ProjectActionsSheet } from "./ProjectActionsSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = "20000000-0000-4000-8000-000000000001";
const actionId = "30000000-0000-4000-8000-000000000001";
const now = "2026-11-24T12:00:00.000Z";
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

async function renderSheet(element: ReactElement) {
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
  await act(async () => {
    await Promise.resolve();
  });
  return root;
}

function query(id: string): HTMLElement | null {
  const node = document.querySelector(`[data-testid="${id}"]`);
  return node instanceof HTMLElement ? node : null;
}

function byTestId(id: string): HTMLElement {
  const node = query(id);
  if (node === null) throw new Error(`No element with testID ${id}.`);
  return node;
}

async function press(id: string) {
  await act(async () => {
    byTestId(id).click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("mobile saved Project terminal actions", () => {
  it("lists saved actions, previews before running, streams output, and stops a running action for a host-person session", async () => {
    const calls: Array<{
      readonly method: string;
      readonly path: string;
      readonly body?: Record<string, unknown>;
    }> = [];
    const savedAction = {
      id: actionId,
      name: "Run tests",
      command: "bun run test",
      directory: ".",
    };
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: vi.fn(async ({ method, path, body }) => {
        const parsed =
          body === undefined ? undefined : (JSON.parse(String(body)) as Record<string, unknown>);
        calls.push({ method, path, ...(parsed === undefined ? {} : { body: parsed }) });
        if (path === "/api/projects/bootstrap") {
          return Response.json({
            active: [
              {
                id: projectId,
                name: "Octant",
                lifecycle: "active",
                pinned: false,
                rank: "0/1",
                version: 3,
                createdAt: now,
                updatedAt: now,
                type: "code",
                binding: { canonicalRoot: "/repos/octant" },
                bindingRevisionId: "40000000-0000-4000-8000-000000000001",
                codeAccessPersistence: "current-session",
                actions: [savedAction],
              },
            ],
            archived: [],
            availability: [],
            memory: [],
          });
        }
        if (path === "/api/code/project-terminals") {
          if (parsed?.kind === "preview-action") {
            return Response.json({
              kind: "project-action-preview",
              projectId,
              projectVersion: 3,
              action: {
                actionId,
                name: "Run tests",
                folder: "/repos/octant",
                branch: "main",
              },
            });
          }
          const terminalId = String(parsed?.terminalId);
          if (parsed?.kind === "start-action") {
            return Response.json({
              kind: "project-terminal",
              terminal: {
                projectId,
                terminalId,
                state: "running",
                posture: "approval-gated",
              },
            });
          }
          if (parsed?.kind === "read-output") {
            return Response.json({
              kind: "project-terminal",
              terminal: {
                projectId,
                terminalId,
                state: "running",
                posture: "approval-gated",
              },
              output: { text: "All 12 tests passed\n", replace: false, characters: 20 },
            });
          }
          if (parsed?.kind === "stop") {
            return Response.json({
              kind: "project-terminal",
              terminal: {
                projectId,
                terminalId,
                state: "exited",
                exitCode: 0,
                posture: "approval-gated",
              },
            });
          }
        }
        return new Response("Not found", { status: 404 });
      }),
    };

    await renderSheet(
      createElement(ProjectActionsSheet, {
        visible: true,
        onClose: () => undefined,
        transport,
        projectId,
        projectName: "Octant",
        actsAsHostPerson: true,
        watchingOnly: false,
        stale: false,
        pollIntervalMs: 60_000,
      }),
    );

    expect(byTestId(`mobile-project-action-row-${actionId}`).textContent).toContain("Run tests");
    await press(`mobile-project-action-row-${actionId}`);
    expect(byTestId("mobile-project-action-detail").textContent).toContain("bun run test");
    // Host absolute paths are never shown raw; only folder name + branch.
    expect(byTestId("mobile-project-action-detail").textContent).not.toContain("/repos/octant");
    expect(byTestId("mobile-project-action-detail").textContent).toContain("octant · main");

    await press("mobile-project-action-run");
    expect(byTestId("mobile-project-action-output").textContent).toContain("All 12 tests passed");

    await press("mobile-project-action-stop");
    expect(byTestId("mobile-project-action-state").textContent).toContain("Finished (exit 0)");
    expect(
      calls
        .filter((call) => call.path === "/api/code/project-terminals")
        .map((call) => call.body?.kind),
    ).toEqual(["preview-action", "start-action", "read-output", "stop"]);
  });

  it("refuses to show or run saved actions for restricted, watching, or stale sessions", async () => {
    const authenticatedFetch = vi.fn(async () => Response.json({}));
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch,
    };
    for (const standing of [
      { actsAsHostPerson: false, watchingOnly: false, stale: false },
      { actsAsHostPerson: true, watchingOnly: true, stale: false },
      { actsAsHostPerson: true, watchingOnly: false, stale: true },
    ]) {
      const root = await renderSheet(
        createElement(ProjectActionsSheet, {
          visible: true,
          onClose: () => undefined,
          transport,
          projectId,
          projectName: "Octant",
          initialActions: [
            { id: actionId as never, name: "Run tests", command: "bun run test", directory: "." },
          ],
          ...standing,
        }),
      );
      expect(query(`mobile-project-action-row-${actionId}`)).toBeNull();
      expect(query("mobile-project-action-run")).toBeNull();
      expect(authenticatedFetch).not.toHaveBeenCalled();
      act(() => root.unmount());
      document.body.replaceChildren();
    }
  });
});
