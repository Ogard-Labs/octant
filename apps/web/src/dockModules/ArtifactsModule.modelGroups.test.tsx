import { cleanup, render, screen } from "@testing-library/react";
import type { PickerGroup } from "@octant/domain";
import { afterEach, expect, it, vi } from "vitest";
import ArtifactsModule from "./ArtifactsModule";

// The Canvas itself is out of scope here: what matters is the picker the dock
// hands it, which decides whether Studio's marks travel as a picture.
const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
vi.mock("../canvas/CanvasWorkspaceTab", () => ({
  CanvasWorkspaceTab: (props: Record<string, unknown>) => {
    seen.props.push(props);
    return <div data-testid="dock-canvas" />;
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  seen.props.length = 0;
});

const chatGroups = [{ instance: { id: "chat-instance" } }] as unknown as PickerGroup[];
const workGroups = [{ instance: { id: "work-instance" } }] as unknown as PickerGroup[];
const codeGroups = [{ instance: { id: "code-instance" } }] as unknown as PickerGroup[];

function canvasClientFor(mode: "chat" | "work", threadId: string, projectId: string | null) {
  return {
    threadReferenceCards: vi.fn(async () => ({
      mode,
      threadId,
      projectId,
      cards: [
        {
          schemaVersion: 1 as const,
          kind: "canvas-reference-card" as const,
          cardId: "20000000-0000-4000-8000-000000000002",
          canvasId: "10000000-0000-4000-8000-00000000000b",
          versionId: "30000000-0000-4000-8000-000000000002",
          title: "Sketch",
          scope: {
            hostId: "local",
            mode,
            workspace:
              mode === "chat"
                ? { kind: "chat-virtual" as const, projectId }
                : { kind: "work-project" as const, projectId },
          },
          originThreadId: threadId,
          status: "ready" as const,
          authority: {
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            tools: true,
            subagents: false,
            executionPolicy: "plan" as const,
            permissionPersistence: "current-session" as const,
          },
          actorId: "99999999-9999-4999-8999-999999999999",
          providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          modelId: "octant-test-model",
          createdAt: "2026-08-18T06:00:00.000Z",
          actionCount: 0,
        },
      ],
    })),
    get: vi.fn(async () => ({ kind: "unavailable" as const })),
  };
}

it("hands a text thread's Canvas the Chat picker, so its model decides what the marks carry", async () => {
  const threadId = "11111111-1111-4111-8111-111111111112";
  render(
    <ArtifactsModule
      canvasClient={canvasClientFor("chat", threadId, null) as never}
      folderlessProviderGroups={chatGroups}
      checkoutProviderGroups={codeGroups}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "chat", threadId }}
      windowCapability="cap"
      folderProviderGroups={workGroups}
    />,
  );

  expect(await screen.findByTestId("dock-canvas")).toBeInTheDocument();
  expect(seen.props.at(-1)?.["providerGroups"]).toBe(chatGroups);
});

it("hands a folder thread's Canvas the Work picker", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ error: "Not in this test." }, { status: 404 })),
  );
  const threadId = "11111111-1111-4111-8111-111111111113";
  const projectId = "20000000-0000-4000-8000-000000000001";
  render(
    <ArtifactsModule
      canvasClient={canvasClientFor("work", threadId, projectId) as never}
      folderlessProviderGroups={chatGroups}
      checkoutProviderGroups={codeGroups}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId, projectId: projectId as never }}
      windowCapability="cap"
      folderProviderGroups={workGroups}
    />,
  );

  expect(await screen.findByTestId("dock-canvas")).toBeInTheDocument();
  expect(seen.props.at(-1)?.["providerGroups"]).toBe(workGroups);
});
