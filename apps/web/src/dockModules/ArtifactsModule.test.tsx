import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ArtifactsModule from "./ArtifactsModule";

const projectId = "20000000-0000-4000-8000-000000000001";

const listing = {
  kind: "artifact-library-listing",
  entries: [
    {
      canvasId: "10000000-0000-4000-8000-00000000000a",
      projectId,
      projectName: "Storefront",
      mode: "work",
      kind: "chart",
      title: "Launch plan",
      versionCount: 3,
      currentVersionId: "30000000-0000-4000-8000-000000000001",
      currentSequence: 3,
      updatedAt: "2026-08-18T06:00:00.000Z",
      shared: false,
    },
  ],
  projects: [{ projectId, name: "Storefront", mode: "work", artifactCount: 1 }],
  matchCount: 1,
  truncated: false,
  generatedAt: "2026-08-18T09:00:00.000Z",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("asks the host for the thread's Project's artifacts and opens one beside the thread", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(listing),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    <ArtifactsModule
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId: "t", projectId: projectId as never }}
      windowCapability="cap"
    />,
  );

  const open = await screen.findByRole("button", { name: /Launch plan/ });
  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ tab: "all", projectId });

  fireEvent.click(open);
  fireEvent.click(screen.getByRole("button", { name: "All artifacts" }));
  expect(await screen.findByRole("button", { name: /Launch plan/ })).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await screen.findByRole("button", { name: /Launch plan/ });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("lists nothing for a thread outside every Project", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(
    <ArtifactsModule
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId: "t" }}
      windowCapability="cap"
    />,
  );
  expect(await screen.findByText("Artifacts are unavailable")).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("lists the Project's artifacts in the library's table and thins its columns for a narrow dock", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(listing)),
  );
  const { container } = render(
    <ArtifactsModule
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId: "t", projectId: projectId as never }}
      windowCapability="cap"
    />,
  );
  await screen.findByRole("button", { name: /Launch plan/ });
  // The first line has counted them, so the list takes no heading of its own.
  expect(screen.getByRole("list", { name: "In this Project" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "In this Project" })).toBeNull();
  expect(container.querySelectorAll(".artifact-table-row")).toHaveLength(1);

  // jsdom draws no layout, so the columns are pinned in the stylesheet: the
  // dock keeps the name-first columns at any width, since a dock resized past
  // 480px would otherwise take the page's tier and squeeze the name; a narrow
  // page drops the tags, share and edited columns at 480px, and the Export and
  // Versions words go at 360px.
  const css = readFileSync(resolve(import.meta.dirname, "../styles/artifacts.css"), "utf8");
  expect(css).toMatch(
    /^\.artifact-table--dock \.artifact-table-row\s*\{\s*--surface-table-columns: minmax\(0, 1fr\) auto;/m,
  );
  expect(css).toMatch(
    /@container \(max-width: 480px\)[^@]*--surface-table-columns: minmax\(0, 1fr\) auto;/,
  );
  expect(css).toMatch(
    /@container \(max-width: 360px\)\s*\{\s*\.artifact-table-row__action\s*\{\s*display: none;/,
  );
});

it("opens the thread's active artifact directly and switches to the Project list with one click", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(listing)),
  );
  const threadId = "11111111-1111-4111-8111-111111111111";
  const canvasId = "10000000-0000-4000-8000-00000000000a";
  const canvasClient = {
    threadReferenceCards: vi.fn(async () => ({
      mode: "work" as const,
      threadId,
      projectId,
      cards: [
        {
          schemaVersion: 1 as const,
          kind: "canvas-reference-card" as const,
          cardId: "20000000-0000-4000-8000-000000000001",
          canvasId,
          versionId: "30000000-0000-4000-8000-000000000001",
          title: "Active brief",
          scope: {
            hostId: "local",
            mode: "work" as const,
            workspace: { kind: "work-project" as const, projectId },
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
  render(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId, projectId: projectId as never }}
      windowCapability="cap"
    />,
  );

  expect(await screen.findByRole("heading", { name: "Active brief" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "All artifacts" }));
  expect(await screen.findByRole("button", { name: /Launch plan/ })).toBeVisible();
});

it("opens a Project-less text thread's own artifact without requiring a Project", async () => {
  const threadId = "11111111-1111-4111-8111-111111111112";
  const canvasClient = {
    threadReferenceCards: vi.fn(async () => ({
      mode: "chat" as const,
      threadId,
      projectId: null,
      cards: [
        {
          schemaVersion: 1 as const,
          kind: "canvas-reference-card" as const,
          cardId: "20000000-0000-4000-8000-000000000002",
          canvasId: "10000000-0000-4000-8000-00000000000b",
          versionId: "30000000-0000-4000-8000-000000000002",
          title: "Chat sketch",
          scope: {
            hostId: "local",
            mode: "chat" as const,
            workspace: { kind: "chat-virtual" as const, projectId: null },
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
  render(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "chat", threadId }}
      windowCapability="cap"
    />,
  );

  expect(await screen.findByRole("heading", { name: "Chat sketch" })).toBeVisible();
  // The heading also stands over the unavailable state, so the proof is that
  // the dock asked for the Canvas itself and did not give up. The Canvas loads
  // on demand, and its first load can take longer than the default second.
  await vi.waitFor(() => expect(canvasClient.get).toHaveBeenCalled(), { timeout: 10_000 });
  expect(screen.queryByText("Artifact is unavailable")).toBeNull();
});

it("lists a Project-less text thread's artifacts by name and opens the one chosen", async () => {
  const threadId = "11111111-1111-4111-8111-111111111113";
  const card = (suffix: string, title: string) => ({
    schemaVersion: 1 as const,
    kind: "canvas-reference-card" as const,
    cardId: `20000000-0000-4000-8000-0000000000${suffix}`,
    canvasId: `10000000-0000-4000-8000-0000000000${suffix}`,
    versionId: `30000000-0000-4000-8000-0000000000${suffix}`,
    title,
    scope: {
      hostId: "local",
      mode: "chat" as const,
      workspace: { kind: "chat-virtual" as const, projectId: null },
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
  });
  const canvasClient = {
    threadReferenceCards: vi.fn(async () => ({
      mode: "chat" as const,
      threadId,
      projectId: null,
      cards: [card("1a", "First sketch"), card("1b", "Second sketch")],
    })),
    get: vi.fn(async () => ({ kind: "unavailable" as const })),
  };
  render(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "chat", threadId }}
      windowCapability="cap"
    />,
  );

  // A row shows the artifact's name and when it was written; "Open" is in its
  // accessible name only. The whole phrase as visible text was cut by the
  // floating panel's edge.
  const second = await screen.findByRole("button", { name: "Open Second sketch" });
  expect(second).toHaveTextContent(/^Second sketchUpdated /);
  expect(screen.getByRole("button", { name: "Open First sketch" })).toBeVisible();

  fireEvent.click(second);
  expect((await screen.findAllByRole("heading", { name: "Second sketch" })).length).toBeGreaterThan(
    0,
  );
  expect(screen.queryByRole("button", { name: "Open First sketch" })).toBeNull();

  // The floating box at narrow widths unmounts the tool when it closes; it
  // comes back on the artifact that was open, not on the list.
  cleanup();
  render(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "chat", threadId }}
      windowCapability="cap"
    />,
  );
  expect((await screen.findAllByRole("heading", { name: "Second sketch" })).length).toBeGreaterThan(
    0,
  );
  expect(screen.queryByRole("button", { name: "Open First sketch" })).toBeNull();
});

it("forwards live agentEditing and live revision updates when the dock thread runs and revises an opened artifact", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(listing)),
  );
  const threadId = "11111111-1111-4111-8111-111111111113";
  const canvasId = "10000000-0000-4000-8000-00000000000a";
  let currentVersionId = "30000000-0000-4000-8000-000000000001";
  let currentTitle = "Launch plan v1";
  const canvasClient = {
    threadReferenceCards: vi.fn(async () => ({
      mode: "work" as const,
      threadId,
      projectId,
      cards: [
        {
          schemaVersion: 1 as const,
          kind: "canvas-reference-card" as const,
          cardId: "20000000-0000-4000-8000-000000000003",
          canvasId,
          versionId: currentVersionId,
          title: currentTitle,
          scope: {
            hostId: "local",
            mode: "work" as const,
            workspace: { kind: "work-project" as const, projectId },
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
    get: vi.fn(async () => ({
      kind: "ready" as const,
      workspace: { kind: "work-project" as const, projectId },
      version: {
        schemaVersion: 32,
        canvasId,
        versionId: currentVersionId,
        sequence: currentVersionId.endsWith("2") ? 2 : 1,
        createdAt: "2026-08-18T06:00:00.000Z",
        createdBy: { kind: "agent" as const, actorId: "99999999-9999-4999-8999-999999999999" },
        definition: {
          schemaVersion: 32,
          title: currentTitle,
          provenance: {
            hostId: "local",
            projectId,
            mode: "work" as const,
            threadId,
            createdAt: "2026-08-18T06:00:00.000Z",
            providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            modelId: "octant-test-model",
            actor: { kind: "agent" as const, actorId: "99999999-9999-4999-8999-999999999999" },
          },
          sourceManifest: [],
          blocks: [
            {
              blockId: "body-1",
              schemaVersion: 32,
              kind: "rich-text" as const,
              text: `Body for ${currentTitle}`,
            },
          ],
        },
      },
    })),
    history: vi.fn(async () => ({
      kind: "ready" as const,
      history: {
        canvasId,
        currentVersionId,
        entries: [],
      },
    })),
  };

  const { rerender } = render(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      canvasRevision={currentVersionId}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId, projectId: projectId as never }}
      threadRunning
      windowCapability="cap"
    />,
  );

  expect(await screen.findByTestId("canvas-agent-editing-badge")).toHaveTextContent(
    "Agent editing",
  );

  // Even after clicking the artifact manually from the library list, a newer
  // thread card version advances revisionKey and reloads the open Canvas.
  fireEvent.click(screen.getByRole("button", { name: "All artifacts" }));
  fireEvent.click(await screen.findByRole("button", { name: /Launch plan/ }));
  expect(await screen.findByRole("heading", { name: "Launch plan v1" })).toBeVisible();

  currentVersionId = "30000000-0000-4000-8000-000000000002";
  currentTitle = "Launch plan v2";
  rerender(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      canvasRevision={currentVersionId}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "work", threadId, projectId: projectId as never }}
      threadRunning={false}
      windowCapability="cap"
    />,
  );

  expect(await screen.findByRole("heading", { name: "Launch plan v2" })).toBeVisible();
  const bar = within(screen.getByRole("group", { name: "Artifact" }));
  expect(bar.getByText("Launch plan v2")).toBeVisible();
  expect(bar.getByRole("button", { name: "Version history, v2" })).toBeVisible();
  expect(bar.getByRole("button", { name: "All artifacts" })).toBeVisible();
});

it("shows an honest empty state and surfaces createError for a Project-less text thread with no artifacts yet", async () => {
  const threadId = "11111111-1111-4111-8111-111111111114";
  const create = vi.fn(async () => ({
    kind: "denied" as const,
    denialCode: "unavailable" as const,
    message: "Design creation failed on this host.",
  }));
  const canvasClient = {
    threadReferenceCards: vi.fn(async () => ({
      mode: "chat" as const,
      threadId,
      projectId: null,
      cards: [],
    })),
    create,
    get: vi.fn(async () => ({ kind: "unavailable" as const })),
  };

  render(
    <ArtifactsModule
      canvasClient={canvasClient as never}
      serverUrl="http://127.0.0.1:4000"
      subject={{ mode: "chat", threadId }}
      windowCapability="cap"
    />,
  );

  expect(await screen.findByText("No artifacts yet")).toBeVisible();
  expect(screen.queryByText("Artifacts are unavailable")).toBeNull();

  fireEvent.click(screen.getByTestId("dock-new-design"));
  expect(await screen.findByText("Design creation failed on this host.")).toBeVisible();
  expect(create).toHaveBeenCalledTimes(1);
});
