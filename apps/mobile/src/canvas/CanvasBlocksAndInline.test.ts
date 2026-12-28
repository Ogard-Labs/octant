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
import { mockArtifactLibrary } from "../dev/mobileMockArtifacts";
import { CanvasDetailView } from "./CanvasDetailView";
import { formatCanvasSnapshot } from "./canvasSnapshot";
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

  it("keeps compact inline choices local until Send is tapped and never writes choice answers inline", async () => {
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
        {
          id: "checks",
          prompt: "Which checks?",
          selection: "multiple",
          minSelections: 1,
          maxSelections: 2,
          options: [
            { id: "unit", label: "Unit" },
            { id: "e2e", label: "End-to-end" },
          ],
        },
      ],
    };
    const postedPaths: Array<string> = [];
    const onSendInlineChoice = vi.fn(async () => ({ status: "sent" as const }));
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path }) => {
        postedPaths.push(path);
        return Response.json({});
      },
    };

    const container = await mount(
      createElement(InlineChoiceQuickReply, {
        block,
        canMutate: true,
        canvasId: String(canvasId),
        expectedSequence: 0,
        inline: true,
        onSendInlineChoice,
        threadLabel: "the Code thread",
        transport,
      }),
    );

    const modeOption = container.querySelector<HTMLElement>(
      `[data-testid="mobile-inline-choice-option-${String(blockId)}-mode-pr"]`,
    );
    const checkUnit = container.querySelector<HTMLElement>(
      `[data-testid="mobile-inline-choice-option-${String(blockId)}-checks-unit"]`,
    );
    const checkE2e = container.querySelector<HTMLElement>(
      `[data-testid="mobile-inline-choice-option-${String(blockId)}-checks-e2e"]`,
    );
    const sendButton = container.querySelector<HTMLElement>(
      `[data-testid="mobile-inline-choice-send-${String(blockId)}"]`,
    );
    expect(modeOption).toBeTruthy();
    expect(checkUnit).toBeTruthy();
    expect(checkE2e).toBeTruthy();
    expect(sendButton).toBeTruthy();

    // Selecting options updates draft state only; nothing is sent or saved yet.
    await act(async () => {
      modeOption?.click();
      checkUnit?.click();
      checkE2e?.click();
    });
    expect(onSendInlineChoice).not.toHaveBeenCalled();
    expect(postedPaths).toEqual([]);

    await act(async () => {
      sendButton?.click();
    });
    expect(onSendInlineChoice).toHaveBeenCalledTimes(1);
    expect(onSendInlineChoice).toHaveBeenCalledWith(block, {
      version: 1,
      answers: [
        { questionId: "mode", selectedOptionIds: ["pr"] },
        { questionId: "checks", selectedOptionIds: ["unit", "e2e"] },
      ],
    });
    expect(postedPaths).toEqual([]);
    expect(container.textContent).toContain("Sent to the Code thread");
  });

  it("saves Decision Form edits per question without overwriting another question's note or stale-fingerprint answer", async () => {
    const blockId = decodeCanvasBlockId("20000000-0000-4000-8000-000000000231");
    const block: CanvasChoiceBlock = {
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Release checklist",
      questions: [
        {
          id: "q1",
          prompt: "Rollout window?",
          selection: "single",
          options: [
            { id: "am", label: "Morning" },
            { id: "pm", label: "Afternoon" },
          ],
        },
        {
          id: "q2",
          prompt: "Revised target?",
          selection: "single",
          options: [
            { id: "canary", label: "Canary" },
            { id: "full", label: "Full" },
          ],
        },
        {
          id: "q3",
          prompt: "Notify channel?",
          selection: "single",
          options: [
            { id: "slack", label: "Slack" },
            { id: "email", label: "Email" },
          ],
        },
      ],
    };
    const [q1, , q3] = block.questions;
    if (q1 === undefined || q3 === undefined) throw new Error("expected questions");
    const q1Fingerprint = canvasChoiceQuestionFingerprint(q1, block);
    const q3Fingerprint = canvasChoiceQuestionFingerprint(q3, block);
    const posted: Array<unknown> = [];
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path, body }) => {
        if (path === "/api/canvas/choice-answers-revise") {
          posted.push(JSON.parse(String(body)));
          return Response.json({ kind: "accepted", canvasId: String(canvasId), sequence: 2 });
        }
        return Response.json({
          kind: "ready",
          canvasId: String(canvasId),
          sequence: 2,
          answers: [],
        });
      },
    };

    const container = await mount(
      createElement(InlineChoiceQuickReply, {
        block,
        canMutate: true,
        canvasId: String(canvasId),
        existingAnswers: [
          {
            blockId,
            questionId: "q1",
            questionFingerprint: q1Fingerprint,
            selectedOptionIds: ["am"],
            selectedLabels: ["Morning"],
            note: "Keep Q1 note untouched",
            author: {
              kind: "local-user",
              actorId: "20000000-0000-4000-8000-000000000209" as never,
            },
            answeredAt: now as never,
          },
          {
            blockId,
            questionId: "q2",
            questionFingerprint: "old-stale-fingerprint",
            selectedOptionIds: ["canary"],
            selectedLabels: ["Old canary wording"],
            author: {
              kind: "local-user",
              actorId: "20000000-0000-4000-8000-000000000209" as never,
            },
            answeredAt: now as never,
          },
        ],
        expectedSequence: 1,
        inline: false,
        transport,
      }),
    );

    // Stale-fingerprint answer on q2 is shown read-only as "Earlier answer", not preselected.
    expect(container.textContent).toContain("Earlier answer: Old canary wording");
    const q1Note = container.querySelector<HTMLInputElement>(
      '[data-testid="mobile-canvas-choice-note-q1"]',
    );
    const q3Note = container.querySelector<HTMLInputElement>(
      '[data-testid="mobile-canvas-choice-note-q3"]',
    );
    expect(q1Note?.value).toBe("Keep Q1 note untouched");
    expect(q3Note?.value).toBe("");

    // Select an option on q3 only and save: q1 and stale q2 must NOT be included or overwritten.
    const q3Slack = container.querySelector<HTMLElement>(
      '[data-testid="mobile-canvas-choice-opt-q3-slack"]',
    );
    const saveBtn = container.querySelector<HTMLElement>(
      `[data-testid="mobile-canvas-choice-submit-${String(blockId)}"]`,
    );
    await act(async () => {
      q3Slack?.click();
    });
    await act(async () => {
      saveBtn?.click();
    });
    expect(posted).toEqual([
      {
        kind: "canvas-choice-answers-revise",
        canvasId: String(canvasId),
        expectedSequence: 1,
        changes: [
          {
            kind: "set",
            blockId: String(blockId),
            questionId: "q3",
            questionFingerprint: q3Fingerprint,
            selectedOptionIds: ["slack"],
          },
        ],
      },
    ]);
  });

  it("emits a clear change when deselecting the final option of a saved multiple-selection question", async () => {
    const blockId = decodeCanvasBlockId("20000000-0000-4000-8000-000000000232");
    const block: CanvasChoiceBlock = {
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Optional checks",
      questions: [
        {
          id: "checks",
          prompt: "Checks to run?",
          selection: "multiple",
          minSelections: 0,
          options: [
            { id: "lint", label: "Lint" },
            { id: "typecheck", label: "Typecheck" },
          ],
        },
      ],
    };
    const question = block.questions[0];
    if (question === undefined) throw new Error("expected question");
    const fingerprint = canvasChoiceQuestionFingerprint(question, block);
    const posted: Array<unknown> = [];
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path, body }) => {
        if (path === "/api/canvas/choice-answers-revise") {
          posted.push(JSON.parse(String(body)));
          return Response.json({ kind: "accepted", canvasId: String(canvasId), sequence: 2 });
        }
        return Response.json({
          kind: "ready",
          canvasId: String(canvasId),
          sequence: 2,
          answers: [],
        });
      },
    };

    const container = await mount(
      createElement(InlineChoiceQuickReply, {
        block,
        canMutate: true,
        canvasId: String(canvasId),
        existingAnswers: [
          {
            blockId,
            questionId: "checks",
            questionFingerprint: fingerprint,
            selectedOptionIds: ["lint"],
            selectedLabels: ["Lint"],
            author: {
              kind: "local-user",
              actorId: "20000000-0000-4000-8000-000000000209" as never,
            },
            answeredAt: now as never,
          },
        ],
        expectedSequence: 1,
        inline: false,
        transport,
      }),
    );

    const lintOpt = container.querySelector<HTMLElement>(
      '[data-testid="mobile-canvas-choice-opt-checks-lint"]',
    );
    const saveBtn = container.querySelector<HTMLElement>(
      `[data-testid="mobile-canvas-choice-submit-${String(blockId)}"]`,
    );
    await act(async () => {
      lintOpt?.click();
    });
    await act(async () => {
      saveBtn?.click();
    });
    expect(posted).toEqual([
      {
        kind: "canvas-choice-answers-revise",
        canvasId: String(canvasId),
        expectedSequence: 1,
        changes: [
          {
            kind: "clear",
            blockId: String(blockId),
            questionId: "checks",
            questionFingerprint: fingerprint,
          },
        ],
      },
    ]);
  });

  it("displays saved custom written answers on read-only Decision Forms", async () => {
    const blockId = decodeCanvasBlockId("20000000-0000-4000-8000-000000000233");
    const block: CanvasChoiceBlock = {
      blockId,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      kind: "choice",
      prompt: "Deployment window",
      questions: [
        {
          id: "window",
          prompt: "When to deploy?",
          selection: "single",
          options: [
            { id: "now", label: "Now" },
            { id: "later", label: "Later" },
          ],
        },
      ],
    };
    const question = block.questions[0];
    if (question === undefined) throw new Error("expected question");
    const fingerprint = canvasChoiceQuestionFingerprint(question, block);
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async () => Response.json({}),
    };

    const container = await mount(
      createElement(InlineChoiceQuickReply, {
        block,
        canMutate: false,
        canvasId: String(canvasId),
        existingAnswers: [
          {
            blockId,
            questionId: "window",
            questionFingerprint: fingerprint,
            selectedOptionIds: [],
            customAnswer: "Deploy Tuesday at 09:00 UTC",
            note: "Coordinate with SRE",
            author: {
              kind: "local-user",
              actorId: "20000000-0000-4000-8000-000000000209" as never,
            },
            answeredAt: now as never,
          },
        ],
        expectedSequence: 1,
        inline: false,
        transport,
      }),
    );

    expect(container.textContent).toContain("Written answer: Deploy Tuesday at 09:00 UTC");
    expect(container.textContent).toContain("Note: Coordinate with SRE");
  });

  it("keeps the computer and the return to the filtered library beside a long document", async () => {
    const library = mockArtifactLibrary(now);
    const transport: MobileRemoteTransport = {
      hostId: "20000000-0000-4000-8000-000000000200",
      authenticatedFetch: async ({ path, body }) =>
        Response.json(
          path.startsWith("/api/artifacts/library")
            ? library.list(String(body))
            : (library.read(path) ?? { kind: "unavailable" }),
        ),
    };
    const view = await mount(
      createElement(CanvasLibrarySheet, {
        embedded: true,
        computerPicker: createElement("button", null, "Studio Mac"),
        renderHeader: ({ onBack }) =>
          onBack
            ? createElement("button", { onClick: onBack, "data-testid": "native-back" }, "Back")
            : null,
        actsAsHostPerson: false,
        watchingOnly: true,
        stale: false,
        offlineDemo: true,
        transport,
        visible: true,
        onClose: () => undefined,
      }),
    );
    const control = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const tap = async (id: string) => {
      const target = control(id);
      expect(target).toBeTruthy();
      await act(async () => target?.click());
    };
    expect(view.textContent).toContain("Support triage");
    await tap("mobile-canvas-filter-tag");
    await tap("mobile-canvas-filter-tag-name-Launch");
    expect(view.textContent).not.toContain("Support triage");
    await tap("mobile-canvas-row-20000000-0000-4000-8000-000000000111");
    expect(view.textContent).toContain("Studio Mac");
    expect(view.textContent).toContain("Release check 1");
    expect(view.querySelectorAll('[data-testid="mobile-canvas-back"]')).toHaveLength(1);
    expect(control("mobile-canvas-detail")?.contains(control("mobile-canvas-back"))).toBe(false);
    await tap("mobile-canvas-back");
    expect(control("mobile-canvas-back")).toBeNull();
    expect(view.textContent).toContain("Launch checklist");
    expect(view.textContent).not.toContain("Support triage");
    await tap("mobile-canvas-row-20000000-0000-4000-8000-000000000111");
    await tap("native-back");
    expect(control("native-back")).toBeNull();
    expect(view.textContent).toContain("Launch checklist");
    expect(view.textContent).not.toContain("Support triage");
    await tap("mobile-canvas-filter-tag");
    await tap("mobile-canvas-filter-tag-all");
    expect(view.textContent).toContain("Support triage");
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

    await mount(
      createElement(CanvasLibrarySheet, {
        actsAsHostPerson: true,
        onClose: () => undefined,
        stale: false,
        transport,
        visible: true,
        watchingOnly: false,
      }),
    );

    // Expo renders the sheet in a portal under the document body.
    const sheet = document.querySelector('[data-testid="mobile-canvas-sheet"]');
    expect(sheet?.textContent).toContain("Pricing chart");
    const copyRow = sheet?.querySelector<HTMLElement>(
      '[data-testid="mobile-canvas-claude-tool-1"]',
    );
    expect(copyRow).toBeTruthy();
    await act(async () => copyRow?.click());
    expect(copiedRequests).toEqual([
      {
        mode: "work",
        threadId: "20000000-0000-4000-8000-000000000250",
        toolCallId: "tool-1",
        title: "Pricing chart",
      },
    ]);
  });

  describe("a deck on the phone", () => {
    const deckId = "20000000-0000-4000-8000-000000000260";
    const deckVersion = () =>
      decodeCanvasVersion({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        versionId,
        canvasId,
        sequence: 1,
        createdAt: now,
        createdBy: { kind: "local-user", actorId: "20000000-0000-4000-8000-000000000209" },
        definition: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          title: "Quarter in review",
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
              blockId: "20000000-0000-4000-8000-000000000261",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "metric",
              label: "Annual revenue",
              value: 12,
              unit: "M",
            },
            {
              blockId: "20000000-0000-4000-8000-000000000262",
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "status",
              label: "Launch",
              value: "On track",
              tone: "success",
            },
            {
              blockId: deckId,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "deck",
              title: "Quarter in review",
              footer: "Octant",
              slides: [
                {
                  slideId: "revenue",
                  blockId: "20000000-0000-4000-8000-000000000261",
                  title: "Revenue doubled",
                  takeaway: "Twelve million a year.",
                  notes: "Pause here.",
                },
                { slideId: "launch", blockId: "20000000-0000-4000-8000-000000000262" },
              ],
            },
          ],
        },
      });

    function deckTransport(
      answer: (slideId: string) => unknown,
      asked: Array<Record<string, unknown>>,
    ): MobileRemoteTransport {
      return {
        hostId: "20000000-0000-4000-8000-000000000200",
        authenticatedFetch: async ({ path, body }) => {
          if (path.startsWith("/api/canvas/get")) {
            return Response.json({ kind: "ready", version: deckVersion() });
          }
          if (path.startsWith("/api/canvas/html-file")) {
            const request = JSON.parse(String(body)) as Record<string, unknown>;
            asked.push(request);
            const slide = request.slide as { readonly slideId: string };
            return Response.json(answer(slide.slideId));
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
    }

    const detail = (transport: MobileRemoteTransport) =>
      createElement(CanvasDetailView, {
        actsAsHostPerson: true,
        canvasId: String(canvasId),
        onBack: () => undefined,
        stale: false,
        initialTitle: "Quarter in review",
        transport,
        watchingOnly: false,
      });

    it("shows each slide as the computer draws it, one at a time, stepped with Previous and Next", async () => {
      const asked: Array<Record<string, unknown>> = [];
      const container = await mount(
        detail(
          deckTransport(
            (slideId) => ({
              kind: "ready-binary",
              canvasId,
              versionId,
              fileName: `Quarter in review-slide-${slideId === "revenue" ? "1" : "2"}.png`,
              mimeType: "image/png",
              base64: "iVBORw0KGgo=",
            }),
            asked,
          ),
        ),
      );
      const find = (id: string) =>
        container.querySelector<HTMLElement>(`[data-testid="mobile-canvas-deck-${id}-${deckId}"]`);
      expect(find("position")?.textContent).toBe("Slide 1 of 2");
      expect(find("picture")).toBeTruthy();
      expect(container.textContent).toContain("Revenue doubled");
      // The phone asks for one slide, as a picture in its own scheme.
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({
        kind: "canvas-html-file",
        form: "slide-png",
        slide: { deckBlockId: deckId, slideId: "revenue" },
        frameTheme: { scheme: "light" },
      });
      // The notes stay on the computer.
      expect(container.textContent).not.toContain("Pause here.");
      expect(find("previous")?.getAttribute("aria-disabled")).toBe("true");
      await act(async () => {
        find("next")?.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(find("position")?.textContent).toBe("Slide 2 of 2");
      expect(asked.at(-1)).toMatchObject({ slide: { slideId: "launch" } });
      await act(async () => {
        find("previous")?.click();
      });
      expect(find("position")?.textContent).toBe("Slide 1 of 2");
      // A slide already drawn is not asked for again.
      expect(asked).toHaveLength(2);
    });

    it("shows a slide's words and its block when the computer cannot draw it", async () => {
      const container = await mount(
        detail(
          deckTransport(
            () => ({
              kind: "refused",
              code: "unavailable",
              message: "This computer has no browser to draw slides with.",
            }),
            [],
          ),
        ),
      );
      const text =
        container.querySelector(`[data-testid="mobile-canvas-deck-text-${deckId}"]`)?.textContent ??
        "";
      expect(text).toContain("Revenue doubled");
      expect(text).toContain("Twelve million a year.");
      expect(text).toContain("Annual revenue");
      expect(text).toContain("12 M");
      expect(text).toContain("Octant");
      expect(text).toContain("This computer has no browser to draw slides with.");
    });

    it("copies a deck as its slides' names and takeaways, without the notes", () => {
      const text = formatCanvasSnapshot(deckVersion());
      expect(text).toContain(
        "### Quarter in review (Deck · 2 slides)\n1. Revenue doubled — Twelve million a year.\n2. Slide 2",
      );
      expect(text).not.toContain("Pause here.");
    });
  });
});
