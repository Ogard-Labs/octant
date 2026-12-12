// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  decodeCanvasId,
  decodeCanvasVersion,
  type CanvasChoiceBlock,
} from "@octant/contracts";
import { canvasChoiceQuestionFingerprint } from "@octant/domain";
import { ThemeProvider } from "../../design-system/theme";
import { CanvasDetailView } from "./CanvasDetailView";
import { CanvasLibrarySheet } from "./CanvasLibrarySheet";
import { InlineChoiceQuickReply } from "./InlineChoiceQuickReply";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => undefined),
  getStringAsync: vi.fn(async () => ""),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const canvasId = decodeCanvasId("20000000-0000-4000-8000-000000000201");
const versionId = "20000000-0000-4000-8000-000000000202";
const now = "2026-12-10T12:00:00.000Z";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => {
      root?.unmount();
    });
  }
  document.body.innerHTML = "";
});

async function mount(node: ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(createElement(ThemeProvider, { preference: "light", children: node }));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return container;
}

describe("Canvas block renderers, inline choices, and library creation on mobile", () => {
  it("renders rich Canvas blocks (code excerpt, diff, map, timeline, progress, key-value, summary, table rows)", async () => {
    const version = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      versionId,
      canvasId,
      sequence: 1,
      createdAt: now,
      createdBy: { kind: "local-user", actorId: "20000000-0000-4000-8000-000000000209" },
      definition: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: "Release overview",
        sourceManifest: [],
        provenance: {
          hostId: "local",
          mode: "chat",
          projectId: null,
          threadId: "20000000-0000-4000-8000-000000000208",
          actor: { kind: "local-user", actorId: "20000000-0000-4000-8000-000000000209" },
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "gpt-5",
          createdAt: now,
        },
        blocks: [
          {
            blockId: "20000000-0000-4000-8000-000000000210",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "status",
            label: "Build",
            value: "Passing",
            tone: "success",
          },
          {
            blockId: "20000000-0000-4000-8000-000000000211",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "progress",
            label: "Rollout",
            value: 0.75,
          },
          {
            blockId: "20000000-0000-4000-8000-000000000212",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "key-value",
            entries: [{ key: "Region", value: "eu-north-1" }],
          },
          {
            blockId: "20000000-0000-4000-8000-000000000213",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "summary",
            summaryKind: "usage",
            title: "Health",
            items: [{ label: "Latency", value: "42ms", status: "success" }],
          },
          {
            blockId: "20000000-0000-4000-8000-000000000214",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "timeline",
            items: [
              {
                itemId: "20000000-0000-4000-8000-000000000299",
                title: "Canary live",
                startAt: now,
                detail: "5% traffic",
              },
            ],
          },
          {
            blockId: "20000000-0000-4000-8000-000000000215",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "code-excerpt",
            language: "ts",
            code: "export const ok = true;",
            startLine: 10,
            endLine: 11,
          },
          {
            blockId: "20000000-0000-4000-8000-000000000216",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "diff",
            hunks: [
              {
                header: "@@ -1,1 +1,1 @@",
                lines: [
                  { kind: "remove", text: "old()" },
                  { kind: "add", text: "next()" },
                ],
              },
            ],
          },
          {
            blockId: "20000000-0000-4000-8000-000000000217",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "map",
            title: "Data centers",
            center: { lat: 59.3293, lng: 18.0686 },
            zoom: 11,
            markers: [
              {
                markerId: "sto",
                label: "Stockholm",
                lat: 59.3293,
                lng: 18.0686,
                note: "Primary",
              },
            ],
          },
          {
            blockId: "20000000-0000-4000-8000-000000000218",
            schemaVersion: CANVAS_SCHEMA_VERSION,
            kind: "table",
            columns: [
              { id: "service", label: "Service", type: "text" },
              { id: "state", label: "State", type: "status" },
            ],
            rows: [["api", "healthy"]],
          },
        ],
      },
    });
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path }) => {
        if (path.startsWith("/api/canvas/get")) {
          return Response.json({ kind: "ready", version });
        }
        if (path.startsWith("/api/canvas/public-shares")) {
          return Response.json({ kind: "canvas-public-shares", shares: [] });
        }
        return Response.json({
          kind: "artifact-library-listing",
          entries: [],
          projects: [],
          tags: [],
          matchCount: 0,
          truncated: false,
          generatedAt: now,
        });
      },
    };

    const container = await mount(
      createElement(CanvasDetailView, {
        actsAsHostPerson: true,
        canvasId: String(canvasId),
        onBack: () => undefined,
        stale: false,
        initialTitle: "Release overview",
        transport,
        watchingOnly: false,
      }),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("Passing");
    expect(text).toContain("75%");
    expect(text).toContain("eu-north-1");
    expect(text).toContain("42ms");
    expect(text).toContain("Canary live");
    expect(text).toContain("export const ok = true;");
    expect(text).toContain("+next()");
    expect(text).toContain("Stockholm");
    expect(text).toContain("healthy");
  });

  it("submits compact inline choice quick-reply selections with their question fingerprint", async () => {
    const blockId = decodeCanvasBlockId("20000000-0000-4000-8000-000000000230");
    const block: CanvasChoiceBlock = {
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Ship mode",
      questions: [
        {
          id: "mode",
          prompt: "How should we ship?",
          selection: "single",
          options: [
            { id: "pr", label: "Pull request" },
            { id: "direct", label: "Direct commit" },
          ],
        },
      ],
    };
    const firstQuestion = block.questions[0];
    if (firstQuestion === undefined) throw new Error("expected first question");
    const fingerprint = canvasChoiceQuestionFingerprint(firstQuestion);
    const posted: Array<unknown> = [];
    const onAnswersSaved = vi.fn();
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path, body }) => {
        if (path === "/api/canvas/choice-answers-revise") {
          posted.push(JSON.parse(String(body)));
          return Response.json({ kind: "accepted", canvasId: String(canvasId), sequence: 1 });
        }
        return Response.json({
          kind: "ready",
          canvasId: String(canvasId),
          sequence: 1,
          answers: [
            {
              blockId: String(blockId),
              questionId: "mode",
              questionFingerprint: fingerprint,
              selectedOptionIds: ["pr"],
              selectedLabels: ["Pull request"],
              author: { kind: "local-user", actorId: "20000000-0000-4000-8000-000000000209" },
              answeredAt: now,
            },
          ],
        });
      },
    };

    const container = await mount(
      createElement(InlineChoiceQuickReply, {
        block,
        canMutate: true,
        canvasId: String(canvasId),
        expectedSequence: 0,
        inline: true,
        onAnswersSaved,
        transport,
      }),
    );

    const option = container.querySelector(
      `[data-testid="mobile-inline-choice-option-${String(blockId)}-pr"]`,
    );
    expect(option).toBeTruthy();
    await act(async () => {
      (option as HTMLElement).click();
    });
    expect(posted).toEqual([
      {
        kind: "canvas-choice-answers-revise",
        canvasId: String(canvasId),
        expectedSequence: 0,
        changes: [
          {
            kind: "set",
            blockId: String(blockId),
            questionId: "mode",
            questionFingerprint: fingerprint,
            selectedOptionIds: ["pr"],
          },
        ],
      },
    ]);
    expect(onAnswersSaved).toHaveBeenCalledTimes(1);
  });

  it("shows Claude pages in the library and copies one into a Canvas", async () => {
    const copiedRequests: Array<unknown> = [];
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path, body }) => {
        if (path.startsWith("/api/artifacts/library")) {
          return Response.json({
            kind: "artifact-library-listing",
            entries: [],
            projects: [],
            tags: [],
            matchCount: 0,
            truncated: false,
            generatedAt: now,
            claude: [
              {
                url: "https://claude.ai/public/artifacts/pricing-chart",
                title: "Pricing chart",
                artifactType: "Page",
                projectId: "20000000-0000-4000-8000-000000000249",
                projectName: "Billing",
                mode: "work",
                threadId: "20000000-0000-4000-8000-000000000250",
                toolCallId: "tool-1",
                versionCount: 1,
                publishedAt: now,
                snapshot: "html",
              },
            ],
          });
        }
        if (path === "/api/artifacts/claude-copy") {
          copiedRequests.push(JSON.parse(String(body)));
          return Response.json({
            kind: "imported",
            receipt: {
              kind: "canvas-create-receipt",
              canvasId: String(canvasId),
              versionId,
              title: "Pricing chart",
              createdAt: now,
              status: "ready",
              requestId: "20000000-0000-4000-8000-000000000251",
              originThreadId: "20000000-0000-4000-8000-000000000250",
              scope: {
                hostId: "local",
                mode: "chat",
                workspace: { kind: "chat-virtual", projectId: null },
              },
              authority: { filesystem: false, shell: false, browser: false, network: false },
            },
            card: {
              kind: "canvas-reference-card",
              cardId: "20000000-0000-4000-8000-000000000252",
              canvasId: String(canvasId),
              versionId,
              title: "Pricing chart",
              scope: {
                hostId: "local",
                mode: "chat",
                workspace: { kind: "chat-virtual", projectId: null },
              },
              originThreadId: "20000000-0000-4000-8000-000000000250",
              status: "ready",
              authority: { filesystem: false, shell: false, browser: false, network: false },
              createdAt: now,
              updatedAt: now,
            },
            frame: "running",
          });
        }
        return Response.json({ kind: "unavailable", canvasId: String(canvasId), reason: "none" });
      },
    };

    const container = await mount(
      createElement(CanvasLibrarySheet, {
        actsAsHostPerson: true,
        onClose: () => undefined,
        stale: false,
        transport,
        visible: true,
        watchingOnly: false,
      }),
    );

    expect(container.textContent).toContain("Pricing chart");
    const copyRow = container.querySelector('[data-testid="mobile-canvas-claude-tool-1"]');
    expect(copyRow).toBeTruthy();
    await act(async () => {
      (copyRow as HTMLElement).click();
    });
    expect(copiedRequests).toEqual([
      {
        mode: "work",
        threadId: "20000000-0000-4000-8000-000000000250",
        toolCallId: "tool-1",
        title: "Pricing chart",
      },
    ]);
  });
});
